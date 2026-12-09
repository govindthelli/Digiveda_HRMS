import { createHash } from 'crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  JobPortalBoardCode,
  JobPortalOperation,
  JobPortalPostingStatus,
  Prisma,
} from '@prisma/client';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma';
import { requireTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { IntegrationsService } from '../integrations/integrations.service';
import { buildCareerApplyUrl } from '../job-postings/career-apply-url';
import { PortalAdapterRegistry } from './adapters/portal-adapter-registry';
import { FieldError, PortalJob } from './adapters/portal-adapter.interface';
import { PortalPublishConnectionDto } from './dto/publish-portals.dto';
import { applyPortalTransition, assertPortalTransition } from './job-portal-posting-transitions';

export const LINKEDIN_TITLE_WARNING =
  'LinkedIn will keep the previous job title. Close the LinkedIn listing and publish it again to change the title.';

export const MISSING_CONNECTION_WARNING =
  'Job portal connection was not found. The job change was saved, and this portal row was not refreshed.';

const postingInclude = {
  events: { orderBy: { createdAt: 'asc' as const } },
  integrationConfig: { select: { name: true, companyId: true } },
};

export type JobPortalPostingEventView = {
  id: string;
  fromStatus: JobPortalPostingStatus | null;
  toStatus: JobPortalPostingStatus;
  operation: JobPortalOperation;
  message: string | null;
  createdAt: string | null;
};

export type JobPortalPostingView = {
  id: string;
  status: JobPortalPostingStatus;
  operation: JobPortalOperation;
  remotePostingId: string | null;
  remotePostingUrl: string | null;
  attemptCount: number;
  lastError: string | null;
  integrationConfigId: string;
  portalCode: string;
  boardCode: JobPortalBoardCode;
  lastAttemptAt: string | null;
  updatedAt: string | null;
  createdAt: string | null;
  submittedAt: string | null;
  closedAt: string | null;
  nextAttemptAt: string | null;
  maxAttempts: number;
  connectionName: string | null;
  events: JobPortalPostingEventView[];
};

function iso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function portalContentHash(input: {
  title: string;
  description: string;
  location: { name?: string | null; city?: string | null; state?: string | null; country?: string | null };
  employmentType?: string | null;
  workplaceType?: string | null;
  salary?: { min?: string | null; max?: string | null };
  requisitionCode?: string | null;
  applyUrl?: string | null;
  portalOptions?: Record<string, unknown> | null;
  boardCode?: string | null;
  posterEmail?: string | null;
}): string {
  const canonical = canonicalize({
    title: input.title,
    description: input.description,
    location: {
      name: input.location.name,
      city: input.location.city,
      state: input.location.state,
      country: input.location.country,
    },
    employmentType: input.employmentType,
    workplaceType: input.workplaceType,
    salary: { min: input.salary?.min, max: input.salary?.max },
    requisitionCode: input.requisitionCode,
    applyUrl: input.applyUrl,
    portalOptions: input.portalOptions || {},
    boardCode: input.boardCode,
    posterEmail: input.posterEmail,
  });
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function canonicalize(value: unknown): unknown {
  if (value == null) return '';
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map(item => canonicalize(item));
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      sorted[key] = canonicalize(source[key]);
    }
    return sorted;
  }
  return String(value);
}

@Injectable()
export class JobPortalPostingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly registry: PortalAdapterRegistry
  ) {}

  /**
   * Wizard intent only. An empty list is valid. A confidential posting cannot
   * name a portal. Each id must be an active LinkedIn or Zwayam connection
   * for this company.
   */
  async validatePortalSelections(
    companyId: string,
    selections: Array<{
      integrationConfigId: string;
      boardCode?: string;
      portalOptions?: Record<string, unknown>;
    }> | undefined,
    isConfidential: boolean
  ) {
    const rows = selections ?? [];
    if (rows.length === 0) return [];
    if (isConfidential) {
      throw new BadRequestException('A confidential job cannot be published to a portal');
    }
    const normalized: Array<{
      integrationConfigId: string;
      provider: string;
      boardCode: string;
      portalOptions: Record<string, unknown>;
    }> = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const connection = await this.prisma.integrationConfig.findFirst({
        where: { id: row.integrationConfigId, companyId },
      });
      const provider = String(connection?.provider || '').toUpperCase();
      const active = Boolean(connection && connection.isActive !== false && connection.category === 'JOB_PORTAL');
      if (!active || (provider !== 'LINKEDIN' && provider !== 'ZWAYAM_AMPLIFY')) {
        throw new BadRequestException('Portal selection must use an active LinkedIn or Zwayam connection');
      }
      const boardCode = provider === 'LINKEDIN' ? 'NONE' : String(row.boardCode || '').toUpperCase();
      if (provider === 'ZWAYAM_AMPLIFY' && boardCode !== 'NAUKRI' && boardCode !== 'HIRIST' && boardCode !== 'IIMJOBS') {
        throw new BadRequestException('boardCode must be NAUKRI, HIRIST, or IIMJOBS');
      }
      const key = `${connection!.id}:${boardCode}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const options = row.portalOptions && typeof row.portalOptions === 'object' && !Array.isArray(row.portalOptions)
        ? row.portalOptions
        : {};
      normalized.push({
        integrationConfigId: connection!.id,
        provider,
        boardCode,
        portalOptions: options,
      });
    }
    return normalized;
  }

  async publishToPortals(
    jobPostingId: string,
    body: { connections: PortalPublishConnectionDto[] },
    user?: AuthenticatedUser
  ) {
    const posting = await this.findJob(jobPostingId, user);
    if (posting.status !== 'PUBLISHED') {
      throw new BadRequestException('Only a published job can be queued for a portal');
    }
    if (posting.isConfidential) {
      throw new BadRequestException('A confidential job cannot be published to a portal');
    }
    const requisition = await this.prisma.jobRequisition.findFirst({
      where: { id: posting.requisitionId, companyId: posting.companyId },
      include: { location: true },
    });
    if (!requisition) {
      throw new NotFoundException('Job requisition not found');
    }
    const company = await this.prisma.company.findFirst({
      where: { id: posting.companyId },
      select: { name: true, website: true, logo: true },
    });

    const prepared = [];
    const failures: Array<{ integrationConfigId: string; errors: FieldError[] }> = [];
    for (const selection of body.connections) {
      const connection = await this.prisma.integrationConfig.findFirst({
        where: { id: selection.integrationConfigId, companyId: posting.companyId },
      });
      if (!connection) {
        throw new NotFoundException('Job portal connection not found');
      }
      const refusal = this.refuseConnection(connection);
      if (refusal) {
        throw new BadRequestException(refusal.message);
      }
      const config = await this.integrations.decryptJobPortalConfig(connection.config);
      const boardCode = this.boardFor(String(connection.provider), selection.boardCode);
      if (!boardCode) {
        failures.push({
          integrationConfigId: connection.id,
          errors: [{ field: 'boardCode', message: 'boardCode must be NAUKRI, HIRIST, or IIMJOBS' }],
        });
        continue;
      }
      const portalOptions = this.visiblePortalOptions(posting, {
        ...(selection.portalOptions || {}),
        boardCode,
      });
      const applyUrl = this.applyUrlFor(posting.slug);
      const job = this.buildPortalJob(posting, requisition, company, config, portalOptions, applyUrl);
      const adapter = this.registry.get(String(connection.provider));
      const errors = adapter.validateJob(job, {
        id: connection.id,
        companyId: connection.companyId,
        provider: String(connection.provider),
        config,
      });
      if (errors.length > 0) {
        failures.push({ integrationConfigId: connection.id, errors });
        continue;
      }
      const contentHash = this.hashFor(posting, requisition, config, portalOptions, boardCode, applyUrl);
      prepared.push({
        connection,
        boardCode,
        portalOptions,
        contentHash,
        idempotencyKey: `${posting.id}:${connection.id}:${boardCode}:PUBLISH:${contentHash}`,
      });
    }
    if (failures.length > 0) {
      throw new BadRequestException({
        message: 'Portal validation failed',
        connections: failures,
      });
    }

    const plans: Array<{
      item: {
        connection: { id: string; provider: string };
        boardCode: JobPortalBoardCode;
        portalOptions: Record<string, unknown>;
        contentHash: string;
        idempotencyKey: string;
      };
      existing: {
        id: string;
        companyId: string;
        status: JobPortalPostingStatus;
        operation: JobPortalOperation;
        idempotencyKey: string;
      } | null;
      action: 'keep' | 'update' | 'create';
    }> = [];
    for (const item of prepared) {
      const existing = await this.prisma.jobPortalPosting.findUnique({
        where: {
          jobPostingId_integrationConfigId_boardCode: {
            jobPostingId: posting.id,
            integrationConfigId: item.connection.id,
            boardCode: item.boardCode,
          },
        },
      });
      if (existing && existing.idempotencyKey === item.idempotencyKey && existing.status !== JobPortalPostingStatus.CLOSED) {
        plans.push({ item, existing, action: 'keep' as const });
        continue;
      }
      if (existing) {
        assertPortalTransition(existing.status, JobPortalPostingStatus.PENDING);
      }
      plans.push({ item, existing, action: existing ? 'update' as const : 'create' as const });
    }

    const rows = await this.prisma.$transaction(async tx => {
      const written = [];
      for (const plan of plans) {
        written.push(await this.queuePublish(tx, posting, plan.item, plan.existing));
      }
      return written;
    });
    return { data: rows };
  }

  async listPostingsForJob(jobPostingId: string, user?: AuthenticatedUser) {
    const posting = await this.findJob(jobPostingId, user);
    const rows = await this.prisma.jobPortalPosting.findMany({
      where: { jobPostingId: posting.id, companyId: posting.companyId },
      orderBy: { updatedAt: 'desc' },
      include: postingInclude,
    });
    return { data: rows.map(row => this.view(row)) };
  }

  async getPosting(id: string, user?: AuthenticatedUser) {
    const row = await this.findPosting(id, user);
    return { data: this.view(row) };
  }

  async requestRetry(id: string, user?: AuthenticatedUser) {
    const row = await this.findPosting(id, user);
    if (row.status !== JobPortalPostingStatus.FAILED) {
      throw new BadRequestException('Only a failed portal posting can be retried');
    }
    const updated = await this.prisma.$transaction(tx =>
      applyPortalTransition(tx, row, JobPortalPostingStatus.PENDING, row.operation, 'Retry requested', {
        lockedAt: null,
        lockedBy: null,
        lastError: null,
        nextAttemptAt: new Date(),
      })
    );
    return { data: await this.reload(updated.id) };
  }

  /**
   * A PUBLISH row that is still PENDING and has no remote id, submittedAt, or
   * liveAt never left the queue, so it closes immediately (PENDING -> CLOSED).
   * SUBMITTED and LIVE are already with the portal, so close only requests the
   * worker to finish: operation CLOSE and status PENDING, plus one event.
   * FAILED is not closable. The portal never accepted that attempt, so the
   * next step is retry (FAILED -> PENDING), not a close. CLOSED is already
   * finished, so close is rejected instead of a CLOSED -> CLOSE move.
   */
  async requestClose(id: string, user?: AuthenticatedUser) {
    const row = await this.findPosting(id, user);
    if (row.status === JobPortalPostingStatus.CLOSED) {
      throw new BadRequestException('Portal posting is already closed');
    }
    if (row.status === JobPortalPostingStatus.FAILED) {
      throw new BadRequestException('A failed portal posting cannot be closed; retry it instead');
    }
    const updated = await this.prisma.$transaction(tx => this.applyQueuedClose(tx, row, 'request'));
    if (!updated) return { data: this.view(row) };
    return { data: await this.reload(updated.id) };
  }

  /** Same transaction as the job unpublish or archive. Does not call an adapter. */
  async closeForUnpublishedJob(
    tx: Prisma.TransactionClient,
    job: { id: string; companyId: string }
  ): Promise<string[]> {
    const rows = await tx.jobPortalPosting.findMany({
      where: {
        jobPostingId: job.id,
        companyId: job.companyId,
        status: { in: [JobPortalPostingStatus.PENDING, JobPortalPostingStatus.SUBMITTED, JobPortalPostingStatus.LIVE] },
      },
    });
    const warnings: string[] = [];
    for (const row of rows) {
      const connection = await tx.integrationConfig.findFirst({
        where: { id: row.integrationConfigId, companyId: job.companyId },
        select: { id: true },
      });
      const updated = await this.applyQueuedClose(tx, row, 'unpublish');
      if (!connection) {
        if (!warnings.includes(MISSING_CONNECTION_WARNING)) warnings.push(MISSING_CONNECTION_WARNING);
        await tx.jobPortalPostingEvent.create({
          data: {
            companyId: row.companyId,
            jobPortalPostingId: row.id,
            operation: updated?.operation ?? row.operation,
            fromStatus: row.status,
            toStatus: (updated?.status as JobPortalPostingStatus | undefined) ?? row.status,
            message: 'Job portal connection was not found. Close was still queued.',
          },
        });
      }
    }
    return warnings;
  }

  /**
   * Job close (manual or due date). Only rows already sent to a portal are queued.
   * PENDING, FAILED, and CLOSED rows are left as they are.
   */
  async closeSentForJob(
    tx: Prisma.TransactionClient,
    job: { id: string; companyId: string }
  ): Promise<void> {
    const rows = await tx.jobPortalPosting.findMany({
      where: {
        jobPostingId: job.id,
        companyId: job.companyId,
        status: { in: [JobPortalPostingStatus.SUBMITTED, JobPortalPostingStatus.LIVE] },
      },
    });
    for (const row of rows) {
      await this.applyQueuedClose(tx, row, 'request');
    }
  }

  async listEventsForJob(companyId: string, jobPostingId: string) {
    return this.prisma.jobPortalPostingEvent.findMany({
      where: {
        companyId,
        jobPortalPosting: { jobPostingId, companyId },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        operation: true,
        fromStatus: true,
        toStatus: true,
        message: true,
        createdAt: true,
      },
    });
  }

  /**
   * Content edit of a job that is already published. Republish does not come
   * through here: a job that was unpublished is not sent to portals again.
   *
   * Operation rule for a row that is not CLOSED or FAILED:
   * - PENDING + PUBLISH has not been sent, so it stays PUBLISH. Only the
   *   content hash and the PUBLISH idempotency key change.
   * - SUBMITTED or LIVE already reached the portal, so the row becomes UPDATE.
   * - PENDING + UPDATE stays UPDATE and only refreshes the hash and key.
   * - PENDING + CLOSE is left untouched. A close is never turned into an update.
   */
  async queueContentUpdate(
    tx: Prisma.TransactionClient,
    before: { title: string },
    job: { id: string; companyId: string; title: string; description: string; slug: string; requisitionId: string }
  ): Promise<string[]> {
    const rows = await tx.jobPortalPosting.findMany({
      where: {
        jobPostingId: job.id,
        companyId: job.companyId,
        status: { notIn: [JobPortalPostingStatus.CLOSED, JobPortalPostingStatus.FAILED] },
      },
    });
    const titleChanged = before.title !== job.title;
    const warnings: string[] = [];
    let warnLinkedIn = false;
    for (const row of rows) {
      if (row.status === JobPortalPostingStatus.PENDING && row.operation === JobPortalOperation.CLOSE) {
        continue;
      }
      const connection = await tx.integrationConfig.findFirst({
        where: { id: row.integrationConfigId, companyId: job.companyId },
        select: { id: true },
      });
      if (!connection) {
        await tx.jobPortalPostingEvent.create({
          data: {
            companyId: row.companyId,
            jobPortalPostingId: row.id,
            operation: row.operation,
            fromStatus: row.status,
            toStatus: row.status,
            message: MISSING_CONNECTION_WARNING,
          },
        });
        if (!warnings.includes(MISSING_CONNECTION_WARNING)) warnings.push(MISSING_CONNECTION_WARNING);
        continue;
      }
      const nextHash = await this.hashForQueuedRow(tx, job, row);
      if (!nextHash || nextHash === row.contentHash) continue;
      const becomeUpdate = row.status === JobPortalPostingStatus.SUBMITTED || row.status === JobPortalPostingStatus.LIVE;
      const operation = becomeUpdate || row.operation === JobPortalOperation.UPDATE
        ? JobPortalOperation.UPDATE
        : JobPortalOperation.PUBLISH;
      const idempotencyKey = `${job.id}:${row.integrationConfigId}:${row.boardCode}:${operation}:${nextHash}`;
      if (row.idempotencyKey === idempotencyKey && row.operation === operation && row.status === JobPortalPostingStatus.PENDING) {
        continue;
      }
      const linkedIn = String(row.portalCode).toUpperCase() === 'LINKEDIN';
      if (linkedIn && titleChanged) warnLinkedIn = true;
      const contentNote = operation === JobPortalOperation.PUBLISH
        ? 'Content changed before sending'
        : 'Content update queued';
      await applyPortalTransition(
        tx,
        row,
        JobPortalPostingStatus.PENDING,
        operation,
        linkedIn && titleChanged ? `${LINKEDIN_TITLE_WARNING} ${contentNote}.` : contentNote,
        becomeUpdate
          ? {
              contentHash: nextHash,
              idempotencyKey,
              nextAttemptAt: new Date(),
              lockedAt: null,
              lockedBy: null,
              lastError: null,
            }
          : { contentHash: nextHash, idempotencyKey }
      );
    }
    if (titleChanged && rows.some(row => String(row.portalCode).toUpperCase() === 'LINKEDIN')) {
      warnLinkedIn = true;
    }
    if (warnLinkedIn) warnings.unshift(LINKEDIN_TITLE_WARNING);
    return warnings;
  }

  async applyQueuedClose(
    tx: Prisma.TransactionClient,
    row: {
      id: string;
      companyId: string;
      status: JobPortalPostingStatus;
      operation: JobPortalOperation;
      submittedAt?: Date | null;
      liveAt?: Date | null;
      remotePostingId?: string | null;
    },
    source: 'request' | 'unpublish' | 'sweep'
  ) {
    if (row.status === JobPortalPostingStatus.CLOSED || row.status === JobPortalPostingStatus.FAILED) return null;
    if (row.status === JobPortalPostingStatus.PENDING && row.operation === JobPortalOperation.CLOSE) return null;
    const neverSent =
      row.status === JobPortalPostingStatus.PENDING &&
      row.operation === JobPortalOperation.PUBLISH &&
      !row.submittedAt &&
      !row.liveAt &&
      !row.remotePostingId;
    const message = neverSent
      ? source === 'sweep'
        ? 'Closed by safety-net sweep before send'
        : source === 'unpublish'
          ? 'Closed because the job is no longer published'
          : 'Closed before send'
      : source === 'sweep'
        ? 'Close queued by safety-net sweep'
        : source === 'unpublish'
          ? 'Close queued because the job is no longer published'
          : 'Close requested';
    const toStatus = neverSent ? JobPortalPostingStatus.CLOSED : JobPortalPostingStatus.PENDING;
    if (source === 'sweep') {
      assertPortalTransition(row.status, toStatus);
      const written = await tx.jobPortalPosting.updateMany({
        where: { id: row.id, companyId: row.companyId, status: row.status },
        data: {
          status: toStatus,
          operation: JobPortalOperation.CLOSE,
          ...(neverSent
            ? { closedAt: new Date(), lockedAt: null, lockedBy: null }
            : { nextAttemptAt: new Date(), lockedAt: null, lockedBy: null }),
        },
      });
      if (written.count !== 1) return null;
      await tx.jobPortalPostingEvent.create({
        data: {
          companyId: row.companyId,
          jobPortalPostingId: row.id,
          operation: JobPortalOperation.CLOSE,
          fromStatus: row.status,
          toStatus,
          message,
        },
      });
      return tx.jobPortalPosting.findFirst({ where: { id: row.id, companyId: row.companyId } });
    }
    return applyPortalTransition(
      tx,
      row,
      neverSent ? JobPortalPostingStatus.CLOSED : JobPortalPostingStatus.PENDING,
      JobPortalOperation.CLOSE,
      message,
      neverSent
        ? { closedAt: new Date(), lockedAt: null, lockedBy: null }
        : { nextAttemptAt: new Date(), lockedAt: null, lockedBy: null }
    );
  }

  private async queuePublish(
    tx: Prisma.TransactionClient,
    posting: { id: string; companyId: string },
    item: {
      connection: { id: string; provider: string };
      boardCode: JobPortalBoardCode;
      portalOptions: Record<string, unknown>;
      contentHash: string;
      idempotencyKey: string;
    },
    existing: {
      id: string;
      companyId: string;
      status: JobPortalPostingStatus;
      operation: JobPortalOperation;
      idempotencyKey: string;
    } | null
  ) {
      if (existing && existing.idempotencyKey === item.idempotencyKey && existing.status !== JobPortalPostingStatus.CLOSED) {
        return this.view(await tx.jobPortalPosting.findUniqueOrThrow({
          where: { id: existing.id },
          include: postingInclude,
        }));
      }
      if (!existing) {
        const created = await tx.jobPortalPosting.create({
          data: {
            companyId: posting.companyId,
            jobPostingId: posting.id,
            integrationConfigId: item.connection.id,
            portalCode: String(item.connection.provider),
            boardCode: item.boardCode,
            status: JobPortalPostingStatus.PENDING,
            operation: JobPortalOperation.PUBLISH,
            contentHash: item.contentHash,
            idempotencyKey: item.idempotencyKey,
            nextAttemptAt: new Date(),
            portalOptions: item.portalOptions as Prisma.InputJsonValue,
          },
        });
        await tx.jobPortalPostingEvent.create({
          data: {
            companyId: posting.companyId,
            jobPortalPostingId: created.id,
            operation: JobPortalOperation.PUBLISH,
            fromStatus: null,
            toStatus: JobPortalPostingStatus.PENDING,
            message: 'Publish queued',
          },
        });
        return this.view(await tx.jobPortalPosting.findUniqueOrThrow({
          where: { id: created.id },
          include: postingInclude,
        }));
      }
      await applyPortalTransition(
        tx,
        existing,
        JobPortalPostingStatus.PENDING,
        JobPortalOperation.PUBLISH,
        existing.status === JobPortalPostingStatus.CLOSED ? 'Republish queued' : 'Publish queued',
        {
          contentHash: item.contentHash,
          idempotencyKey: item.idempotencyKey,
          nextAttemptAt: new Date(),
          portalOptions: item.portalOptions as Prisma.InputJsonValue,
          lastError: null,
          lockedAt: null,
          lockedBy: null,
        }
      );
      return this.view(await tx.jobPortalPosting.findUniqueOrThrow({
        where: { id: existing.id },
        include: postingInclude,
      }));
  }

  private refuseConnection(connection: {
    isActive: boolean;
    category: string;
    provider: string;
    config: unknown;
  }): FieldError | null {
    if (connection.category !== 'JOB_PORTAL') {
      return { field: 'category', message: 'Connection is not a job portal' };
    }
    if (!connection.isActive) {
      return { field: 'isActive', message: 'Job portal connection is disabled' };
    }
    const provider = String(connection.provider);
    if (provider !== 'LINKEDIN' && provider !== 'ZWAYAM_AMPLIFY') {
      return { field: 'provider', message: 'Provider must be LINKEDIN or ZWAYAM_AMPLIFY' };
    }
    const config = (connection.config || {}) as Record<string, unknown>;
    if (provider === 'ZWAYAM_AMPLIFY' && String(config.adapterMode || '').toUpperCase() === 'PRODUCTION') {
      return { field: 'adapterMode', message: 'Zwayam Amplify contract pending' };
    }
    return null;
  }

  private boardFor(provider: string, requested?: string): JobPortalBoardCode | null {
    if (provider === 'LINKEDIN') return JobPortalBoardCode.NONE;
    const board = String(requested || '').toUpperCase();
    if (board !== 'NAUKRI' && board !== 'HIRIST' && board !== 'IIMJOBS') return null;
    return board as JobPortalBoardCode;
  }

  private async hashForQueuedRow(
    tx: Prisma.TransactionClient,
    job: { companyId: string; title: string; description: string; slug: string; requisitionId: string },
    row: { integrationConfigId: string; boardCode: string; portalOptions: Prisma.JsonValue }
  ): Promise<string | null> {
    const requisition = await tx.jobRequisition.findFirst({
      where: { id: job.requisitionId, companyId: job.companyId },
      include: { location: true },
    });
    if (!requisition) return null;
    const connection = await tx.integrationConfig.findFirst({
      where: { id: row.integrationConfigId, companyId: job.companyId },
    });
    if (!connection) return null;
    const config = await this.integrations.decryptJobPortalConfig(connection.config);
    const portalOptions = row.portalOptions && typeof row.portalOptions === 'object' && !Array.isArray(row.portalOptions)
      ? row.portalOptions as Record<string, unknown>
      : {};
    return this.hashFor(job, requisition, config, portalOptions, row.boardCode, this.applyUrlFor(job.slug));
  }

  applyUrlFor(slug: string): string {
    try {
      return buildCareerApplyUrl(slug);
    } catch {
      return '';
    }
  }

  private hashFor(
    posting: {
      title: string;
      description: string;
      showSalary?: boolean | null;
      salaryMin?: { toString(): string } | string | null;
      salaryMax?: { toString(): string } | string | null;
    },
    requisition: {
      requisitionCode: string;
      requisitionType?: string | null;
      minSalary?: { toString(): string } | string | null;
      maxSalary?: { toString(): string } | string | null;
      location: { name: string; city: string | null; state: string | null; country: string } | null;
    },
    config: Record<string, unknown>,
    portalOptions: Record<string, unknown>,
    boardCode: string,
    applyUrl: string
  ) {
    const visible = this.visiblePortalOptions(posting, portalOptions);
    const workplace = visible.workplaceType;
    return portalContentHash({
      title: posting.title,
      description: posting.description,
      location: requisition.location || { name: '', city: '', state: '', country: '' },
      employmentType: requisition.requisitionType || '',
      workplaceType: typeof workplace === 'string' ? workplace : '',
      salary: this.portalSalary(posting),
      requisitionCode: requisition.requisitionCode,
      applyUrl,
      portalOptions: visible,
      boardCode,
      posterEmail: typeof config.posterEmail === 'string' ? config.posterEmail : '',
    });
  }

  /** Public salary only. The requisition band is not sent to a portal. */
  private portalSalary(posting: {
    showSalary?: boolean | null;
    salaryMin?: { toString(): string } | string | null;
    salaryMax?: { toString(): string } | string | null;
  }) {
    if (posting.showSalary !== true) return { min: '', max: '' };
    return {
      min: posting.salaryMin == null ? '' : String(posting.salaryMin),
      max: posting.salaryMax == null ? '' : String(posting.salaryMax),
    };
  }

  private visiblePortalOptions(
    posting: {
      showSalary?: boolean | null;
      salaryMin?: { toString(): string } | string | null;
      salaryMax?: { toString(): string } | string | null;
    },
    portalOptions: Record<string, unknown>
  ) {
    const next = { ...portalOptions };
    if (posting.showSalary !== true) {
      delete next.salary;
      return next;
    }
    if (next.salary == null || next.salary === '') {
      const salary = this.portalSalary(posting);
      if (salary.min || salary.max) next.salary = salary;
    }
    return next;
  }

  /** Shared by the queue writer and the worker so the adapter sees one PortalJob shape. */
  buildPortalJob(
    posting: {
      id: string;
      companyId: string;
      title: string;
      description: string;
      slug: string;
      publishedAt: Date | null;
      createdAt: Date;
      showSalary?: boolean | null;
      salaryMin?: { toString(): string } | string | null;
      salaryMax?: { toString(): string } | string | null;
    },
    requisition: {
      requisitionCode: string;
      requisitionType?: string | null;
      location: { name: string; city: string | null; state: string | null; country: string } | null;
    },
    company: { name: string; website: string | null; logo: string | null } | null,
    config: Record<string, unknown>,
    portalOptions: Record<string, unknown>,
    applyUrl: string
  ): PortalJob {
    const visible = this.visiblePortalOptions(posting, portalOptions);
    const workplace = visible.workplaceType;
    return {
      id: posting.id,
      companyId: posting.companyId,
      title: posting.title,
      description: posting.description,
      applyUrl,
      employmentType: requisition.requisitionType || undefined,
      workplaceType: typeof workplace === 'string' ? workplace : undefined,
      location: {
        name: requisition.location?.name || '',
        city: requisition.location?.city || '',
        state: requisition.location?.state || '',
        country: requisition.location?.country || '',
      },
      publishedAt: posting.publishedAt || posting.createdAt,
      requisitionCode: requisition.requisitionCode,
      posterEmail: typeof config.posterEmail === 'string' ? config.posterEmail : undefined,
      portalCompanyId: typeof config.portalCompanyId === 'string' ? config.portalCompanyId : undefined,
      portalOptions: visible,
      company: {
        name: company?.name || '',
        website: company?.website || undefined,
        logoUrl: company?.logo || undefined,
      },
    };
  }

  private async findJob(id: string, user?: AuthenticatedUser) {
    const scope = requireTenantScopeCompanyId(user, 'Company context is required');
    const posting = await this.prisma.jobPosting.findFirst({
      where: { id, ...(scope ? { companyId: scope } : {}) },
    });
    if (!posting) throw new NotFoundException('Job posting not found');
    return posting;
  }

  private async findPosting(id: string, user?: AuthenticatedUser) {
    const scope = requireTenantScopeCompanyId(user, 'Company context is required');
    const row = await this.prisma.jobPortalPosting.findFirst({
      where: { id, ...(scope ? { companyId: scope } : {}) },
      include: postingInclude,
    });
    if (!row) throw new NotFoundException('Portal posting not found');
    return row;
  }

  private async reload(id: string) {
    const row = await this.prisma.jobPortalPosting.findUniqueOrThrow({
      where: { id },
      include: postingInclude,
    });
    return this.view(row);
  }

  private view(row: {
    id: string;
    status: JobPortalPostingStatus;
    operation: JobPortalOperation;
    remotePostingId: string | null;
    remotePostingUrl: string | null;
    attemptCount: number;
    lastError: string | null;
    integrationConfigId: string;
    portalCode: string;
    boardCode: JobPortalBoardCode;
    lastAttemptAt?: Date | string | null;
    updatedAt?: Date | string | null;
    createdAt?: Date | string | null;
    submittedAt?: Date | string | null;
    closedAt?: Date | string | null;
    nextAttemptAt?: Date | string | null;
    maxAttempts: number;
    companyId?: string;
    integrationConfig?: { name?: string | null; companyId?: string | null } | null;
    events: Array<{
      id: string;
      fromStatus: JobPortalPostingStatus | null;
      toStatus: JobPortalPostingStatus;
      operation: JobPortalOperation;
      message: string | null;
      createdAt?: Date | string | null;
    }>;
  }): JobPortalPostingView {
    const connection = row.integrationConfig;
    const sameCompany = Boolean(connection?.companyId && row.companyId && connection.companyId === row.companyId);
    const events = [...row.events].sort((left, right) => {
      const leftAt = left.createdAt ? new Date(left.createdAt).getTime() : 0;
      const rightAt = right.createdAt ? new Date(right.createdAt).getTime() : 0;
      return leftAt - rightAt;
    });
    return {
      id: row.id,
      status: row.status,
      operation: row.operation,
      remotePostingId: row.remotePostingId,
      remotePostingUrl: row.remotePostingUrl,
      attemptCount: row.attemptCount,
      lastError: row.lastError,
      integrationConfigId: row.integrationConfigId,
      portalCode: row.portalCode,
      boardCode: row.boardCode,
      lastAttemptAt: iso(row.lastAttemptAt),
      updatedAt: iso(row.updatedAt),
      createdAt: iso(row.createdAt),
      submittedAt: iso(row.submittedAt),
      closedAt: iso(row.closedAt),
      nextAttemptAt: iso(row.nextAttemptAt),
      maxAttempts: row.maxAttempts,
      connectionName: sameCompany && typeof connection?.name === 'string' ? connection.name : null,
      events: events.map(event => ({
        id: event.id,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        operation: event.operation,
        message: event.message,
        createdAt: iso(event.createdAt),
      })),
    };
  }
}
