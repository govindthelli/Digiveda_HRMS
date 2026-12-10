import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  Prisma,
  ScheduledReportDeliveryMode,
  ScheduledReportDeliveryStatus,
  ScheduledReportRunStatus,
} from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { DistributedJobLockService } from '../../../common/services/distributed-job-lock.service';
import { shouldRunBackgroundJob } from '../../../common/utils/background-jobs.util';
import { maskEmailAddress, maskEmailAddresses } from '../../email/smtp-error-classifier';
import {
  TrackedEmailMessage,
  TrackedEmailTransportService,
  TrackedSendResult,
} from '../../email/tracked-email-transport.service';
import { FileUploadService } from '../../file-upload/file-upload.service';
import { ReportsService } from '../reports.service';
import { LEDGER_LIMITS } from './scheduled-delivery.config';
import {
  AUTO_SEND_STATUSES,
  decideAfterSend,
  OPEN_DELIVERY_STATUSES,
  runStatusForCounts,
  TERMINAL_RUN_STATUSES,
} from './scheduled-delivery-state';
import { buildScheduledReportEmail } from './scheduled-report-email.builder';
import { ScheduledReportDeliveryFlagService } from './scheduled-report-delivery-flag.service';

type DueDelivery = {
  id: string;
  companyId: string;
  runId: string;
  recipientEmail: string;
  status: ScheduledReportDeliveryStatus;
  attemptCount: number;
  countedAttempts: number;
  maxAttempts: number;
  expiresAt: Date;
  manualResendPending: boolean;
  lastManualResendById: string | null;
  lastManualResendReason: string | null;
};

type Fence = { id: string; companyId: string; leaseToken: string; attemptNumber: number };

type RunContext = {
  run: {
    id: string;
    companyId: string;
    status: ScheduledReportRunStatus;
    deliveryMode: ScheduledReportDeliveryMode | null;
    exportPath: string | null;
    exportFileName: string | null;
    exportMimeType: string | null;
    exportSizeBytes: number | null;
    exportChecksum: string | null;
    exportExpiresAt: Date | null;
    exportDeletedAt: Date | null;
    generatedAt: Date | null;
    consecutivePauses: number;
  };
  schedule: { id: string; isActive: boolean; companyId: string | null } | null;
  report: { id: string; name: string; companyId: string } | null;
  allowedRecipients: Set<string>;
};

type Block = { status: 'CANCELLED' | 'FAILED'; reason: string; message: string };

export type DeliveryProcessResult =
  | 'SKIPPED'
  | 'LOST_LEASE'
  | ScheduledReportDeliveryStatus
  | 'THROTTLED'
  | 'PROVIDER_UNAVAILABLE';

export interface LedgerPassSummary {
  recovered: { notAttempted: number; uncertain: number };
  preparedRuns: number;
  claimedRuns: number;
  expired: number;
  sent: number;
  retryable: number;
  failed: number;
  uncertain: number;
  cancelled: number;
  paused: number;
  closedRuns: number;
}

const DELIVERY_SELECT = {
  id: true,
  companyId: true,
  runId: true,
  recipientEmail: true,
  status: true,
  attemptCount: true,
  countedAttempts: true,
  maxAttempts: true,
  expiresAt: true,
  manualResendPending: true,
  lastManualResendById: true,
  lastManualResendReason: true,
} as const;

class ExportUnavailableError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean
  ) {
    super(message);
  }
}

/**
 * Scheduled report delivery ledger worker (Phase 2).
 *
 * Every database step is its own short runAsSystem transaction (app.tenant_bypass='on' for
 * that transaction only) and every query after the first scan filters by the row's
 * companyId. No transaction is open while the report query runs, the export is stored, or
 * SMTP is called; this follows JobPortalWorkerService.
 *
 * Per delivery: claim one row (conditional update fenced on status and attemptCount, new
 * lease token, attempt row) -> revalidate schedule, report, recipient and export -> stamp
 * smtpStartedAt -> one SMTP call -> finalize fenced on (leaseToken, attemptCount). A crash
 * before the stamp is recovered as never attempted; after it, as UNCERTAIN.
 */
@Injectable()
export class ScheduledReportLedgerService {
  private readonly logger = new Logger(ScheduledReportLedgerService.name);
  /** Overridable in tests. */
  clock: () => Date = () => new Date();
  random: () => number = Math.random;

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly flags: ScheduledReportDeliveryFlagService,
    private readonly transport: TrackedEmailTransportService,
    private readonly files: FileUploadService,
    private readonly distributedJobLockService: DistributedJobLockService,
    private readonly config: ConfigService
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async processScheduledReportDeliveriesJob(): Promise<void> {
    if (!shouldRunBackgroundJob(this.logger, 'processScheduledReportDeliveries')) return;
    if (!this.flags.isGlobalSwitchOn()) return;
    try {
      await this.distributedJobLockService.runExclusive(
        'processScheduledReportDeliveries',
        () => this.runPass(),
        LEDGER_LIMITS.workerLockTtlMs
      );
    } catch (error) {
      this.logger.error(
        'Scheduled report delivery pass failed',
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  @Cron('0 30 3 * * *')
  async cleanupScheduledReportDeliveriesJob(): Promise<void> {
    if (!shouldRunBackgroundJob(this.logger, 'cleanupScheduledReportDeliveries')) return;
    try {
      await this.distributedJobLockService.runExclusive(
        'cleanupScheduledReportDeliveries',
        () => this.cleanupRetention(),
        30 * 60 * 1000
      );
    } catch (error) {
      this.logger.error(
        'Scheduled report delivery cleanup failed',
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  /** One worker pass. Safe to run concurrently on several pods: every row change is fenced. */
  async runPass(): Promise<LedgerPassSummary> {
    const workerId = `report-ledger-${randomUUID()}`;
    const deadline = Date.now() + LEDGER_LIMITS.passBudgetMs;
    const summary: LedgerPassSummary = {
      recovered: { notAttempted: 0, uncertain: 0 },
      preparedRuns: 0,
      claimedRuns: 0,
      expired: 0,
      sent: 0,
      retryable: 0,
      failed: 0,
      uncertain: 0,
      cancelled: 0,
      paused: 0,
      closedRuns: 0,
    };

    summary.recovered = await this.recoverStaleDeliveries();
    summary.preparedRuns = await this.resumePreparations(workerId, deadline);
    summary.claimedRuns = await this.claimDueRuns(workerId, deadline);
    summary.expired = await this.expireOverdueDeliveries();
    await this.sendDueDeliveries(workerId, deadline, summary);
    summary.closedRuns = await this.closeFinishedRuns();

    const active =
      summary.recovered.notAttempted +
      summary.recovered.uncertain +
      summary.preparedRuns +
      summary.claimedRuns +
      summary.expired +
      summary.sent +
      summary.retryable +
      summary.failed +
      summary.uncertain +
      summary.cancelled +
      summary.paused +
      summary.closedRuns;
    if (active > 0) {
      this.event('pass', { workerId, ...summary });
    }
    return summary;
  }

  // -------------------------------------------------------------------------
  // Run claim and preparation
  // -------------------------------------------------------------------------

  /** Claims this period's run for every due schedule of a ledger company. */
  async claimDueRuns(workerId: string, deadline = Number.POSITIVE_INFINITY): Promise<number> {
    const now = this.clock();
    const companyIds = await this.flags.listLedgerCompanyIds(now);
    if (companyIds.length === 0) return 0;

    const schedules = await this.inSystem(() =>
      this.prisma.scheduledReport.findMany({
        where: { isActive: true, report: { companyId: { in: companyIds } } },
        select: {
          id: true,
          reportId: true,
          frequency: true,
          dayOfWeek: true,
          dayOfMonth: true,
          timeOfDay: true,
          timezone: true,
          exportFormat: true,
          lastRunAt: true,
          report: { select: { companyId: true } },
        },
        take: 1000,
      })
    );

    let claimed = 0;
    for (const schedule of schedules) {
      if (Date.now() > deadline) break;
      if (!schedule.report?.companyId || !this.reports.isScheduleDueAt(schedule, now)) continue;
      try {
        const run = await this.claimRun(schedule, schedule.report.companyId, now);
        if (!run) continue;
        claimed += 1;
        await this.prepareRun(run.runId, run.companyId, run.leaseToken);
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: 'scheduled_report_ledger.claim_error',
            scheduleId: schedule.id,
            companyId: schedule.report.companyId,
            error: this.safeError(error),
          })
        );
      }
    }
    return claimed;
  }

  /**
   * The run claim. One transaction: re-read the schedule, insert the (scheduleId, periodKey)
   * row, advance lastRunAt/nextRunAt. A concurrent claim fails on the unique key and returns
   * null; nothing is sent twice because only the winner prepares deliveries.
   */
  async claimRun(
    schedule: {
      id: string;
      reportId: string;
      frequency: string;
      timezone: string;
      exportFormat: Prisma.ScheduledReportRunCreateInput['exportFormat'];
    },
    companyId: string,
    now: Date
  ): Promise<{ runId: string; companyId: string; leaseToken: string } | null> {
    const periodKey = this.reports.schedulePeriodKey(schedule, now);
    const leaseToken = randomUUID();
    try {
      return await this.inSystem(async () => {
        const fresh = await this.prisma.scheduledReport.findFirst({
          where: { id: schedule.id, isActive: true },
          select: {
            id: true,
            reportId: true,
            frequency: true,
            dayOfWeek: true,
            dayOfMonth: true,
            timeOfDay: true,
            timezone: true,
            exportFormat: true,
            lastRunAt: true,
            report: { select: { companyId: true } },
          },
        });
        if (
          !fresh ||
          fresh.report?.companyId !== companyId ||
          !this.reports.isScheduleDueAt(fresh, now)
        ) {
          return null;
        }
        const run = await this.prisma.scheduledReportRun.create({
          data: {
            companyId,
            scheduleId: fresh.id,
            reportId: fresh.reportId,
            periodKey,
            status: 'PREPARING',
            exportFormat: fresh.exportFormat,
            prepareAttempts: 1,
            prepareLeaseToken: leaseToken,
            prepareLeaseExpiresAt: new Date(now.getTime() + LEDGER_LIMITS.prepareLeaseMs),
            expiresAt: new Date(now.getTime() + LEDGER_LIMITS.retryWindowMs),
            startedAt: now,
          },
          select: { id: true },
        });
        // Advance at claim time: a crash from here on cannot make the schedule due again.
        await this.prisma.scheduledReport.update({
          where: { id: fresh.id },
          data: { lastRunAt: now, nextRunAt: this.reports.nextScheduledRunAt(fresh, now) },
        });
        this.event('run_claimed', { runId: run.id, companyId, scheduleId: fresh.id, periodKey });
        return { runId: run.id, companyId, leaseToken };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        this.event('run_claim_lost', { companyId, scheduleId: schedule.id, periodKey });
        return null;
      }
      throw error;
    }
  }

  /** Re-claims PREPARING runs whose preparation lease ended (crash, or backoff after an error). */
  async resumePreparations(workerId: string, deadline = Number.POSITIVE_INFINITY): Promise<number> {
    const now = this.clock();
    const stale = await this.inSystem(() =>
      this.prisma.scheduledReportRun.findMany({
        where: {
          status: 'PREPARING',
          OR: [{ prepareLeaseExpiresAt: null }, { prepareLeaseExpiresAt: { lt: now } }],
        },
        select: {
          id: true,
          companyId: true,
          prepareAttempts: true,
          prepareLeaseToken: true,
          expiresAt: true,
        },
        orderBy: { createdAt: 'asc' },
        take: 20,
      })
    );

    let prepared = 0;
    for (const run of stale) {
      if (Date.now() > deadline) break;
      const leaseToken = randomUUID();
      const claimed = await this.inSystem(() =>
        this.prisma.scheduledReportRun.updateMany({
          where: {
            id: run.id,
            companyId: run.companyId,
            status: 'PREPARING',
            prepareLeaseToken: run.prepareLeaseToken,
            OR: [{ prepareLeaseExpiresAt: null }, { prepareLeaseExpiresAt: { lt: now } }],
          },
          data: {
            prepareLeaseToken: leaseToken,
            prepareLeaseExpiresAt: new Date(now.getTime() + LEDGER_LIMITS.prepareLeaseMs),
            prepareAttempts: { increment: 1 },
          },
        })
      );
      if (claimed.count !== 1) continue;
      if (run.prepareAttempts >= LEDGER_LIMITS.maxPrepareAttempts || now >= run.expiresAt) {
        await this.failPreparingRun(
          run.id,
          run.companyId,
          leaseToken,
          `Preparing the report did not finish after ${run.prepareAttempts} attempt(s) or before the retry window ended. Check the report query and file storage, then wait for the next scheduled period.`
        );
        continue;
      }
      prepared += 1;
      try {
        await this.prepareRun(run.id, run.companyId, leaseToken);
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: 'scheduled_report_ledger.prepare_error',
            runId: run.id,
            companyId: run.companyId,
            error: this.safeError(error),
          })
        );
      }
    }
    return prepared;
  }

  /**
   * Generates and stores the export once, then creates one PENDING delivery per recipient.
   * Runs outside any transaction except the short fenced writes.
   */
  async prepareRun(runId: string, companyId: string, leaseToken: string): Promise<void> {
    const run = await this.inSystem(() =>
      this.prisma.scheduledReportRun.findFirst({
        where: { id: runId, companyId, status: 'PREPARING', prepareLeaseToken: leaseToken },
        include: {
          schedule: {
            select: {
              id: true,
              isActive: true,
              recipientEmails: true,
              recipientEmployeeIds: true,
              report: { select: { companyId: true } },
            },
          },
          report: {
            select: {
              id: true,
              name: true,
              module: true,
              companyId: true,
              queryConfig: true,
              columns: true,
            },
          },
        },
      })
    );
    if (!run) return;

    try {
      if (!run.schedule || !run.schedule.isActive) {
        await this.closePreparingRun(
          run.id,
          companyId,
          leaseToken,
          'CANCELLED',
          'The schedule was deleted or turned off before the run was prepared.'
        );
        return;
      }
      if (
        !run.report ||
        run.report.companyId !== companyId ||
        run.schedule.report?.companyId !== companyId
      ) {
        await this.closePreparingRun(
          run.id,
          companyId,
          leaseToken,
          'CANCELLED',
          'The report no longer exists in this company.'
        );
        return;
      }

      const recipients = await this.reports.resolveLedgerRecipients(
        run.schedule.recipientEmails,
        run.schedule.recipientEmployeeIds,
        companyId
      );
      if (recipients.length === 0) {
        await this.closePreparingRun(run.id, companyId, leaseToken, 'COMPLETED', null);
        this.event('run_no_recipients', { runId: run.id, companyId });
        return;
      }

      if (!run.exportPath) {
        const stored = await this.generateAndStoreExport(run, companyId, leaseToken);
        if ('failure' in stored) {
          await this.failPreparingRun(run.id, companyId, leaseToken, stored.failure);
          return;
        }
        if ('lost' in stored) return;
      }

      const now = this.clock();
      const opened = await this.inSystem(async () => {
        const fenced = await this.prisma.scheduledReportRun.updateMany({
          where: { id: run.id, companyId, status: 'PREPARING', prepareLeaseToken: leaseToken },
          data: {
            status: 'DELIVERING',
            recipientCount: recipients.length,
            prepareLeaseToken: null,
            prepareLeaseExpiresAt: null,
            lastError: null,
          },
        });
        if (fenced.count !== 1) return false;
        await this.prisma.scheduledReportDelivery.createMany({
          data: recipients.map(recipientEmail => ({
            companyId,
            runId: run.id,
            recipientEmail,
            status: 'PENDING' as const,
            maxAttempts: LEDGER_LIMITS.maxAttempts,
            nextAttemptAt: now,
            expiresAt: run.expiresAt,
          })),
          skipDuplicates: true,
        });
        return true;
      });
      if (opened) {
        this.event('run_prepared', { runId: run.id, companyId, recipients: recipients.length });
      }
    } catch (error) {
      await this.handlePrepareFailure(run, companyId, leaseToken, error);
    }
  }

  private async generateAndStoreExport(
    run: {
      id: string;
      exportFormat: string;
      report: {
        id: string;
        name: string;
        module: string;
        companyId: string;
        queryConfig: unknown;
        columns: unknown;
      } | null;
    },
    companyId: string,
    leaseToken: string
  ): Promise<{ ok: true } | { failure: string } | { lost: true }> {
    if (!run.report) return { failure: 'The report no longer exists.' };
    const file = await this.reports.buildScheduledExport(run.report, run.exportFormat);
    const size = file.buffer.length;
    if (size > LEDGER_LIMITS.maxExportBytes) {
      return {
        failure: `The export is ${toMb(size)}, above the ${toMb(LEDGER_LIMITS.maxExportBytes)} storage limit (SCHEDULED_REPORT_MAX_EXPORT_BYTES). Narrow the report filters or columns.`,
      };
    }
    const mode: ScheduledReportDeliveryMode =
      size > LEDGER_LIMITS.maxAttachmentBytes ? 'DOWNLOAD_LINK' : 'ATTACHMENT';
    if (mode === 'DOWNLOAD_LINK' && !this.downloadLinkBase()) {
      return {
        failure: `The export is ${toMb(size)}, above the ${toMb(LEDGER_LIMITS.maxAttachmentBytes)} attachment limit, and secure download links are unavailable because APP_BASE_URL is not configured. Configure APP_BASE_URL or reduce the report size.`,
      };
    }

    const upload = await this.files.uploadFile(
      {
        originalname: file.fileName,
        mimetype: file.mimeType,
        size,
        buffer: file.buffer,
      } as Express.Multer.File,
      {
        folder: `scheduled-report-exports/${companyId}/${run.id}`,
        isPublic: false,
        maxSize: Math.max(size + 1024, 1024 * 1024),
      }
    );
    if (!upload.success || !upload.file?.path) {
      throw new Error(
        `Storing the export failed: ${upload.error || upload.validationErrors?.join('; ') || 'unknown storage error'}`
      );
    }

    const now = this.clock();
    const recorded = await this.inSystem(() =>
      this.prisma.scheduledReportRun.updateMany({
        where: {
          id: run.id,
          companyId,
          status: 'PREPARING',
          prepareLeaseToken: leaseToken,
          exportPath: null,
        },
        data: {
          exportPath: upload.file!.path,
          exportFileName: file.fileName,
          exportMimeType: file.mimeType,
          exportSizeBytes: size,
          exportChecksum: sha256(file.buffer),
          exportExpiresAt: new Date(now.getTime() + LEDGER_LIMITS.exportRetentionMs),
          generatedAt: now,
          totalRecords: file.totalRecords,
          deliveryMode: mode,
        },
      })
    );
    if (recorded.count !== 1) {
      await this.files.deleteFile(upload.file.path);
      return { lost: true };
    }
    return { ok: true };
  }

  private async handlePrepareFailure(
    run: { id: string; prepareAttempts: number; expiresAt: Date },
    companyId: string,
    leaseToken: string,
    error: unknown
  ) {
    const message = this.safeError(error);
    const now = this.clock();
    if (run.prepareAttempts >= LEDGER_LIMITS.maxPrepareAttempts || now >= run.expiresAt) {
      await this.failPreparingRun(
        run.id,
        companyId,
        leaseToken,
        `Preparing the report failed after ${run.prepareAttempts} attempt(s): ${message}`
      );
      return;
    }
    const retryAt = new Date(now.getTime() + 2 ** run.prepareAttempts * 60_000);
    await this.inSystem(() =>
      this.prisma.scheduledReportRun.updateMany({
        where: { id: run.id, companyId, status: 'PREPARING', prepareLeaseToken: leaseToken },
        data: { prepareLeaseExpiresAt: retryAt, lastError: message },
      })
    );
    this.logger.warn(
      JSON.stringify({
        event: 'scheduled_report_ledger.prepare_retry',
        runId: run.id,
        companyId,
        attempt: run.prepareAttempts,
        retryAt: retryAt.toISOString(),
        error: message,
      })
    );
  }

  /** The run fails visibly: FAILED status, actionable lastError, audit row and error log (D5). */
  private async failPreparingRun(
    runId: string,
    companyId: string,
    leaseToken: string,
    reason: string
  ) {
    const closed = await this.closePreparingRun(runId, companyId, leaseToken, 'FAILED', reason);
    if (closed) {
      this.logger.error(
        JSON.stringify({ event: 'scheduled_report_ledger.run_failed', runId, companyId, reason })
      );
    }
  }

  private async closePreparingRun(
    runId: string,
    companyId: string,
    leaseToken: string,
    status: 'COMPLETED' | 'FAILED' | 'CANCELLED',
    reason: string | null
  ): Promise<boolean> {
    const now = this.clock();
    return this.inSystem(async () => {
      const updated = await this.prisma.scheduledReportRun.updateMany({
        where: { id: runId, companyId, status: 'PREPARING', prepareLeaseToken: leaseToken },
        data: {
          status,
          lastError: reason,
          completedAt: now,
          prepareLeaseToken: null,
          prepareLeaseExpiresAt: null,
        },
      });
      if (updated.count !== 1) return false;
      if (status !== 'COMPLETED') {
        const run = await this.prisma.scheduledReportRun.findFirst({
          where: { id: runId, companyId },
          select: { scheduleId: true, reportId: true, periodKey: true },
        });
        await this.prisma.persistAuditLog({
          companyId,
          action:
            status === 'FAILED' ? 'REPORT_SCHEDULED_RUN_FAILED' : 'REPORT_SCHEDULED_RUN_CANCELLED',
          module: 'reports',
          entityType: 'ScheduledReportRun',
          entityId: runId,
          newValue: {
            scheduleId: run?.scheduleId ?? null,
            reportId: run?.reportId ?? null,
            periodKey: run?.periodKey ?? null,
            reason,
          },
        });
      }
      return true;
    });
  }

  // -------------------------------------------------------------------------
  // Recovery and expiry
  // -------------------------------------------------------------------------

  /**
   * SENDING rows whose lease ended. The attempt row tells the two cases apart:
   * - smtpStartedAt is null: the worker stopped before the SMTP call, so the message was never
   *   sent. The row goes back to the status it was claimed from and the attempt does not count.
   * - smtpStartedAt is set: the provider may have accepted it. The row becomes UNCERTAIN and is
   *   never resent automatically.
   */
  async recoverStaleDeliveries(): Promise<{ notAttempted: number; uncertain: number }> {
    const now = this.clock();
    const stale = await this.inSystem(() =>
      this.prisma.scheduledReportDelivery.findMany({
        where: { status: 'SENDING', leaseExpiresAt: { lt: now } },
        select: {
          id: true,
          companyId: true,
          runId: true,
          recipientEmail: true,
          leaseToken: true,
          attemptCount: true,
        },
        take: 100,
      })
    );

    const counts = { notAttempted: 0, uncertain: 0 };
    for (const delivery of stale) {
      const outcome = await this.inSystem(async () => {
        const attempt = delivery.leaseToken
          ? await this.prisma.scheduledReportDeliveryAttempt.findFirst({
              where: {
                deliveryId: delivery.id,
                companyId: delivery.companyId,
                leaseToken: delivery.leaseToken,
              },
              select: { id: true, smtpStartedAt: true, claimedFromStatus: true, trigger: true },
            })
          : null;
        const neverSent = !attempt || attempt.smtpStartedAt === null;
        const fence = {
          id: delivery.id,
          companyId: delivery.companyId,
          status: 'SENDING' as const,
          leaseToken: delivery.leaseToken,
          attemptCount: delivery.attemptCount,
        };
        const released = { leaseToken: null, leaseExpiresAt: null, lockedBy: null };
        const updated = neverSent
          ? await this.prisma.scheduledReportDelivery.updateMany({
              where: fence,
              data: {
                ...released,
                status: attempt?.claimedFromStatus === 'RETRYABLE' ? 'RETRYABLE' : 'PENDING',
                nextAttemptAt: now,
                manualResendPending: attempt?.trigger === 'MANUAL_RESEND',
              },
            })
          : await this.prisma.scheduledReportDelivery.updateMany({
              where: fence,
              data: {
                ...released,
                status: 'UNCERTAIN',
                lastErrorClass: 'WORKER_LOST',
                lastErrorCode: 'LEASE_EXPIRED',
                lastSmtpResponseCode: null,
                lastError:
                  'The worker stopped after the SMTP call started. The provider may have accepted the message, so it is not resent automatically.',
              },
            });
        if (updated.count !== 1) return null;
        if (attempt) {
          await this.prisma.scheduledReportDeliveryAttempt.updateMany({
            where: { id: attempt.id, outcome: 'IN_FLIGHT' },
            data: {
              outcome: neverSent ? 'NOT_ATTEMPTED' : 'UNCERTAIN',
              finishedAt: now,
              errorClass: neverSent ? 'WORKER_LOST_BEFORE_SEND' : 'WORKER_LOST',
              errorCode: 'LEASE_EXPIRED',
            },
          });
        }
        return neverSent ? 'NOT_ATTEMPTED' : 'UNCERTAIN';
      });
      if (!outcome) continue;
      if (outcome === 'NOT_ATTEMPTED') counts.notAttempted += 1;
      else counts.uncertain += 1;
      const log = outcome === 'UNCERTAIN' ? 'warn' : 'log';
      this.logger[log](
        JSON.stringify({
          event: 'scheduled_report_delivery.recovered',
          deliveryId: delivery.id,
          runId: delivery.runId,
          companyId: delivery.companyId,
          recipient: maskEmailAddress(delivery.recipientEmail),
          outcome,
        })
      );
    }
    return counts;
  }

  /** PENDING or RETRYABLE rows past their retry window become FAILED (EXPIRED). */
  async expireOverdueDeliveries(): Promise<number> {
    const now = this.clock();
    const result = await this.inSystem(() =>
      this.prisma.scheduledReportDelivery.updateMany({
        where: { status: { in: [...AUTO_SEND_STATUSES] }, expiresAt: { lte: now } },
        data: {
          status: 'FAILED',
          lastErrorClass: 'EXPIRED',
          lastErrorCode: 'RETRY_WINDOW_ENDED',
          lastError: 'The retry window ended before the report was delivered.',
        },
      })
    );
    if (result.count > 0) {
      this.logger.warn(
        JSON.stringify({ event: 'scheduled_report_delivery.expired', count: result.count })
      );
    }
    return result.count;
  }

  // -------------------------------------------------------------------------
  // Sending
  // -------------------------------------------------------------------------

  async sendDueDeliveries(
    workerId: string,
    deadline = Number.POSITIVE_INFINITY,
    summary?: LedgerPassSummary
  ): Promise<void> {
    const now = this.clock();
    const due = await this.inSystem(() =>
      this.prisma.scheduledReportDelivery.findMany({
        where: {
          status: { in: [...AUTO_SEND_STATUSES] },
          nextAttemptAt: { lte: now },
          expiresAt: { gt: now },
          run: {
            status: 'DELIVERING',
            OR: [{ pausedUntil: null }, { pausedUntil: { lte: now } }],
          },
        },
        select: DELIVERY_SELECT,
        orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
        take: LEDGER_LIMITS.sendBatchSize,
      })
    );

    const contexts = new Map<string, RunContext>();
    const exportCache: { runId: string | null; buffer: Buffer | null } = {
      runId: null,
      buffer: null,
    };
    for (const delivery of due) {
      if (Date.now() > deadline) break;
      const result = await this.processDelivery(delivery, workerId, contexts, exportCache);
      if (summary) this.count(summary, result);
      // The provider is throttling or down for everyone; stop the pass instead of burning
      // through every other run.
      if (result === 'THROTTLED' || result === 'PROVIDER_UNAVAILABLE') break;
    }
  }

  async processDelivery(
    delivery: DueDelivery,
    workerId: string,
    contexts: Map<string, RunContext> = new Map(),
    exportCache: { runId: string | null; buffer: Buffer | null } = { runId: null, buffer: null }
  ): Promise<DeliveryProcessResult> {
    const claimedAt = this.clock();
    const leaseToken = randomUUID();
    const attemptNumber = delivery.attemptCount + 1;
    const manual = delivery.manualResendPending;

    const claimed = await this.inSystem(async () => {
      const result = await this.prisma.scheduledReportDelivery.updateMany({
        where: {
          id: delivery.id,
          companyId: delivery.companyId,
          status: delivery.status,
          attemptCount: delivery.attemptCount,
          nextAttemptAt: { lte: claimedAt },
          expiresAt: { gt: claimedAt },
        },
        data: {
          status: 'SENDING',
          leaseToken,
          leaseExpiresAt: new Date(claimedAt.getTime() + LEDGER_LIMITS.deliveryLeaseMs),
          lockedBy: workerId,
          attemptCount: attemptNumber,
          lastAttemptAt: claimedAt,
          manualResendPending: false,
        },
      });
      if (result.count !== 1) return false;
      await this.prisma.scheduledReportDeliveryAttempt.create({
        data: {
          companyId: delivery.companyId,
          deliveryId: delivery.id,
          attemptNumber,
          leaseToken,
          trigger: manual ? 'MANUAL_RESEND' : 'AUTOMATIC',
          claimedFromStatus: delivery.status,
          outcome: 'IN_FLIGHT',
          workerId,
          claimedAt,
          requestedById: manual ? delivery.lastManualResendById : null,
          requestReason: manual ? delivery.lastManualResendReason : null,
        },
      });
      return true;
    });
    if (!claimed) return 'SKIPPED';

    const fence: Fence = {
      id: delivery.id,
      companyId: delivery.companyId,
      leaseToken,
      attemptNumber,
    };
    let smtpStarted = false;
    try {
      const context = await this.loadRunContext(delivery.runId, delivery.companyId, contexts);
      const block = this.checkEligibility(context, delivery.recipientEmail);
      if (block) {
        return await this.finalizeBlocked(fence, delivery, block);
      }

      const message = await this.buildMessage(context, delivery, attemptNumber, exportCache);

      smtpStarted = await this.markSmtpStarted(fence);
      if (!smtpStarted) return 'LOST_LEASE';

      const result = await this.transport.send(message);
      return await this.finalizeSend(fence, delivery, context, result);
    } catch (error) {
      if (smtpStarted) {
        // The SMTP call ran but the result could not be written. Leave the row SENDING; lease
        // recovery turns it into UNCERTAIN, which is never resent automatically.
        this.logger.error(
          JSON.stringify({
            event: 'scheduled_report_delivery.finalize_error',
            deliveryId: delivery.id,
            companyId: delivery.companyId,
            recipient: maskEmailAddress(delivery.recipientEmail),
            error: this.safeError(error),
          })
        );
        return 'LOST_LEASE';
      }
      return this.finalizeBeforeSend(fence, delivery, error);
    }
  }

  private async loadRunContext(
    runId: string,
    companyId: string,
    contexts: Map<string, RunContext>
  ): Promise<RunContext> {
    const cached = contexts.get(runId);
    if (cached) return cached;
    const run = await this.inSystem(() =>
      this.prisma.scheduledReportRun.findFirst({
        where: { id: runId, companyId },
        select: {
          id: true,
          companyId: true,
          status: true,
          deliveryMode: true,
          exportPath: true,
          exportFileName: true,
          exportMimeType: true,
          exportSizeBytes: true,
          exportChecksum: true,
          exportExpiresAt: true,
          exportDeletedAt: true,
          generatedAt: true,
          consecutivePauses: true,
          schedule: {
            select: {
              id: true,
              isActive: true,
              recipientEmails: true,
              recipientEmployeeIds: true,
              report: { select: { companyId: true } },
            },
          },
          report: { select: { id: true, name: true, companyId: true } },
        },
      })
    );
    if (!run) throw new Error('Run not found for delivery');
    const allowed = run.schedule
      ? await this.reports.resolveLedgerRecipients(
          run.schedule.recipientEmails,
          run.schedule.recipientEmployeeIds,
          companyId
        )
      : [];
    const { schedule, report, ...runFields } = run;
    const context: RunContext = {
      run: runFields,
      schedule: schedule
        ? {
            id: schedule.id,
            isActive: schedule.isActive,
            companyId: schedule.report?.companyId ?? null,
          }
        : null,
      report,
      allowedRecipients: new Set(allowed),
    };
    contexts.set(runId, context);
    return context;
  }

  /** Revalidation right before sending: run, schedule, report, company membership, export. */
  checkEligibility(context: RunContext, recipientEmail: string): Block | null {
    const now = this.clock();
    if (context.run.status !== 'DELIVERING') {
      return {
        status: 'CANCELLED',
        reason: 'RUN_NOT_ACTIVE',
        message: 'The run is no longer delivering.',
      };
    }
    if (!context.schedule) {
      return {
        status: 'CANCELLED',
        reason: 'SCHEDULE_DELETED',
        message: 'The schedule was deleted.',
      };
    }
    if (!context.schedule.isActive) {
      return {
        status: 'CANCELLED',
        reason: 'SCHEDULE_INACTIVE',
        message: 'The schedule was turned off.',
      };
    }
    if (
      !context.report ||
      context.report.companyId !== context.run.companyId ||
      context.schedule.companyId !== context.run.companyId
    ) {
      return {
        status: 'CANCELLED',
        reason: 'REPORT_UNAVAILABLE',
        message: 'The report no longer exists in this company.',
      };
    }
    if (!context.allowedRecipients.has(recipientEmail)) {
      return {
        status: 'CANCELLED',
        reason: 'RECIPIENT_NOT_ELIGIBLE',
        message:
          'The recipient is no longer on the schedule or no longer a current member of the company.',
      };
    }
    if (
      !context.run.exportPath ||
      context.run.exportDeletedAt ||
      (context.run.exportExpiresAt && context.run.exportExpiresAt <= now)
    ) {
      return {
        status: 'FAILED',
        reason: 'EXPORT_EXPIRED',
        message: 'The stored export was removed after its retention period.',
      };
    }
    return null;
  }

  private async buildMessage(
    context: RunContext,
    delivery: DueDelivery,
    attemptNumber: number,
    exportCache: { runId: string | null; buffer: Buffer | null }
  ): Promise<TrackedEmailMessage> {
    const { run } = context;
    const reportName = context.report?.name || 'Report';
    const generatedAt = run.generatedAt ?? this.clock();
    if (run.deliveryMode === 'DOWNLOAD_LINK') {
      const base = this.downloadLinkBase();
      if (!base) {
        throw new ExportUnavailableError(
          'Secure download links are unavailable because APP_BASE_URL is not configured.',
          true
        );
      }
      const content = buildScheduledReportEmail({
        reportName,
        generatedAt,
        download: {
          url: `${base}/report-deliveries/downloads/${delivery.id}`,
          expiresAt:
            run.exportExpiresAt ??
            new Date(generatedAt.getTime() + LEDGER_LIMITS.exportRetentionMs),
          sizeBytes: run.exportSizeBytes ?? 0,
        },
      });
      return { ...content, to: delivery.recipientEmail, deliveryId: delivery.id, attemptNumber };
    }

    const buffer = await this.loadExport(run, exportCache);
    const content = buildScheduledReportEmail({ reportName, generatedAt });
    return {
      ...content,
      to: delivery.recipientEmail,
      attachments: [
        {
          filename: run.exportFileName || 'report',
          content: buffer,
          contentType: run.exportMimeType || 'application/octet-stream',
        },
      ],
      deliveryId: delivery.id,
      attemptNumber,
    };
  }

  /** The same stored artifact for every recipient, retry and manual resend; checksum verified. */
  private async loadExport(
    run: RunContext['run'],
    cache: { runId: string | null; buffer: Buffer | null }
  ): Promise<Buffer> {
    if (cache.runId === run.id && cache.buffer) return cache.buffer;
    if (!run.exportPath) throw new ExportUnavailableError('The run has no stored export.', true);
    let buffer: Buffer;
    try {
      buffer = await this.files.downloadFile(run.exportPath);
    } catch (error) {
      throw new ExportUnavailableError(
        `Reading the stored export failed: ${this.safeError(error)}`,
        false
      );
    }
    if (run.exportChecksum && sha256(buffer) !== run.exportChecksum) {
      throw new ExportUnavailableError('The stored export does not match its checksum.', true);
    }
    cache.runId = run.id;
    cache.buffer = buffer;
    return buffer;
  }

  /** The point after which a crash means UNCERTAIN. Also renews the lease for the SMTP call. */
  private async markSmtpStarted(fence: Fence): Promise<boolean> {
    const now = this.clock();
    return this.inSystem(async () => {
      const renewed = await this.prisma.scheduledReportDelivery.updateMany({
        where: {
          id: fence.id,
          companyId: fence.companyId,
          status: 'SENDING',
          leaseToken: fence.leaseToken,
          attemptCount: fence.attemptNumber,
        },
        data: { leaseExpiresAt: new Date(now.getTime() + LEDGER_LIMITS.deliveryLeaseMs) },
      });
      if (renewed.count !== 1) return false;
      await this.prisma.scheduledReportDeliveryAttempt.updateMany({
        where: {
          deliveryId: fence.id,
          companyId: fence.companyId,
          leaseToken: fence.leaseToken,
          outcome: 'IN_FLIGHT',
        },
        data: { smtpStartedAt: now },
      });
      return true;
    });
  }

  private async finalizeSend(
    fence: Fence,
    delivery: DueDelivery,
    context: RunContext,
    result: TrackedSendResult
  ): Promise<DeliveryProcessResult> {
    const now = this.clock();
    const decision = decideAfterSend(
      result,
      {
        countedAttempts: delivery.countedAttempts,
        maxAttempts: delivery.maxAttempts,
        expiresAt: delivery.expiresAt,
        consecutivePauses: context.run.consecutivePauses,
      },
      now,
      this.random
    );

    const written = await this.withRetries(() =>
      this.inSystem(async () => {
        const updated = await this.prisma.scheduledReportDelivery.updateMany({
          where: {
            id: fence.id,
            companyId: fence.companyId,
            status: 'SENDING',
            leaseToken: fence.leaseToken,
            attemptCount: fence.attemptNumber,
          },
          data: {
            status: decision.status,
            countedAttempts: decision.countedAttempts,
            leaseToken: null,
            leaseExpiresAt: null,
            lockedBy: null,
            ...(decision.nextAttemptAt ? { nextAttemptAt: decision.nextAttemptAt } : {}),
            ...(decision.sentAt
              ? { sentAt: decision.sentAt, providerMessageId: decision.providerMessageId }
              : {}),
            lastErrorClass: decision.errorClass,
            lastErrorCode: decision.errorCode,
            lastSmtpResponseCode: decision.smtpResponseCode,
            lastError: decision.errorMessage,
          },
        });
        if (updated.count !== 1) return false;
        await this.prisma.scheduledReportDeliveryAttempt.updateMany({
          where: {
            deliveryId: fence.id,
            companyId: fence.companyId,
            leaseToken: fence.leaseToken,
            outcome: 'IN_FLIGHT',
          },
          data: {
            outcome: decision.attemptOutcome,
            finishedAt: now,
            providerMessageId:
              result.outcome === 'ACCEPTED' ? (result.providerMessageId ?? null) : null,
            messageIdHeader: result.messageIdHeader ?? null,
            providerResponse:
              result.outcome === 'ACCEPTED' ? (result.providerResponse ?? null) : null,
            errorClass: decision.errorClass,
            errorCode: decision.errorCode,
            smtpResponseCode: decision.smtpResponseCode,
            errorMessage: decision.errorMessage,
            retryAfterMs: decision.retryAfterMs,
          },
        });
        if (decision.pauseRun) {
          await this.prisma.scheduledReportRun.updateMany({
            where: { id: delivery.runId, companyId: fence.companyId, status: 'DELIVERING' },
            data: {
              pausedUntil: decision.pauseRun.until,
              pauseReason: decision.pauseRun.reason,
              consecutivePauses: { increment: 1 },
            },
          });
        } else if (decision.status === 'SENT' && context.run.consecutivePauses > 0) {
          await this.prisma.scheduledReportRun.updateMany({
            where: { id: delivery.runId, companyId: fence.companyId },
            data: { pausedUntil: null, pauseReason: null, consecutivePauses: 0 },
          });
          context.run.consecutivePauses = 0;
        }
        return true;
      })
    );

    if (!written) {
      // Another worker recovered this row after our lease ended. If it marked the row
      // UNCERTAIN and we know the provider accepted it, record the acceptance.
      if (result.outcome === 'ACCEPTED') {
        await this.reconcileAccepted(fence, delivery, result, now);
      }
      this.logger.warn(
        JSON.stringify({
          event: 'scheduled_report_delivery.lost_lease',
          deliveryId: fence.id,
          companyId: fence.companyId,
          recipient: maskEmailAddress(delivery.recipientEmail),
          smtpOutcome: result.outcome,
        })
      );
      return 'LOST_LEASE';
    }

    if (decision.pauseRun) context.run.consecutivePauses += 1;
    this.transitionLog(
      delivery,
      fence.attemptNumber,
      decision.status,
      decision.errorClass,
      decision.pauseRun
    );
    if (result.outcome === 'THROTTLED' || result.outcome === 'PROVIDER_UNAVAILABLE') {
      return result.outcome;
    }
    return decision.status;
  }

  private async reconcileAccepted(
    fence: Fence,
    delivery: DueDelivery,
    result: Extract<TrackedSendResult, { outcome: 'ACCEPTED' }>,
    now: Date
  ) {
    try {
      await this.inSystem(() =>
        this.prisma.scheduledReportDelivery.updateMany({
          where: {
            id: fence.id,
            companyId: fence.companyId,
            status: 'UNCERTAIN',
            attemptCount: fence.attemptNumber,
          },
          data: {
            status: 'SENT',
            sentAt: now,
            providerMessageId: result.providerMessageId ?? result.messageIdHeader ?? null,
            lastErrorClass: null,
            lastErrorCode: null,
            lastError: null,
          },
        })
      );
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'scheduled_report_delivery.reconcile_error',
          deliveryId: delivery.id,
          error: this.safeError(error),
        })
      );
    }
  }

  private async finalizeBlocked(
    fence: Fence,
    delivery: DueDelivery,
    block: Block
  ): Promise<DeliveryProcessResult> {
    const now = this.clock();
    const written = await this.inSystem(async () => {
      const updated = await this.prisma.scheduledReportDelivery.updateMany({
        where: {
          id: fence.id,
          companyId: fence.companyId,
          status: 'SENDING',
          leaseToken: fence.leaseToken,
          attemptCount: fence.attemptNumber,
        },
        data: {
          status: block.status,
          leaseToken: null,
          leaseExpiresAt: null,
          lockedBy: null,
          lastErrorClass: block.reason,
          lastErrorCode: block.reason,
          lastError: block.message,
          ...(block.status === 'CANCELLED' ? { cancelReason: block.reason } : {}),
        },
      });
      if (updated.count !== 1) return false;
      await this.prisma.scheduledReportDeliveryAttempt.updateMany({
        where: {
          deliveryId: fence.id,
          companyId: fence.companyId,
          leaseToken: fence.leaseToken,
          outcome: 'IN_FLIGHT',
        },
        data: {
          outcome: block.status === 'CANCELLED' ? 'CANCELLED' : 'FAILED',
          finishedAt: now,
          errorClass: block.reason,
          errorMessage: block.message,
        },
      });
      return true;
    });
    if (!written) return 'LOST_LEASE';
    this.transitionLog(delivery, fence.attemptNumber, block.status, block.reason);
    return block.status;
  }

  /**
   * Nothing reached SMTP (export read failed, database error before the stamp). Permanent
   * export problems fail the row; anything else is retried and counts as an attempt, so a
   * persistent local fault ends at the attempt limit instead of looping for 24 hours.
   */
  private async finalizeBeforeSend(
    fence: Fence,
    delivery: DueDelivery,
    error: unknown
  ): Promise<DeliveryProcessResult> {
    const now = this.clock();
    const permanent = error instanceof ExportUnavailableError && error.permanent;
    const message = this.safeError(error);
    const counted = delivery.countedAttempts + 1;
    const giveUp = permanent || counted >= delivery.maxAttempts;
    const nextAttemptAt = new Date(now.getTime() + 2 ** Math.min(counted, 6) * 60_000);
    const status: ScheduledReportDeliveryStatus =
      giveUp || nextAttemptAt >= delivery.expiresAt ? 'FAILED' : 'RETRYABLE';
    const errorClass = permanent ? 'EXPORT_UNAVAILABLE' : giveUp ? 'MAX_ATTEMPTS' : 'LOCAL_ERROR';
    try {
      const written = await this.inSystem(async () => {
        const updated = await this.prisma.scheduledReportDelivery.updateMany({
          where: {
            id: fence.id,
            companyId: fence.companyId,
            status: 'SENDING',
            leaseToken: fence.leaseToken,
            attemptCount: fence.attemptNumber,
          },
          data: {
            status,
            countedAttempts: counted,
            leaseToken: null,
            leaseExpiresAt: null,
            lockedBy: null,
            nextAttemptAt,
            lastErrorClass: errorClass,
            lastErrorCode: 'LOCAL',
            lastSmtpResponseCode: null,
            lastError: message,
          },
        });
        if (updated.count !== 1) return false;
        await this.prisma.scheduledReportDeliveryAttempt.updateMany({
          where: {
            deliveryId: fence.id,
            companyId: fence.companyId,
            leaseToken: fence.leaseToken,
            outcome: 'IN_FLIGHT',
          },
          data: {
            outcome: status === 'FAILED' ? 'FAILED' : 'RETRYABLE',
            finishedAt: now,
            errorClass,
            errorCode: 'LOCAL',
            errorMessage: message,
          },
        });
        return true;
      });
      if (!written) return 'LOST_LEASE';
    } catch (writeError) {
      // Lease recovery will see smtpStartedAt null and return the row as never attempted.
      this.logger.error(
        JSON.stringify({
          event: 'scheduled_report_delivery.release_error',
          deliveryId: fence.id,
          error: this.safeError(writeError),
        })
      );
      return 'LOST_LEASE';
    }
    this.transitionLog(delivery, fence.attemptNumber, status, errorClass);
    return status;
  }

  // -------------------------------------------------------------------------
  // Run close
  // -------------------------------------------------------------------------

  /** DELIVERING runs with no open delivery get their final status and an audit summary. */
  async closeFinishedRuns(): Promise<number> {
    const candidates = await this.inSystem(() =>
      this.prisma.scheduledReportRun.findMany({
        where: {
          status: 'DELIVERING',
          deliveries: { none: { status: { in: [...OPEN_DELIVERY_STATUSES] } } },
        },
        select: {
          id: true,
          companyId: true,
          scheduleId: true,
          reportId: true,
          periodKey: true,
          recipientCount: true,
        },
        take: 50,
      })
    );

    let closed = 0;
    for (const run of candidates) {
      const result = await this.inSystem(async () => {
        const rows = await this.prisma.scheduledReportDelivery.findMany({
          where: { runId: run.id, companyId: run.companyId },
          select: { recipientEmail: true, status: true },
        });
        if (rows.some(row => (OPEN_DELIVERY_STATUSES as readonly string[]).includes(row.status)))
          return null;
        const by = (status: ScheduledReportDeliveryStatus) =>
          rows.filter(row => row.status === status).map(row => row.recipientEmail);
        const counts = {
          sent: by('SENT').length,
          failed: by('FAILED').length,
          uncertain: by('UNCERTAIN').length,
          cancelled: by('CANCELLED').length,
        };
        const status = runStatusForCounts(counts);
        const now = this.clock();
        const updated = await this.prisma.scheduledReportRun.updateMany({
          where: {
            id: run.id,
            companyId: run.companyId,
            status: 'DELIVERING',
            deliveries: { none: { status: { in: [...OPEN_DELIVERY_STATUSES] } } },
          },
          data: {
            status,
            sentCount: counts.sent,
            failedCount: counts.failed,
            uncertainCount: counts.uncertain,
            cancelledCount: counts.cancelled,
            completedAt: now,
            pausedUntil: null,
            pauseReason: null,
          },
        });
        if (updated.count !== 1) return null;
        // Full addresses belong in the audit log (Phase 1 decision); logs get counts only.
        await this.prisma.persistAuditLog({
          companyId: run.companyId,
          action: 'REPORT_SCHEDULED_RUN_COMPLETED',
          module: 'reports',
          entityType: 'ScheduledReportRun',
          entityId: run.id,
          newValue: {
            scheduleId: run.scheduleId,
            reportId: run.reportId,
            periodKey: run.periodKey,
            status,
            recipientCount: rows.length,
            ...counts,
            failedRecipients: by('FAILED'),
            uncertainRecipients: by('UNCERTAIN'),
            cancelledRecipients: by('CANCELLED'),
          },
        });
        return { status, counts };
      });
      if (!result) continue;
      closed += 1;
      const level = result.status === 'COMPLETED' || result.status === 'CANCELLED' ? 'log' : 'warn';
      this.logger[level](
        JSON.stringify({
          event: 'scheduled_report_ledger.run_closed',
          runId: run.id,
          companyId: run.companyId,
          scheduleId: run.scheduleId,
          status: result.status,
          ...result.counts,
        })
      );
    }
    return closed;
  }

  // -------------------------------------------------------------------------
  // Retention (D4)
  // -------------------------------------------------------------------------

  /**
   * Deletes stored exports after 7 days and run/delivery/attempt rows after 180 days.
   * Audit log rows are append-only and are not touched; they follow the platform audit
   * retention policy.
   */
  async cleanupRetention(): Promise<{
    exportsDeleted: number;
    exportErrors: number;
    runsDeleted: number;
  }> {
    const now = this.clock();
    const expiredExports = await this.inSystem(() =>
      this.prisma.scheduledReportRun.findMany({
        where: {
          exportPath: { not: null },
          exportDeletedAt: null,
          exportExpiresAt: { lte: now },
          deliveries: { none: { status: 'SENDING' } },
        },
        select: { id: true, companyId: true, exportPath: true },
        take: LEDGER_LIMITS.cleanupBatchSize,
      })
    );

    let exportsDeleted = 0;
    let exportErrors = 0;
    for (const run of expiredExports) {
      const removed = await this.files.deleteFile(run.exportPath as string);
      if (!removed.success && removed.error !== 'File not found') {
        exportErrors += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'scheduled_report_ledger.export_delete_failed',
            runId: run.id,
            companyId: run.companyId,
            error: removed.error ?? 'unknown',
          })
        );
        continue;
      }
      const marked = await this.inSystem(() =>
        this.prisma.scheduledReportRun.updateMany({
          where: { id: run.id, companyId: run.companyId, exportDeletedAt: null },
          data: { exportDeletedAt: now },
        })
      );
      exportsDeleted += marked.count;
    }

    const cutoff = new Date(now.getTime() - LEDGER_LIMITS.deliveryRetentionMs);
    const oldRuns = await this.inSystem(() =>
      this.prisma.scheduledReportRun.findMany({
        where: {
          createdAt: { lt: cutoff },
          status: { in: [...TERMINAL_RUN_STATUSES] },
          OR: [{ exportPath: null }, { exportDeletedAt: { not: null } }],
        },
        select: { id: true, companyId: true },
        take: LEDGER_LIMITS.cleanupBatchSize,
      })
    );

    let runsDeleted = 0;
    const byCompany = new Map<string, string[]>();
    for (const run of oldRuns) {
      byCompany.set(run.companyId, [...(byCompany.get(run.companyId) ?? []), run.id]);
    }
    for (const [companyId, ids] of byCompany) {
      const deleted = await this.inSystem(async () => {
        const result = await this.prisma.scheduledReportRun.deleteMany({
          where: { id: { in: ids }, companyId, status: { in: [...TERMINAL_RUN_STATUSES] } },
        });
        if (result.count > 0) {
          await this.prisma.persistAuditLog({
            companyId,
            action: 'REPORT_DELIVERY_RETENTION_PURGED',
            module: 'reports',
            entityType: 'ScheduledReportRun',
            newValue: { runsDeleted: result.count, olderThan: cutoff.toISOString() },
          });
        }
        return result.count;
      });
      runsDeleted += deleted;
    }

    if (exportsDeleted + exportErrors + runsDeleted > 0) {
      this.event('retention', { exportsDeleted, exportErrors, runsDeleted });
    }
    return { exportsDeleted, exportErrors, runsDeleted };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** API base for authenticated download links, e.g. https://api.example.com/api/v1. */
  downloadLinkBase(): string | null {
    const base = String(this.config.get<string>('app.baseUrl') || '')
      .trim()
      .replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) return null;
    const prefix = String(this.config.get<string>('app.prefix') || 'api/v1')
      .trim()
      .replace(/^\/+|\/+$/g, '');
    return prefix ? `${base}/${prefix}` : base;
  }

  private inSystem<T>(work: () => Promise<T>): Promise<T> {
    return this.prisma.runAsSystem(work);
  }

  private async withRetries<T>(work: () => Promise<T>, attempts = 3): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await work();
      } catch (error) {
        lastError = error;
        if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 200 * attempt));
      }
    }
    throw lastError;
  }

  private count(summary: LedgerPassSummary, result: DeliveryProcessResult) {
    if (result === 'SENT') summary.sent += 1;
    else if (result === 'RETRYABLE') summary.retryable += 1;
    else if (result === 'FAILED') summary.failed += 1;
    else if (result === 'UNCERTAIN') summary.uncertain += 1;
    else if (result === 'CANCELLED') summary.cancelled += 1;
    else if (result === 'THROTTLED' || result === 'PROVIDER_UNAVAILABLE') summary.paused += 1;
  }

  private transitionLog(
    delivery: DueDelivery,
    attempt: number,
    status: ScheduledReportDeliveryStatus,
    errorClass: string | null,
    pause?: { until: Date; reason: string }
  ) {
    const payload = {
      event: 'scheduled_report_delivery.transition',
      deliveryId: delivery.id,
      runId: delivery.runId,
      companyId: delivery.companyId,
      recipient: maskEmailAddress(delivery.recipientEmail),
      attempt,
      from: 'SENDING',
      to: status,
      errorClass,
      ...(pause ? { runPausedUntil: pause.until.toISOString(), pauseReason: pause.reason } : {}),
    };
    if (status === 'SENT' || status === 'CANCELLED') this.logger.log(JSON.stringify(payload));
    else this.logger.warn(JSON.stringify(payload));
  }

  private event(name: string, fields: Record<string, unknown>) {
    this.logger.log(JSON.stringify({ event: `scheduled_report_ledger.${name}`, ...fields }));
  }

  private safeError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    return maskEmailAddresses(message).slice(0, 500);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') ||
    (typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002')
  );
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function toMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
