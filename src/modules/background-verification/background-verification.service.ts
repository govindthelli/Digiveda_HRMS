import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BGVResult,
  BGVStatus,
  IntegrationCategory,
  IntegrationProvider,
  Prisma,
} from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  asIntegrationConfig,
  assertWebhookSecret,
  readIntegrationString,
  readPayloadPath,
  resolveIntegrationEndpoint,
  sendIntegrationJsonRequest,
} from '../../common/utils/outbound-integration.util';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { NotificationsService } from '../notifications/notifications.service';
import {
  AdverseActionDto,
  CompleteBGVDto,
  CreateBGVDto,
  FilterBGVDto,
  InitiateVendorSyncDto,
  UpdateBGVDto,
} from './dto';

@Injectable()
export class BackgroundVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService?: NotificationsService
  ) {}

  async create(dto: CreateBGVDto, actor?: AuthenticatedUser) {
    // Tenant scoping: Candidate has no companyId of its own and is not auto-scoped
    // by the Prisma middleware. Verify the candidate exists AND belongs to the
    // actor's company (via an application -> requisition.companyId) before creating
    // a verification case, otherwise a tenant could attach a BGV to a foreign
    // candidate's PII. Mirrors assertBgvInActorScope used by the by-id reads.
    await this.assertCandidateInActorScope(dto.candidateId, actor);

    return this.prisma.backgroundVerification.create({
      data: {
        candidateId: dto.candidateId,
        verificationType: dto.verificationType,
        vendorName: dto.vendorName,
        vendorReferenceId: dto.vendorReferenceId,
        verificationScope: this.toJsonValue(dto.verificationScope),
        status: BGVStatus.PENDING,
      },
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
  }

  private async assertCandidateInActorScope(candidateId: string, actor?: AuthenticatedUser) {
    const candidate = await this.prisma.candidate.findUnique({
      where: { id: candidateId },
      select: { id: true },
    });
    if (!candidate) {
      throw new NotFoundException('Candidate not found');
    }

    const companyId = resolveTenantScopeCompanyId(actor);
    if (!companyId) {
      // Super-admin / unbound actor: existence is sufficient.
      return;
    }

    const match = await this.prisma.jobApplication.findFirst({
      where: { candidateId, requisition: { companyId } },
      select: { id: true },
    });

    if (!match) {
      // Do not leak existence of cross-tenant candidates.
      throw new NotFoundException('Candidate not found');
    }
  }

  async findAll(filters: FilterBGVDto, actor?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(actor);
    const where: Prisma.BackgroundVerificationWhereInput = {};
    if (filters.candidateId) where.candidateId = filters.candidateId;
    if (filters.verificationType) where.verificationType = filters.verificationType;
    if (filters.status) where.status = filters.status;
    if (filters.result) where.result = filters.result;
    if (companyId) {
      where.candidate = { applications: { some: { requisition: { companyId } } } };
    }

    return this.prisma.backgroundVerification.findMany({
      where,
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, actor?: AuthenticatedUser) {
    const bgv = await this.prisma.backgroundVerification.findUnique({
      where: { id },
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });

    if (!bgv) {
      throw new NotFoundException('Background verification not found');
    }

    await this.assertBgvInActorScope(bgv.candidateId, actor);

    return bgv;
  }

  private async assertBgvInActorScope(candidateId: string, actor?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(actor);
    if (!companyId) {
      return;
    }

    const match = await this.prisma.jobApplication.findFirst({
      where: { candidateId, requisition: { companyId } },
      select: { id: true },
    });

    if (!match) {
      // Do not leak existence of cross-tenant verification cases.
      throw new NotFoundException('Background verification not found');
    }
  }

  async update(id: string, dto: UpdateBGVDto, actor?: AuthenticatedUser) {
    await this.findOne(id, actor);

    const updateData: Prisma.BackgroundVerificationUpdateInput = {
      status: dto.status,
      result: dto.result,
      reportUrl: dto.reportUrl,
      comments: dto.comments,
      vendorName: dto.vendorName,
      vendorReferenceId: dto.vendorReferenceId,
      reportData: this.toJsonValue(dto.reportData),
      flagSeverity: dto.flagSeverity,
      completedAt: dto.status === BGVStatus.COMPLETED ? new Date() : undefined,
    };

    if (dto.result === BGVResult.CLEAR && !dto.flagSeverity) {
      updateData.flagSeverity = 'GREEN';
    }
    if (
      (dto.result === BGVResult.DISCREPANCY || dto.result === BGVResult.FAILED) &&
      !dto.flagSeverity
    ) {
      updateData.flagSeverity = 'RED';
    }

    return this.prisma.backgroundVerification.update({
      where: { id },
      data: updateData,
    });
  }

  async startVerification(id: string, actor?: AuthenticatedUser) {
    await this.findOne(id, actor);

    return this.prisma.backgroundVerification.update({
      where: { id },
      data: { status: BGVStatus.IN_PROGRESS },
    });
  }

  async complete(id: string, dto: CompleteBGVDto, actor?: AuthenticatedUser) {
    const bgv = await this.findOne(id, actor);
    const flagSeverity = dto.flagSeverity || (dto.result === BGVResult.CLEAR ? 'GREEN' : 'RED');

    const adverseActionStatus = dto.result === BGVResult.CLEAR ? 'NOT_REQUIRED' : 'REVIEW_REQUIRED';

    const updated = await this.prisma.backgroundVerification.update({
      where: { id },
      data: {
        status: BGVStatus.COMPLETED,
        result: dto.result,
        comments: dto.comments,
        reportUrl: dto.reportUrl,
        reportData: this.toJsonValue(dto.reportData),
        flagSeverity,
        adverseActionStatus,
        completedAt: new Date(),
      },
    });

    await this.sendBgvStatusNotification(
      bgv.candidate.email,
      bgv,
      `Verification ${dto.result.toLowerCase()}`
    );

    return updated;
  }

  async updateAdverseAction(id: string, dto: AdverseActionDto, actor?: AuthenticatedUser) {
    await this.findOne(id, actor);

    return this.prisma.backgroundVerification.update({
      where: { id },
      data: {
        adverseActionStatus: dto.status,
        adverseActionDetails: this.toJsonValue(dto.details || {}),
      },
    });
  }

  async initiateVendorSync(
    id: string,
    dto: InitiateVendorSyncDto,
    actor?: AuthenticatedUser | null
  ) {
    const bgv = await this.findOne(id, actor ?? undefined);
    const companyId = await this.resolveBgvCompanyId(bgv.candidateId, dto.companyId, actor);
    const integration = await this.findBgvIntegration(bgv.vendorName, companyId, dto.integrationId);

    const endpoint = this.resolveVendorSyncEndpoint(integration.config, dto.endpoint);
    if (!endpoint) {
      throw new BadRequestException('No endpoint configured for selected BGV vendor sync');
    }

    const payload = {
      verificationId: bgv.id,
      verificationType: bgv.verificationType,
      vendorName: bgv.vendorName,
      vendorReferenceId: bgv.vendorReferenceId,
      // DATA MINIMISATION: forward only the explicitly required candidate
      // identity fields to the third-party vendor rather than the whole record,
      // so widening the candidate select can never silently leak extra PII.
      candidate: {
        id: bgv.candidate.id,
        firstName: bgv.candidate.firstName,
        lastName: bgv.candidate.lastName,
        email: bgv.candidate.email,
      },
      scope: bgv.verificationScope,
      meta: dto.payload || {},
      syncedAt: new Date().toISOString(),
    };

    let vendorResponse: Record<string, unknown>;
    try {
      const response = await sendIntegrationJsonRequest({
        endpoint,
        config: integration.config,
        label: `BGV vendor sync for ${integration.provider}`,
        method: readIntegrationString(asIntegrationConfig(integration.config).syncMethod) || 'POST',
        payload,
      });

      vendorResponse = {
        success: true,
        endpoint: response.endpoint,
        integrationId: integration.id,
        provider: integration.provider,
        syncedAt: new Date().toISOString(),
        response: response.response,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      vendorResponse = {
        success: false,
        endpoint,
        integrationId: integration.id,
        provider: integration.provider,
        syncedAt: new Date().toISOString(),
        error: message,
      };
    }

    const updated = await this.prisma.backgroundVerification.update({
      where: { id },
      data: {
        status: BGVStatus.IN_PROGRESS,
        reportData: this.toJsonValue(vendorResponse),
      },
    });

    return { verification: updated, vendorResponse };
  }

  async handleVendorWebhook(
    integrationId: string,
    payload: Record<string, unknown>,
    headers?: Record<string, unknown>
  ) {
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { id: integrationId },
    });

    if (
      !integration ||
      !integration.isActive ||
      integration.category !== IntegrationCategory.BACKGROUND_VERIFICATION
    ) {
      throw new NotFoundException('Background verification integration not found');
    }

    assertWebhookSecret(integration.config, headers);

    const config = asIntegrationConfig(integration.config);
    const verificationId = readIntegrationString(
      readPayloadPath(payload, readIntegrationString(config.verificationIdPath)) ||
        payload.verificationId ||
        payload.verification_id
    );
    const vendorReferenceId = readIntegrationString(
      readPayloadPath(payload, readIntegrationString(config.vendorReferenceIdPath)) ||
        payload.vendorReferenceId ||
        payload.vendor_reference_id ||
        payload.externalId ||
        payload.caseId
    );

    if (!verificationId && !vendorReferenceId) {
      throw new BadRequestException(
        'BGV vendor webhook must include verificationId or vendorReferenceId'
      );
    }

    const verification = verificationId
      ? await this.prisma.backgroundVerification.findUnique({ where: { id: verificationId } })
      : await this.prisma.backgroundVerification.findFirst({
          where: { vendorReferenceId },
        });

    if (!verification) {
      throw new NotFoundException('Background verification case for vendor webhook not found');
    }

    const updateData = this.buildVendorWebhookUpdate(payload, integration.config);
    // DATA MINIMISATION: do NOT persist the raw inbound vendor payload verbatim —
    // it can carry sensitive BGV results (SSN/PAN/passport) into an unredacted
    // Json column that is also echoed back in the response. Store only the known,
    // mapped result fields plus provenance metadata. (Full field-level encryption /
    // retention of reportData remains a schema/policy concern — see deferredSchema.)
    updateData.reportData = this.toJsonValue(
      this.buildRedactedWebhookReportData(integrationId, integration.provider, payload, integration.config)
    );

    const updated = await this.prisma.backgroundVerification.update({
      where: { id: verification.id },
      data: updateData,
    });

    return {
      accepted: true,
      verification: updated,
    };
  }

  async getFlaggedCases(actor?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(actor);
    const where: Prisma.BackgroundVerificationWhereInput = {
      OR: [
        { flagSeverity: { in: ['RED', 'AMBER'] } },
        { result: { in: [BGVResult.DISCREPANCY, BGVResult.FAILED] } },
        { adverseActionStatus: { not: null } },
      ],
    };
    if (companyId) {
      where.candidate = { applications: { some: { requisition: { companyId } } } };
    }

    return this.prisma.backgroundVerification.findMany({
      where,
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  private async findBgvIntegration(
    vendorName: string | null,
    companyId: string,
    integrationId?: string
  ) {
    if (integrationId) {
      const integration = await this.prisma.integrationConfig.findFirst({
        where: {
          id: integrationId,
          companyId,
          isActive: true,
          category: IntegrationCategory.BACKGROUND_VERIFICATION,
        },
      });

      if (!integration) {
        throw new NotFoundException('Selected BGV vendor integration not found');
      }

      return integration;
    }

    const provider = this.resolveBgvProvider(vendorName);
    if (!provider) {
      throw new BadRequestException(
        `BGV vendor "${vendorName || 'unspecified'}" is not mapped to a supported provider`
      );
    }

    const integration = await this.prisma.integrationConfig.findFirst({
      where: {
        companyId,
        isActive: true,
        syncEnabled: true,
        category: IntegrationCategory.BACKGROUND_VERIFICATION,
        provider,
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (!integration) {
      throw new BadRequestException(`No active ${provider} BGV integration is configured`);
    }

    return integration;
  }

  private static readonly BGV_ENDPOINT_CONFIG_KEYS = [
    'bgvCreateEndpoint',
    'caseCreateEndpoint',
    'verificationEndpoint',
    'syncEndpoint',
    'endpoint',
    'baseUrl',
  ];

  /**
   * Resolve the outbound endpoint for a BGV vendor sync.
   *
   * SECURITY (SEC-M13 / CWE-918, CWE-522): this call forwards the stored vendor
   * integration credentials (via resolveIntegrationHeaders inside
   * sendIntegrationJsonRequest). A caller-supplied `dto.endpoint` therefore must
   * NOT be used as a free-standing override — that lets an authenticated user
   * exfiltrate the vendor's API key / OAuth token to an arbitrary host (and pivot
   * SSRF). We always prefer the endpoint configured on the trusted integration
   * record; a caller override is honoured ONLY when its host is allow-listed
   * (matches a host already configured on the integration, an explicit
   * `allowedHosts`/`allowedSyncHosts` config list, or the BGV_SYNC_ALLOWED_HOSTS
   * env allowlist). Otherwise it is rejected and credentials are never sent.
   */
  private resolveVendorSyncEndpoint(
    config: unknown,
    requestedEndpoint?: string
  ): string | undefined {
    const configuredEndpoint = resolveIntegrationEndpoint(
      config,
      BackgroundVerificationService.BGV_ENDPOINT_CONFIG_KEYS
    );

    const requested = readIntegrationString(requestedEndpoint);
    if (!requested) {
      return configuredEndpoint;
    }

    const requestedHost = this.extractHost(requested);
    if (!requestedHost) {
      throw new BadRequestException('Invalid BGV vendor sync endpoint');
    }

    const allowedHosts = this.collectAllowedSyncHosts(config, configuredEndpoint);
    if (!allowedHosts.has(requestedHost)) {
      throw new BadRequestException(
        'BGV vendor sync endpoint host is not allow-listed for this integration'
      );
    }

    return requested;
  }

  private collectAllowedSyncHosts(config: unknown, configuredEndpoint?: string): Set<string> {
    const hosts = new Set<string>();

    const configuredHost = this.extractHost(configuredEndpoint);
    if (configuredHost) {
      hosts.add(configuredHost);
    }

    const cfg = asIntegrationConfig(config);

    // Hosts of every endpoint configured on the trusted integration record.
    for (const key of BackgroundVerificationService.BGV_ENDPOINT_CONFIG_KEYS) {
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
    const envAllowList = readIntegrationString(process.env.BGV_SYNC_ALLOWED_HOSTS);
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

  private resolveBgvProvider(vendorName: string | null): IntegrationProvider | undefined {
    const normalized = this.normalizeProviderKey(vendorName);
    if (!normalized) {
      return undefined;
    }

    const aliases: Record<string, IntegrationProvider> = {
      AUTHBRIDGE: IntegrationProvider.AUTHBRIDGE,
      SPRINGVERIFY: IntegrationProvider.SPRINGVERIFY,
      FIRSTADVANTAGE: IntegrationProvider.FIRST_ADVANTAGE,
      FADVANTAGE: IntegrationProvider.FIRST_ADVANTAGE,
      HIRERIGHT: IntegrationProvider.HIRERIGHT,
      IDFY: IntegrationProvider.IDFY,
    };

    return aliases[normalized];
  }

  private normalizeProviderKey(value: string | null | undefined) {
    const normalized = readIntegrationString(value);
    return normalized ? normalized.replace(/[^a-z0-9]/gi, '').toUpperCase() : undefined;
  }

  private async resolveBgvCompanyId(
    candidateId: string,
    requestedCompanyId?: string,
    actor?: AuthenticatedUser | null
  ) {
    const requested = readIntegrationString(requestedCompanyId);
    const actorCompanyId = this.getActorCompanyId(actor);

    if (this.isSuperAdmin(actor)) {
      if (requested) {
        return requested;
      }

      return this.resolveUniqueCandidateCompanyId(candidateId);
    }

    if (actorCompanyId) {
      if (requested && requested !== actorCompanyId) {
        throw new ForbiddenException('Cross-company BGV vendor sync is not allowed');
      }
      return actorCompanyId;
    }

    if (requested) {
      return requested;
    }

    return this.resolveUniqueCandidateCompanyId(candidateId);
  }

  private async resolveUniqueCandidateCompanyId(candidateId: string) {
    const applications = await this.prisma.jobApplication.findMany({
      where: { candidateId },
      select: { requisition: { select: { companyId: true } } },
    });
    const companyIds = Array.from(
      new Set(
        applications
          .map(application => application.requisition.companyId)
          .filter((value): value is string => Boolean(value))
      )
    );

    if (companyIds.length !== 1) {
      throw new BadRequestException(
        'companyId is required when a candidate is not tied to exactly one company'
      );
    }

    return companyIds[0];
  }

  private getActorCompanyId(actor?: AuthenticatedUser | null) {
    return (
      readIntegrationString((actor as { activeCompanyId?: string } | null)?.activeCompanyId) ||
      readIntegrationString(actor?.employee?.companyId) ||
      readIntegrationString(actor?.companyId)
    );
  }

  private isSuperAdmin(actor?: AuthenticatedUser | null) {
    const role = actor?.role as { code?: string; name?: string } | undefined;
    const roleCode = readIntegrationString(role?.code || role?.name)?.toUpperCase();
    return actor?.isSuperAdmin === true || roleCode === 'SUPER_ADMIN';
  }

  private buildVendorWebhookUpdate(
    payload: unknown,
    config: unknown
  ): Prisma.BackgroundVerificationUpdateInput {
    const status = this.normalizeBgvStatus(
      this.readMappedString(payload, config, ['statusPath'], ['status'])
    );
    const result = this.normalizeBgvResult(
      this.readMappedString(payload, config, ['resultPath'], ['result'])
    );

    return {
      status,
      result,
      reportUrl: this.readMappedString(payload, config, ['reportUrlPath'], ['reportUrl']),
      comments: this.readMappedString(payload, config, ['commentsPath'], ['comments']),
      vendorReferenceId: this.readMappedString(
        payload,
        config,
        ['vendorReferenceIdPath'],
        ['vendorReferenceId']
      ),
      flagSeverity: this.readMappedString(payload, config, ['flagSeverityPath'], ['flagSeverity']),
      completedAt: status === BGVStatus.COMPLETED ? new Date() : undefined,
    };
  }

  /**
   * Build a REDACTED, minimised reportData record from a vendor webhook for
   * persistence. We deliberately do NOT store the raw inbound payload — it can
   * carry SSN/PAN/passport/result PII verbatim into an unredacted Json column
   * that is also echoed back in responses. Only the known, mapped summary fields
   * plus provenance metadata are retained; every other vendor field is dropped.
   */
  private buildRedactedWebhookReportData(
    integrationId: string,
    provider: string,
    payload: unknown,
    config: unknown
  ): Record<string, unknown> {
    const pick = (configKey: string, fallback: string) =>
      this.readMappedString(payload, config, [configKey], [fallback]) ?? null;

    return {
      source: 'vendor-webhook',
      integrationId,
      provider,
      receivedAt: new Date().toISOString(),
      status: pick('statusPath', 'status'),
      result: pick('resultPath', 'result'),
      reportUrl: pick('reportUrlPath', 'reportUrl'),
      comments: pick('commentsPath', 'comments'),
      vendorReferenceId: pick('vendorReferenceIdPath', 'vendorReferenceId'),
      flagSeverity: pick('flagSeverityPath', 'flagSeverity'),
    };
  }

  private readMappedString(
    payload: unknown,
    config: unknown,
    configuredPathKeys: string[],
    fallbackPaths: string[]
  ) {
    const cfg = asIntegrationConfig(config);
    for (const key of configuredPathKeys) {
      const configuredPath = readIntegrationString(cfg[key]);
      const value = readPayloadPath(payload, configuredPath);
      if (value !== undefined) {
        return readIntegrationString(value);
      }
    }

    for (const path of fallbackPaths) {
      const value = readPayloadPath(payload, path);
      if (value !== undefined) {
        return readIntegrationString(value);
      }
    }

    return undefined;
  }

  private normalizeBgvStatus(value: unknown): BGVStatus | undefined {
    const normalized = readIntegrationString(value)?.toUpperCase();
    return normalized ? Object.values(BGVStatus).find(status => status === normalized) : undefined;
  }

  private normalizeBgvResult(value: unknown): BGVResult | undefined {
    const normalized = readIntegrationString(value)?.toUpperCase();
    return normalized ? Object.values(BGVResult).find(result => result === normalized) : undefined;
  }

  private async sendBgvStatusNotification(
    email: string | null,
    verification: { verificationType: string },
    statusText: string
  ) {
    if (!email) {
      return;
    }

    await this.notificationsService?.sendSystemNotification({
      subject: `Background verification update (${verification.verificationType})`,
      message: `Your background verification status has been updated: ${statusText}.`,
      emailRecipients: [email],
    });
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
