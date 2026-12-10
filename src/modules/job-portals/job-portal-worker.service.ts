import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  JobPortalOperation,
  JobPortalPostingStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { isJobPortalWorkerEnabled } from '../../common/utils/background-jobs.util';
import { IntegrationsService } from '../integrations/integrations.service';
import { PortalAdapterRegistry } from './adapters/portal-adapter-registry';
import { PortalAdapterResult, PortalJob } from './adapters/portal-adapter.interface';
import { PortalAdapterError, redactPortalMessage } from './errors/portal-adapter.error';
import { JobPortalPostingsService } from './job-portal-postings.service';
import { randomUUID } from 'crypto';

/** A lock older than this is treated as abandoned, matching the email outbox visibility idea. */
export const JOB_PORTAL_LOCK_STALE_MS = 10 * 60 * 1000;
export const JOB_PORTAL_BATCH_SIZE = 20;
/** 1 minute, 5 minutes, then 15 minutes for every later retry. */
export const JOB_PORTAL_BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;
const LOCK_TTL_MS = 5 * 60 * 1000;
const SECRET_KEYS = /api[_-]?key|password|secret|token|authorization|credential/i;

/**
 * Queue worker for JobPortalPosting.
 *
 * Tenant context: portal tables are under RLS, so each database step uses
 * PrismaService.runAsSystem (app.tenant_bypass='on' for that transaction only).
 * The due-row read is the cross-company scan. Claim, load, and finalize also
 * filter by the claimed row's companyId. The adapter runs after those
 * transactions commit. Publish, retry, and close stay on the request tenant.
 *
 * Adapter calls run after the claim update has committed, and the finalize
 * update runs after the adapter returns. Neither call sits inside runAsSystem.
 *
 * Extension point: reconcile SUBMITTED rows once an adapter can look up remote
 * status. No current adapter supports status lookup, so SUBMITTED rows are not polled.
 */
@Injectable()
export class JobPortalWorkerService {
  private readonly logger = new Logger(JobPortalWorkerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly registry: PortalAdapterRegistry,
    private readonly postings: JobPortalPostingsService,
    private readonly distributedJobLockService: DistributedJobLockService
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async runScheduledPass(): Promise<void> {
    if (!isJobPortalWorkerEnabled()) {
      return;
    }
    await this.distributedJobLockService.runExclusive(
      'processJobPortalPostings',
      () => this.processDue(),
      LOCK_TTL_MS
    );
  }

  async processDue(now = new Date()): Promise<{ claimed: number }> {
    await this.sweepUnpublishedJobs();
    const staleBefore = new Date(now.getTime() - JOB_PORTAL_LOCK_STALE_MS);
    const workerId = `job-portal-worker-${randomUUID()}`;
    const due = await this.inSystem(() => this.prisma.jobPortalPosting.findMany({
      where: {
        status: JobPortalPostingStatus.PENDING,
        nextAttemptAt: { lte: now },
        OR: [{ lockedAt: null }, { lockedAt: { lt: staleBefore } }],
      },
      orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
      take: JOB_PORTAL_BATCH_SIZE,
    }));

    let claimed = 0;
    for (const candidate of due) {
      try {
        const won = await this.claim(candidate.id, candidate.companyId, workerId, now, staleBefore);
        if (!won) continue;
        claimed += 1;
        await this.processClaimed(candidate, workerId, now);
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            rowId: candidate.id,
            companyId: candidate.companyId,
            jobPostingId: candidate.jobPostingId,
            portal: candidate.portalCode,
            operation: candidate.operation,
            outcome: 'row-error',
          })
        );
        this.logger.error(redactPortalMessage(error instanceof Error ? error.message : String(error)));
      }
    }
    return { claimed };
  }

  /**
   * Rows left open when a job left PUBLISHED outside the request hooks.
   * The first read is the cross-company scan under runAsSystem. Every query
   * after a row is chosen includes that row's companyId.
   */
  async sweepUnpublishedJobs(): Promise<number> {
    const rows = await this.inSystem(() => this.prisma.jobPortalPosting.findMany({
      where: {
        OR: [
          { status: JobPortalPostingStatus.PENDING, operation: JobPortalOperation.PUBLISH },
          { status: JobPortalPostingStatus.SUBMITTED },
          { status: JobPortalPostingStatus.LIVE },
        ],
        jobPosting: { status: { not: 'PUBLISHED' } },
      },
      orderBy: { updatedAt: 'asc' },
      take: JOB_PORTAL_BATCH_SIZE,
    }));
    let queued = 0;
    for (const row of rows) {
      const current = await this.inSystem(() => this.prisma.jobPortalPosting.findFirst({
        where: { id: row.id, companyId: row.companyId },
      }));
      if (!current || current.companyId !== row.companyId) continue;
      const job = await this.inSystem(() => this.prisma.jobPosting.findFirst({
        where: { id: current.jobPostingId, companyId: current.companyId },
        select: { id: true, status: true, companyId: true },
      }));
      if (!job || job.status === 'PUBLISHED' || job.companyId !== current.companyId) continue;
      const updated = await this.inSystem(() =>
        this.postings.applyQueuedClose(this.prisma as unknown as Prisma.TransactionClient, current, 'sweep')
      );
      if (updated) queued += 1;
    }
    return queued;
  }

  private inSystem<T>(work: () => Promise<T>): Promise<T> {
    return this.prisma.runAsSystem(work);
  }

  private async claim(id: string, companyId: string, workerId: string, now: Date, staleBefore: Date): Promise<boolean> {
    const claimed = await this.inSystem(() => this.prisma.jobPortalPosting.updateMany({
      where: {
        id,
        companyId,
        status: JobPortalPostingStatus.PENDING,
        nextAttemptAt: { lte: now },
        OR: [{ lockedAt: null }, { lockedAt: { lt: staleBefore } }],
      },
      data: {
        lockedAt: now,
        lockedBy: workerId,
        lastAttemptAt: now,
        attemptCount: { increment: 1 },
      },
    }));
    return claimed.count === 1;
  }

  private async processClaimed(
    candidate: { id: string; companyId: string },
    workerId: string,
    now: Date
  ): Promise<void> {
    let loaded: Awaited<ReturnType<JobPortalWorkerService['loadWork']>>;
    try {
      loaded = await this.inSystem(() => this.loadWork(candidate, workerId));
    } catch (error) {
      const row = await this.inSystem(() => this.prisma.jobPortalPosting.findFirst({
        where: { id: candidate.id, companyId: candidate.companyId, lockedBy: workerId },
      }));
      if (!row) return;
      await this.finalize(row, workerId, now, this.outcomeFromThrow(error, row.attemptCount, row.maxAttempts, now));
      return;
    }
    if ('skip' in loaded) return;
    if ('reason' in loaded) {
      await this.finalize(loaded.row, workerId, now, {
        status: JobPortalPostingStatus.FAILED,
        error: loaded.reason,
        providerCode: 'NOT_PROCESSABLE',
        payload: { reason: loaded.reason },
      });
      return;
    }

    let outcome: AdapterOutcome;
    try {
      const result = await this.callAdapter(loaded.row.operation, loaded.job, loaded.connection, loaded.row.idempotencyKey);
      outcome = this.outcomeFromResult(result, loaded.row.attemptCount, loaded.row.maxAttempts, now);
    } catch (error) {
      outcome = this.outcomeFromThrow(error, loaded.row.attemptCount, loaded.row.maxAttempts, now);
    }
    await this.finalize(loaded.row, workerId, now, outcome);
  }

  private async loadWork(
    candidate: { id: string; companyId: string },
    workerId: string
  ): Promise<
    | { skip: true }
    | { row: ClaimedRow; reason: string }
    | { row: ClaimedRow; job: PortalJob; connection: { id: string; companyId: string; provider: string; config: Record<string, unknown> } }
  > {
    const row = await this.prisma.jobPortalPosting.findFirst({
      where: { id: candidate.id, companyId: candidate.companyId, lockedBy: workerId },
    });
    if (!row) return { skip: true };
    const jobPosting = await this.prisma.jobPosting.findFirst({
      where: { id: row.jobPostingId },
    });
    if (!jobPosting) return { row, reason: 'Job posting no longer exists' };
    if (jobPosting.isConfidential) {
      return { row, reason: 'A confidential job cannot be published to a portal' };
    }
    if (jobPosting.companyId !== row.companyId) {
      return { row, reason: 'Job posting belongs to another company' };
    }

    const requisition = await this.prisma.jobRequisition.findFirst({
      where: { id: jobPosting.requisitionId, companyId: row.companyId },
      include: { location: true },
    });
    if (!requisition) return { row, reason: 'Job requisition no longer exists' };

    const company = await this.prisma.company.findFirst({
      where: { id: row.companyId },
      select: { name: true, website: true, logo: true },
    });
    if (!company) return { row, reason: 'Company no longer exists' };

    const connection = await this.prisma.integrationConfig.findFirst({
      where: { id: row.integrationConfigId },
    });
    if (!connection) return { row, reason: 'Job portal connection no longer exists' };
    if (connection.companyId !== row.companyId) {
      return { row, reason: 'Job portal connection belongs to another company' };
    }
    if (!connection.isActive || connection.category !== 'JOB_PORTAL') {
      return { row, reason: 'Job portal connection is disabled' };
    }

    const config = await this.integrations.decryptJobPortalConfig(connection.config);
    const portalOptions = (row.portalOptions && typeof row.portalOptions === 'object' && !Array.isArray(row.portalOptions)
      ? row.portalOptions
      : {}) as Record<string, unknown>;
    const job = this.postings.buildPortalJob(
      jobPosting,
      requisition,
      company,
      config,
      portalOptions,
      this.postings.applyUrlFor(jobPosting.slug)
    );
    return {
      row,
      job,
      connection: {
        id: connection.id,
        companyId: connection.companyId,
        provider: String(connection.provider),
        config,
      },
    };
  }

  private callAdapter(
    operation: JobPortalOperation,
    job: PortalJob,
    connection: { id: string; companyId: string; provider: string; config: Record<string, unknown> },
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    const adapter = this.registry.get(connection.provider);
    const portalConnection = {
      id: connection.id,
      companyId: connection.companyId,
      provider: connection.provider,
      config: connection.config,
    };
    if (operation === JobPortalOperation.UPDATE) return adapter.update(job, portalConnection, idempotencyKey);
    if (operation === JobPortalOperation.CLOSE) return adapter.close(job, portalConnection, idempotencyKey);
    return adapter.publish(job, portalConnection, idempotencyKey);
  }

  private outcomeFromResult(result: PortalAdapterResult, attemptCount: number, maxAttempts: number, now: Date): AdapterOutcome {
    const message = redactPortalMessage(result.message || '');
    const payload = sanitizeProviderPayload({
      providerCode: result.providerCode || null,
      message,
      metadata: result.safeMetadata || {},
    });
    if (result.success && result.status !== 'FAILED') {
      return {
        status: result.status as JobPortalPostingStatus,
        error: null,
        providerCode: result.providerCode || null,
        payload,
        remotePostingId: result.remotePostingId || null,
        remotePostingUrl: result.remotePostingUrl || null,
      };
    }
    return this.retryOrFail(result.retryable, attemptCount, maxAttempts, now, message || 'Portal rejected the request', result.providerCode || null, payload);
  }

  private outcomeFromThrow(error: unknown, attemptCount: number, maxAttempts: number, now: Date): AdapterOutcome {
    const adapterError = error instanceof PortalAdapterError ? error : null;
    const retryable = adapterError ? adapterError.retryable : true;
    const message = redactPortalMessage(adapterError ? adapterError.message : error instanceof Error ? error.message : String(error));
    const providerCode = adapterError ? adapterError.errorClass : 'UNKNOWN';
    const payload = sanitizeProviderPayload({ providerCode, message });
    return this.retryOrFail(retryable, attemptCount, maxAttempts, now, message, providerCode, payload);
  }

  private retryOrFail(
    retryable: boolean,
    attemptCount: number,
    maxAttempts: number,
    now: Date,
    message: string,
    providerCode: string | null,
    payload: Prisma.InputJsonValue
  ): AdapterOutcome {
    if (retryable && attemptCount < maxAttempts) {
      return {
        status: JobPortalPostingStatus.PENDING,
        error: message,
        providerCode,
        payload,
        nextAttemptAt: new Date(now.getTime() + portalBackoffMs(attemptCount)),
      };
    }
    const reason = retryable
      ? `${message} (stopped after ${attemptCount} attempts)`
      : message;
    return {
      status: JobPortalPostingStatus.FAILED,
      error: reason,
      providerCode,
      payload,
    };
  }

  private async finalize(
    row: { id: string; companyId: string; status: JobPortalPostingStatus; operation: JobPortalOperation; jobPostingId: string; portalCode: string },
    workerId: string,
    now: Date,
    outcome: AdapterOutcome
  ): Promise<void> {
    const data: Prisma.JobPortalPostingUpdateManyMutationInput = {
      status: outcome.status,
      lockedAt: null,
      lockedBy: null,
      lastError: outcome.error,
      lastProviderCode: outcome.providerCode,
      lastProviderPayload: outcome.payload,
    };
    if (outcome.remotePostingId) data.remotePostingId = outcome.remotePostingId;
    if (outcome.remotePostingUrl) data.remotePostingUrl = outcome.remotePostingUrl;
    if (outcome.nextAttemptAt) data.nextAttemptAt = outcome.nextAttemptAt;
    if (outcome.status === JobPortalPostingStatus.SUBMITTED) data.submittedAt = now;
    if (outcome.status === JobPortalPostingStatus.LIVE) data.liveAt = now;
    if (outcome.status === JobPortalPostingStatus.CLOSED) data.closedAt = now;

    const written = await this.inSystem(async () => {
      const updated = await this.prisma.jobPortalPosting.updateMany({
        where: { id: row.id, companyId: row.companyId, lockedBy: workerId },
        data,
      });
      if (updated.count !== 1) return 0;
      await this.prisma.jobPortalPostingEvent.create({
        data: {
          companyId: row.companyId,
          jobPortalPostingId: row.id,
          operation: row.operation,
          fromStatus: row.status,
          toStatus: outcome.status,
          message: outcome.error,
        },
      });
      return 1;
    });
    this.log(row, written === 1 ? String(outcome.status) : 'lost-lock');
  }

  private log(
    row: { companyId: string; jobPostingId: string; id: string; portalCode: string; operation: string },
    outcome: string
  ) {
    this.logger.log(
      JSON.stringify({
        companyId: row.companyId,
        jobPostingId: row.jobPostingId,
        rowId: row.id,
        portal: row.portalCode,
        operation: row.operation,
        outcome,
      })
    );
  }
}

type ClaimedRow = {
  id: string;
  companyId: string;
  jobPostingId: string;
  integrationConfigId: string;
  portalCode: string;
  status: JobPortalPostingStatus;
  operation: JobPortalOperation;
  portalOptions: Prisma.JsonValue;
  attemptCount: number;
  maxAttempts: number;
  idempotencyKey: string;
  lockedBy: string | null;
};

type AdapterOutcome = {
  status: JobPortalPostingStatus;
  error: string | null;
  providerCode: string | null;
  payload: Prisma.InputJsonValue;
  remotePostingId?: string | null;
  remotePostingUrl?: string | null;
  nextAttemptAt?: Date;
};

export function portalBackoffMs(attemptCount: number): number {
  const index = Math.min(Math.max(attemptCount, 1), JOB_PORTAL_BACKOFF_MS.length) - 1;
  return JOB_PORTAL_BACKOFF_MS[index];
}

export function sanitizeProviderPayload(value: unknown): Prisma.InputJsonValue {
  return sanitize(value) as Prisma.InputJsonValue;
}

function sanitize(value: unknown): unknown {
  if (typeof value === 'string') return redactPortalMessage(value);
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map(item => sanitize(item));
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.test(key)) continue;
      clean[key] = sanitize(item);
    }
    return clean;
  }
  return redactPortalMessage(String(value));
}
