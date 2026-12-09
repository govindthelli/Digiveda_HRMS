import { createHash, randomBytes } from 'crypto';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { JobPortalOperation, JobPortalPostingStatus, Prisma } from '@prisma/client';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma';
import { requireTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { IntegrationsService } from '../integrations/integrations.service';
import { LinkedInFeedAdapter } from './adapters/linkedin-feed.adapter';
import { buildLinkedInFeedXml, LinkedInFeedJob } from './linkedin-feed-xml';
import { JobPortalPostingsService } from './job-portal-postings.service';

/** Previous plaintext stops matching as soon as the stored hash is replaced. */
export const LINKEDIN_FEED_TOKEN_GRACE_MS = 0;
export const LINKEDIN_FEED_CACHE_MS = 5 * 60 * 1000;
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43,}$/;

@Injectable()
export class LinkedInFeedService {
  private readonly cache = new Map<string, { xml: string; expiresAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly postings: JobPortalPostingsService,
    private readonly integrations: IntegrationsService,
    private readonly linkedIn: LinkedInFeedAdapter
  ) {}

  async createOrRotate(user?: AuthenticatedUser) {
    const companyId = requireTenantScopeCompanyId(user, 'Company context is required');
    if (!companyId) {
      throw new ForbiddenException('A company is required to issue a LinkedIn feed token');
    }
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    const tokenHash = this.hashToken(token);
    const tokenPrefix = token.slice(0, 8);
    const existing = await this.prisma.jobPortalFeedToken.findFirst({
      where: { companyId },
    });
    const saved = existing
      ? await this.prisma.jobPortalFeedToken.update({
          where: { id: existing.id },
          data: { tokenHash, tokenPrefix, rotatedAt: new Date(), revokedAt: null },
        })
      : await this.prisma.jobPortalFeedToken.create({
          data: { companyId, tokenHash, tokenPrefix },
        });
    this.dropCompanyCache(companyId);
    return {
      data: {
        token,
        prefix: saved.tokenPrefix,
        createdAt: saved.createdAt,
        rotatedAt: saved.rotatedAt,
      },
    };
  }

  async describe(user?: AuthenticatedUser) {
    const companyId = requireTenantScopeCompanyId(user, 'Company context is required');
    if (!companyId) return { data: { exists: false, prefix: null, createdAt: null, rotatedAt: null } };
    const row = await this.prisma.jobPortalFeedToken.findFirst({
      where: { companyId, revokedAt: null },
      select: { tokenPrefix: true, createdAt: true, rotatedAt: true },
    });
    if (!row) return { data: { exists: false, prefix: null, createdAt: null, rotatedAt: null } };
    return {
      data: {
        exists: true,
        prefix: row.tokenPrefix,
        createdAt: row.createdAt,
        rotatedAt: row.rotatedAt,
      },
    };
  }

  async render(tokenParam: string): Promise<string | null> {
    const token = tokenParam.endsWith('.xml') ? tokenParam.slice(0, -'.xml'.length) : '';
    if (!TOKEN_PATTERN.test(token)) return null;
    const tokenHash = this.hashToken(token);
    const record = await this.prisma.runAsSystem(() => this.prisma.jobPortalFeedToken.findFirst({
      where: { tokenHash, revokedAt: null },
      select: { companyId: true },
    }));
    if (!record?.companyId) return null;
    const companyId = record.companyId;
    const cacheKey = await this.cacheStamp(companyId);
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.xml;
    const xml = await this.build(companyId);
    this.cache.set(cacheKey, { xml, expiresAt: Date.now() + LINKEDIN_FEED_CACHE_MS });
    return xml;
  }

  /**
   * The key is derived from the database, so another API process sees a close,
   * edit, disable, or sandbox switch on its next fetch without a shared cache.
   * The TTL only covers a clock that does not move updatedAt.
   */
  private async cacheStamp(companyId: string): Promise<string> {
    const [connections, postings, jobs] = await this.prisma.runAsSystem(() => Promise.all([
      this.prisma.integrationConfig.findMany({
        where: { companyId, provider: 'LINKEDIN', category: 'JOB_PORTAL' },
        select: { id: true, isActive: true, updatedAt: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.jobPortalPosting.aggregate({
        where: { companyId },
        _count: { _all: true },
        _max: { updatedAt: true },
      }),
      this.prisma.jobPosting.aggregate({
        where: { companyId, jobPortalPostings: { some: { companyId } } },
        _max: { updatedAt: true },
      }),
    ]));
    const connectionKey = connections.map(row => `${row.id}:${row.isActive}:${row.updatedAt.toISOString()}`).join('|');
    const postingAt = postings._max.updatedAt ? postings._max.updatedAt.toISOString() : '';
    const jobAt = jobs._max.updatedAt ? jobs._max.updatedAt.toISOString() : '';
    return `${companyId}:${connectionKey}:n${postings._count._all}:p${postingAt}:j${jobAt}`;
  }

  private dropCompanyCache(companyId: string) {
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${companyId}:`)) this.cache.delete(key);
    }
  }

  private async build(companyId: string): Promise<string> {
    const rows = await this.prisma.runAsSystem(() => this.prisma.jobPortalPosting.findMany({
      where: {
        companyId,
        portalCode: 'LINKEDIN',
        status: { in: [JobPortalPostingStatus.PENDING, JobPortalPostingStatus.SUBMITTED, JobPortalPostingStatus.LIVE] },
        operation: { not: JobPortalOperation.CLOSE },
        jobPosting: {
          companyId,
          status: 'PUBLISHED',
          careerPortalEnabled: true,
          isConfidential: false,
          ...({ deletedAt: null } as Prisma.JobPostingWhereInput),
        },
        integrationConfig: { companyId, provider: 'LINKEDIN', category: 'JOB_PORTAL', isActive: true },
      },
      include: {
        jobPosting: true,
        integrationConfig: true,
      },
    }));
    const jobs: LinkedInFeedJob[] = [];
    const failures: Array<{ id: string; operation: JobPortalOperation; status: JobPortalPostingStatus; message: string }> = [];
    for (const row of rows) {
      if (row.jobPosting.companyId !== companyId || row.integrationConfig.companyId !== companyId) continue;
      const config = await this.integrations.decryptJobPortalConfig(row.integrationConfig.config);
      if (String(config.adapterMode || '').toUpperCase() !== 'PRODUCTION') continue;
      if (config.feedEnabled !== true) continue;
      const requisition = await this.prisma.runAsSystem(() => this.prisma.jobRequisition.findFirst({
        where: { id: row.jobPosting.requisitionId, companyId },
        include: { location: true },
      }));
      const company = await this.prisma.runAsSystem(() => this.prisma.company.findFirst({
        where: { id: companyId },
        select: { name: true, website: true, logo: true },
      }));
      if (!requisition || !company) {
        failures.push({ id: row.id, operation: row.operation, status: row.status, message: 'Job requisition or company was not found' });
        continue;
      }
      const portalOptions = row.portalOptions && typeof row.portalOptions === 'object' && !Array.isArray(row.portalOptions)
        ? row.portalOptions as Record<string, unknown>
        : {};
      let applyUrl = '';
      try {
        applyUrl = this.postings.applyUrlFor(row.jobPosting.slug);
      } catch {
        applyUrl = '';
      }
      const portalJob = this.postings.buildPortalJob(
        row.jobPosting,
        requisition,
        company,
        config,
        portalOptions,
        applyUrl
      );
      const errors = this.linkedIn.validateJob(portalJob, {
        id: row.integrationConfig.id,
        companyId,
        provider: 'LINKEDIN',
        config,
      });
      if (errors.length > 0) {
        failures.push({
          id: row.id,
          operation: row.operation,
          status: row.status,
          message: errors.map(error => `${error.field}: ${error.message}`).join('; '),
        });
        continue;
      }
      const website = company.website && company.website.startsWith('https://www.') ? company.website : undefined;
      jobs.push({
        partnerJobId: portalJob.id,
        company: company.name,
        title: portalJob.title,
        description: portalJob.description,
        applyUrl,
        companyId: String(config.portalCompanyId || ''),
        posterEmail: String(config.posterEmail || ''),
        city: portalJob.location.city || portalJob.location.name || '',
        state: portalJob.location.state || '',
        country: portalJob.location.country || '',
        workplaceType: portalJob.workplaceType,
        jobType: requisition.requisitionType || undefined,
        publisherUrl: website || undefined,
      });
    }
    await this.recordFailures(companyId, failures);
    return buildLinkedInFeedXml(jobs);
  }

  private async recordFailures(
    companyId: string,
    failures: Array<{ id: string; operation: JobPortalOperation; status: JobPortalPostingStatus; message: string }>
  ) {
    if (failures.length === 0) return;
    await this.prisma.runAsSystem(async () => {
      for (const failure of failures) {
        const written = await this.prisma.jobPortalPosting.updateMany({
          where: { id: failure.id, companyId, NOT: { lastError: failure.message } },
          data: { lastError: failure.message },
        });
        if (written.count !== 1) continue;
        await this.prisma.jobPortalPostingEvent.create({
          data: {
            companyId,
            jobPortalPostingId: failure.id,
            operation: failure.operation,
            fromStatus: failure.status,
            toStatus: failure.status,
            message: failure.message,
          },
        });
      }
    });
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
