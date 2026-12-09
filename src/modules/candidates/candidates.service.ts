import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApplicationStage,
  ApplicationStatus,
  IntegrationCategory,
  IntegrationProvider,
  Prisma,
} from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import {
  assertRecordInTenant,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';
import {
  AddCandidateActivityDto,
  CreateCandidateDto,
  DetectDuplicateCandidatesDto,
  FilterCandidatesDto,
  MergeCandidatesDto,
  ParseResumeDto,
  SaveCandidateSearchDto,
  UpdateCandidateDto,
} from './dto';

@Injectable()
export class CandidatesService {
  private readonly logger = new Logger(CandidatesService.name);
  private resumeParserFailureCount = 0;
  private resumeParserCircuitOpenedAt: number | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService
  ) {}

  private getResumeParserTimeoutMs() {
    const rawValue = this.configService.get<string>('RESUME_PARSER_TIMEOUT_MS');
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 30000;
  }

  private getResumeParserCircuitThreshold() {
    const rawValue = this.configService.get<string>('RESUME_PARSER_CIRCUIT_BREAKER_THRESHOLD');
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 3;
  }

  private getResumeParserCircuitResetMs() {
    const rawValue = this.configService.get<string>('RESUME_PARSER_CIRCUIT_BREAKER_RESET_MS');
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 60000;
  }

  private isResumeParserCircuitOpen() {
    if (this.resumeParserCircuitOpenedAt === null) {
      return false;
    }

    const resetMs = this.getResumeParserCircuitResetMs();
    if (Date.now() - this.resumeParserCircuitOpenedAt >= resetMs) {
      this.resumeParserFailureCount = 0;
      this.resumeParserCircuitOpenedAt = null;
      return false;
    }

    return true;
  }

  private recordResumeParserFailure(error: unknown) {
    this.resumeParserFailureCount += 1;
    if (this.resumeParserFailureCount >= this.getResumeParserCircuitThreshold()) {
      this.resumeParserCircuitOpenedAt = Date.now();
    }

    this.logger.warn(
      `Resume parser integration failure (${this.resumeParserFailureCount}/${this.getResumeParserCircuitThreshold()}): ${error instanceof Error ? error.message : String(error)}`
    );
  }

  private resetResumeParserCircuit() {
    this.resumeParserFailureCount = 0;
    this.resumeParserCircuitOpenedAt = null;
  }

  async create(dto: CreateCandidateDto) {
    const email = dto.email.trim().toLowerCase();
    // Tenant-scoped duplicate check: the tenant middleware injects the actor's
    // companyId, so this only conflicts within the same company (email is now
    // unique per tenant, not globally).
    const existing = await this.prisma.candidate.findFirst({ where: { email } });
    if (existing) {
      throw new ConflictException('Candidate with this email already exists');
    }

    return this.prisma.candidate.create({
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        email,
        phone: dto.phone,
        gender: dto.gender,
        additionalEmails: dto.additionalEmails || [],
        resumeUrl: dto.resumeUrl,
        portfolioUrl: dto.portfolioUrl,
        linkedInUrl: dto.linkedInUrl,
        socialProfiles: this.toJsonValue(dto.socialProfiles),
        resumes: this.toJsonValue(dto.resumes || []),
        workSamples: this.toJsonValue(dto.workSamples || []),
        skills: dto.skills || [],
        totalExperience: dto.totalExperience,
        currentCompany: dto.currentCompany,
        currentTitle: dto.currentTitle,
        currentSalary: dto.currentSalary,
        expectedSalary: dto.expectedSalary,
        noticePeriod: dto.noticePeriod,
        source: dto.source,
        sourceDetail: dto.sourceDetail,
        tags: dto.tags || [],
        notes: dto.notes,
        gdprRetentionUntil: dto.gdprRetentionUntil ? new Date(dto.gdprRetentionUntil) : undefined,
        activityLog: this.toJsonValue([
          {
            action: 'PROFILE_CREATED',
            timestamp: new Date().toISOString(),
            metadata: { source: dto.source || 'CAREER_PORTAL' },
          },
        ]),
      },
    });
  }

  async findAll(filters: FilterCandidatesDto, actor?: AuthenticatedUser) {
    const {
      search,
      skills,
      tags,
      source,
      minExperience,
      maxExperience,
      includeAnonymized,
      page = 1,
      limit = 20,
    } = filters;
    const skip = (page - 1) * limit;

    const where: Prisma.CandidateWhereInput = {};
    const companyId = resolveTenantScopeCompanyId(actor);
    if (companyId) {
      where.companyId = companyId;
    }

    if (search) {
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { currentCompany: { contains: search, mode: 'insensitive' } },
        { currentTitle: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (skills && skills.length > 0) {
      where.skills = { hasSome: skills };
    }
    if (tags && tags.length > 0) {
      where.tags = { hasSome: tags };
    }
    if (source) where.source = source;

    if (minExperience !== undefined || maxExperience !== undefined) {
      where.totalExperience = {};
      if (minExperience !== undefined) where.totalExperience.gte = minExperience;
      if (maxExperience !== undefined) where.totalExperience.lte = maxExperience;
    }

    if (!includeAnonymized) {
      where.anonymizedAt = null;
    }

    const [data, total] = await Promise.all([
      this.prisma.candidate.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          _count: { select: { applications: true, referrals: true } },
        },
      }),
      this.prisma.candidate.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: string) {
    const candidate = await this.prisma.candidate.findUnique({
      where: { id },
      include: {
        applications: {
          include: {
            requisition: {
              select: { id: true, title: true, requisitionCode: true, companyId: true },
            },
          },
        },
        referrals: true,
        backgroundChecks: true,
        assessments: true,
      },
    });

    if (!candidate) {
      throw new NotFoundException('Candidate not found');
    }

    return candidate;
  }

  async update(id: string, dto: UpdateCandidateDto) {
    const existing = await this.findOne(id);

    return this.prisma.candidate.update({
      where: { id },
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        gender: dto.gender,
        additionalEmails: dto.additionalEmails,
        resumeUrl: dto.resumeUrl,
        portfolioUrl: dto.portfolioUrl,
        linkedInUrl: dto.linkedInUrl,
        socialProfiles: this.toJsonValue(dto.socialProfiles),
        resumes: this.toJsonValue(dto.resumes),
        workSamples: this.toJsonValue(dto.workSamples),
        skills: dto.skills,
        totalExperience: dto.totalExperience,
        currentCompany: dto.currentCompany,
        currentTitle: dto.currentTitle,
        currentSalary: dto.currentSalary,
        expectedSalary: dto.expectedSalary,
        noticePeriod: dto.noticePeriod,
        source: dto.source,
        sourceDetail: dto.sourceDetail,
        tags: dto.tags,
        notes: dto.notes,
        gdprRetentionUntil: dto.gdprRetentionUntil ? new Date(dto.gdprRetentionUntil) : undefined,
        activityLog: this.toJsonValue(
          this.appendActivity(existing.activityLog, {
            action: 'PROFILE_UPDATED',
            metadata: { fields: Object.keys(dto) },
          })
        ),
      },
    });
  }

  async updateTags(id: string, tags: string[]) {
    const candidate = await this.findOne(id);

    return this.prisma.candidate.update({
      where: { id },
      data: {
        tags,
        activityLog: this.toJsonValue(
          this.appendActivity(candidate.activityLog, {
            action: 'TAGS_UPDATED',
            metadata: { tags },
          })
        ),
      },
    });
  }

  async addActivity(id: string, dto: AddCandidateActivityDto) {
    const candidate = await this.findOne(id);
    const activityLog = this.appendActivity(candidate.activityLog, {
      action: dto.action,
      remarks: dto.remarks,
      metadata: dto.metadata,
    });

    return this.prisma.candidate.update({
      where: { id },
      data: { activityLog: this.toJsonValue(activityLog) },
      select: { id: true, activityLog: true },
    });
  }

  async detectDuplicates(dto: DetectDuplicateCandidatesDto) {
    if (dto.email || dto.phone || dto.firstName || dto.lastName) {
      const where: Prisma.CandidateWhereInput = {
        anonymizedAt: null,
        OR: [
          dto.email ? { email: dto.email.trim().toLowerCase() } : undefined,
          dto.phone ? { phone: dto.phone.trim() } : undefined,
          dto.firstName && dto.lastName
            ? {
                AND: [
                  { firstName: { equals: dto.firstName, mode: 'insensitive' } },
                  { lastName: { equals: dto.lastName, mode: 'insensitive' } },
                ],
              }
            : undefined,
        ].filter(Boolean) as Prisma.CandidateWhereInput[],
      };

      const matches = await this.prisma.candidate.findMany({
        where,
        orderBy: { createdAt: 'desc' },
      });

      return {
        totalGroups: matches.length > 1 ? 1 : 0,
        groups: matches.length > 1 ? [matches] : [],
      };
    }

    // Push duplicate detection into the database (GROUP BY phone HAVING count > 1)
    // instead of loading every candidate with a phone into memory. The aggregate
    // returns only the (bounded) set of phone numbers shared by more than one
    // candidate; tenant isolation is enforced by Postgres RLS / the tenant
    // middleware (Candidate is a tenant-scoped model), so this never groups across
    // tenants for a tenant-bound actor.
    const duplicatePhoneGroups = await this.prisma.candidate.groupBy({
      by: ['phone'],
      where: { anonymizedAt: null, phone: { not: null } },
      _count: { _all: true },
      having: { phone: { _count: { gt: 1 } } },
    });

    const duplicatePhones = duplicatePhoneGroups
      .map(group => group.phone)
      .filter((phone): phone is string => typeof phone === 'string');

    if (duplicatePhones.length === 0) {
      return { totalGroups: 0, groups: [] };
    }

    // Load only the candidates that share a duplicate phone (bounded by the
    // duplicate set above) rather than the entire candidate pool.
    const candidates = await this.prisma.candidate.findMany({
      where: { anonymizedAt: null, phone: { in: duplicatePhones } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    const byPhone = new Map<string, typeof candidates>();
    for (const candidate of candidates) {
      if (!candidate.phone) continue;
      const list = byPhone.get(candidate.phone) || [];
      list.push(candidate);
      byPhone.set(candidate.phone, list);
    }

    const groups = Array.from(byPhone.values()).filter(group => group.length > 1);
    return { totalGroups: groups.length, groups };
  }

  async mergeDuplicates(dto: MergeCandidatesDto) {
    if (dto.duplicateCandidateIds.includes(dto.primaryCandidateId)) {
      throw new ConflictException('Primary candidate cannot be in duplicate candidate list');
    }

    const primary = await this.findOne(dto.primaryCandidateId);
    const duplicates = await this.prisma.candidate.findMany({
      where: { id: { in: dto.duplicateCandidateIds } },
    });

    if (duplicates.length !== dto.duplicateCandidateIds.length) {
      throw new NotFoundException('One or more duplicate candidates were not found');
    }

    await this.prisma.$transaction(async tx => {
      for (const duplicate of duplicates) {
        const duplicateApplications = await tx.jobApplication.findMany({
          where: { candidateId: duplicate.id },
          select: { id: true, requisitionId: true },
        });

        for (const application of duplicateApplications) {
          const conflict = await tx.jobApplication.findUnique({
            where: {
              candidateId_requisitionId: {
                candidateId: primary.id,
                requisitionId: application.requisitionId,
              },
            },
            select: { id: true },
          });

          if (conflict) {
            await tx.jobApplication.delete({ where: { id: application.id } });
          } else {
            await tx.jobApplication.update({
              where: { id: application.id },
              data: { candidateId: primary.id },
            });
          }
        }

        const duplicateReferrals = await tx.employeeReferral.findMany({
          where: { candidateId: duplicate.id },
          select: { id: true, referrerId: true },
        });

        for (const referral of duplicateReferrals) {
          const conflict = await tx.employeeReferral.findUnique({
            where: {
              referrerId_candidateId: {
                referrerId: referral.referrerId,
                candidateId: primary.id,
              },
            },
            select: { id: true },
          });

          if (conflict) {
            await tx.employeeReferral.delete({ where: { id: referral.id } });
          } else {
            await tx.employeeReferral.update({
              where: { id: referral.id },
              data: { candidateId: primary.id },
            });
          }
        }

        await tx.backgroundVerification.updateMany({
          where: { candidateId: duplicate.id },
          data: { candidateId: primary.id },
        });

        await tx.candidateAssessment.updateMany({
          where: { candidateId: duplicate.id },
          data: { candidateId: primary.id },
        });

        await tx.candidate.update({
          where: { id: duplicate.id },
          data: {
            duplicateOfId: primary.id,
            anonymizedAt: new Date(),
            firstName: 'Merged',
            lastName: 'Candidate',
            email: `merged+${duplicate.id}@invalid.local`,
            phone: null,
            additionalEmails: [],
            resumeUrl: null,
            portfolioUrl: null,
            linkedInUrl: null,
            socialProfiles: Prisma.JsonNull,
            resumes: Prisma.JsonNull,
            workSamples: Prisma.JsonNull,
            notes: null,
            tags: [],
            skills: [],
          },
        });
      }

      await tx.candidate.update({
        where: { id: primary.id },
        data: {
          activityLog: this.toJsonValue(
            this.appendActivity(primary.activityLog, {
              action: 'DUPLICATES_MERGED',
              metadata: { mergedCandidateIds: dto.duplicateCandidateIds },
            })
          ),
        },
      });
    });

    return this.findOne(primary.id);
  }

  async parseResume(id: string, dto: ParseResumeDto, actor?: AuthenticatedUser) {
    const candidate = await this.findOne(id);

    // SECURITY (tenant isolation / CWE-639): candidates are global, so
    // candidate.applications can include OTHER tenants' applications. Resolving
    // the resume-parser integration from applications[0].requisition.companyId
    // would let a recruiter in tenant A invoke tenant B's integration and attach
    // B's stored credentials. Bind integration selection to the ACTOR's own
    // company; an unbound super-admin (null scope) retains cross-tenant fallback
    // to the candidate's first application for backwards compatibility.
    const scopeCompanyId = resolveTenantScopeCompanyId(actor);
    const companyId =
      scopeCompanyId ?? candidate.applications[0]?.requisition.companyId ?? undefined;
    const integrationResult = await this.parseResumeWithIntegration(
      companyId,
      dto,
      scopeCompanyId
    );
    const extractedSkills =
      integrationResult.skills.length > 0
        ? integrationResult.skills
        : this.extractSkills(dto.resumeText);
    const mergedSkills = Array.from(new Set([...(candidate.skills || []), ...extractedSkills]));

    const resumes = this.toArray(candidate.resumes);
    resumes.push({
      parsedAt: new Date().toISOString(),
      source: integrationResult.integrationId ? 'INTEGRATION' : 'TEXT_INPUT',
      integrationId: integrationResult.integrationId || null,
      parser: integrationResult.parser,
      extractedSkills,
      providerResponse: integrationResult.response || null,
    });

    return this.prisma.candidate.update({
      where: { id },
      data: {
        skills: mergedSkills,
        resumes: this.toJsonValue(resumes),
        activityLog: this.toJsonValue(
          this.appendActivity(candidate.activityLog, {
            action: 'RESUME_PARSED',
            metadata: {
              extractedSkillsCount: extractedSkills.length,
              parser: integrationResult.parser,
              integrationId: integrationResult.integrationId || null,
            },
          })
        ),
      },
      select: { id: true, skills: true, resumes: true },
    });
  }

  private async parseResumeWithIntegration(
    companyId: string | undefined,
    dto: ParseResumeDto,
    scopeCompanyId: string | null
  ): Promise<{
    skills: string[];
    parser: string;
    integrationId?: string;
    response?: unknown;
  }> {
    const integration = dto.integrationId
      ? await this.resolveExplicitIntegration(dto.integrationId, scopeCompanyId)
      : companyId
        ? await this.prisma.integrationConfig.findFirst({
            where: {
              companyId,
              isActive: true,
              syncEnabled: true,
              OR: [
                { category: IntegrationCategory.CUSTOM },
                { provider: IntegrationProvider.CUSTOM },
                { name: { contains: 'resume', mode: 'insensitive' } },
                { name: { contains: 'parser', mode: 'insensitive' } },
                { name: { contains: 'skill', mode: 'insensitive' } },
                { name: { contains: 'cv', mode: 'insensitive' } },
              ],
            },
            orderBy: { updatedAt: 'desc' },
          })
        : null;

    // SECURITY: an endpoint taken from the request body is an untrusted,
    // user-controlled destination. We only honour it when it resolves to an
    // explicit egress allowlist, and we NEVER attach the stored integration's
    // secret auth headers to it (that would exfiltrate provider credentials to
    // an attacker-chosen host). The server-stored integration endpoint remains
    // fully trusted and may carry the integration's credentials.
    const overrideEndpoint = dto.endpoint?.trim() || undefined;
    const configuredEndpoint = this.resolveIntegrationEndpoint(integration?.config);
    const usingOverride = Boolean(overrideEndpoint);
    const endpoint = overrideEndpoint || configuredEndpoint;
    if (!endpoint) {
      return { skills: [], parser: 'HEURISTIC' };
    }

    if (this.isResumeParserCircuitOpen()) {
      return { skills: [], parser: 'HEURISTIC' };
    }

    const allowedHosts = usingOverride ? this.getResumeParserAllowedHosts() : undefined;
    if (usingOverride && (!allowedHosts || allowedHosts.length === 0)) {
      throw new BadRequestException(
        'A custom resume-parser endpoint is not permitted unless RESUME_PARSER_ALLOWED_HOSTS is configured'
      );
    }

    // Enforce the egress allowlist BEFORE the try/catch so a disallowed
    // override host fails loudly instead of silently degrading to heuristics.
    if (usingOverride) {
      this.assertHostAllowlisted(endpoint, allowedHosts || []);
    }

    try {
      const safeEndpoint = await assertSafeOutboundUrl(
        endpoint,
        allowedHosts ? { allowedHosts } : {}
      );
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.getResumeParserTimeoutMs());
      const response = await fetch(safeEndpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          // Only attach stored integration credentials to the trusted, server
          // resolved endpoint — never to a user-supplied override host.
          ...(usingOverride ? {} : this.resolveIntegrationHeaders(integration?.config)),
        },
        body: JSON.stringify({
          resumeText: dto.resumeText,
          requestedAt: new Date().toISOString(),
        }),
      });
      clearTimeout(timeout);

      const raw = await response.text();
      if (!response.ok) {
        this.recordResumeParserFailure(`HTTP ${response.status}`);
        return { skills: [], parser: 'HEURISTIC' };
      }

      let parsed: unknown = raw;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }

      const extracted = this.extractSkillsFromProviderResponse(parsed);
      this.resetResumeParserCircuit();
      return {
        skills: extracted,
        parser: extracted.length > 0 ? 'INTEGRATION' : 'HEURISTIC',
        integrationId: integration?.id,
        response: parsed,
      };
    } catch (error) {
      this.recordResumeParserFailure(error);
      return { skills: [], parser: 'HEURISTIC' };
    }
  }

  /**
   * Resolve an explicitly-requested resume-parser integration by id, enforcing
   * tenant ownership. A tenant-bound actor (non-null scope) may only target an
   * integration belonging to their own company; a cross-tenant or unknown id is
   * reported as not found (no existence leak). An unbound super-admin (null
   * scope) may target any integration.
   */
  private async resolveExplicitIntegration(integrationId: string, scopeCompanyId: string | null) {
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { id: integrationId },
    });
    if (!integration) {
      throw new NotFoundException('Integration not found');
    }
    assertRecordInTenant(scopeCompanyId, integration.companyId);
    return integration;
  }

  async anonymize(id: string, reason?: string) {
    const candidate = await this.findOne(id);

    return this.prisma.candidate.update({
      where: { id },
      data: {
        anonymizedAt: new Date(),
        firstName: 'Anonymized',
        lastName: 'Candidate',
        email: `anonymized+${candidate.id}@invalid.local`,
        phone: null,
        additionalEmails: [],
        resumeUrl: null,
        portfolioUrl: null,
        linkedInUrl: null,
        socialProfiles: Prisma.JsonNull,
        resumes: Prisma.JsonNull,
        workSamples: Prisma.JsonNull,
        notes: reason || null,
        tags: [],
        skills: [],
        activityLog: this.toJsonValue(
          this.appendActivity(candidate.activityLog, {
            action: 'GDPR_ANONYMIZED',
            remarks: reason,
          })
        ),
      },
    });
  }

  async runRetentionPolicy(referenceDate?: string) {
    const cutoff = referenceDate ? new Date(referenceDate) : new Date();

    const expiring = await this.prisma.candidate.findMany({
      where: {
        anonymizedAt: null,
        gdprRetentionUntil: { lte: cutoff },
      },
      select: { id: true },
    });

    for (const candidate of expiring) {
      await this.anonymize(candidate.id, 'Retention policy auto-anonymization');
    }

    return {
      processed: expiring.length,
      cutoff,
    };
  }

  async saveSearch(employeeId: string, dto: SaveCandidateSearchDto) {
    if (dto.isDefault) {
      await this.prisma.candidateSavedSearch.updateMany({
        where: { employeeId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return this.prisma.candidateSavedSearch.create({
      data: {
        employeeId,
        name: dto.name,
        filters: this.toJsonValue(dto.filters) as Prisma.InputJsonValue,
        isDefault: dto.isDefault ?? false,
      },
    });
  }

  async getSavedSearches(employeeId: string) {
    return this.prisma.candidateSavedSearch.findMany({
      where: { employeeId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async deleteSavedSearch(employeeId: string, searchId: string) {
    const existing = await this.prisma.candidateSavedSearch.findUnique({
      where: { id: searchId },
      select: { id: true, employeeId: true },
    });
    if (!existing || existing.employeeId !== employeeId) {
      throw new NotFoundException('Saved search not found');
    }

    return this.prisma.candidateSavedSearch.delete({ where: { id: searchId } });
  }

  async delete(id: string) {
    await this.findOne(id);

    return this.prisma.candidate.delete({
      where: { id },
    });
  }

  private appendActivity(
    current: unknown,
    payload: { action: string; remarks?: string; metadata?: Record<string, unknown> }
  ) {
    const entries = this.toArray(current);
    entries.push({
      action: payload.action,
      timestamp: new Date().toISOString(),
      remarks: payload.remarks,
      metadata: payload.metadata,
    });
    return entries;
  }

  private getResumeParserAllowedHosts(): string[] {
    return String(this.configService.get<string>('RESUME_PARSER_ALLOWED_HOSTS') || '')
      .split(',')
      .map(value => value.trim().toLowerCase())
      .filter(Boolean);
  }

  private assertHostAllowlisted(endpoint: string, allowedHosts: string[]) {
    let hostname: string;
    try {
      hostname = new URL(endpoint).hostname.toLowerCase();
    } catch {
      throw new BadRequestException('Invalid resume-parser endpoint URL');
    }

    if (!allowedHosts.map(host => host.toLowerCase()).includes(hostname)) {
      throw new BadRequestException(
        'Custom resume-parser endpoint host is not in the configured egress allowlist'
      );
    }
  }

  private resolveIntegrationEndpoint(config: unknown) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return null;
    }

    const cfg = config as Record<string, unknown>;
    const keys = [
      'resumeParserEndpoint',
      'parserEndpoint',
      'syncEndpoint',
      'webhookUrl',
      'endpoint',
      'baseUrl',
    ];
    for (const key of keys) {
      const value = cfg[key];
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }

    return null;
  }

  private resolveIntegrationHeaders(config: unknown): Record<string, string> {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return {};
    }

    const cfg = config as Record<string, unknown>;
    const headers: Record<string, string> = {};

    if (typeof cfg.accessToken === 'string' && cfg.accessToken.trim()) {
      headers.Authorization = `Bearer ${cfg.accessToken.trim()}`;
    } else if (typeof cfg.apiKey === 'string' && cfg.apiKey.trim()) {
      headers['x-api-key'] = cfg.apiKey.trim();
    }

    return headers;
  }

  private extractSkillsFromProviderResponse(payload: unknown) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return [];
    }

    const root = payload as Record<string, unknown>;
    const nestedData =
      root.data && typeof root.data === 'object' && !Array.isArray(root.data)
        ? (root.data as Record<string, unknown>)
        : {};
    const nestedResult =
      root.result && typeof root.result === 'object' && !Array.isArray(root.result)
        ? (root.result as Record<string, unknown>)
        : {};

    const candidates = [
      root.skills,
      root.extractedSkills,
      root.skillTags,
      nestedData.skills,
      nestedData.extractedSkills,
      nestedResult.skills,
      nestedResult.extractedSkills,
    ];

    const merged: string[] = [];
    for (const entry of candidates) {
      if (!Array.isArray(entry)) {
        continue;
      }
      for (const token of entry) {
        if (typeof token === 'string') {
          merged.push(token);
        } else if (token && typeof token === 'object' && !Array.isArray(token)) {
          const skillValue = (token as Record<string, unknown>).skill;
          if (typeof skillValue === 'string') {
            merged.push(skillValue);
          }
        }
      }
    }

    return this.normalizeSkills(merged);
  }

  private extractSkills(resumeText: string) {
    const tokens = resumeText
      .split(/[^A-Za-z0-9+#./-]+/)
      .map(token => token.trim())
      .filter(token => token.length >= 2 && token.length <= 40);

    const ignored = new Set([
      'and',
      'the',
      'for',
      'with',
      'from',
      'have',
      'this',
      'that',
      'your',
      'using',
      'worked',
      'work',
      'years',
      'year',
      'months',
      'month',
      'experience',
      'responsible',
      'developed',
      'managed',
      'team',
      'project',
      'projects',
      'profile',
      'resume',
      'email',
      'phone',
      'address',
      'summary',
      'education',
      'certification',
    ]);

    const frequencies = new Map<string, number>();
    for (const token of tokens) {
      const normalized = token.toLowerCase();
      if (ignored.has(normalized) || /^\d+$/.test(normalized)) {
        continue;
      }
      frequencies.set(normalized, (frequencies.get(normalized) || 0) + 1);
    }

    return Array.from(frequencies.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 40)
      .map(([token]) => token.toUpperCase());
  }

  private normalizeSkills(skills: string[]) {
    const normalized = skills
      .map(skill => skill.trim())
      .filter(skill => skill.length >= 2 && skill.length <= 60);

    return Array.from(new Set(normalized.map(skill => skill.toUpperCase()))).slice(0, 60);
  }

  private toArray(value: unknown): Array<Record<string, any>> {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((item): item is Record<string, any> =>
        Boolean(item && typeof item === 'object' && !Array.isArray(item))
      )
      .map(item => ({ ...item }));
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

  async getApplicationForOffer(applicationId: string, actor?: AuthenticatedUser) {
    const application = await this.prisma.jobApplication.findUnique({
      where: { id: applicationId },
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
        requisition: {
          select: {
            id: true,
            title: true,
            requisitionCode: true,
            companyId: true,
            minSalary: true,
            maxSalary: true,
            expectedCost: true,
          },
        },
      },
    });
    if (!application) {
      throw new NotFoundException('Application not found');
    }
    const actorCompanyId = resolveTenantScopeCompanyId(actor);
    assertRecordInTenant(actorCompanyId, application.requisition.companyId);
    return application;
  }

  async markApplicationOffered(
    client: Prisma.TransactionClient | PrismaService,
    applicationId: string
  ) {
    return client.jobApplication.update({
      where: { id: applicationId },
      data: {
        stage: ApplicationStage.OFFER,
        status: ApplicationStatus.ACTIVE,
      },
    });
  }
}
