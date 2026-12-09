import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ScheduledReportDeliveryStatus, ScheduledReportRunStatus } from '@prisma/client';
import { AuthorizationService } from '../../../common/authorization/authorization.service';
import { AuthenticatedUser } from '../../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { resolveTenantScopeCompanyId } from '../../../common/utils/tenant-scope.util';
import { FileUploadService } from '../../file-upload/file-upload.service';
import { maskEmailAddress } from '../../email/smtp-error-classifier';
import { ReportsService } from '../reports.service';
import {
  ListScheduledReportDeliveriesQueryDto,
  ListScheduledReportRunsQueryDto,
  ResendScheduledReportDeliveryDto,
  UpdateScheduledDeliverySettingsDto,
} from '../dto/scheduled-delivery.dto';
import { LEDGER_LIMITS } from './scheduled-delivery.config';
import { MANUAL_RESEND_STATUSES } from './scheduled-delivery-state';
import { ScheduledReportDeliveryFlagService } from './scheduled-report-delivery-flag.service';

export const SCHEDULED_DELIVERY_PERMISSIONS = {
  read: 'reports.scheduled_delivery.read',
  resend: 'reports.scheduled_delivery.resend',
  manage: 'reports.scheduled_delivery.manage',
} as const;

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
  requestPath?: string;
  requestMethod?: string;
}

type Scope = { companyId: string; platform: boolean };

const RUN_SUMMARY_SELECT = {
  id: true,
  companyId: true,
  scheduleId: true,
  reportId: true,
  periodKey: true,
  status: true,
  exportFormat: true,
  deliveryMode: true,
  exportFileName: true,
  exportSizeBytes: true,
  exportExpiresAt: true,
  exportDeletedAt: true,
  generatedAt: true,
  totalRecords: true,
  recipientCount: true,
  sentCount: true,
  failedCount: true,
  uncertainCount: true,
  cancelledCount: true,
  pausedUntil: true,
  pauseReason: true,
  lastError: true,
  startedAt: true,
  completedAt: true,
  report: { select: { id: true, name: true } },
} as const;

const DELIVERY_SELECT = {
  id: true,
  companyId: true,
  runId: true,
  recipientEmail: true,
  status: true,
  attemptCount: true,
  countedAttempts: true,
  maxAttempts: true,
  nextAttemptAt: true,
  expiresAt: true,
  lastAttemptAt: true,
  sentAt: true,
  providerMessageId: true,
  lastErrorClass: true,
  lastErrorCode: true,
  lastSmtpResponseCode: true,
  lastError: true,
  cancelReason: true,
  manualResendPending: true,
  manualResendCount: true,
  lastManualResendAt: true,
  lastManualResendById: true,
  lastManualResendReason: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Admin and recipient access to the delivery ledger.
 *
 * Every request already runs inside the request RLS transaction, so these methods only read
 * and write rows; they never call SMTP or storage downloads. A manual resend only moves the
 * row back to PENDING; the ledger worker sends it on its next pass (within a minute).
 *
 * Scope: tenant users are bound to their company (record outside it -> 404; a different
 * companyId parameter -> 403). A platform administrator (isSuperAdmin, tenant-unbound) must
 * pass companyId explicitly, and every such access is written to the audit log.
 */
@Injectable()
export class ScheduledReportDeliveriesService {
  private readonly logger = new Logger(ScheduledReportDeliveriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly reports: ReportsService,
    private readonly flags: ScheduledReportDeliveryFlagService,
    private readonly files: FileUploadService
  ) {}

  // ---- Reads ---------------------------------------------------------------

  async listRuns(
    user: AuthenticatedUser,
    query: ListScheduledReportRunsQueryDto,
    meta: RequestMeta = {}
  ) {
    const scope = await this.resolveScope(
      user,
      SCHEDULED_DELIVERY_PERMISSIONS.read,
      query.companyId
    );
    await this.auditPlatformAccess(user, scope, 'LIST_RUNS', meta);
    const { skip, take, page } = this.page(query.page, query.limit);
    const where: Prisma.ScheduledReportRunWhereInput = {
      companyId: scope.companyId,
      ...(query.scheduleId ? { scheduleId: query.scheduleId } : {}),
      ...(query.status ? { status: query.status as ScheduledReportRunStatus } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.scheduledReportRun.findMany({
        where,
        select: RUN_SUMMARY_SELECT,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.scheduledReportRun.count({ where }),
    ]);
    return { data, meta: { total, page, limit: take, totalPages: Math.ceil(total / take) } };
  }

  async getRun(user: AuthenticatedUser, runId: string, companyId?: string, meta: RequestMeta = {}) {
    const scope = await this.resolveScope(user, SCHEDULED_DELIVERY_PERMISSIONS.read, companyId);
    const run = await this.prisma.scheduledReportRun.findFirst({
      where: { id: runId, companyId: scope.companyId },
      select: {
        ...RUN_SUMMARY_SELECT,
        deliveries: { select: DELIVERY_SELECT, orderBy: { recipientEmail: 'asc' } },
      },
    });
    if (!run) throw new NotFoundException('Report run not found');
    await this.auditPlatformAccess(user, scope, 'GET_RUN', meta, runId);
    return run;
  }

  async listDeliveries(
    user: AuthenticatedUser,
    query: ListScheduledReportDeliveriesQueryDto,
    meta: RequestMeta = {}
  ) {
    const scope = await this.resolveScope(
      user,
      SCHEDULED_DELIVERY_PERMISSIONS.read,
      query.companyId
    );
    await this.auditPlatformAccess(user, scope, 'LIST_DELIVERIES', meta);
    const { skip, take, page } = this.page(query.page, query.limit);
    const where: Prisma.ScheduledReportDeliveryWhereInput = {
      companyId: scope.companyId,
      ...(query.runId ? { runId: query.runId } : {}),
      ...(query.status ? { status: query.status as ScheduledReportDeliveryStatus } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.scheduledReportDelivery.findMany({
        where,
        select: DELIVERY_SELECT,
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.scheduledReportDelivery.count({ where }),
    ]);
    return { data, meta: { total, page, limit: take, totalPages: Math.ceil(total / take) } };
  }

  async listAttempts(
    user: AuthenticatedUser,
    deliveryId: string,
    companyId?: string,
    meta: RequestMeta = {}
  ) {
    const scope = await this.resolveScope(user, SCHEDULED_DELIVERY_PERMISSIONS.read, companyId);
    const delivery = await this.prisma.scheduledReportDelivery.findFirst({
      where: { id: deliveryId, companyId: scope.companyId },
      select: { id: true },
    });
    if (!delivery) throw new NotFoundException('Delivery not found');
    await this.auditPlatformAccess(user, scope, 'LIST_ATTEMPTS', meta, deliveryId);
    return this.prisma.scheduledReportDeliveryAttempt.findMany({
      where: { deliveryId, companyId: scope.companyId },
      orderBy: { attemptNumber: 'asc' },
      select: {
        id: true,
        attemptNumber: true,
        trigger: true,
        claimedFromStatus: true,
        outcome: true,
        claimedAt: true,
        smtpStartedAt: true,
        finishedAt: true,
        providerMessageId: true,
        messageIdHeader: true,
        providerResponse: true,
        errorClass: true,
        errorCode: true,
        smtpResponseCode: true,
        errorMessage: true,
        retryAfterMs: true,
        requestedById: true,
        requestReason: true,
      },
    });
  }

  /** Monitoring view: counts by status, the oldest due row and paused runs. */
  async getSummary(user: AuthenticatedUser, companyId?: string, meta: RequestMeta = {}) {
    const scope = await this.resolveScope(user, SCHEDULED_DELIVERY_PERMISSIONS.read, companyId);
    await this.auditPlatformAccess(user, scope, 'SUMMARY', meta);
    const now = new Date();
    const [deliveryGroups, runGroups, oldestDue, pausedRuns] = await Promise.all([
      this.prisma.scheduledReportDelivery.groupBy({
        by: ['status'],
        where: { companyId: scope.companyId },
        _count: { _all: true },
      }),
      this.prisma.scheduledReportRun.groupBy({
        by: ['status'],
        where: { companyId: scope.companyId },
        _count: { _all: true },
      }),
      this.prisma.scheduledReportDelivery.findFirst({
        where: {
          companyId: scope.companyId,
          status: { in: ['PENDING', 'RETRYABLE'] },
          nextAttemptAt: { lte: now },
        },
        orderBy: { nextAttemptAt: 'asc' },
        select: { nextAttemptAt: true },
      }),
      this.prisma.scheduledReportRun.count({
        where: { companyId: scope.companyId, status: 'DELIVERING', pausedUntil: { gt: now } },
      }),
    ]);
    const flag = await this.flags.getCompanyFlag(scope.companyId);
    return {
      companyId: scope.companyId,
      ledger: {
        globalSwitchOn: this.flags.isGlobalSwitchOn(),
        companyEnabled: flag.enabled,
        changedAt: flag.changedAt,
        activePipeline: this.flags.pipelineFor(flag, now),
      },
      deliveries: Object.fromEntries(
        deliveryGroups.map(group => [group.status, group._count._all])
      ),
      runs: Object.fromEntries(runGroups.map(group => [group.status, group._count._all])),
      oldestDueSeconds: oldestDue
        ? Math.max(0, Math.round((now.getTime() - oldestDue.nextAttemptAt.getTime()) / 1000))
        : 0,
      pausedRuns,
    };
  }

  // ---- Manual resend (D2) -------------------------------------------------

  async resend(
    user: AuthenticatedUser,
    deliveryId: string,
    dto: ResendScheduledReportDeliveryDto,
    meta: RequestMeta = {}
  ) {
    const scope = await this.resolveScope(
      user,
      SCHEDULED_DELIVERY_PERMISSIONS.resend,
      dto.companyId
    );
    const reason = String(dto.reason || '').trim();
    if (reason.length < 10) {
      throw new BadRequestException(
        'A reason of at least 10 characters is required to resend a report.'
      );
    }

    const delivery = await this.prisma.scheduledReportDelivery.findFirst({
      where: { id: deliveryId, companyId: scope.companyId },
      select: {
        id: true,
        companyId: true,
        runId: true,
        recipientEmail: true,
        status: true,
        attemptCount: true,
        run: {
          select: {
            id: true,
            status: true,
            exportPath: true,
            exportDeletedAt: true,
            exportExpiresAt: true,
            schedule: {
              select: {
                id: true,
                isActive: true,
                recipientEmails: true,
                recipientEmployeeIds: true,
                report: { select: { companyId: true } },
              },
            },
          },
        },
      },
    });
    if (!delivery) throw new NotFoundException('Delivery not found');

    if (!(MANUAL_RESEND_STATUSES as readonly string[]).includes(delivery.status)) {
      throw new ConflictException(
        `Only FAILED or UNCERTAIN deliveries can be resent. This delivery is ${delivery.status}.`
      );
    }
    const now = new Date();
    const run = delivery.run;
    if (
      !run.exportPath ||
      run.exportDeletedAt ||
      (run.exportExpiresAt && run.exportExpiresAt <= now)
    ) {
      throw new BadRequestException(
        'The stored export for this run was deleted after its 7-day retention. The next scheduled run will send a new report.'
      );
    }
    if (
      !run.schedule ||
      !run.schedule.isActive ||
      run.schedule.report?.companyId !== scope.companyId
    ) {
      throw new BadRequestException(
        'The schedule is turned off or deleted. Turn it on before resending.'
      );
    }
    if (run.status === 'CANCELLED' || run.status === 'PREPARING' || run.status === 'COMPLETED') {
      throw new ConflictException(`A delivery in a ${run.status} run cannot be resent.`);
    }
    const eligible = await this.reports.resolveLedgerRecipients(
      run.schedule.recipientEmails,
      run.schedule.recipientEmployeeIds,
      scope.companyId
    );
    if (!eligible.includes(delivery.recipientEmail)) {
      throw new BadRequestException(
        'The recipient is no longer on the schedule or is no longer a current member of the company.'
      );
    }

    // Same request transaction: state change and audit row commit together.
    const updated = await this.prisma.scheduledReportDelivery.updateMany({
      where: {
        id: delivery.id,
        companyId: scope.companyId,
        status: delivery.status,
        attemptCount: delivery.attemptCount,
      },
      data: {
        status: 'PENDING',
        manualResendPending: true,
        manualResendCount: { increment: 1 },
        lastManualResendAt: now,
        lastManualResendById: user.id,
        lastManualResendReason: reason,
        countedAttempts: 0,
        nextAttemptAt: now,
        expiresAt: new Date(now.getTime() + LEDGER_LIMITS.retryWindowMs),
        cancelReason: null,
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'The delivery changed while you were resending it. Reload and try again.'
      );
    }
    if (run.status !== 'DELIVERING') {
      await this.prisma.scheduledReportRun.updateMany({
        where: { id: run.id, companyId: scope.companyId, status: run.status },
        data: { status: 'DELIVERING', completedAt: null },
      });
    }
    await this.prisma.persistAuditLog({
      companyId: scope.companyId,
      userId: user.id,
      action: 'REPORT_DELIVERY_MANUAL_RESEND',
      module: 'reports',
      entityType: 'ScheduledReportDelivery',
      entityId: delivery.id,
      oldValue: { status: delivery.status, attemptCount: delivery.attemptCount },
      newValue: {
        runId: delivery.runId,
        recipient: delivery.recipientEmail,
        previousStatus: delivery.status,
        reason,
        requestedAt: now.toISOString(),
        platformAdministrator: scope.platform,
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestPath: meta.requestPath,
      requestMethod: meta.requestMethod,
    });
    this.logger.log(
      JSON.stringify({
        event: 'scheduled_report_delivery.manual_resend',
        deliveryId: delivery.id,
        runId: delivery.runId,
        companyId: scope.companyId,
        recipient: maskEmailAddress(delivery.recipientEmail),
        previousStatus: delivery.status,
        userId: user.id,
        platform: scope.platform,
      })
    );
    return {
      id: delivery.id,
      status: 'PENDING' as const,
      previousStatus: delivery.status,
      queuedAt: now,
      message: 'Queued. The delivery worker sends it on its next pass, usually within a minute.',
    };
  }

  // ---- Feature flag (D6) ---------------------------------------------------

  async getSettings(user: AuthenticatedUser, companyId?: string) {
    const scope = await this.resolveScope(user, SCHEDULED_DELIVERY_PERMISSIONS.read, companyId);
    const flag = await this.flags.getCompanyFlag(scope.companyId);
    return {
      companyId: scope.companyId,
      enabled: flag.enabled,
      changedAt: flag.changedAt,
      globalSwitchOn: this.flags.isGlobalSwitchOn(),
      activePipeline: this.flags.pipelineFor(flag, new Date()),
      settleMinutes: LEDGER_LIMITS.flagSettleMs / 60_000,
    };
  }

  async updateSettings(
    user: AuthenticatedUser,
    dto: UpdateScheduledDeliverySettingsDto,
    meta: RequestMeta = {}
  ) {
    const scope = await this.resolveScope(
      user,
      SCHEDULED_DELIVERY_PERMISSIONS.manage,
      dto.companyId
    );
    const previous = await this.flags.getCompanyFlag(scope.companyId);
    if (previous.enabled === dto.enabled) {
      return this.getSettings(user, dto.companyId);
    }
    await this.flags.setCompanyFlag(scope.companyId, dto.enabled, user.id);
    await this.prisma.persistAuditLog({
      companyId: scope.companyId,
      userId: user.id,
      action: 'REPORT_DELIVERY_LEDGER_TOGGLED',
      module: 'reports',
      entityType: 'Company',
      entityId: scope.companyId,
      oldValue: { enabled: previous.enabled },
      newValue: { enabled: dto.enabled, platformAdministrator: scope.platform },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestPath: meta.requestPath,
      requestMethod: meta.requestMethod,
    });
    return this.getSettings(user, dto.companyId);
  }

  // ---- Recipient download of an oversized export (D5) -----------------------

  /**
   * The link in the email points here. Requires a signed-in user who is the delivery's
   * recipient in the delivery's company, an active schedule, a current membership and an
   * unexpired export. Returns a storage URL valid for 60 seconds (bound to the user for local
   * storage); the email itself never contains a storage URL.
   */
  async createRecipientDownload(
    user: AuthenticatedUser,
    deliveryId: string,
    meta: RequestMeta = {}
  ) {
    const companyId = resolveTenantScopeCompanyId(user);
    if (!companyId || !user?.id) throw new NotFoundException('Download not found');

    const delivery = await this.prisma.scheduledReportDelivery.findFirst({
      where: { id: deliveryId, companyId },
      select: {
        id: true,
        recipientEmail: true,
        status: true,
        run: {
          select: {
            id: true,
            deliveryMode: true,
            exportPath: true,
            exportDeletedAt: true,
            exportExpiresAt: true,
            schedule: {
              select: { isActive: true, recipientEmails: true, recipientEmployeeIds: true },
            },
          },
        },
      },
    });
    if (!delivery) throw new NotFoundException('Download not found');

    const actorEmails = new Set<string>(
      [
        String(user.email || '')
          .trim()
          .toLowerCase(),
      ].filter(Boolean)
    );
    if (user.employee?.id) {
      for (const email of await this.reports.employeeEmailAddresses(user.employee.id, companyId)) {
        actorEmails.add(email);
      }
    }
    if (!actorEmails.has(delivery.recipientEmail)) {
      // Not your delivery: hide that it exists.
      throw new NotFoundException('Download not found');
    }
    const run = delivery.run;
    if (run.deliveryMode !== 'DOWNLOAD_LINK' || !['SENT', 'UNCERTAIN'].includes(delivery.status)) {
      throw new NotFoundException('Download not found');
    }
    if (
      !run.exportPath ||
      run.exportDeletedAt ||
      !run.exportExpiresAt ||
      run.exportExpiresAt <= new Date()
    ) {
      throw new GoneException(
        'This download link has expired. Report exports are kept for 7 days.'
      );
    }
    if (!run.schedule?.isActive) {
      throw new ForbiddenException('This report schedule is turned off.');
    }
    const eligible = await this.reports.resolveLedgerRecipients(
      run.schedule.recipientEmails,
      run.schedule.recipientEmployeeIds,
      companyId
    );
    if (!eligible.includes(delivery.recipientEmail)) {
      throw new ForbiddenException('You are no longer a recipient of this report.');
    }

    const url = await this.files.getSignedUrl(
      run.exportPath,
      LEDGER_LIMITS.signedDownloadTtlSeconds,
      {
        userId: user.id,
        companyId,
      }
    );
    await this.prisma.persistAuditLog({
      companyId,
      userId: user.id,
      action: 'REPORT_DELIVERY_EXPORT_DOWNLOADED',
      module: 'reports',
      entityType: 'ScheduledReportDelivery',
      entityId: delivery.id,
      newValue: { runId: run.id },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestPath: meta.requestPath,
      requestMethod: meta.requestMethod,
    });
    return { url };
  }

  // ---- Helpers ---------------------------------------------------------------

  /**
   * Resolves the company the caller acts on and checks the permission with company scope.
   * Delivery records are company-level data, so a grant narrower than COMPANY is refused.
   */
  private async resolveScope(
    user: AuthenticatedUser,
    permission: string,
    requestedCompanyId?: string
  ): Promise<Scope> {
    const where = await this.authorization.scopeWhere(user, permission);
    const requested = String(requestedCompanyId || '').trim();
    if (user?.isSuperAdmin === true) {
      // Break-glass: explicit company, always audited.
      const companyId = requested || resolveTenantScopeCompanyId(user);
      if (!companyId) {
        throw new BadRequestException('companyId is required for platform administrators.');
      }
      return { companyId, platform: true };
    }
    if (!where.companyId) {
      throw new ForbiddenException('Company context is required for report deliveries.');
    }
    if (where.employeeIds) {
      throw new ForbiddenException('Report delivery records need company-wide access.');
    }
    if (requested && requested !== where.companyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }
    return { companyId: where.companyId, platform: false };
  }

  private async auditPlatformAccess(
    user: AuthenticatedUser,
    scope: Scope,
    operation: string,
    meta: RequestMeta,
    entityId?: string
  ) {
    if (!scope.platform) return;
    await this.prisma.persistAuditLog({
      companyId: scope.companyId,
      userId: user.id,
      action: 'REPORT_DELIVERY_PLATFORM_ACCESS',
      module: 'reports',
      entityType: 'ScheduledReportDelivery',
      entityId: entityId ?? null,
      newValue: { operation },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestPath: meta.requestPath,
      requestMethod: meta.requestMethod,
    });
  }

  private page(page?: number, limit?: number) {
    const take = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const current = Math.max(Number(page) || 1, 1);
    return { skip: (current - 1) * take, take, page: current };
  }
}
