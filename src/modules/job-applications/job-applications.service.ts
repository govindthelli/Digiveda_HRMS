import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ApplicationStage, ApplicationStatus, Prisma, RequisitionStatus } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { NotificationsService } from '../notifications/notifications.service';
import {
  BulkUpdateApplicationStageDto,
  CreateJobApplicationDto,
  FilterApplicationsDto,
  ScreeningQuestionDto,
  UpdateApplicationStageDto,
  UpsertRecruitmentStageConfigDto,
} from './dto';

@Injectable()
export class JobApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService
  ) {}

  async create(dto: CreateJobApplicationDto) {
    const requisition = await this.prisma.jobRequisition.findUnique({
      where: { id: dto.requisitionId },
      select: {
        id: true,
        title: true,
        requisitionCode: true,
        status: true,
        postingData: true,
      },
    });

    if (!requisition) {
      throw new NotFoundException('Requisition not found');
    }

    // Status gate: only an OPEN requisition is accepting applications. Reject
    // applications against draft/closed/on-hold/cancelled requisitions so the
    // pipeline cannot be seeded for a position that is not actively hiring.
    if (requisition.status !== RequisitionStatus.OPEN) {
      throw new BadRequestException(
        `Requisition is not open for applications (current status: ${requisition.status})`
      );
    }

    // Check for duplicate application
    const existing = await this.prisma.jobApplication.findUnique({
      where: {
        candidateId_requisitionId: {
          candidateId: dto.candidateId,
          requisitionId: dto.requisitionId,
        },
      },
    });

    if (existing) {
      throw new ConflictException('Candidate has already applied for this position');
    }

    const screeningEvaluation = this.evaluateScreening(
      requisition.postingData,
      dto.screeningResponses
    );

    const stageHistory = [
      {
        from: null,
        to: screeningEvaluation.knockoutFailed
          ? ApplicationStage.REJECTED
          : ApplicationStage.APPLIED,
        changedAt: new Date().toISOString(),
        remarks: screeningEvaluation.knockoutFailed
          ? screeningEvaluation.knockoutReason
          : 'Application created',
        automated: false,
      },
    ];

    const application = await this.prisma.jobApplication.create({
      data: {
        candidateId: dto.candidateId,
        requisitionId: dto.requisitionId,
        stage: screeningEvaluation.knockoutFailed
          ? ApplicationStage.REJECTED
          : ApplicationStage.APPLIED,
        status: screeningEvaluation.knockoutFailed
          ? ApplicationStatus.REJECTED
          : ApplicationStatus.ACTIVE,
        remarks: dto.remarks,
        screeningResponses: this.toJsonValue(dto.screeningResponses),
        screeningScore: screeningEvaluation.score,
        applicationScore: screeningEvaluation.score,
        knockoutFailed: screeningEvaluation.knockoutFailed,
        knockoutReason: screeningEvaluation.knockoutReason,
        acknowledgedAt: new Date(),
        stageHistory: this.toJsonValue(stageHistory),
        rejectionReason: screeningEvaluation.knockoutFailed
          ? screeningEvaluation.knockoutReason
          : undefined,
        rejectedAt: screeningEvaluation.knockoutFailed ? new Date() : undefined,
      },
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
        requisition: { select: { id: true, title: true, requisitionCode: true, companyId: true } },
      },
    });

    if (application.candidate.email) {
      await this.notificationsService.sendSystemNotification({
        subject: `Application received: ${application.requisition.title}`,
        message: [
          `Hello ${application.candidate.firstName} ${application.candidate.lastName},`,
          '',
          `Your application for ${application.requisition.title} (${application.requisition.requisitionCode}) has been received.`,
          `Application reference: ${application.id}`,
          '',
          screeningEvaluation.knockoutFailed
            ? 'Your response did not meet one or more knockout criteria and the application was not progressed.'
            : 'Our recruiting team will review your profile and update you on the next steps.',
        ].join('\n'),
        emailRecipients: [application.candidate.email],
        companyId: application.requisition.companyId,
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
          companyId: application.requisition.companyId,
        },
      });
    }

    return {
      ...application,
      screeningEvaluation,
    };
  }

  async findAll(filters: FilterApplicationsDto, actor?: AuthenticatedUser) {
    const { requisitionId, candidateId, stage, status, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;

    const companyId = resolveTenantScopeCompanyId(actor);
    const where: Prisma.JobApplicationWhereInput = {};
    if (requisitionId) where.requisitionId = requisitionId;
    if (candidateId) where.candidateId = candidateId;
    if (stage) where.stage = stage;
    if (status) where.status = status;
    if (companyId) where.requisition = { companyId };

    const [data, total] = await Promise.all([
      this.prisma.jobApplication.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          candidate: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              skills: true,
              source: true,
            },
          },
          requisition: {
            select: { id: true, title: true, requisitionCode: true, companyId: true },
          },
          _count: { select: { interviews: true, assessments: true } },
        },
      }),
      this.prisma.jobApplication.count({ where }),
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

  async findByRequisitionGroupedByStage(requisitionId: string, actor?: AuthenticatedUser) {
    const requisition = await this.prisma.jobRequisition.findUnique({
      where: { id: requisitionId },
      select: { id: true, companyId: true },
    });

    if (!requisition) {
      throw new NotFoundException('Requisition not found');
    }

    this.assertApplicationInActorScope(requisition.companyId, actor);

    const [applications, configuredStages] = await Promise.all([
      this.prisma.jobApplication.findMany({
        where: { requisitionId },
        include: {
          candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.recruitmentStageConfig.findMany({
        where: { companyId: requisition.companyId, isActive: true },
        orderBy: { sequence: 'asc' },
      }),
    ]);

    const stages =
      configuredStages.length > 0
        ? configuredStages.map(stage => stage.stageCode as ApplicationStage)
        : Object.values(ApplicationStage);

    const grouped: Record<string, typeof applications> = {};

    // Seed every configured stage so empty columns still render in order.
    for (const stage of stages) {
      grouped[stage] = [];
    }

    // Place each application into its stage exactly once (configured or ad-hoc).
    for (const application of applications) {
      if (!grouped[application.stage]) {
        grouped[application.stage] = [];
      }
      grouped[application.stage].push(application);
    }

    return grouped;
  }

  async findOne(id: string, actor?: AuthenticatedUser) {
    const application = await this.prisma.jobApplication.findUnique({
      where: { id },
      include: {
        candidate: true,
        requisition: {
          include: {
            department: { select: { id: true, name: true } },
            location: { select: { id: true, name: true } },
          },
        },
        interviews: {
          include: {
            interviewer: { select: { id: true, firstName: true, lastName: true } },
          },
        },
        assessments: {
          orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }],
        },
        offer: true,
      },
    });

    if (!application) {
      throw new NotFoundException('Application not found');
    }

    this.assertApplicationInActorScope(application.requisition?.companyId, actor);

    return application;
  }

  private assertApplicationInActorScope(
    applicationCompanyId: string | null | undefined,
    actor?: AuthenticatedUser
  ) {
    const companyId = resolveTenantScopeCompanyId(actor);
    if (!companyId) {
      return;
    }

    if ((applicationCompanyId || null) !== companyId) {
      // Do not leak existence of cross-tenant applications.
      throw new NotFoundException('Application not found');
    }
  }

  async updateStage(id: string, dto: UpdateApplicationStageDto, actor?: AuthenticatedUser) {
    const application = await this.findOne(id, actor);

    if (application.status !== ApplicationStatus.ACTIVE) {
      throw new BadRequestException('Cannot update stage of inactive application');
    }

    await this.ensureStageIsConfigured(application.requisition.companyId, dto.stage);

    const stageHistory = this.appendStageHistory(application.stageHistory, {
      from: application.stage,
      to: dto.stage,
      remarks: dto.remarks,
      automated: dto.automated ?? false,
    });

    const status =
      dto.stage === ApplicationStage.HIRED
        ? ApplicationStatus.HIRED
        : dto.stage === ApplicationStage.REJECTED
          ? ApplicationStatus.REJECTED
          : application.status;

    return this.prisma.jobApplication.update({
      where: { id },
      data: {
        stage: dto.stage,
        status,
        remarks: dto.remarks || application.remarks,
        stageHistory: this.toJsonValue(stageHistory),
        hiredAt: dto.stage === ApplicationStage.HIRED ? new Date() : application.hiredAt,
        rejectedAt: dto.stage === ApplicationStage.REJECTED ? new Date() : application.rejectedAt,
      },
    });
  }

  async bulkUpdateStage(dto: BulkUpdateApplicationStageDto, actor?: AuthenticatedUser) {
    if (dto.applicationIds.length === 0) {
      return { updated: 0 };
    }

    const companyId = resolveTenantScopeCompanyId(actor);
    const applications = await this.prisma.jobApplication.findMany({
      where: {
        id: { in: dto.applicationIds },
        ...(companyId ? { requisition: { companyId } } : {}),
      },
      include: {
        requisition: {
          select: { companyId: true },
        },
      },
    });

    if (applications.length !== dto.applicationIds.length) {
      throw new NotFoundException('One or more applications were not found');
    }

    for (const application of applications) {
      await this.ensureStageIsConfigured(application.requisition.companyId, dto.stage);
    }

    await this.prisma.$transaction(
      applications.map(application =>
        this.prisma.jobApplication.update({
          where: { id: application.id },
          data: {
            stage: dto.stage,
            remarks: dto.remarks || application.remarks,
            status:
              dto.stage === ApplicationStage.HIRED
                ? ApplicationStatus.HIRED
                : dto.stage === ApplicationStage.REJECTED
                  ? ApplicationStatus.REJECTED
                  : application.status,
            stageHistory: this.toJsonValue(
              this.appendStageHistory(application.stageHistory, {
                from: application.stage,
                to: dto.stage,
                remarks: dto.remarks,
                automated: false,
              })
            ),
          },
        })
      )
    );

    return {
      updated: dto.applicationIds.length,
      stage: dto.stage,
    };
  }

  async reject(id: string, reason: string, actor?: AuthenticatedUser) {
    const application = await this.findOne(id, actor);

    return this.prisma.jobApplication.update({
      where: { id },
      data: {
        status: ApplicationStatus.REJECTED,
        stage: ApplicationStage.REJECTED,
        rejectionReason: reason,
        rejectedAt: new Date(),
        stageHistory: this.toJsonValue(
          this.appendStageHistory(application.stageHistory, {
            from: application.stage,
            to: ApplicationStage.REJECTED,
            remarks: reason,
            automated: false,
          })
        ),
      },
    });
  }

  async withdraw(id: string, actor?: AuthenticatedUser) {
    const application = await this.findOne(id, actor);

    return this.prisma.jobApplication.update({
      where: { id },
      data: {
        status: ApplicationStatus.WITHDRAWN,
        withdrawnAt: new Date(),
        stageHistory: this.toJsonValue(
          this.appendStageHistory(application.stageHistory, {
            from: application.stage,
            to: application.stage,
            remarks: 'Candidate withdrew the application',
            automated: false,
          })
        ),
      },
    });
  }

  async updateScore(id: string, screeningScore: number, actor?: AuthenticatedUser) {
    await this.findOne(id, actor);

    return this.prisma.jobApplication.update({
      where: { id },
      data: {
        screeningScore,
        applicationScore: screeningScore,
      },
    });
  }

  async getCalendarView(
    fromDate?: string,
    toDate?: string,
    requisitionId?: string,
    actor?: AuthenticatedUser
  ) {
    // Interview has no companyId column and is NOT covered by the Prisma
    // tenant-isolation middleware/RLS, so it must be scoped explicitly via its
    // application -> requisition relation. A null scope (super-admin/unbound)
    // intentionally performs no tenant filter (cross-tenant allowed).
    const companyId = resolveTenantScopeCompanyId(actor);
    const where: Record<string, unknown> = {};
    if (fromDate || toDate) {
      where.scheduledAt = {};
      if (fromDate) (where.scheduledAt as Record<string, unknown>).gte = new Date(fromDate);
      if (toDate) (where.scheduledAt as Record<string, unknown>).lte = new Date(toDate);
    }
    if (requisitionId || companyId) {
      where.application = {
        requisition: {
          ...(requisitionId ? { id: requisitionId } : {}),
          ...(companyId ? { companyId } : {}),
        },
      };
    }

    return this.prisma.interview.findMany({
      where,
      include: {
        application: {
          include: {
            candidate: {
              select: { id: true, firstName: true, lastName: true, email: true },
            },
            requisition: {
              select: { id: true, title: true, requisitionCode: true },
            },
          },
        },
        interviewer: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { scheduledAt: 'asc' },
    });
  }

  async getScreeningQuestions(requisitionId: string) {
    const requisition = await this.prisma.jobRequisition.findUnique({
      where: { id: requisitionId },
      select: { id: true, postingData: true },
    });

    if (!requisition) {
      throw new NotFoundException('Requisition not found');
    }

    const postingData = this.toObject(requisition.postingData);
    const questions = Array.isArray(postingData.screeningQuestions)
      ? postingData.screeningQuestions
      : [];

    return {
      requisitionId,
      questions,
    };
  }

  async upsertScreeningQuestions(requisitionId: string, questions: ScreeningQuestionDto[]) {
    const requisition = await this.prisma.jobRequisition.findUnique({
      where: { id: requisitionId },
      select: { id: true, postingData: true },
    });

    if (!requisition) {
      throw new NotFoundException('Requisition not found');
    }

    const postingData = this.toObject(requisition.postingData);
    postingData.screeningQuestions = questions;

    return this.prisma.jobRequisition.update({
      where: { id: requisitionId },
      data: {
        postingData: this.toJsonValue(postingData),
      },
      select: {
        id: true,
        postingData: true,
      },
    });
  }

  async getStageConfig(companyId: string) {
    return this.prisma.recruitmentStageConfig.findMany({
      where: { companyId, isActive: true },
      orderBy: { sequence: 'asc' },
    });
  }

  async upsertStageConfig(dto: UpsertRecruitmentStageConfigDto) {
    await this.prisma.$transaction(async tx => {
      await tx.recruitmentStageConfig.deleteMany({ where: { companyId: dto.companyId } });
      await tx.recruitmentStageConfig.createMany({
        data: dto.stages.map(stage => ({
          companyId: dto.companyId,
          stageCode: stage.stageCode,
          stageLabel: stage.stageLabel,
          sequence: stage.sequence,
          isActive: stage.isActive ?? true,
          automationRules: this.toJsonValue(stage.automationRules),
        })),
      });
    });

    return this.getStageConfig(dto.companyId);
  }

  private async ensureStageIsConfigured(companyId: string, stage: ApplicationStage) {
    const configuredStages = await this.prisma.recruitmentStageConfig.findMany({
      where: { companyId, isActive: true },
      select: { stageCode: true },
    });

    if (configuredStages.length === 0) {
      return;
    }

    const allowed = new Set(configuredStages.map(item => item.stageCode));
    if (!allowed.has(stage)) {
      throw new BadRequestException(`Stage ${stage} is not configured for this company`);
    }
  }

  private toObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }

    return { ...(value as Record<string, unknown>) };
  }

  private appendStageHistory(
    currentHistory: unknown,
    payload: {
      from: ApplicationStage | null;
      to: ApplicationStage;
      remarks?: string;
      automated: boolean;
    }
  ) {
    const history = Array.isArray(currentHistory) ? [...currentHistory] : [];

    history.push({
      from: payload.from,
      to: payload.to,
      changedAt: new Date().toISOString(),
      remarks: payload.remarks,
      automated: payload.automated,
    });

    return history;
  }

  private evaluateScreening(postingData: unknown, screeningResponses?: Record<string, unknown>) {
    const data = this.toObject(postingData);
    const questions = Array.isArray(data.screeningQuestions)
      ? (data.screeningQuestions as Array<Record<string, unknown>>)
      : [];

    if (questions.length === 0) {
      return {
        score: undefined,
        knockoutFailed: false,
        knockoutReason: undefined,
      };
    }

    let totalWeight = 0;
    let scoredWeight = 0;
    let knockoutReason: string | undefined;

    for (const question of questions) {
      const id = String(question.id || '').trim();
      const expectedAnswer = String(question.expectedAnswer || '')
        .trim()
        .toLowerCase();
      const weight = Number(question.weight || 0) > 0 ? Number(question.weight) : 1;
      const knockout = Boolean(question.knockout);

      if (!id) {
        continue;
      }

      const givenAnswerRaw = screeningResponses ? screeningResponses[id] : undefined;
      const givenAnswer = String(givenAnswerRaw || '')
        .trim()
        .toLowerCase();
      const hasExpectedAnswer = expectedAnswer.length > 0;

      totalWeight += weight;

      let isCorrect = true;
      if (hasExpectedAnswer) {
        isCorrect = givenAnswer === expectedAnswer;
      }

      if (isCorrect) {
        scoredWeight += weight;
      }

      if (knockout && hasExpectedAnswer && !isCorrect && !knockoutReason) {
        knockoutReason = `Knockout question failed: ${String(question.question || id)}`;
      }
    }

    const score =
      totalWeight > 0 ? Math.round((scoredWeight / totalWeight) * 10000) / 100 : undefined;

    return {
      score,
      knockoutFailed: Boolean(knockoutReason),
      knockoutReason,
    };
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
