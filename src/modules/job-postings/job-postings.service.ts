import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApplicationStage,
  ApplicationStatus,
  CandidateSource,
  JobPostingStatus,
  Prisma,
} from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  asIntegrationConfig,
  readIntegrationString,
  resolveIntegrationEndpoint,
  sendIntegrationJsonRequest,
} from '../../common/utils/outbound-integration.util';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { JobPortalPostingsService } from '../job-portals/job-portal-postings.service';
import { dueDateFromQuery, isPastDueDate } from './ist-date';
import { isDevRunnerEnabled } from './dev-runner';
import { renderJobDescriptionPdf, UnsupportedPdfTextError } from './job-posting-pdf';
import { buildCareerApplyUrl } from './career-apply-url';
import { NotificationsService } from '../notifications/notifications.service';
import {
  BulkBoardSyncDto,
  CareerPortalApplicationDto,
  CreateJobPostingDto,
  FilterJobPostingsDto,
  SocialShareDto,
  SourceIntakeApplicationDto,
  SyncJobBoardDto,
  TalentPoolSearchDto,
  UpdateJobPostingDto,
} from './dto';

type CareerPortalRequestContext = {
  ipAddress?: string;
  userAgent?: string;
};

type StoredCareerPortalApplicationPayload = {
  jobPostingId: string;
  requisitionId: string;
  companyId: string;
  source: CandidateSource;
  screeningResponses: Record<string, unknown>;
  application: Omit<CareerPortalApplicationDto, 'captchaToken'>;
};

const JOB_CLOSED = 'CLOSED' as JobPostingStatus;
const OPEN_FOR_DUE_DATE: JobPostingStatus[] = [
  JobPostingStatus.DRAFT,
  JobPostingStatus.PUBLISHED,
  JobPostingStatus.UNPUBLISHED,
];

type JobPostingActorContext = {
  employeeId?: string;
  companyId?: string;
  userId?: string;
  roleCode?: string | null;
  isSuperAdmin?: boolean;
};

@Injectable()
export class JobPostingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly adminConfigService: AdminConfigService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly portalPostings?: JobPortalPostingsService,
    @Optional() private readonly auditLogs?: AuditLogsService
  ) {}

  async create(
    createdByEmployeeId: string | undefined,
    dto: CreateJobPostingDto,
    actor: JobPostingActorContext
  ) {
    const companyId = this.assertCompanyAccess(dto.companyId, actor);
    const requisition = await this.prisma.jobRequisition.findFirst({
      where: {
        id: dto.requisitionId,
        companyId,
      },
      select: {
        id: true,
        title: true,
        description: true,
        requisitionCode: true,
        requiredSkills: true,
        minExperience: true,
        maxExperience: true,
        minSalary: true,
        maxSalary: true,
        positions: true,
        location: { select: { name: true } },
      },
    });

    if (!requisition) {
      throw new NotFoundException('Job requisition not found for selected company');
    }

    const portalSelections = dto.portalSelections?.length
      ? await this.requirePortalSelections(companyId, dto)
      : [];

    // Slug is unique, and generateUniqueSlug's existence check races with the
    // insert under concurrent creation for the same title/requisitionCode. Retry
    // on the resulting P2002 with a freshly generated slug (mirrors the P2002
    // retry in JobRequisitionsService.create) so one concurrent create cannot
    // surface an unhandled unique-constraint error.
    let attempts = 0;
    for (;;) {
      const slug = await this.generateUniqueSlug(
        dto.title || requisition.title,
        requisition.requisitionCode
      );

      try {
        return await this.prisma.jobPosting.create({
          data: {
            requisitionId: requisition.id,
            companyId,
            title: dto.title || requisition.title,
            description: dto.description || requisition.description,
            slug,
            careerPortalEnabled: dto.careerPortalEnabled ?? true,
            seoTitle: dto.seoTitle,
            seoDescription: dto.seoDescription,
            applicationFormSchema: this.toJsonValue(dto.applicationFormSchema),
            branding: this.toJsonValue(dto.branding),
            sourceChannels: this.toJsonValue(dto.sourceChannels || ['CAREER_PORTAL']),
            boardSyncStatus: this.toJsonValue({}),
            createdByEmployeeId,
            ...this.publicSnapshot(dto, requisition),
            ...(portalSelections.length > 0
              ? { portalSelections: this.toJsonValue(portalSelections) }
              : {}),
          } as Prisma.JobPostingUncheckedCreateInput,
        });
      } catch (error) {
        attempts += 1;
        const isSlugConflict =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002' &&
          this.isSlugUniqueConflict(error);
        if (!isSlugConflict || attempts >= 5) {
          throw error;
        }
      }
    }
  }

  private isSlugUniqueConflict(error: Prisma.PrismaClientKnownRequestError): boolean {
    const target = error.meta?.target;
    if (Array.isArray(target)) {
      return target.includes('slug');
    }
    return typeof target === 'string' ? target.includes('slug') : true;
  }

  async findAll(filters: FilterJobPostingsDto, actor: JobPostingActorContext) {
    const companyId = this.resolveActorCompanyId(actor, filters.companyId);
    const where: Record<string, unknown> = { deletedAt: null };
    where.companyId = companyId;
    if (filters.requisitionId) where.requisitionId = filters.requisitionId;
    if (filters.status) where.status = filters.status;
    if (filters.recruiterId) where.createdByEmployeeId = filters.recruiterId;
    if (filters.jobType) where.jobType = filters.jobType;
    if (filters.location) where.locationLabel = { contains: filters.location, mode: 'insensitive' };
    if (filters.isConfidential !== undefined) where.isConfidential = filters.isConfidential;
    if (filters.dueOn) where.dueDate = dueDateFromQuery(filters.dueOn);

    return this.prisma.jobPosting.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
  }

  async listInternal(companyId: string, canReadConfidential = false) {
    return this.prisma.jobPosting.findMany({
      where: this.visibleWhere({
        companyId,
        status: JobPostingStatus.PUBLISHED,
        sourceChannels: { array_contains: 'INTERNAL' },
        ...this.confidentialWhere(canReadConfidential),
      }),
      orderBy: { publishedAt: 'desc' },
      select: {
        id: true,
        title: true,
        description: true,
        slug: true,
        publishedAt: true,
        careerPortalEnabled: true,
        locationLabel: true,
        skills: true,
        minExperience: true,
        maxExperience: true,
        numberOfOpenings: true,
        showSalary: true,
        salaryMin: true,
        salaryMax: true,
        salaryCurrency: true,
        salaryFrequency: true,
      },
    }).then(rows => rows.map(row => this.withPublicFacts(row)));
  }

  async findOne(id: string, actor: JobPostingActorContext) {
    return this.findPostingForActor(id, actor);
  }

  async update(id: string, dto: UpdateJobPostingDto, actor: JobPostingActorContext) {
    const existing = await this.findPostingForActor(id, actor);
    this.assertNotClosed(existing);
    const before = this.snapshotPosting(existing);

    return this.prisma.$transaction(async tx => {
      const updated = await tx.jobPosting.update({
        where: { id },
        data: {
          title: dto.title,
          description: dto.description,
          careerPortalEnabled: dto.careerPortalEnabled,
          seoTitle: dto.seoTitle,
          seoDescription: dto.seoDescription,
          applicationFormSchema: this.toJsonValue(dto.applicationFormSchema),
          branding: this.toJsonValue(dto.branding),
          sourceChannels: this.toJsonValue(dto.sourceChannels),
          status: dto.status,
        },
      });
      const warnings = await this.syncPortalQueue(tx, before, updated);
      return warnings.length > 0 ? { ...updated, warnings } : updated;
    });
  }

  async publish(id: string, actor: JobPostingActorContext) {
    const posting = await this.findPostingForActor(id, actor);
    this.assertNotClosed(posting);

    // Republishing a job does not send it to portals again. HR publishes to
    // portals explicitly. A previous unpublish only queued closes.
    if (posting.status === JobPostingStatus.PUBLISHED) {
      return posting;
    }

    return this.prisma.jobPosting.update({
      where: { id },
      data: {
        status: JobPostingStatus.PUBLISHED,
        publishedAt: new Date(),
        unpublishedAt: null,
      },
    });
  }

  async unpublish(id: string, actor: JobPostingActorContext) {
    const existing = await this.findPostingForActor(id, actor);
    this.assertNotClosed(existing);
    const before = this.snapshotPosting(existing);
    return this.prisma.$transaction(async tx => {
      const updated = await tx.jobPosting.update({
        where: { id },
        data: {
          status: JobPostingStatus.UNPUBLISHED,
          unpublishedAt: new Date(),
        },
      });
      const warnings = await this.syncPortalQueue(tx, before, updated);
      return warnings.length > 0 ? { ...updated, warnings } : updated;
    });
  }

  async archive(id: string, actor: JobPostingActorContext) {
    const existing = await this.findPostingForActor(id, actor);
    this.assertNotClosed(existing);
    const before = this.snapshotPosting(existing);
    return this.prisma.$transaction(async tx => {
      const updated = await tx.jobPosting.update({
        where: { id },
        data: {
          status: JobPostingStatus.ARCHIVED,
          archivedAt: new Date(),
        },
      });
      const warnings = await this.syncPortalQueue(tx, before, updated);
      return warnings.length > 0 ? { ...updated, warnings } : updated;
    });
  }

  async close(id: string, actor: JobPostingActorContext) {
    const posting = await this.findPostingForActor(id, actor);
    return this.closePostingRecord(posting, actor);
  }

  async duplicate(id: string, actor: JobPostingActorContext) {
    const posting = await this.findPostingForActor(id, actor);
    if (posting.status !== JOB_CLOSED) {
      throw new BadRequestException('Only a closed posting can be duplicated');
    }
    const requisition = await this.prisma.jobRequisition.findFirst({
      where: { id: posting.requisitionId, companyId: posting.companyId },
      select: { status: true },
    });
    if (!requisition || (requisition.status !== 'APPROVED' && requisition.status !== 'OPEN')) {
      throw new BadRequestException(
        'The requisition is no longer approved or open, so this posting cannot be duplicated'
      );
    }
    const title = posting.title.trim().endsWith('(Copy)') ? posting.title.trim() : `${posting.title.trim()} (Copy)`;
    const slug = await this.generateUniqueSlug(title, 'draft');
    const data = {
      requisitionId: posting.requisitionId,
      companyId: posting.companyId,
      title,
      description: posting.description,
      slug,
      status: JobPostingStatus.DRAFT,
      careerPortalEnabled: false,
      seoTitle: posting.seoTitle,
      seoDescription: posting.seoDescription,
      applicationFormSchema: this.toJsonValue(posting.applicationFormSchema),
      branding: this.toJsonValue(posting.branding),
      sourceChannels: this.toJsonValue(posting.sourceChannels),
      boardSyncStatus: this.toJsonValue({}),
      createdByEmployeeId: actor.employeeId,
      jobType: posting.jobType,
      hiringType: posting.hiringType,
      jobLevel: posting.jobLevel,
      category: posting.category,
      numberOfOpenings: posting.numberOfOpenings,
      isConfidential: posting.isConfidential,
      dueDate: null,
      locationLabel: posting.locationLabel,
      skills: this.toJsonValue(posting.skills),
      minExperience: posting.minExperience,
      maxExperience: posting.maxExperience,
      salaryMin: posting.salaryMin,
      salaryMax: posting.salaryMax,
      salaryCurrency: posting.salaryCurrency,
      salaryFrequency: posting.salaryFrequency,
      showSalary: posting.showSalary,
    };
    return this.prisma.jobPosting.create({
      data: data as Prisma.JobPostingUncheckedCreateInput,
    });
  }

  async closeDuePostings(
    now = new Date(),
    options?: { lock?: 'redis' | 'unlocked-dev' }
  ): Promise<{ closed: number; postingIds: string[] }> {
    const run =
      typeof this.prisma.runAsSystem === 'function'
        ? <T>(work: () => Promise<T>) => this.prisma.runAsSystem(work)
        : <T>(work: () => Promise<T>) => work();
    return run(async () => {
      const companyIds = await this.adminConfigService.listCompanyIdsWithAutoCloseJobPostings();
      const postingIds: string[] = [];
      for (const companyId of companyIds) {
        const closedHere: string[] = [];
        const rows = await this.prisma.jobPosting.findMany({
          where: this.visibleWhere({
            companyId,
            dueDate: { not: null },
            status: { in: OPEN_FOR_DUE_DATE },
          }),
        });
        for (const row of rows) {
          if (!row.dueDate || !isPastDueDate(new Date(row.dueDate), now)) continue;
          await this.closePostingRecord(row, { companyId });
          closedHere.push(row.id);
          postingIds.push(row.id);
        }
        await this.rememberAutoCloseRun(companyId, {
          ranAt: new Date().toISOString(),
          asOf: now.toISOString(),
          closed: closedHere.length,
          postingIds: closedHere,
          lock: options?.lock ?? 'redis',
        });
      }
      return { closed: postingIds.length, postingIds };
    });
  }

  async runDevAutoClose(actor: JobPostingActorContext, nowIso: string) {
    if (!isDevRunnerEnabled()) {
      throw new NotFoundException();
    }
    this.requireActorCompanyId(actor);
    const now = new Date(nowIso);
    if (Number.isNaN(now.getTime())) {
      throw new BadRequestException('now must be an ISO date');
    }
    return this.closeDuePostings(now, { lock: 'unlocked-dev' });
  }

  async recordAutoCloseSkipped(message: string) {
    const list = this.adminConfigService.listCompanyIdsWithAutoCloseJobPostings;
    if (typeof list !== 'function') return;
    const companyIds = await list.call(this.adminConfigService);
    const ranAt = new Date().toISOString();
    for (const companyId of companyIds) {
      await this.rememberAutoCloseRun(companyId, {
        ranAt,
        asOf: ranAt,
        closed: 0,
        postingIds: [],
        lock: 'skipped',
        message,
      });
    }
  }

  async softDelete(id: string, actor: JobPostingActorContext) {
    const posting = await this.findPostingForActor(id, actor);
    await this.assertDeletable(posting);
    const data = { deletedAt: new Date() };
    const updated = await this.prisma.jobPosting.update({
      where: { id: posting.id },
      data: data as Prisma.JobPostingUpdateInput,
    });
    await this.recordAudit(actor, 'DELETE', posting.id, { deletedAt: true });
    return updated;
  }

  async softDeleteMany(ids: string[], actor: JobPostingActorContext) {
    const unique = [...new Set(ids)];
    const companyId = this.requireActorCompanyId(actor);
    return this.prisma.$transaction(async tx => {
      for (const id of unique) {
        const posting = await tx.jobPosting.findFirst({
          where: this.visibleWhere({ id, companyId }),
        });
        if (!posting) {
          throw new NotFoundException('Job posting not found');
        }
        await this.assertDeletable(posting, tx);
        const data = { deletedAt: new Date() };
        await tx.jobPosting.update({
          where: { id },
          data: data as Prisma.JobPostingUpdateInput,
        });
        await this.recordAudit(actor, 'DELETE', id, { deletedAt: true });
      }
      return { deleted: unique.length };
    });
  }

  async renderDescriptionPdf(id: string, actor: JobPostingActorContext, canReadConfidential: boolean) {
    const posting = await this.findPostingForActor(id, actor);
    if (posting.isConfidential && !canReadConfidential) {
      throw new NotFoundException('Job posting not found');
    }
    let buffer: Buffer;
    try {
      buffer = await renderJobDescriptionPdf(posting);
    } catch (error) {
      if (error instanceof UnsupportedPdfTextError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    const slug = String(posting.slug || 'job-description').replace(/[^a-z0-9-]+/gi, '-');
    return { buffer, filename: `${slug}.pdf` };
  }

  async activity(id: string, actor: JobPostingActorContext) {
    const posting = await this.findPostingForActor(id, actor);
    const audit = this.auditLogs ? await this.auditLogs.listForEntity(posting.companyId, posting.id) : [];
    const portalEvents = this.portalPostings
      ? await this.portalPostings.listEventsForJob(posting.companyId, posting.id)
      : [];
    return { audit, portalEvents };
  }

  getAutoClose(actor: JobPostingActorContext) {
    return this.adminConfigService.getAutoCloseJobPostings(this.requireActorCompanyId(actor));
  }

  setAutoClose(actor: JobPostingActorContext, enabled: boolean) {
    return this.adminConfigService.setAutoCloseJobPostings(this.requireActorCompanyId(actor), enabled);
  }

  private async closePostingRecord(
    posting: {
      id: string;
      companyId: string;
      status: JobPostingStatus;
      unpublishedAt?: Date | null;
    },
    actor: JobPostingActorContext
  ) {
    if (posting.status === JOB_CLOSED) return posting;
    const closedAt = new Date();
    const data = {
      status: JOB_CLOSED,
      careerPortalEnabled: false,
      closedAt,
      unpublishedAt: posting.unpublishedAt ?? closedAt,
    };
    const updated = await this.prisma.$transaction(async tx => {
      const next = await tx.jobPosting.update({
        where: { id: posting.id },
        data: data as Prisma.JobPostingUpdateInput,
      });
      if (this.portalPostings) {
        await this.portalPostings.closeSentForJob(tx, { id: posting.id, companyId: posting.companyId });
      }
      return next;
    });
    await this.recordAudit(actor, 'CLOSE', posting.id, { status: JOB_CLOSED });
    return updated;
  }

  private assertNotClosed(posting: { status: JobPostingStatus }) {
    if (posting.status === JOB_CLOSED) {
      throw new BadRequestException('A closed posting cannot be reopened');
    }
  }

  private async assertDeletable(
    posting: { id: string; companyId: string; status: JobPostingStatus },
    db: {
      jobPortalPosting: {
        findMany: (args: { where: Record<string, unknown> }) => Promise<Array<{ status: string; operation: string }>>;
      };
    } = this.prisma
  ) {
    const reasons: string[] = [];
    if (posting.status === JobPostingStatus.PUBLISHED) {
      reasons.push('The posting is still published. Close it before deleting it.');
    }
    const rows = await db.jobPortalPosting.findMany({
      where: {
        jobPostingId: posting.id,
        companyId: posting.companyId,
        status: { in: ['LIVE', 'SUBMITTED', 'PENDING'] },
      },
    });
    if (rows.some(row => row.status === 'PENDING' && row.operation === 'CLOSE')) {
      reasons.push('Portal close in progress.');
    }
    if (rows.some(row => row.status === 'LIVE' || row.status === 'SUBMITTED')) {
      reasons.push('A portal listing is still sent. Close it before deleting.');
    }
    if (rows.some(row => row.status === 'PENDING' && row.operation !== 'CLOSE')) {
      reasons.push('A portal listing is still queued. Close it before deleting.');
    }
    if (reasons.length > 0) {
      throw new BadRequestException(reasons.join(' '));
    }
  }

  private async rememberAutoCloseRun(
    companyId: string,
    record: {
      ranAt: string;
      asOf: string;
      closed: number;
      postingIds: string[];
      lock: 'redis' | 'unlocked-dev' | 'skipped';
      message?: string;
    }
  ) {
    const recordRun = this.adminConfigService.recordAutoCloseRun;
    if (typeof recordRun !== 'function') return;
    await recordRun.call(this.adminConfigService, companyId, record);
  }

  private async recordAudit(
    actor: JobPostingActorContext,
    action: string,
    entityId: string,
    newValue: Prisma.InputJsonValue
  ) {
    if (!this.auditLogs) return;
    await this.auditLogs.create({
      companyId: actor.companyId,
      userId: actor.userId,
      action,
      module: 'job-postings',
      entityType: 'JobPosting',
      entityId,
      newValue,
    });
  }

  private snapshotPosting(posting: {
    id: string;
    companyId: string;
    status: JobPostingStatus;
    title: string;
    description: string;
    slug: string;
    requisitionId: string;
  }) {
    return {
      id: posting.id,
      companyId: posting.companyId,
      status: posting.status,
      title: posting.title,
      description: posting.description,
      slug: posting.slug,
      requisitionId: posting.requisitionId,
    };
  }

  private async syncPortalQueue(
    tx: Prisma.TransactionClient,
    before: { id: string; companyId: string; status: JobPostingStatus; title: string; description: string; slug: string; requisitionId: string },
    updated: { id: string; companyId: string; status: JobPostingStatus; title: string; description: string; slug: string; requisitionId: string }
  ): Promise<string[]> {
    if (!this.portalPostings) return [];
    const warnings: string[] = [];
    const removed = updated.status === JobPostingStatus.UNPUBLISHED || updated.status === JobPostingStatus.ARCHIVED;
    if (removed && before.status !== updated.status) {
      warnings.push(...await this.portalPostings.closeForUnpublishedJob(tx, updated));
    }
    if (before.status === JobPostingStatus.PUBLISHED && updated.status === JobPostingStatus.PUBLISHED) {
      warnings.push(...await this.portalPostings.queueContentUpdate(tx, before, updated));
    }
    return warnings;
  }

  async syncToBoard(id: string, dto: SyncJobBoardDto, actor: JobPostingActorContext) {
    const posting = await this.findPostingForActor(id, actor);
    if (posting.isConfidential) {
      throw new BadRequestException('A confidential job cannot be published to a board');
    }
    const integration = dto.integrationId
      ? await this.prisma.integrationConfig.findFirst({
          where: {
            id: dto.integrationId,
            companyId: posting.companyId,
            isActive: true,
          },
        })
      : await this.prisma.integrationConfig.findFirst({
          where: {
            companyId: posting.companyId,
            isActive: true,
            syncEnabled: true,
            OR: [
              { name: { contains: dto.boardName, mode: 'insensitive' } },
              { provider: 'CUSTOM' },
            ],
          },
          orderBy: { updatedAt: 'desc' },
        });

    const endpoint = this.resolveBoardSyncEndpoint(dto.endpoint, integration?.config);
    if (!endpoint) {
      throw new BadRequestException('No endpoint configured for selected board sync');
    }

    const payload = {
      board: dto.boardName,
      job: {
        id: posting.id,
        title: posting.title,
        description: posting.description,
        slug: posting.slug,
        applyUrl: this.getCareerApplyUrl(posting.slug),
        publishedAt: posting.publishedAt,
      },
      schema: posting.applicationFormSchema,
      branding: posting.branding,
      sourceChannels: posting.sourceChannels,
      meta: dto.extraPayload || {},
      syncedAt: new Date().toISOString(),
    };

    let syncResult: Record<string, unknown>;
    try {
      // SECURITY (CWE-918 SSRF / CWE-522): route the outbound call through
      // sendIntegrationJsonRequest, which validates the destination with
      // assertSafeOutboundUrl AND follows redirects manually via
      // fetchWithValidatedRedirects (re-validating every hop) so a public
      // endpoint cannot 3xx-redirect the request — together with the stored
      // integration credentials — to an internal/metadata host.
      const response = await sendIntegrationJsonRequest({
        endpoint,
        config: integration?.config,
        label: `Job board sync for ${dto.boardName}`,
        method: 'POST',
        payload,
      });

      syncResult = {
        success: true,
        boardName: dto.boardName,
        syncedAt: new Date().toISOString(),
        endpoint: response.endpoint,
        response: response.response,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      syncResult = {
        success: false,
        boardName: dto.boardName,
        syncedAt: new Date().toISOString(),
        endpoint,
        error: errorMessage,
      };
    }

    const boardSyncStatus = this.mergeBoardSyncStatus(
      posting.boardSyncStatus,
      dto.boardName,
      syncResult
    );
    const updated = await this.prisma.jobPosting.update({
      where: { id },
      data: {
        boardSyncStatus: this.toJsonValue(boardSyncStatus),
      },
    });

    return {
      posting: updated,
      syncResult,
    };
  }

  async bulkSyncToBoards(id: string, dto: BulkBoardSyncDto, actor: JobPostingActorContext) {
    const results = [] as Array<Record<string, unknown>>;
    // De-duplicate by board name (case-insensitive, matching the boardSyncStatus
    // merge key) so a request cannot multiply the number of credential-bearing
    // outbound calls by repeating the same target.
    const seenBoards = new Set<string>();
    for (const board of dto.boards) {
      const boardKey = String(board.boardName || '')
        .trim()
        .toUpperCase();
      if (seenBoards.has(boardKey)) {
        continue;
      }
      seenBoards.add(boardKey);
      const result = await this.syncToBoard(id, board, actor);
      results.push(result);
    }
    return results;
  }

  private static readonly PUBLIC_LISTINGS_MAX_TAKE = 50;

  async getPublicListings(
    companyId?: string,
    pagination?: { take?: number; skip?: number },
    canReadConfidential = false
  ) {
    // SECURITY (A05 / CWE-770): this endpoint is public and unauthenticated. Without
    // a tenant scope it would scan every PUBLISHED posting across ALL tenants and run
    // per-row branding/form-definition lookups (an unbounded resource-allocation DoS).
    // Require a companyId so the result set is bounded to one tenant, and always cap
    // the page size.
    const normalizedCompanyId = String(companyId || '').trim();
    if (!normalizedCompanyId) {
      throw new BadRequestException('companyId is required');
    }

    const take = this.normalizePublicListingsTake(pagination?.take);
    const skip =
      pagination?.skip && Number.isFinite(pagination.skip) && pagination.skip > 0
        ? Math.floor(pagination.skip)
        : 0;

    const postings = await this.prisma.jobPosting.findMany({
      where: this.visibleWhere({
        status: JobPostingStatus.PUBLISHED,
        careerPortalEnabled: true,
        companyId: normalizedCompanyId,
        ...this.confidentialWhere(canReadConfidential),
      }),
      orderBy: { publishedAt: 'desc' },
      take,
      skip,
      select: {
        id: true,
        companyId: true,
        title: true,
        description: true,
        slug: true,
        seoTitle: true,
        seoDescription: true,
        applicationFormSchema: true,
        branding: true,
        publishedAt: true,
        locationLabel: true,
        skills: true,
        minExperience: true,
        maxExperience: true,
        numberOfOpenings: true,
        showSalary: true,
        salaryMin: true,
        salaryMax: true,
        salaryCurrency: true,
        salaryFrequency: true,
      },
    });

    // All postings belong to a single tenant now, so resolve the tenant-level
    // branding/form-definition fallback ONCE instead of per-posting (was N extra
    // queries per row).
    const customization = await this.adminConfigService.getCustomization(normalizedCompanyId);
    const tenantBranding = { ...customization.branding, ...customization.whiteLabeling };
    const fallbackFormSchema = await this.resolveApplicationFormSchema(normalizedCompanyId, null);

    return postings.map(posting => ({
      ...this.withPublicFacts(posting),
      applicationFormSchema: this.hasMeaningfulSchema(posting.applicationFormSchema)
        ? (posting.applicationFormSchema as Record<string, unknown>)
        : fallbackFormSchema,
      branding: {
        ...tenantBranding,
        ...(posting.branding &&
        typeof posting.branding === 'object' &&
        !Array.isArray(posting.branding)
          ? (posting.branding as Record<string, unknown>)
          : {}),
      },
    }));
  }

  private normalizePublicListingsTake(take?: number): number {
    const max = JobPostingsService.PUBLIC_LISTINGS_MAX_TAKE;
    if (take === undefined || !Number.isFinite(take) || take <= 0) {
      return max;
    }
    return Math.min(Math.floor(take), max);
  }

  private visibleWhere(where: Record<string, unknown>): Prisma.JobPostingWhereInput {
    return { ...where, deletedAt: null } as Prisma.JobPostingWhereInput;
  }

  private confidentialWhere(canReadConfidential: boolean) {
    return canReadConfidential ? {} : { isConfidential: false };
  }

  private money(value: unknown): string | null {
    if (value == null || value === '') return null;
    return String(value);
  }

  private skillList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  }

  private withPublicFacts<T extends { showSalary?: boolean | null; skills?: unknown; salaryMin?: unknown; salaryMax?: unknown; salaryCurrency?: unknown; salaryFrequency?: unknown }>(
    posting: T
  ) {
    const showSalary = posting.showSalary === true;
    return {
      ...posting,
      skills: this.skillList(posting.skills),
      salaryMin: showSalary ? this.money(posting.salaryMin) : null,
      salaryMax: showSalary ? this.money(posting.salaryMax) : null,
      salaryCurrency: showSalary ? posting.salaryCurrency ?? null : null,
      salaryFrequency: showSalary ? posting.salaryFrequency ?? null : null,
    };
  }

  private async requirePortalSelections(companyId: string, dto: CreateJobPostingDto) {
    if (!this.portalPostings) {
      throw new BadRequestException('Portal selections could not be checked');
    }
    return this.portalPostings.validatePortalSelections(
      companyId,
      dto.portalSelections,
      dto.isConfidential === true
    );
  }

  private publicSnapshot(
    dto: CreateJobPostingDto,
    requisition: {
      requiredSkills?: string[] | null;
      minExperience?: number | null;
      maxExperience?: number | null;
      minSalary?: { toString(): string } | string | number | null;
      maxSalary?: { toString(): string } | string | number | null;
      positions?: number | null;
      location?: { name?: string | null } | null;
    }
  ) {
    return {
      jobType: dto.jobType ?? null,
      hiringType: dto.hiringType ?? null,
      jobLevel: dto.jobLevel ?? null,
      category: dto.category ?? null,
      numberOfOpenings: dto.numberOfOpenings ?? requisition.positions ?? null,
      isConfidential: dto.isConfidential ?? false,
      dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
      locationLabel:
        dto.locationLabel !== undefined ? dto.locationLabel || null : requisition.location?.name ?? null,
      skills: dto.skills !== undefined ? dto.skills : requisition.requiredSkills ?? [],
      minExperience: dto.minExperience ?? requisition.minExperience ?? null,
      maxExperience: dto.maxExperience ?? requisition.maxExperience ?? null,
      salaryMin: this.money(dto.salaryMin ?? requisition.minSalary),
      salaryMax: this.money(dto.salaryMax ?? requisition.maxSalary),
      salaryCurrency: dto.salaryCurrency ?? null,
      salaryFrequency: dto.salaryFrequency ?? null,
      showSalary: dto.showSalary ?? false,
    };
  }

  private hasMeaningfulSchema(rawSchema: unknown): boolean {
    return (
      !!rawSchema &&
      typeof rawSchema === 'object' &&
      !Array.isArray(rawSchema) &&
      Object.keys(rawSchema as Record<string, unknown>).length > 0
    );
  }

  async getPublicListingBySlug(slug: string, canReadConfidential = false) {
    const posting = await this.prisma.jobPosting.findFirst({
      where: this.visibleWhere({
        slug,
        status: JobPostingStatus.PUBLISHED,
        careerPortalEnabled: true,
        ...this.confidentialWhere(canReadConfidential),
      }),
      select: {
        id: true,
        companyId: true,
        requisitionId: true,
        title: true,
        description: true,
        slug: true,
        applicationFormSchema: true,
        branding: true,
        sourceChannels: true,
        locationLabel: true,
        skills: true,
        minExperience: true,
        maxExperience: true,
        numberOfOpenings: true,
        showSalary: true,
        salaryMin: true,
        salaryMax: true,
        salaryCurrency: true,
        salaryFrequency: true,
      },
    });

    if (!posting) {
      throw new NotFoundException('Public job posting not found');
    }

    return {
      ...this.withPublicFacts(posting),
      applicationFormSchema: await this.resolveApplicationFormSchema(
        posting.companyId,
        posting.applicationFormSchema
      ),
      branding: await this.resolvePostingBranding(posting.companyId, posting.branding),
    };
  }

  async applyFromCareerPortal(
    slug: string,
    dto: CareerPortalApplicationDto,
    context: CareerPortalRequestContext = {},
    canReadConfidential = false
  ) {
    const posting = await this.getPublicListingBySlug(slug, canReadConfidential);
    const screeningResponses = await this.validateApplicationResponses(
      posting.companyId,
      posting.applicationFormSchema,
      dto.screeningResponses
    );
    await this.assertCareerPortalCaptcha(dto.captchaToken, context.ipAddress);

    const normalizedDto = this.normalizeCareerPortalApplicationDto(dto);
    const source = dto.source || CandidateSource.CAREER_PORTAL;

    if (this.isCareerPortalEmailVerificationRequired()) {
      return this.requestCareerPortalApplicationVerification(
        posting.id,
        posting.requisitionId,
        posting.companyId,
        normalizedDto,
        source,
        screeningResponses,
        context
      );
    }

    return this.createApplicationForPosting(
      posting.id,
      posting.requisitionId,
      posting.companyId,
      normalizedDto,
      source,
      screeningResponses
    );
  }

  async confirmCareerPortalApplication(token: string) {
    const normalizedToken = String(token || '').trim();
    if (!normalizedToken) {
      throw new BadRequestException('Verification token is required');
    }

    const verification = await this.prisma.careerPortalApplicationVerification.findUnique({
      where: { tokenHash: this.hashCareerPortalVerificationToken(normalizedToken) },
    });

    if (!verification || verification.verifiedAt) {
      throw new BadRequestException('Verification token is invalid or has already been used');
    }
    if (verification.expiresAt <= new Date()) {
      throw new BadRequestException('Verification token has expired');
    }

    const payload = this.parseStoredCareerPortalApplicationPayload(verification.payload);
    const result = await this.createApplicationForPosting(
      payload.jobPostingId,
      payload.requisitionId,
      payload.companyId,
      payload.application,
      payload.source,
      payload.screeningResponses
    );

    await this.prisma.careerPortalApplicationVerification.update({
      where: { id: verification.id },
      data: { verifiedAt: new Date() },
    });

    return {
      status: 'VERIFIED',
      verificationId: verification.id,
      postingId: result.postingId,
      applicationId: result.application.id,
    };
  }

  async sourceIntakeApplication(
    postingId: string,
    dto: SourceIntakeApplicationDto,
    actor: JobPostingActorContext
  ) {
    const posting = await this.findPostingForActor(postingId, actor);
    const screeningResponses = await this.validateApplicationResponses(
      posting.companyId,
      posting.applicationFormSchema,
      dto.screeningResponses
    );
    return this.createApplicationForPosting(
      posting.id,
      posting.requisitionId,
      posting.companyId,
      dto,
      dto.source,
      screeningResponses
    );
  }

  async searchTalentPool(
    postingId: string,
    dto: TalentPoolSearchDto,
    actor: JobPostingActorContext
  ) {
    const posting = await this.findPostingForActor(postingId, actor);

    const where: Prisma.CandidateWhereInput = {
      anonymizedAt: null,
      OR: [
        {
          applications: {
            some: {
              requisition: {
                companyId: posting.companyId,
              },
            },
          },
        },
        {
          referrals: {
            some: {
              requisition: {
                companyId: posting.companyId,
              },
            },
          },
        },
      ],
      ...(dto.skills?.length ? { skills: { hasSome: dto.skills } } : {}),
      ...(dto.tags?.length ? { tags: { hasSome: dto.tags } } : {}),
      ...(dto.source ? { source: dto.source } : {}),
    };

    if (dto.minExperience !== undefined || dto.maxExperience !== undefined) {
      where.totalExperience = {};
      if (dto.minExperience !== undefined) where.totalExperience.gte = dto.minExperience;
      if (dto.maxExperience !== undefined) where.totalExperience.lte = dto.maxExperience;
    }

    const candidates = await this.prisma.candidate.findMany({
      where,
      include: {
        _count: { select: { applications: true } },
      },
      orderBy: [{ totalExperience: 'desc' }, { createdAt: 'desc' }],
      take: dto.limit && dto.limit > 0 ? Math.min(dto.limit, 100) : 25,
    });

    return {
      postingId: posting.id,
      requisitionId: posting.requisitionId,
      candidates,
      total: candidates.length,
    };
  }

  async shareToSocial(id: string, dto: SocialShareDto, actor: JobPostingActorContext) {
    const posting = await this.findPostingForActor(id, actor);
    if (posting.isConfidential) {
      throw new BadRequestException('A confidential job cannot be shared');
    }
    const results: Array<Record<string, unknown>> = [];
    const applyUrl = this.getCareerApplyUrl(posting.slug);

    for (const platformRaw of dto.platforms) {
      const platform = this.normalizeSocialPlatform(platformRaw);
      const integration = await this.findSocialPostingIntegration(posting.companyId, platform);
      const manualShareUrl = this.buildPublicShareUrl(platform, applyUrl, posting.title);

      if (!integration) {
        results.push({
          platform,
          success: false,
          error: `No active named ${platform} social posting integration is configured`,
          manualShareUrl,
          sharedAt: new Date().toISOString(),
        });
        continue;
      }

      const endpoint = resolveIntegrationEndpoint(
        integration.config,
        this.getSocialPostingEndpointKeys(platform)
      );

      if (!endpoint) {
        results.push({
          platform,
          success: false,
          integrationId: integration.id,
          error: `No posting endpoint configured for ${platform} integration`,
          manualShareUrl,
          sharedAt: new Date().toISOString(),
        });
        continue;
      }

      try {
        const response = await sendIntegrationJsonRequest({
          endpoint,
          config: integration.config,
          label: `${platform} social posting`,
          method:
            readIntegrationString(asIntegrationConfig(integration.config).postMethod) || 'POST',
          payload: this.buildSocialPostingPayload(
            platform,
            posting,
            applyUrl,
            dto.message,
            integration.config
          ),
        });

        results.push({
          platform,
          success: true,
          integrationId: integration.id,
          endpoint: response.endpoint,
          response: response.response,
          sharedAt: new Date().toISOString(),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push({
          platform,
          success: false,
          integrationId: integration.id,
          endpoint,
          error: message,
          manualShareUrl,
          sharedAt: new Date().toISOString(),
        });
      }
    }

    const existingStatus =
      posting.boardSyncStatus &&
      typeof posting.boardSyncStatus === 'object' &&
      !Array.isArray(posting.boardSyncStatus)
        ? { ...(posting.boardSyncStatus as Record<string, unknown>) }
        : {};
    existingStatus.SOCIAL = results;

    await this.prisma.jobPosting.update({
      where: { id },
      data: {
        boardSyncStatus: this.toJsonValue(existingStatus),
      },
    });

    return {
      postingId: posting.id,
      results,
    };
  }

  private async findSocialPostingIntegration(companyId: string, platform: string) {
    const aliases = this.getSocialPlatformAliases(platform);

    return this.prisma.integrationConfig.findFirst({
      where: {
        companyId,
        isActive: true,
        syncEnabled: true,
        OR: aliases.map(alias => ({ name: { contains: alias, mode: 'insensitive' } })),
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  private normalizeSocialPlatform(value: string) {
    const normalized = value
      .trim()
      .replace(/[^a-z0-9]/gi, '')
      .toUpperCase();
    if (normalized === 'X') {
      return 'TWITTER';
    }
    return normalized;
  }

  private getSocialPlatformAliases(platform: string) {
    const aliases: Record<string, string[]> = {
      LINKEDIN: ['LinkedIn'],
      FACEBOOK: ['Facebook', 'Meta'],
      TWITTER: ['Twitter', 'X'],
    };

    return aliases[platform] || [platform];
  }

  private getSocialPostingEndpointKeys(platform: string) {
    const platformKey = platform.toLowerCase();
    return [
      `${platformKey}PostEndpoint`,
      `${platformKey}ShareEndpoint`,
      'socialPostEndpoint',
      'postEndpoint',
      'shareEndpoint',
      'syncEndpoint',
      'endpoint',
    ];
  }

  private buildSocialPostingPayload(
    platform: string,
    posting: { id: string; title: string; description: string; publishedAt: Date | null },
    applyUrl: string,
    message: string | undefined,
    config: unknown
  ) {
    const cfg = asIntegrationConfig(config);
    const body = message || `Hiring for ${posting.title}. Apply at ${applyUrl}`;

    return {
      platform,
      message: body,
      authorUrn: readIntegrationString(cfg.authorUrn || cfg.organizationUrn),
      pageId: readIntegrationString(cfg.pageId),
      job: {
        id: posting.id,
        title: posting.title,
        description: posting.description,
        applyUrl,
        publishedAt: posting.publishedAt,
      },
      content: {
        title: posting.title,
        url: applyUrl,
      },
    };
  }

  private mergeBoardSyncStatus(
    current: unknown,
    boardName: string,
    boardResult: Record<string, unknown>
  ): Record<string, unknown> {
    const base =
      current && typeof current === 'object' && !Array.isArray(current)
        ? { ...(current as Record<string, unknown>) }
        : {};

    base[boardName.toUpperCase()] = boardResult;
    return base;
  }

  private static readonly BOARD_SYNC_ENDPOINT_CONFIG_KEYS = [
    'syncEndpoint',
    'webhookUrl',
    'endpoint',
    'baseUrl',
    'host',
  ];

  /**
   * Resolve the outbound endpoint for a job-board sync.
   *
   * SECURITY (CWE-918 SSRF / CWE-522 credential exfiltration): the board sync
   * forwards the stored integration credentials (Authorization / x-api-key via
   * resolveIntegrationHeaders inside sendIntegrationJsonRequest). A caller-supplied
   * `dto.endpoint` must therefore NOT be honoured as a free-standing override — that
   * lets an authenticated MANAGER/HR exfiltrate the board's OAuth token / API key to
   * an arbitrary host (and pivot SSRF). Mirroring the BGV hardening, we always prefer
   * the endpoint configured on the trusted integration record; a caller override is
   * honoured ONLY when its host is allow-listed (matches a host already configured on
   * the integration, an explicit `allowedHosts`/`allowedSyncHosts` config list, or the
   * JOB_BOARD_SYNC_ALLOWED_HOSTS env allowlist). Otherwise it is rejected and
   * credentials are never sent.
   */
  private resolveBoardSyncEndpoint(
    requestedEndpoint: string | undefined,
    config: unknown
  ): string | null {
    const configuredEndpoint = resolveIntegrationEndpoint(
      config,
      JobPostingsService.BOARD_SYNC_ENDPOINT_CONFIG_KEYS
    );

    const requested = readIntegrationString(requestedEndpoint);
    if (!requested) {
      return configuredEndpoint ?? null;
    }

    const requestedHost = this.extractHost(requested);
    if (!requestedHost) {
      throw new BadRequestException('Invalid job board sync endpoint');
    }

    const allowedHosts = this.collectAllowedBoardSyncHosts(config, configuredEndpoint);
    if (!allowedHosts.has(requestedHost)) {
      throw new BadRequestException(
        'Job board sync endpoint host is not allow-listed for this integration'
      );
    }

    return requested;
  }

  private collectAllowedBoardSyncHosts(config: unknown, configuredEndpoint?: string): Set<string> {
    const hosts = new Set<string>();

    const configuredHost = this.extractHost(configuredEndpoint);
    if (configuredHost) {
      hosts.add(configuredHost);
    }

    const cfg = asIntegrationConfig(config);

    // Hosts of every endpoint configured on the trusted integration record.
    for (const key of JobPostingsService.BOARD_SYNC_ENDPOINT_CONFIG_KEYS) {
      const host = this.extractHost(readIntegrationString(cfg[key]));
      if (host) {
        hosts.add(host);
      }
    }

    // Explicit per-integration allow-lists (host names or full URLs accepted).
    for (const key of ['allowedSyncHosts', 'allowedHosts']) {
      const value = cfg[key];
      if (Array.isArray(value)) {
        for (const entry of value) {
          const host =
            this.extractHost(readIntegrationString(entry)) || readIntegrationString(entry);
          if (host) {
            hosts.add(host.toLowerCase());
          }
        }
      }
    }

    // Global env allow-list (comma-separated host names).
    const envAllowList = readIntegrationString(process.env.JOB_BOARD_SYNC_ALLOWED_HOSTS);
    if (envAllowList) {
      for (const entry of envAllowList.split(',')) {
        const host = this.extractHost(entry.trim()) || entry.trim().toLowerCase();
        if (host) {
          hosts.add(host);
        }
      }
    }

    return hosts;
  }

  private extractHost(value: string | undefined): string | undefined {
    const normalized = readIntegrationString(value);
    if (!normalized) {
      return undefined;
    }
    try {
      return new URL(normalized).hostname.toLowerCase();
    } catch {
      return undefined;
    }
  }

  private static readonly SLUG_SUFFIX_MAX_ATTEMPTS = 25;

  private async generateUniqueSlug(title: string, requisitionCode: string) {
    const normalizedBase = `${title}-${requisitionCode}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);

    let candidate = normalizedBase;
    let suffix = 1;

    // Cap the deterministic suffix probing so the loop can never spin unbounded
    // (e.g. under heavy contention); fall back to a randomised suffix that is
    // effectively collision-free. The create() caller additionally retries on a
    // P2002 race between this check and the insert.
    for (; suffix <= JobPostingsService.SLUG_SUFFIX_MAX_ATTEMPTS; suffix += 1) {
      const exists = await this.prisma.jobPosting.findUnique({
        where: { slug: candidate },
        select: { id: true },
      });
      if (!exists) {
        return candidate;
      }
      candidate = `${normalizedBase}-${suffix + 1}`;
    }

    return `${normalizedBase}-${randomBytes(4).toString('hex')}`;
  }

  private resolveActorCompanyId(actor: JobPostingActorContext, requestedCompanyId?: string) {
    const actorCompanyId = this.requireActorCompanyId(actor);
    const normalizedRequestedCompanyId = String(requestedCompanyId || '').trim();

    if (normalizedRequestedCompanyId && normalizedRequestedCompanyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }

    return actorCompanyId;
  }

  private assertCompanyAccess(companyId: string, actor: JobPostingActorContext) {
    const actorCompanyId = this.requireActorCompanyId(actor);
    const normalizedCompanyId = String(companyId || '').trim();

    if (!normalizedCompanyId) {
      throw new BadRequestException('companyId is required');
    }

    if (normalizedCompanyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }

    return normalizedCompanyId;
  }

  private requireActorCompanyId(actor: JobPostingActorContext) {
    const companyId = String(actor?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required');
    }
    return companyId;
  }

  private async findPostingForActor(id: string, actor: JobPostingActorContext) {
    const companyId = this.requireActorCompanyId(actor);
    const posting = await this.prisma.jobPosting.findFirst({
      where: this.visibleWhere({ id, companyId }),
    });

    if (!posting) {
      throw new NotFoundException('Job posting not found');
    }

    return posting;
  }

  private async createApplicationForPosting(
    postingId: string,
    requisitionId: string,
    companyId: string,
    dto: CareerPortalApplicationDto,
    source: CandidateSource,
    screeningResponses: Record<string, unknown>
  ) {
    const { candidate, application } = await this.persistApplicationForPosting(
      this.prisma,
      postingId,
      requisitionId,
      companyId,
      dto,
      source,
      screeningResponses
    );

    await this.notificationsService.sendSystemNotification({
      subject: `Application received: ${application.requisition.title}`,
      message: [
        `Hello ${application.candidate.firstName} ${application.candidate.lastName},`,
        '',
        `We have received your application for ${application.requisition.title}.`,
        `Application reference: ${application.id}`,
        '',
        'Our recruitment team will review your profile and share next steps.',
      ].join('\n'),
      emailRecipients: [application.candidate.email],
      companyId,
      templateCode: 'RECRUITMENT_APPLICATION_RECEIVED',
      emailTemplate: 'application-received',
      templateVariables: {
        candidateName: `${application.candidate.firstName} ${application.candidate.lastName}`.trim(),
        firstName: application.candidate.firstName,
        lastName: application.candidate.lastName,
        jobTitle: application.requisition.title,
        requisitionCode: application.requisition.requisitionCode,
        applicationId: application.id,
      },
      trace: {
        event: 'application-received',
        entityType: 'application',
        entityId: application.id,
        companyId,
      },
    });

    return {
      postingId,
      candidate,
      application,
      status: 'APPLIED',
    };
  }

  private async requestCareerPortalApplicationVerification(
    jobPostingId: string,
    requisitionId: string,
    companyId: string,
    dto: CareerPortalApplicationDto,
    source: CandidateSource,
    screeningResponses: Record<string, unknown>,
    context: CareerPortalRequestContext
  ) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.getCareerPortalVerificationTtlMs());
    const verificationPayload = {
      jobPostingId,
      requisitionId,
      companyId,
      source,
      screeningResponses,
      application: dto,
    } as unknown as Prisma.InputJsonValue;

    await this.prisma.careerPortalApplicationVerification.create({
      data: {
        jobPostingId,
        companyId,
        email: dto.email.trim().toLowerCase(),
        tokenHash: this.hashCareerPortalVerificationToken(token),
        payload: verificationPayload,
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
        expiresAt,
      },
    });

    const verificationUrl = this.buildCareerPortalVerificationUrl(token);
    await this.notificationsService.sendSystemNotification({
      subject: 'Verify your application email address',
      message: [
        `Hello ${dto.firstName} ${dto.lastName},`,
        '',
        'Please verify your email address to complete your application.',
        verificationUrl,
        '',
        `This link expires at ${expiresAt.toISOString()}.`,
      ].join('\n'),
      emailRecipients: [dto.email],
      companyId,
      templateCode: 'CAREER_PORTAL_APPLICATION_VERIFY_EMAIL',
      templateVariables: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        verificationUrl,
        expiresAt: expiresAt.toISOString(),
      },
    });

    return {
      status: 'VERIFICATION_PENDING',
      verificationRequired: true,
      expiresAt: expiresAt.toISOString(),
      email: this.maskEmailAddress(dto.email),
    };
  }

  private async persistApplicationForPosting(
    client: Prisma.TransactionClient | PrismaService,
    postingId: string,
    requisitionId: string,
    companyId: string,
    dto: CareerPortalApplicationDto,
    source: CandidateSource,
    screeningResponses: Record<string, unknown>
  ) {
    const candidate = await this.createOrUpdateCandidateForPosting(
      client,
      companyId,
      dto,
      source
    );

    const existing = await client.jobApplication.findUnique({
      where: {
        candidateId_requisitionId: {
          candidateId: candidate.id,
          requisitionId,
        },
      },
    });

    if (existing) {
      throw new ConflictException('Application already exists for this candidate and job posting');
    }

    const application = await client.jobApplication.create({
      data: {
        candidateId: candidate.id,
        requisitionId,
        stage: ApplicationStage.APPLIED,
        status: ApplicationStatus.ACTIVE,
        screeningResponses: this.toJsonValue(screeningResponses),
        acknowledgedAt: new Date(),
        remarks: dto.availabilityDate
          ? `Availability date: ${new Date(dto.availabilityDate).toISOString()}`
          : undefined,
      },
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
        requisition: { select: { id: true, title: true, requisitionCode: true, companyId: true } },
      },
    });

    return { candidate, application, postingId };
  }

  private async createOrUpdateCandidateForPosting(
    client: Prisma.TransactionClient | PrismaService,
    companyId: string,
    dto: CareerPortalApplicationDto,
    source: CandidateSource
  ) {
    const candidateEmail = dto.email.trim().toLowerCase();

    // SECURITY (CWE-639 mass-assignment / A01): the apply flow is reachable
    // unauthenticated (career portal). Candidate email is unique PER TENANT, so
    // the lookup MUST be scoped by companyId — otherwise an anonymous request
    // could resolve and overwrite another tenant's candidate by email.
    const existing = await client.candidate.findFirst({
      where: { companyId, email: candidateEmail },
    });

    if (!existing) {
      return client.candidate.create({
        data: {
          companyId,
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: candidateEmail,
          phone: dto.phone,
          resumeUrl: dto.resumeUrl,
          portfolioUrl: dto.portfolioUrl,
          linkedInUrl: dto.linkedInUrl,
          skills: dto.skills || [],
          source,
          sourceDetail: source,
          tags: [],
        },
      });
    }

    // SECURITY: never blindly overwrite an existing candidate's profile from an
    // (anonymous) apply request — that allows silent PII tampering and resume URL
    // repointing (CWE-639). Only fill fields that are currently empty; established
    // identity/profile/source attribution is preserved.
    const fillData = this.buildCandidateFillData(existing, dto, source);
    if (Object.keys(fillData).length === 0) {
      return existing;
    }

    return client.candidate.update({
      where: { id: existing.id },
      data: fillData,
    });
  }

  /**
   * Build a NON-destructive update payload for an existing candidate: only fill
   * fields that are currently empty so an unauthenticated career-portal apply can
   * never overwrite an existing candidate's name/phone/resume/portfolio/links or
   * rewrite their source attribution.
   */
  private buildCandidateFillData(
    existing: {
      phone?: string | null;
      resumeUrl?: string | null;
      portfolioUrl?: string | null;
      linkedInUrl?: string | null;
      skills?: string[] | null;
    },
    dto: CareerPortalApplicationDto,
    _source: CandidateSource
  ): Prisma.CandidateUpdateInput {
    const data: Prisma.CandidateUpdateInput = {};

    const isBlank = (value?: string | null) => !value || !String(value).trim();

    if (isBlank(existing.phone) && dto.phone) {
      data.phone = dto.phone;
    }
    if (isBlank(existing.resumeUrl) && dto.resumeUrl) {
      data.resumeUrl = dto.resumeUrl;
    }
    if (isBlank(existing.portfolioUrl) && dto.portfolioUrl) {
      data.portfolioUrl = dto.portfolioUrl;
    }
    if (isBlank(existing.linkedInUrl) && dto.linkedInUrl) {
      data.linkedInUrl = dto.linkedInUrl;
    }
    if ((!existing.skills || existing.skills.length === 0) && dto.skills && dto.skills.length > 0) {
      data.skills = dto.skills;
    }

    return data;
  }

  private buildPublicShareUrl(platform: string, applyUrl: string, title: string) {
    const encodedApplyUrl = encodeURIComponent(applyUrl);
    const text = encodeURIComponent(`Apply for ${title}`);

    switch (platform) {
      case 'LINKEDIN':
        return `https://www.linkedin.com/sharing/share-offsite/?url=${encodedApplyUrl}`;
      case 'FACEBOOK':
        return `https://www.facebook.com/sharer/sharer.php?u=${encodedApplyUrl}`;
      case 'TWITTER':
      case 'X':
        return `https://x.com/intent/tweet?text=${text}&url=${encodedApplyUrl}`;
      default:
        return applyUrl;
    }
  }

  private getCareerApplyUrl(slug: string) {
    return buildCareerApplyUrl(slug);
  }

  private async resolvePostingBranding(companyId: string, rawBranding: unknown) {
    const customization = await this.adminConfigService.getCustomization(companyId);
    return {
      ...customization.branding,
      ...customization.whiteLabeling,
      ...(rawBranding && typeof rawBranding === 'object' && !Array.isArray(rawBranding)
        ? (rawBranding as Record<string, unknown>)
        : {}),
    };
  }

  private async resolveApplicationFormSchema(companyId: string, rawSchema: unknown) {
    if (
      rawSchema &&
      typeof rawSchema === 'object' &&
      !Array.isArray(rawSchema) &&
      Object.keys(rawSchema as Record<string, unknown>).length > 0
    ) {
      return rawSchema as Record<string, unknown>;
    }

    const form = await this.adminConfigService.findActiveFormDefinition(companyId, {
      keys: ['CAREER_PORTAL_APPLICATION', 'JOB_APPLICATION', 'RECRUITMENT_APPLICATION'],
      modules: ['RECRUITMENT', 'JOB_POSTINGS', 'JOB_APPLICATIONS', 'CAREERS'],
    });

    return form;
  }

  private async validateApplicationResponses(
    companyId: string,
    formSchema: unknown,
    rawResponses: unknown
  ) {
    const responses =
      rawResponses && typeof rawResponses === 'object' && !Array.isArray(rawResponses)
        ? (rawResponses as Record<string, unknown>)
        : {};
    const schema = await this.resolveApplicationFormSchema(companyId, formSchema);
    const schemaRecord =
      schema && typeof schema === 'object' && !Array.isArray(schema)
        ? (schema as Record<string, unknown>)
        : null;

    if (schemaRecord && Array.isArray(schemaRecord.sections)) {
      return this.adminConfigService.validateFormResponses(
        schema as ReturnType<AdminConfigService['normalizeForm']>,
        responses
      );
    }

    if (schemaRecord && Array.isArray(schemaRecord.fields)) {
      return this.validateFlatFieldResponses(
        schemaRecord.fields as Array<Record<string, unknown>>,
        responses
      );
    }

    return responses;
  }

  private validateFlatFieldResponses(
    fields: Array<Record<string, unknown>>,
    responses: Record<string, unknown>
  ) {
    const sanitized: Record<string, unknown> = {};

    for (const field of fields) {
      const id = typeof field.id === 'string' ? field.id : '';
      if (!id) {
        continue;
      }
      const label = typeof field.label === 'string' ? field.label : id;
      const required = field.required === true;
      const value = responses[id];
      const normalized = typeof value === 'string' ? value.trim() : value;

      if (required && (normalized === undefined || normalized === null || normalized === '')) {
        throw new BadRequestException(`${label} is required`);
      }

      if (normalized !== undefined && normalized !== null && normalized !== '') {
        sanitized[id] = normalized;
      }
    }

    return sanitized;
  }

  private normalizeCareerPortalApplicationDto(
    dto: CareerPortalApplicationDto
  ): CareerPortalApplicationDto {
    return {
      firstName: dto.firstName.trim(),
      lastName: dto.lastName.trim(),
      email: dto.email.trim().toLowerCase(),
      phone: dto.phone?.trim() || undefined,
      resumeUrl: dto.resumeUrl?.trim() || undefined,
      portfolioUrl: dto.portfolioUrl?.trim() || undefined,
      linkedInUrl: dto.linkedInUrl?.trim() || undefined,
      skills: Array.isArray(dto.skills)
        ? dto.skills.map(skill => skill.trim()).filter(Boolean)
        : [],
      source: dto.source,
      screeningResponses: dto.screeningResponses,
      availabilityDate: dto.availabilityDate,
    };
  }

  private isCareerPortalEmailVerificationRequired() {
    return (
      String(this.configService.get<string>('CAREER_PORTAL_REQUIRE_EMAIL_VERIFICATION') || '')
        .trim()
        .toLowerCase() === 'true'
    );
  }

  private getCareerPortalVerificationTtlMs() {
    const rawValue = Number(
      this.configService.get<string>('CAREER_PORTAL_EMAIL_VERIFICATION_TTL_MINUTES') || 30
    );
    const ttlMinutes = Number.isFinite(rawValue) && rawValue > 0 ? rawValue : 30;
    return ttlMinutes * 60 * 1000;
  }

  private buildCareerPortalVerificationUrl(token: string) {
    const appBaseUrl = String(this.configService.get<string>('APP_BASE_URL') || '')
      .trim()
      .replace(/\/$/, '');
    if (!appBaseUrl) {
      throw new BadRequestException(
        'APP_BASE_URL must be configured when career portal email verification is enabled'
      );
    }

    const apiPrefix = String(this.configService.get<string>('API_PREFIX') || '')
      .trim()
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
    const basePath = apiPrefix ? `${appBaseUrl}/${apiPrefix}` : appBaseUrl;
    return `${basePath}/job-postings/public/applications/verify?token=${encodeURIComponent(token)}`;
  }

  private hashCareerPortalVerificationToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private parseStoredCareerPortalApplicationPayload(
    payload: unknown
  ): StoredCareerPortalApplicationPayload {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('Stored application verification payload is invalid');
    }

    const data = payload as Partial<StoredCareerPortalApplicationPayload>;
    if (
      typeof data.jobPostingId !== 'string' ||
      typeof data.requisitionId !== 'string' ||
      typeof data.companyId !== 'string' ||
      typeof data.source !== 'string' ||
      !data.application ||
      typeof data.application !== 'object' ||
      Array.isArray(data.application)
    ) {
      throw new BadRequestException('Stored application verification payload is incomplete');
    }

    return {
      jobPostingId: data.jobPostingId,
      requisitionId: data.requisitionId,
      companyId: data.companyId,
      source: data.source as CandidateSource,
      screeningResponses:
        data.screeningResponses &&
        typeof data.screeningResponses === 'object' &&
        !Array.isArray(data.screeningResponses)
          ? (data.screeningResponses as Record<string, unknown>)
          : {},
      application: data.application as Omit<CareerPortalApplicationDto, 'captchaToken'>,
    };
  }

  private maskEmailAddress(email: string) {
    const [localPart = '', domain = ''] = email.trim().split('@');
    if (!localPart || !domain) {
      return email;
    }
    const visiblePrefix = localPart.slice(0, 2);
    return `${visiblePrefix}${'*'.repeat(Math.max(1, localPart.length - visiblePrefix.length))}@${domain}`;
  }

  private async assertCareerPortalCaptcha(captchaToken?: string, remoteIp?: string) {
    const secret = String(
      this.configService.get<string>('CAREER_PORTAL_CAPTCHA_SECRET') || ''
    ).trim();
    if (!secret) {
      return;
    }

    if (!captchaToken || !captchaToken.trim()) {
      throw new BadRequestException('CAPTCHA verification is required');
    }

    const verifyUrl = String(
      this.configService.get<string>('CAREER_PORTAL_CAPTCHA_VERIFY_URL') ||
        'https://challenges.cloudflare.com/turnstile/v0/siteverify'
    ).trim();

    const body = new URLSearchParams({
      secret,
      response: captchaToken.trim(),
    });
    if (remoteIp) {
      body.set('remoteip', remoteIp);
    }

    const response = await fetch(verifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!response.ok) {
      throw new BadRequestException('CAPTCHA verification failed');
    }

    const payload = (await response.json()) as { success?: boolean };
    if (payload.success !== true) {
      throw new BadRequestException('CAPTCHA verification failed');
    }
  }

  private toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }
}
