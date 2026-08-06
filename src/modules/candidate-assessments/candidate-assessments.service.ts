import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AssessmentStatus, AssessmentType, Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import {
  asIntegrationConfig,
  assertWebhookSecret,
  readIntegrationNumber,
  readIntegrationString,
  readPayloadPath,
  resolveIntegrationEndpoint,
  sendIntegrationJsonRequest,
} from '../../common/utils/outbound-integration.util';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CreateCandidateAssessmentDto,
  EvaluateCandidateAssessmentDto,
  FilterCandidateAssessmentDto,
  ImportAssessmentScoreDto,
  InviteCandidateAssessmentDto,
  SubmitCandidateAssessmentDto,
  UpdateCandidateAssessmentDto,
} from './dto';

type LoadedAssessment = Awaited<ReturnType<CandidateAssessmentsService['findOne']>>;

@Injectable()
export class CandidateAssessmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService
  ) {}

  async create(dto: CreateCandidateAssessmentDto, actor?: AuthenticatedUser) {
    const application = await this.prisma.jobApplication.findUnique({
      where: { id: dto.applicationId },
      select: { id: true, candidateId: true, requisition: { select: { companyId: true } } },
    });
    if (!application) {
      throw new NotFoundException('Job application not found');
    }

    // Tenant scoping: the application is not auto-scoped by the Prisma middleware,
    // so reject creating an assessment against another company's application
    // (which downstream /invite could use to email candidates and call B's
    // provider integration). Mirrors the by-id read guard in this file.
    this.assertAssessmentInActorScope(application.requisition?.companyId, actor);

    if (application.candidateId !== dto.candidateId) {
      throw new BadRequestException('Candidate does not belong to the specified job application');
    }

    return this.prisma.candidateAssessment.create({
      data: {
        applicationId: dto.applicationId,
        candidateId: dto.candidateId,
        assessmentType: dto.assessmentType,
        title: dto.title,
        provider: dto.provider,
        externalId: dto.externalId,
        instructions: dto.instructions,
        maxScore: dto.maxScore,
        passingScore: dto.passingScore,
        status: dto.status ?? AssessmentStatus.SCHEDULED,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
        dueAt: dto.dueAt ? new Date(dto.dueAt) : undefined,
      },
      include: {
        application: {
          select: {
            id: true,
            stage: true,
            requisition: { select: { id: true, title: true } },
          },
        },
        candidate: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
  }

  async findAll(filters: FilterCandidateAssessmentDto, actor?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(actor);
    const where: Prisma.CandidateAssessmentWhereInput = {};
    if (filters.applicationId) where.applicationId = filters.applicationId;
    if (filters.candidateId) where.candidateId = filters.candidateId;
    if (filters.assessmentType) where.assessmentType = filters.assessmentType;
    if (filters.status) where.status = filters.status;
    if (companyId) where.application = { requisition: { companyId } };

    return this.prisma.candidateAssessment.findMany({
      where,
      include: {
        application: {
          select: {
            id: true,
            stage: true,
            requisition: { select: { title: true, requisitionCode: true } },
          },
        },
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async findOne(id: string, actor?: AuthenticatedUser) {
    const assessment = await this.prisma.candidateAssessment.findUnique({
      where: { id },
      include: {
        application: {
          include: {
            candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
            requisition: {
              select: { id: true, title: true, requisitionCode: true, companyId: true },
            },
          },
        },
      },
    });

    if (!assessment) {
      throw new NotFoundException('Candidate assessment not found');
    }

    this.assertAssessmentInActorScope(assessment.application?.requisition?.companyId, actor);

    return assessment;
  }

  private assertAssessmentInActorScope(
    assessmentCompanyId: string | null | undefined,
    actor?: AuthenticatedUser
  ) {
    const companyId = resolveTenantScopeCompanyId(actor);
    if (!companyId) {
      return;
    }

    if ((assessmentCompanyId || null) !== companyId) {
      // Do not leak existence of cross-tenant assessments.
      throw new NotFoundException('Candidate assessment not found');
    }
  }

  async update(id: string, dto: UpdateCandidateAssessmentDto, actor?: AuthenticatedUser) {
    await this.findOne(id, actor);

    return this.prisma.candidateAssessment.update({
      where: { id },
      data: {
        assessmentType: dto.assessmentType,
        title: dto.title,
        provider: dto.provider,
        externalId: dto.externalId,
        instructions: dto.instructions,
        maxScore: dto.maxScore,
        passingScore: dto.passingScore,
        status: dto.status,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
        dueAt: dto.dueAt ? new Date(dto.dueAt) : undefined,
      },
    });
  }

  async submit(id: string, dto: SubmitCandidateAssessmentDto, actor?: AuthenticatedUser) {
    const assessment = await this.findOne(id, actor);

    const score = dto.score ?? Number(assessment.score || 0);
    const maxScore = Number(assessment.maxScore || 0);
    const percentage = maxScore > 0 ? Math.round((score / maxScore) * 10000) / 100 : null;

    return this.prisma.candidateAssessment.update({
      where: { id },
      data: {
        status: AssessmentStatus.SUBMITTED,
        score: dto.score,
        percentage: percentage ?? undefined,
        submittedAt: new Date(),
        resultNotes: dto.resultNotes,
        resultDetail: this.toJsonValue(dto.resultDetail),
      },
    });
  }

  async evaluate(id: string, dto: EvaluateCandidateAssessmentDto, actor?: AuthenticatedUser) {
    const assessment = await this.findOne(id, actor);

    const score = dto.score ?? Number(assessment.score || 0);
    const maxScore = Number(assessment.maxScore || 0);
    const passingScore = Number(assessment.passingScore || 0);
    const percentage = maxScore > 0 ? Math.round((score / maxScore) * 10000) / 100 : null;

    const nextStatus =
      dto.status ??
      (score >= passingScore && passingScore > 0
        ? AssessmentStatus.PASSED
        : AssessmentStatus.FAILED);

    return this.prisma.candidateAssessment.update({
      where: { id },
      data: {
        status: nextStatus,
        score: dto.score ?? undefined,
        percentage: percentage ?? undefined,
        evaluatedAt: new Date(),
        resultNotes: dto.resultNotes,
        resultDetail: this.toJsonValue(dto.resultDetail),
      },
    });
  }

  async invite(id: string, dto: InviteCandidateAssessmentDto, actor?: AuthenticatedUser) {
    const assessment = await this.findOne(id, actor);
    const candidateEmail = assessment.application.candidate.email;

    const dueAt = dto.dueAt ? new Date(dto.dueAt) : assessment.dueAt;
    const providerInvite =
      assessment.provider && !dto.providerLaunchUrl
        ? await this.createProviderInvite(assessment, dueAt)
        : undefined;
    const launchUrl = dto.providerLaunchUrl || providerInvite?.launchUrl;

    const message =
      dto.message ||
      [
        `Assessment: ${assessment.title}`,
        `Type: ${assessment.assessmentType}`,
        dueAt ? `Due by: ${dueAt.toISOString()}` : '',
        launchUrl ? `Access: ${launchUrl}` : '',
      ]
        .filter(Boolean)
        .join('\n');

    if (candidateEmail) {
      await this.notificationsService.sendSystemNotification({
        subject: `Assessment Invitation - ${assessment.title}`,
        message,
        emailRecipients: [candidateEmail],
      });
    }

    return this.prisma.candidateAssessment.update({
      where: { id },
      data: {
        status:
          assessment.status === AssessmentStatus.SCHEDULED
            ? AssessmentStatus.IN_PROGRESS
            : assessment.status,
        dueAt: dueAt || undefined,
        externalId: providerInvite?.externalId || undefined,
        providerResponse: providerInvite
          ? this.toJsonValue(providerInvite.providerResponse)
          : undefined,
        autoInviteSentAt: new Date(),
      },
    });
  }

  async importScore(id: string, dto: ImportAssessmentScoreDto, actor?: AuthenticatedUser) {
    const assessment = await this.findOne(id, actor);

    const nextScore = dto.score ?? Number(assessment.score || 0);
    const nextMaxScore = dto.maxScore ?? Number(assessment.maxScore || 0);
    const nextPassingScore = dto.passingScore ?? Number(assessment.passingScore || 0);
    const percentage =
      nextMaxScore > 0 ? Math.round((nextScore / nextMaxScore) * 10000) / 100 : null;

    const status =
      nextPassingScore > 0
        ? nextScore >= nextPassingScore
          ? AssessmentStatus.PASSED
          : AssessmentStatus.FAILED
        : assessment.status;

    return this.prisma.candidateAssessment.update({
      where: { id },
      data: {
        score: dto.score ?? undefined,
        maxScore: dto.maxScore ?? undefined,
        passingScore: dto.passingScore ?? undefined,
        benchmarkScore: dto.benchmarkScore ?? undefined,
        benchmarkPercentile: dto.benchmarkPercentile ?? undefined,
        proctoringStatus: dto.proctoringStatus ?? undefined,
        providerResponse: this.toJsonValue(dto.providerResponse),
        percentage: percentage ?? undefined,
        scoreImportedAt: new Date(),
        status,
      },
    });
  }

  async syncProviderScore(id: string, actor?: AuthenticatedUser) {
    const assessment = await this.findOne(id, actor);
    const integration = await this.findProviderIntegration(assessment);
    const endpoint = resolveIntegrationEndpoint(integration.config, [
      'assessmentScoreEndpoint',
      'scoreEndpoint',
      'resultEndpoint',
      'syncEndpoint',
      'endpoint',
    ]);

    if (!endpoint) {
      throw new BadRequestException(
        `No score endpoint configured for assessment provider ${assessment.provider}`
      );
    }

    const providerResponse = await sendIntegrationJsonRequest({
      endpoint,
      config: integration.config,
      label: `Assessment score sync for ${assessment.provider}`,
      method: readIntegrationString(asIntegrationConfig(integration.config).scoreMethod) || 'POST',
      payload: {
        assessmentId: assessment.id,
        externalId: assessment.externalId,
        candidateId: assessment.candidateId,
        applicationId: assessment.applicationId,
      },
    });

    const updated = await this.applyProviderResultPayload(
      assessment,
      providerResponse.response,
      integration.config,
      {
        integrationId: integration.id,
        endpoint: providerResponse.endpoint,
        status: providerResponse.status,
        response: providerResponse.response,
        receivedAt: new Date().toISOString(),
      }
    );

    return {
      assessment: updated,
      providerResponse,
    };
  }

  async handleProviderWebhook(
    integrationId: string,
    payload: Record<string, unknown>,
    headers?: Record<string, unknown>,
    rawBody?: string
  ) {
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { id: integrationId },
    });

    if (!integration || !integration.isActive) {
      throw new NotFoundException('Assessment provider integration not found');
    }

    // Fail closed: this route is @Public(), so an integration with no configured
    // webhook/signing secret would otherwise accept unauthenticated POSTs that
    // overwrite assessment score/percentage/PASS-FAIL status. Require a secret to
    // be present BEFORE delegating to assertWebhookSecret (which returns early —
    // i.e. silently accepts — when no secret is configured).
    const verificationConfig = asIntegrationConfig(integration.config);
    const configuredSecret = readIntegrationString(
      verificationConfig.webhookSecret || verificationConfig.signingSecret
    );
    if (!configuredSecret) {
      throw new UnauthorizedException(
        'Assessment provider webhook is not configured with a signing secret'
      );
    }

    // Forward the raw request body so assertWebhookSecret can verify an
    // HMAC-over-body signature (integrity + replay protection) when the provider
    // sends a signature header, instead of only the static shared-secret path.
    assertWebhookSecret(integration.config, headers, {
      rawBody: typeof rawBody === 'string' ? rawBody : JSON.stringify(payload ?? {}),
    });

    const config = asIntegrationConfig(integration.config);
    const assessmentId = readIntegrationString(
      readPayloadPath(payload, readIntegrationString(config.assessmentIdPath)) ||
        payload.assessmentId ||
        payload.assessment_id
    );
    const externalId = readIntegrationString(
      readPayloadPath(payload, readIntegrationString(config.externalIdPath)) ||
        payload.externalId ||
        payload.external_id
    );

    if (!assessmentId && !externalId) {
      throw new BadRequestException('Provider webhook must include assessmentId or externalId');
    }

    const assessment = assessmentId
      ? await this.prisma.candidateAssessment.findUnique({
          where: { id: assessmentId },
          include: {
            application: {
              include: {
                candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
                requisition: {
                  select: { id: true, title: true, requisitionCode: true, companyId: true },
                },
              },
            },
          },
        })
      : await this.prisma.candidateAssessment.findFirst({
          where: {
            externalId,
            application: { requisition: { companyId: integration.companyId } },
          },
          include: {
            application: {
              include: {
                candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
                requisition: {
                  select: { id: true, title: true, requisitionCode: true, companyId: true },
                },
              },
            },
          },
        });

    if (!assessment) {
      throw new NotFoundException('Candidate assessment for provider webhook not found');
    }

    if (assessment.application.requisition.companyId !== integration.companyId) {
      throw new BadRequestException('Provider webhook company scope does not match assessment');
    }

    const updated = await this.applyProviderResultPayload(assessment, payload, integration.config, {
      integrationId: integration.id,
      webhookReceivedAt: new Date().toISOString(),
      payload,
    });

    return {
      accepted: true,
      assessment: updated,
    };
  }

  async getBenchmarkSummary(assessmentType?: string, actor?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(actor);
    const where: Prisma.CandidateAssessmentWhereInput = {};
    if (assessmentType) {
      where.assessmentType = assessmentType as AssessmentType;
    }
    if (companyId) {
      where.application = { requisition: { companyId } };
    }

    const assessments = await this.prisma.candidateAssessment.findMany({
      where,
      select: {
        id: true,
        assessmentType: true,
        provider: true,
        score: true,
        maxScore: true,
        benchmarkScore: true,
        benchmarkPercentile: true,
        proctoringStatus: true,
      },
    });

    const grouped = new Map<
      string,
      {
        assessmentType: string;
        provider: string;
        count: number;
        averageScore: number;
        averageBenchmark: number;
        averagePercentile: number;
        withProctoring: number;
      }
    >();

    for (const assessment of assessments) {
      const key = `${assessment.assessmentType}::${assessment.provider || 'UNSPECIFIED'}`;
      const existing = grouped.get(key) || {
        assessmentType: assessment.assessmentType,
        provider: assessment.provider || 'UNSPECIFIED',
        count: 0,
        averageScore: 0,
        averageBenchmark: 0,
        averagePercentile: 0,
        withProctoring: 0,
      };

      existing.count += 1;
      existing.averageScore += Number(assessment.score || 0);
      existing.averageBenchmark += Number(assessment.benchmarkScore || 0);
      existing.averagePercentile += Number(assessment.benchmarkPercentile || 0);
      if (assessment.proctoringStatus) {
        existing.withProctoring += 1;
      }

      grouped.set(key, existing);
    }

    return Array.from(grouped.values()).map(entry => ({
      ...entry,
      averageScore:
        entry.count > 0 ? Math.round((entry.averageScore / entry.count) * 100) / 100 : 0,
      averageBenchmark:
        entry.count > 0 ? Math.round((entry.averageBenchmark / entry.count) * 100) / 100 : 0,
      averagePercentile:
        entry.count > 0 ? Math.round((entry.averagePercentile / entry.count) * 100) / 100 : 0,
      proctoringCoverage:
        entry.count > 0 ? Math.round((entry.withProctoring / entry.count) * 100) : 0,
    }));
  }

  private async createProviderInvite(assessment: LoadedAssessment, dueAt: Date | null) {
    const integration = await this.findProviderIntegration(assessment);
    const endpoint = resolveIntegrationEndpoint(integration.config, [
      'assessmentInviteEndpoint',
      'inviteEndpoint',
      'launchEndpoint',
      'syncEndpoint',
      'endpoint',
    ]);

    if (!endpoint) {
      throw new BadRequestException(
        `No invite endpoint configured for assessment provider ${assessment.provider}`
      );
    }

    const providerResponse = await sendIntegrationJsonRequest({
      endpoint,
      config: integration.config,
      label: `Assessment invite for ${assessment.provider}`,
      method: readIntegrationString(asIntegrationConfig(integration.config).inviteMethod) || 'POST',
      payload: {
        assessmentId: assessment.id,
        externalId: assessment.externalId,
        assessmentType: assessment.assessmentType,
        title: assessment.title,
        instructions: assessment.instructions,
        maxScore: assessment.maxScore,
        passingScore: assessment.passingScore,
        dueAt: dueAt?.toISOString() || null,
        candidate: assessment.application.candidate,
        applicationId: assessment.applicationId,
        requisition: assessment.application.requisition,
      },
    });

    const config = asIntegrationConfig(integration.config);
    const launchUrl = readIntegrationString(
      readPayloadPath(providerResponse.response, readIntegrationString(config.launchUrlPath)) ||
        readPayloadPath(providerResponse.response, 'launchUrl') ||
        readPayloadPath(providerResponse.response, 'url') ||
        readPayloadPath(providerResponse.response, 'data.launchUrl') ||
        readPayloadPath(providerResponse.response, 'data.url')
    );
    const externalId = readIntegrationString(
      readPayloadPath(providerResponse.response, readIntegrationString(config.externalIdPath)) ||
        readPayloadPath(providerResponse.response, 'externalId') ||
        readPayloadPath(providerResponse.response, 'id') ||
        readPayloadPath(providerResponse.response, 'data.externalId') ||
        readPayloadPath(providerResponse.response, 'data.id')
    );

    if (!launchUrl) {
      throw new BadRequestException(
        `Assessment provider ${assessment.provider} did not return a launch URL`
      );
    }

    return {
      launchUrl,
      externalId,
      providerResponse: {
        integrationId: integration.id,
        endpoint: providerResponse.endpoint,
        status: providerResponse.status,
        response: providerResponse.response,
        invitedAt: new Date().toISOString(),
      },
    };
  }

  private async findProviderIntegration(assessment: LoadedAssessment) {
    const providerName = readIntegrationString(assessment.provider);
    if (!providerName) {
      throw new BadRequestException('Assessment provider is required for provider integration');
    }

    const companyId = assessment.application.requisition.companyId;
    const integration = await this.prisma.integrationConfig.findFirst({
      where: {
        companyId,
        isActive: true,
        syncEnabled: true,
        name: { contains: providerName, mode: 'insensitive' },
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (!integration) {
      throw new BadRequestException(
        `No active integration named for assessment provider ${providerName}`
      );
    }

    return integration;
  }

  private async applyProviderResultPayload(
    assessment: LoadedAssessment,
    payload: unknown,
    config: unknown,
    providerResponse: Record<string, unknown>
  ) {
    const updateData = this.buildProviderResultUpdate(assessment, payload, config);
    updateData.providerResponse = this.toJsonValue(providerResponse);
    updateData.scoreImportedAt = new Date();

    return this.prisma.candidateAssessment.update({
      where: { id: assessment.id },
      data: updateData,
    });
  }

  private buildProviderResultUpdate(
    assessment: LoadedAssessment,
    payload: unknown,
    config: unknown
  ): Prisma.CandidateAssessmentUpdateInput {
    const score = this.readMappedNumber(payload, config, ['scorePath'], ['score']);
    const maxScore = this.readMappedNumber(payload, config, ['maxScorePath'], ['maxScore']);
    const passingScore = this.readMappedNumber(
      payload,
      config,
      ['passingScorePath'],
      ['passingScore']
    );
    const benchmarkScore = this.readMappedNumber(
      payload,
      config,
      ['benchmarkScorePath'],
      ['benchmarkScore']
    );
    const benchmarkPercentile = this.readMappedNumber(
      payload,
      config,
      ['benchmarkPercentilePath'],
      ['benchmarkPercentile']
    );
    const proctoringStatus = this.readMappedString(
      payload,
      config,
      ['proctoringStatusPath'],
      ['proctoringStatus']
    );
    const providerStatus = this.normalizeAssessmentStatus(
      this.readMappedString(payload, config, ['statusPath'], ['status'])
    );

    const nextMaxScore = maxScore ?? Number(assessment.maxScore || 0);
    const nextScore = score ?? Number(assessment.score || 0);
    const nextPassingScore = passingScore ?? Number(assessment.passingScore || 0);
    const percentage =
      score !== undefined && nextMaxScore > 0
        ? Math.round((nextScore / nextMaxScore) * 10000) / 100
        : undefined;

    const updateData: Prisma.CandidateAssessmentUpdateInput = {
      score: score ?? undefined,
      maxScore: maxScore ?? undefined,
      passingScore: passingScore ?? undefined,
      benchmarkScore: benchmarkScore ?? undefined,
      benchmarkPercentile: benchmarkPercentile ?? undefined,
      proctoringStatus: proctoringStatus ?? undefined,
      percentage,
      status:
        providerStatus ??
        (score !== undefined && nextPassingScore > 0
          ? nextScore >= nextPassingScore
            ? AssessmentStatus.PASSED
            : AssessmentStatus.FAILED
          : undefined),
    };

    return updateData;
  }

  private readMappedString(
    payload: unknown,
    config: unknown,
    configuredPathKeys: string[],
    fallbackPaths: string[]
  ) {
    const value = this.readMappedValue(payload, config, configuredPathKeys, fallbackPaths);
    return readIntegrationString(value);
  }

  private readMappedNumber(
    payload: unknown,
    config: unknown,
    configuredPathKeys: string[],
    fallbackPaths: string[]
  ) {
    const value = this.readMappedValue(payload, config, configuredPathKeys, fallbackPaths);
    return readIntegrationNumber(value);
  }

  private readMappedValue(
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
        return value;
      }
    }

    for (const path of fallbackPaths) {
      const value = readPayloadPath(payload, path);
      if (value !== undefined) {
        return value;
      }
    }

    return undefined;
  }

  private normalizeAssessmentStatus(value: unknown): AssessmentStatus | undefined {
    const normalized = readIntegrationString(value)?.toUpperCase();
    if (!normalized) {
      return undefined;
    }

    return Object.values(AssessmentStatus).find(status => status === normalized);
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
