import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { trace } from '@opentelemetry/api';
import { PrismaService } from '../../common/prisma';
import { withActiveSpan } from '../../common/observability/tracing.util';
import { OnboardingTemplatesService } from '../onboarding-templates/onboarding-templates.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DomainEventsService } from '../notifications/domain-events.service';
import {
  StartOnboardingDto,
  UpdateOnboardingDto,
  UpdateJoiningDto,
  UpdateOnboardingTaskDto,
  SubmitDocumentDto,
  AcknowledgePolicyDto,
  SubmitOnboardingFormDto,
  ApproveOnboardingFormDto,
  EscalateOverdueDto,
  SendReminderDto,
  UpsertOnboardingMilestoneDto,
  SubmitOnboardingFeedbackDto,
  CreatePreBoardingPortalTokenDto,
  UpsertNdaWorkflowDto,
  AcceptNdaWorkflowDto,
  CreateSafetyTrainingDto,
  CompleteSafetyTrainingDto,
  CreateWelcomeKitDto,
  UpdateWelcomeKitStatusDto,
  CreateProvisioningRequestDto,
  UpdateProvisioningRequestStatusDto,
  RunProvisioningAutomationDto,
  CreateOfficeTourDto,
  UpdateOfficeTourDto,
  CompleteOfficeTourDto,
  CreateLearningModuleDto,
  UpdateLearningModuleDto,
  CompleteLearningModuleDto,
  CreateMeetGreetDto,
  UpdateMeetGreetDto,
  CompleteMeetGreetDto,
} from './dto';
import {
  Prisma,
  OnboardingStatus,
  JoiningStatus,
  EmploymentStatus,
  TaskAssigneeType,
  TaskStatus,
  OnboardingReminderType,
  MilestoneType,
  MilestoneStatus,
  OnboardingEscalationStatus,
  PreBoardingPortalTokenStatus,
  OnboardingNdaStatus,
  SafetyTrainingStatus,
  WelcomeKitStatus,
  ProvisioningRequestStatus,
  OnboardingOfficeTourMode,
  OnboardingOfficeTourStatus,
  OnboardingLearningModuleStatus,
  OnboardingMeetGreetMode,
  OnboardingMeetGreetStatus,
} from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
const PRIVILEGED_ONBOARDING_ROLES = new Set([
  'MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
]);
const tracer = trace.getTracer('hrms-api');

export type OnboardingActorContext = {
  companyId?: string;
  employeeId?: string;
  roleCode?: string | null;
  isSuperAdmin?: boolean;
};

type OnboardingAccessOptions = {
  selfOrPrivileged?: boolean;
  privilegedOnly?: boolean;
  // Explicitly marks a trusted public pre-boarding portal call (resolved by a
  // hashed single-use token, not an authenticated actor). Only this flag — never
  // the mere absence of an actor — is allowed to bypass actor authorization.
  publicPortal?: boolean;
};

type PublicPortalRequestMeta = {
  ipAddress?: string;
  userAgent?: string;
};

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    private prisma: PrismaService,
    private templatesService: OnboardingTemplatesService,
    private notificationsService: NotificationsService,
    @Optional() private readonly domainEvents?: DomainEventsService
  ) {}

  async startOnboarding(dto: StartOnboardingDto, actor?: OnboardingActorContext | null) {
    return withActiveSpan(tracer, 'onboarding.start', async span => {
      span.setAttribute('onboarding.employee_id', dto.employeeId);
      span.setAttribute('onboarding.actor_is_privileged', this.isPrivilegedActor(actor));

      const existing = await this.prisma.onboarding.findUnique({
        where: { employeeId: dto.employeeId },
      });

      if (existing) {
        throw new BadRequestException('Employee already has an onboarding record');
      }

      const employee = await this.prisma.employee.findUnique({
        where: { id: dto.employeeId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeCode: true,
          departmentId: true,
          designationId: true,
          companyId: true,
        },
      });

      if (!employee) {
        throw new NotFoundException(`Employee with ID ${dto.employeeId} not found`);
      }

      this.assertPrivilegedActor(actor);
      this.assertCompanyAccess(employee.companyId, actor);

      // Resolve templates against the new-hire's company so they see that
      // company's own templates plus the legacy/global (companyId null) defaults.
      const templateScopeCompanyId = employee.companyId ?? null;
      let template;
      if (dto.templateId) {
        template = await this.templatesService.findScopedById(
          dto.templateId,
          templateScopeCompanyId
        );
        if (!template) {
          throw new NotFoundException(`Onboarding template with ID ${dto.templateId} not found`);
        }
      } else {
        template = await this.templatesService.findBestMatch(
          employee.departmentId,
          employee.designationId,
          templateScopeCompanyId
        );
      }

      if (template?.id) {
        span.setAttribute('onboarding.template_id', template.id);
      }

      const startDate = dto.startDate ? new Date(dto.startDate) : new Date();
      const expectedEndDate = template
        ? new Date(startDate.getTime() + template.durationDays * 24 * 60 * 60 * 1000)
        : undefined;
      const requiredDocuments = this.extractRequiredDocuments(template?.requiredDocuments);
      const policyDocuments = this.extractPolicyDocuments(template?.policyDocuments);
      const dayOne = this.normalizeStartDayOne(dto.dayOne);
      const officeTours = this.extractTemplateOfficeTours(template?.officeTour);
      const learningModules = this.extractTemplateLearningModules(template?.learningModules);
      const meetGreets = this.extractTemplateMeetGreets(template?.meetGreets);

      span.setAttribute('onboarding.required_documents', requiredDocuments.length);
      span.setAttribute('onboarding.policy_documents', policyDocuments.length);
      span.setAttribute('onboarding.office_tours', officeTours.length);
      span.setAttribute('onboarding.learning_modules', learningModules.length);
      span.setAttribute('onboarding.meet_greets', meetGreets.length);

      const created = await this.prisma.onboarding.create({
        data: {
          employeeId: dto.employeeId,
          templateId: template?.id,
          status: OnboardingStatus.IN_PROGRESS,
          startDate,
          expectedEndDate,
          tasks: template?.tasks
            ? {
                create: template.tasks.map(task => ({
                  title: task.title,
                  description: task.description,
                  category: task.category,
                  assigneeType: task.assigneeType,
                  status: TaskStatus.PENDING,
                  dueDate: new Date(
                    startDate.getTime() + Math.max((task.dueDay ?? 1) - 1, 0) * DAY_MS
                  ),
                })),
              }
            : undefined,
          documents: requiredDocuments.length
            ? {
                create: requiredDocuments.map(doc => ({
                  documentType: doc.documentType,
                  documentName: doc.documentName,
                  isRequired: doc.isRequired,
                  isSubmitted: false,
                })),
              }
            : undefined,
          policyAcknowledgments: policyDocuments.length
            ? {
                create: policyDocuments.map(policy => ({
                  policyName: policy.policyName,
                  policyVersion: policy.policyVersion,
                  isAcknowledged: false,
                  isAccepted: false,
                })),
              }
            : undefined,
          milestones: {
            create: this.buildDefaultMilestones(startDate),
          },
          ndaWorkflow: dayOne.nda
            ? {
                create: dayOne.nda,
              }
            : undefined,
          safetyTrainings: dayOne.safetyTrainings.length
            ? {
                create: dayOne.safetyTrainings,
              }
            : undefined,
          welcomeKits: dayOne.welcomeKits.length
            ? {
                create: dayOne.welcomeKits,
              }
            : undefined,
          provisioningRequests: dayOne.provisioningRequests.length
            ? {
                create: dayOne.provisioningRequests.map(request => ({
                  ...request,
                  requestedById: actor?.employeeId,
                })),
              }
            : undefined,
          officeTours: officeTours.length
            ? {
                create: officeTours,
              }
            : undefined,
          learningModules: learningModules.length
            ? {
                create: learningModules,
              }
            : undefined,
          meetGreets: meetGreets.length
            ? {
                create: meetGreets,
              }
            : undefined,
        },
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
        },
      });

      span.setAttribute('onboarding.id', created.id);

      // Best-effort: a welcome-notification failure must not fail (and roll back the
      // caller's view of) the already-created onboarding. The employeeId is unique, so
      // letting this throw would otherwise make a retry fail with 'Employee already has
      // an onboarding record'. Log and continue; the record is returned regardless.
      try {
        await this.sendWelcomeMessage(
          created.id,
          {
            channel: 'EMAIL',
            subject: template?.name ? `Welcome to ${template.name}` : undefined,
            message: template?.welcomePageContent || undefined,
          },
          actor
        );
      } catch (error) {
        this.logger.error(
          `Failed to send onboarding welcome message for onboarding ${created.id}`,
          error instanceof Error ? error.stack : String(error)
        );
      }

      return this.findOne(created.id, actor);
    });
  }

  /**
   * Checklist for a hire conversion. Uses the caller's transaction.
   * Reuses an existing case for the same employee.
   * Does not send the welcome email; the offer conversion writes the outbox row.
   */
  async createCaseForHire(
    input: {
      employee: {
        id: string;
        firstName: string;
        lastName: string;
        employeeCode: string;
        departmentId: string | null;
        designationId: string | null;
        companyId: string | null;
      };
      startDate: string;
      templateId?: string;
      resumeUrl?: string | null;
      actor?: OnboardingActorContext | null;
    },
    tx: Prisma.TransactionClient
  ) {
    const existing = await tx.onboarding.findUnique({
      where: { employeeId: input.employee.id },
      select: { id: true, joiningStatus: true, status: true },
    });
    if (existing) {
      return existing;
    }

    const templateScopeCompanyId = input.employee.companyId ?? null;
    let template = null;
    if (input.templateId) {
      template = await this.templatesService.findScopedById(
        input.templateId,
        templateScopeCompanyId
      );
      if (!template) {
        throw new NotFoundException(`Onboarding template with ID ${input.templateId} not found`);
      }
    } else {
      template = await this.templatesService.findBestMatch(
        input.employee.departmentId,
        input.employee.designationId,
        templateScopeCompanyId
      );
    }

    const startDate = new Date(input.startDate);
    const expectedEndDate = template
      ? new Date(startDate.getTime() + template.durationDays * DAY_MS)
      : undefined;
    const requiredDocuments = this.extractRequiredDocuments(template?.requiredDocuments);
    const policyDocuments = this.extractPolicyDocuments(template?.policyDocuments);
    const tasks = template?.tasks?.length
      ? template.tasks.map(task => ({
          title: task.title,
          description: task.description,
          category: task.category,
          assigneeType: task.assigneeType,
          status: TaskStatus.PENDING,
          dueDate: new Date(startDate.getTime() + Math.max((task.dueDay ?? 1) - 1, 0) * DAY_MS),
        }))
      : this.defaultHireTasks(startDate);

    const documents: Array<{
      documentType: string;
      documentName: string;
      isRequired: boolean;
      isSubmitted: boolean;
      fileUrl?: string;
    }> = requiredDocuments.map(doc => ({
      documentType: doc.documentType,
      documentName: doc.documentName,
      isRequired: doc.isRequired,
      isSubmitted: false,
    }));
    if (input.resumeUrl) {
      documents.push({
        documentType: 'RESUME',
        documentName: 'Resume from application',
        isRequired: false,
        isSubmitted: true,
        fileUrl: input.resumeUrl,
      });
    }

    return tx.onboarding.create({
      data: {
        employeeId: input.employee.id,
        templateId: template?.id,
        status: OnboardingStatus.IN_PROGRESS,
        joiningStatus: 'PRE_JOINING',
        startDate,
        expectedEndDate,
        tasks: { create: tasks },
        documents: documents.length ? { create: documents } : undefined,
        policyAcknowledgments: policyDocuments.length
          ? {
              create: policyDocuments.map(policy => ({
                policyName: policy.policyName,
                policyVersion: policy.policyVersion,
                isAcknowledged: false,
                isAccepted: false,
              })),
            }
          : undefined,
        milestones: { create: this.buildDefaultMilestones(startDate) },
      },
      select: { id: true, joiningStatus: true, status: true },
    });
  }

  private defaultHireTasks(startDate: Date) {
    const rows: Array<{
      title: string;
      category: string;
      assigneeType: TaskAssigneeType;
      dueDay: number;
    }> = [
      { title: 'Complete personal details', category: 'JOINER', assigneeType: 'EMPLOYEE', dueDay: -2 },
      { title: 'Verify joining documents', category: 'DOCUMENTS', assigneeType: 'HR', dueDay: -1 },
      { title: 'Clear background verification', category: 'BGV', assigneeType: 'HR', dueDay: -1 },
      { title: 'Create email and system access', category: 'ACCESS', assigneeType: 'IT', dueDay: -1 },
      { title: 'Allocate asset and ID card', category: 'ADMIN', assigneeType: 'ADMIN', dueDay: 0 },
      { title: 'Set up payroll from the offer breakup', category: 'PAYROLL', assigneeType: 'ADMIN', dueDay: 1 },
      { title: 'Manager introduction and first-day plan', category: 'MANAGER', assigneeType: 'MANAGER', dueDay: 0 },
    ];
    return rows.map(row => ({
      title: row.title,
      description: null as string | null,
      category: row.category,
      assigneeType: row.assigneeType,
      status: TaskStatus.PENDING,
      dueDate: new Date(startDate.getTime() + row.dueDay * DAY_MS),
    }));
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    status?: OnboardingStatus;
    search?: string;
    companyId: string;
  }) {
    const { skip, take, status, search, companyId } = params;

    const where: Prisma.OnboardingWhereInput = {
      employee: {
        companyId,
      },
    };
    if (status) where.status = status;
    if (search) {
      where.employee = {
        companyId,
        OR: [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { employeeCode: { contains: search, mode: 'insensitive' } },
        ],
      };
    }

    const [data, total] = await Promise.all([
      this.prisma.onboarding.findMany({
        where,
        skip,
        take,
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          template: {
            select: { id: true, name: true },
          },
          documents: {
            select: {
              id: true,
              documentName: true,
              documentType: true,
              isRequired: true,
              isSubmitted: true,
              isVerified: true,
              remarks: true,
            },
          },
          tasks: {
            select: {
              id: true,
              title: true,
              assigneeType: true,
              status: true,
              dueDate: true,
            },
            orderBy: { dueDate: 'asc' },
          },
          _count: {
            select: { tasks: true, documents: true },
          },
        },
        orderBy: { startDate: 'desc' },
      }),
      this.prisma.onboarding.count({ where }),
    ]);

    return { data, total, skip, take };
  }

  async findOne(id: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(id, actor, { selfOrPrivileged: true });

    const onboarding = await this.prisma.onboarding.findUnique({
      where: { id },
      include: {
        employee: true,
        template: true,
        tasks: {
          orderBy: { dueDate: 'asc' },
        },
        documents: {
          orderBy: { createdAt: 'asc' },
        },
        policyAcknowledgments: {
          orderBy: { createdAt: 'asc' },
        },
        forms: {
          orderBy: { submittedAt: 'desc' },
        },
        milestones: {
          orderBy: { targetDate: 'asc' },
        },
        feedbacks: {
          orderBy: { submittedAt: 'desc' },
        },
        escalations: {
          orderBy: { escalatedAt: 'desc' },
        },
        preBoardingTokens: {
          select: {
            id: true,
            status: true,
            expiresAt: true,
            createdById: true,
            lastAccessedAt: true,
            usedAt: true,
            revokedAt: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        ndaWorkflow: true,
        safetyTrainings: {
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        },
        welcomeKits: {
          orderBy: { createdAt: 'asc' },
        },
        provisioningRequests: {
          orderBy: { requestedAt: 'asc' },
        },
        officeTours: {
          orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
        },
        learningModules: {
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        },
        meetGreets: {
          orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });

    if (!onboarding) {
      throw new NotFoundException(`Onboarding with ID ${id} not found`);
    }

    return onboarding;
  }

  async findByEmployee(employeeId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeEmployee(employeeId, actor, { selfOrPrivileged: true });

    const onboarding = await this.prisma.onboarding.findUnique({
      where: { employeeId },
      include: {
        template: true,
        tasks: {
          orderBy: { dueDate: 'asc' },
        },
        documents: {
          orderBy: { createdAt: 'asc' },
        },
        policyAcknowledgments: {
          orderBy: { createdAt: 'asc' },
        },
        forms: {
          orderBy: { submittedAt: 'desc' },
        },
        milestones: {
          orderBy: { targetDate: 'asc' },
        },
        feedbacks: {
          orderBy: { submittedAt: 'desc' },
        },
        escalations: {
          orderBy: { escalatedAt: 'desc' },
        },
        preBoardingTokens: {
          select: {
            id: true,
            status: true,
            expiresAt: true,
            createdById: true,
            lastAccessedAt: true,
            usedAt: true,
            revokedAt: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        ndaWorkflow: true,
        safetyTrainings: {
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        },
        welcomeKits: {
          orderBy: { createdAt: 'asc' },
        },
        provisioningRequests: {
          orderBy: { requestedAt: 'asc' },
        },
        officeTours: {
          orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
        },
        learningModules: {
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        },
        meetGreets: {
          orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });

    return onboarding;
  }

  async update(id: string, dto: UpdateOnboardingDto, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(id, actor, { privilegedOnly: true });

    return this.prisma.onboarding.update({
      where: { id },
      data: dto,
      include: {
        employee: true,
        tasks: true,
        documents: true,
      },
    });
  }

  async updateJoining(id: string, dto: UpdateJoiningDto, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(id, actor, { privilegedOnly: true });
    if (!dto.joiningStatus && !dto.startDate) {
      throw new BadRequestException('Choose a joining date or a stage.');
    }
    if (
      (dto.joiningStatus === JoiningStatus.NO_SHOW || dto.joiningStatus === JoiningStatus.CANCELLED) &&
      !dto.reason?.trim()
    ) {
      throw new BadRequestException('A reason is required for no-show or a stopped hire.');
    }

    const current = await this.prisma.onboarding.findUnique({
      where: { id },
      select: {
        notes: true,
        employeeId: true,
        startDate: true,
        tasks: { select: { status: true } },
      },
    });
    if (!current) {
      throw new NotFoundException(`Onboarding with ID ${id} not found`);
    }

    const data: Prisma.OnboardingUpdateInput = {};
    const joiningDate = dto.startDate
      ? new Date(`${dto.startDate}T00:00:00.000Z`)
      : current.startDate;
    if (dto.startDate) {
      data.startDate = joiningDate;
    }
    if (dto.joiningStatus) {
      data.joiningStatus = dto.joiningStatus;
    }
    if (dto.joiningStatus === JoiningStatus.JOINED) {
      const stillOpen = current.tasks.some(
        task => task.status !== TaskStatus.COMPLETED && task.status !== TaskStatus.SKIPPED
      );
      if (!stillOpen) {
        data.status = OnboardingStatus.COMPLETED;
        data.completedAt = new Date();
      }
    }
    if (
      dto.joiningStatus === JoiningStatus.NO_SHOW ||
      dto.joiningStatus === JoiningStatus.CANCELLED
    ) {
      data.status = OnboardingStatus.CANCELLED;
    }
    if (dto.reason?.trim()) {
      const line = `${dto.joiningStatus || 'JOINING_DATE'}: ${dto.reason.trim()}`;
      data.notes = current.notes ? `${current.notes}\n${line}` : line;
    }

    return this.prisma.$transaction(async tx => {
      if (dto.joiningStatus === JoiningStatus.JOINED) {
        await tx.employee.update({
          where: { id: current.employeeId },
          data: { dateOfJoining: joiningDate, isActive: true },
        });
      }
      if (
        dto.joiningStatus === JoiningStatus.NO_SHOW ||
        dto.joiningStatus === JoiningStatus.CANCELLED
      ) {
        await tx.employee.update({
          where: { id: current.employeeId },
          data: { employmentStatus: EmploymentStatus.SUSPENDED, isActive: false },
        });
      }
      return tx.onboarding.update({ where: { id }, data });
    });
  }

  async updateTask(
    onboardingId: string,
    taskId: string,
    dto: UpdateOnboardingTaskDto,
    actor?: OnboardingActorContext | null
  ) {
    return withActiveSpan(tracer, 'onboarding.task.update', async span => {
      span.setAttribute('onboarding.id', onboardingId);
      span.setAttribute('onboarding.task_id', taskId);
      if (dto.status) {
        span.setAttribute('onboarding.task_status', dto.status);
      }

      await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });

      const task = await this.prisma.onboardingTask.findFirst({
        where: { id: taskId, onboardingId },
      });

      if (!task) {
        throw new NotFoundException(`Task with ID ${taskId} not found`);
      }

      // Never trust completedById from the request body — it would let a caller
      // attribute a task completion to any (arbitrary / cross-tenant) employee.
      // Derive the completer from the authenticated actor; only stamp it when the
      // task is actually transitioning to COMPLETED.
      const { completedById: _ignoredCompletedById, ...mutable } = dto;
      const isCompleting = dto.status === TaskStatus.COMPLETED;
      const actorEmployeeId = String(actor?.employeeId || '').trim() || undefined;

      const updatedTask = await this.prisma.onboardingTask.update({
        where: { id: taskId },
        data: {
          ...mutable,
          completedAt: isCompleting ? new Date() : undefined,
          completedById: isCompleting ? actorEmployeeId : undefined,
        },
      });

      await this.updateCompletionPercentage(onboardingId);

      return updatedTask;
    });
  }

  async submitDocument(
    onboardingId: string,
    dto: SubmitDocumentDto,
    actor?: OnboardingActorContext | null,
    options?: { restrictToChecklist?: boolean }
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });

    const existingPendingChecklistItem = await this.prisma.onboardingDocument.findFirst({
      where: {
        onboardingId,
        documentType: dto.documentType,
        documentName: dto.documentName,
        isSubmitted: false,
      },
    });

    if (existingPendingChecklistItem) {
      return this.prisma.onboardingDocument.update({
        where: { id: existingPendingChecklistItem.id },
        data: {
          fileName: dto.fileName,
          fileUrl: dto.fileUrl,
          isSubmitted: true,
          submittedAt: new Date(),
          isRequired: dto.isRequired ?? existingPendingChecklistItem.isRequired,
        },
      });
    }

    // The untrusted public pre-boarding portal may only submit against documents that
    // are already on the onboarding checklist; it must not be able to create arbitrary
    // new OnboardingDocument rows for off-checklist documentType/documentName values.
    if (options?.restrictToChecklist) {
      throw new BadRequestException(
        'This document is not part of your onboarding checklist'
      );
    }

    return this.prisma.onboardingDocument.create({
      data: {
        onboardingId,
        ...dto,
        isSubmitted: true,
        submittedAt: new Date(),
      },
    });
  }

  async verifyDocument(
    onboardingId: string,
    documentId: string,
    verified: boolean,
    remarks?: string,
    verifiedById?: string,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const document = await this.prisma.onboardingDocument.findFirst({
      where: { id: documentId, onboardingId },
    });

    if (!document) {
      throw new NotFoundException(`Document with ID ${documentId} not found`);
    }

    return this.prisma.onboardingDocument.update({
      where: { id: documentId },
      data: {
        isVerified: verified,
        verifiedAt: verified ? new Date() : null,
        verifiedById: verified ? verifiedById : null,
        remarks,
      },
    });
  }

  async complete(id: string, actor?: OnboardingActorContext | null) {
    return withActiveSpan(tracer, 'onboarding.complete', async span => {
      span.setAttribute('onboarding.id', id);

      await this.authorizeOnboarding(id, actor, { privilegedOnly: true });
      // Pass the actor through: findOne re-authorizes (selfOrPrivileged) and would
      // otherwise throw "outside your company" when called without an actor.
      const onboarding = await this.findOne(id, actor);

      const incompleteTasks = onboarding.tasks.filter(
        t => t.status !== TaskStatus.COMPLETED && t.status !== TaskStatus.SKIPPED
      );
      span.setAttribute('onboarding.incomplete_tasks', incompleteTasks.length);

      if (incompleteTasks.length > 0) {
        throw new BadRequestException(
          `Cannot complete onboarding. ${incompleteTasks.length} tasks are still pending.`
        );
      }

      const pendingRequiredDocuments = onboarding.documents.filter(
        d => d.isRequired && (!d.isSubmitted || !d.isVerified)
      );
      span.setAttribute('onboarding.pending_documents', pendingRequiredDocuments.length);
      if (pendingRequiredDocuments.length > 0) {
        throw new BadRequestException(
          `Cannot complete onboarding. ${pendingRequiredDocuments.length} required documents are pending.`
        );
      }

      const pendingPolicyAcknowledgments = onboarding.policyAcknowledgments.filter(
        policy => !policy.isAcknowledged || !policy.isAccepted
      );
      span.setAttribute(
        'onboarding.pending_policy_acknowledgments',
        pendingPolicyAcknowledgments.length
      );
      if (pendingPolicyAcknowledgments.length > 0) {
        throw new BadRequestException(
          `Cannot complete onboarding. ${pendingPolicyAcknowledgments.length} policy acknowledgments are pending.`
        );
      }

      const requiredForms = this.extractRequiredFormTypes(onboarding.template?.formSchema);
      if (requiredForms.length > 0) {
        const submitted = new Set(
          onboarding.forms.map(form =>
            String(form.formType || '')
              .trim()
              .toLowerCase()
          )
        );
        const missingForms = requiredForms.filter(
          formType => !submitted.has(formType.toLowerCase())
        );
        span.setAttribute('onboarding.missing_forms', missingForms.length);
        if (missingForms.length > 0) {
          throw new BadRequestException(
            `Cannot complete onboarding. Missing required forms: ${missingForms.join(', ')}.`
          );
        }
      }

      if (
        onboarding.ndaWorkflow &&
        onboarding.ndaWorkflow.status !== OnboardingNdaStatus.ACCEPTED &&
        onboarding.ndaWorkflow.status !== OnboardingNdaStatus.WAIVED
      ) {
        throw new BadRequestException('Cannot complete onboarding. NDA workflow is pending.');
      }

      const pendingSafetyTrainings = (onboarding.safetyTrainings || []).filter(
        training =>
          training.required &&
          training.status !== SafetyTrainingStatus.COMPLETED &&
          training.status !== SafetyTrainingStatus.WAIVED
      );
      if (pendingSafetyTrainings.length > 0) {
        throw new BadRequestException(
          `Cannot complete onboarding. ${pendingSafetyTrainings.length} required safety training item(s) are pending.`
        );
      }

      const pendingWelcomeKits = (onboarding.welcomeKits || []).filter(
        kit =>
          kit.status !== WelcomeKitStatus.ACKNOWLEDGED && kit.status !== WelcomeKitStatus.WAIVED
      );
      if (pendingWelcomeKits.length > 0) {
        throw new BadRequestException(
          `Cannot complete onboarding. ${pendingWelcomeKits.length} welcome kit item(s) are pending.`
        );
      }

      const pendingProvisioningRequests = (onboarding.provisioningRequests || []).filter(
        request =>
          request.status !== ProvisioningRequestStatus.PROVISIONED &&
          request.status !== ProvisioningRequestStatus.WAIVED
      );
      if (pendingProvisioningRequests.length > 0) {
        throw new BadRequestException(
          `Cannot complete onboarding. ${pendingProvisioningRequests.length} provisioning request(s) are pending.`
        );
      }

      return this.prisma.onboarding.update({
        where: { id },
        data: {
          status: OnboardingStatus.COMPLETED,
          completedAt: new Date(),
          completionPercentage: 100,
        },
      });
    });
  }

  private async updateCompletionPercentage(onboardingId: string) {
    const tasks = await this.prisma.onboardingTask.findMany({
      where: { onboardingId },
    });

    const totalTasks = tasks.length;
    if (totalTasks === 0) return;

    const completedTasks = tasks.filter(
      t => t.status === TaskStatus.COMPLETED || t.status === TaskStatus.SKIPPED
    ).length;

    const percentage = Math.round((completedTasks / totalTasks) * 100);

    await this.prisma.onboarding.update({
      where: { id: onboardingId },
      data: { completionPercentage: percentage },
    });
  }

  async getDashboardStats(companyId: string) {
    const [totalActive, completedThisMonth, overdueTasksCount, pendingDocuments, openEscalations] =
      await Promise.all([
        this.prisma.onboarding.count({
          where: {
            status: OnboardingStatus.IN_PROGRESS,
            employee: { companyId },
          },
        }),
        this.prisma.onboarding.count({
          where: {
            employee: { companyId },
            status: OnboardingStatus.COMPLETED,
            completedAt: {
              gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
            },
          },
        }),
        this.prisma.onboardingTask.count({
          where: {
            onboarding: {
              employee: { companyId },
            },
            status: TaskStatus.PENDING,
            dueDate: { lt: new Date() },
          },
        }),
        this.prisma.onboardingDocument.count({
          where: {
            isSubmitted: true,
            isVerified: false,
            onboarding: {
              employee: { companyId },
            },
          },
        }),
        this.prisma.onboardingEscalation.count({
          where: {
            status: OnboardingEscalationStatus.OPEN,
            onboarding: {
              employee: { companyId },
            },
          },
        }),
      ]);

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const weekEnd = new Date(today);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);
    const openCase = {
      employee: { companyId },
      status: { notIn: [OnboardingStatus.COMPLETED, OnboardingStatus.CANCELLED] },
    };
    const [joiningThisWeek, noShowRisk] = await Promise.all([
      this.prisma.onboarding.count({
        where: {
          ...openCase,
          startDate: { gte: today, lt: weekEnd },
        },
      }),
      this.prisma.onboarding.count({
        where: {
          ...openCase,
          startDate: { lt: today },
          OR: [
            { joiningStatus: null },
            {
              joiningStatus: {
                notIn: [JoiningStatus.JOINED, JoiningStatus.NO_SHOW, JoiningStatus.CANCELLED],
              },
            },
          ],
        },
      }),
    ]);

    return {
      totalActive,
      completedThisMonth,
      overdueTasksCount,
      pendingDocuments,
      openEscalations,
      joiningThisWeek,
      noShowRisk,
    };
  }

  async getOverdueTasks(onboardingId?: string, actor?: OnboardingActorContext | null) {
    if (onboardingId) {
      await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });
    } else {
      this.assertPrivilegedActor(actor);
    }

    const now = new Date();
    const tasks = await this.prisma.onboardingTask.findMany({
      where: {
        onboardingId: onboardingId || undefined,
        status: {
          in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS],
        },
        dueDate: { lt: now },
      },
      include: {
        onboarding: {
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
              },
            },
          },
        },
      },
      orderBy: { dueDate: 'asc' },
    });

    return tasks.map(task => ({
      ...task,
      daysOverdue: Math.max(1, Math.ceil((now.getTime() - task.dueDate.getTime()) / DAY_MS)),
    }));
  }

  async sendPendingDocumentReminders(
    onboardingId: string,
    dto: SendReminderDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const onboarding = await this.prisma.onboarding.findUnique({
      where: { id: onboardingId },
      include: {
        employee: {
          select: {
            companyId: true,
            firstName: true,
            lastName: true,
            workEmail: true,
            personalEmail: true,
            mobileWork: true,
            mobilePersonal: true,
          },
        },
        documents: {
          where: {
            isRequired: true,
            OR: [{ isSubmitted: false }, { isVerified: false }],
          },
        },
      },
    });

    if (!onboarding) {
      throw new NotFoundException(`Onboarding with ID ${onboardingId} not found`);
    }

    if (onboarding.documents.length === 0) {
      return { pendingDocuments: 0, reminderSent: false };
    }

    const channel = this.resolveChannel(dto.channel);
    const recipientEmail =
      onboarding.employee.workEmail || onboarding.employee.personalEmail || undefined;
    const recipientPhone =
      onboarding.employee.mobileWork || onboarding.employee.mobilePersonal || undefined;
    const documentList = onboarding.documents.map(doc => doc.documentName).join(', ');
    const subject =
      dto.subject ||
      `Pending onboarding documents for ${onboarding.employee.firstName} ${onboarding.employee.lastName}`.trim();
    const message =
      dto.message ||
      `The following onboarding documents still need submission or verification: ${documentList}.`;

    const dispatchResult = await this.notificationsService.sendSystemNotification({
      subject,
      message,
      companyId: onboarding.employee.companyId || undefined,
      emailRecipients: channel.email && recipientEmail ? [recipientEmail] : [],
      smsRecipients: channel.sms && recipientPhone ? [recipientPhone] : [],
    });

    await this.prisma.onboardingReminderLog.create({
      data: {
        onboardingId,
        reminderType: OnboardingReminderType.PENDING_DOCUMENTS,
        channel: dto.channel || 'EMAIL',
        recipientEmail,
        recipientPhone,
        subject,
        message,
        deliveryMeta: dispatchResult as Prisma.JsonObject,
      },
    });

    return {
      pendingDocuments: onboarding.documents.length,
      reminderSent: true,
      dispatchResult,
    };
  }

  async sendWelcomeMessage(
    onboardingId: string,
    dto: SendReminderDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const onboarding = await this.prisma.onboarding.findUnique({
      where: { id: onboardingId },
      include: {
        template: {
          select: {
            name: true,
            welcomePageContent: true,
          },
        },
        employee: {
          select: {
            companyId: true,
            firstName: true,
            lastName: true,
            workEmail: true,
            personalEmail: true,
            mobileWork: true,
            mobilePersonal: true,
          },
        },
      },
    });

    if (!onboarding) {
      throw new NotFoundException(`Onboarding with ID ${onboardingId} not found`);
    }

    const channel = this.resolveChannel(dto.channel);
    const recipientEmail =
      onboarding.employee.workEmail || onboarding.employee.personalEmail || undefined;
    const recipientPhone =
      onboarding.employee.mobileWork || onboarding.employee.mobilePersonal || undefined;

    const subject =
      dto.subject ||
      `Welcome ${onboarding.employee.firstName}${onboarding.template?.name ? ` to ${onboarding.template.name}` : ''}`;
    const message =
      dto.message ||
      onboarding.template?.welcomePageContent ||
      `Hi ${onboarding.employee.firstName} ${onboarding.employee.lastName}, your onboarding journey has been initiated and the required activities are now available in the portal.`;

    const dispatchResult = await this.notificationsService.sendSystemNotification({
      subject,
      message,
      companyId: onboarding.employee.companyId || undefined,
      emailRecipients: channel.email && recipientEmail ? [recipientEmail] : [],
      smsRecipients: channel.sms && recipientPhone ? [recipientPhone] : [],
    });

    await this.prisma.onboardingReminderLog.create({
      data: {
        onboardingId,
        reminderType: OnboardingReminderType.DAY_ONE_WELCOME,
        channel: dto.channel || 'EMAIL',
        recipientEmail,
        recipientPhone,
        subject,
        message,
        deliveryMeta: dispatchResult as Prisma.JsonObject,
      },
    });

    return dispatchResult;
  }

  async escalateOverdueTasks(
    onboardingId: string,
    dto: EscalateOverdueDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });
    const now = new Date();

    const overdueTasks = await this.prisma.onboardingTask.findMany({
      where: {
        onboardingId,
        status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] },
        dueDate: { lt: now },
      },
      orderBy: { dueDate: 'asc' },
    });

    if (overdueTasks.length === 0) {
      return {
        escalated: 0,
        message: 'No overdue tasks to escalate',
      };
    }

    const existingOpenEscalations = await this.prisma.onboardingEscalation.findMany({
      where: {
        onboardingId,
        taskId: { in: overdueTasks.map(task => task.id) },
        status: OnboardingEscalationStatus.OPEN,
      },
      select: { taskId: true },
    });

    const alreadyEscalatedTaskIds = new Set(
      existingOpenEscalations
        .map(entry => entry.taskId)
        .filter((value): value is string => Boolean(value))
    );

    const tasksToEscalate = overdueTasks.filter(task => !alreadyEscalatedTaskIds.has(task.id));
    if (tasksToEscalate.length > 0) {
      await this.prisma.onboardingEscalation.createMany({
        data: tasksToEscalate.map(task => ({
          onboardingId,
          taskId: task.id,
          escalatedToId: dto.escalatedToId,
          reason: dto.reason || `Task overdue since ${task.dueDate.toDateString()}`,
          status: OnboardingEscalationStatus.OPEN,
        })),
      });
    }

    const onboardingWithContacts = await this.prisma.onboarding.findUnique({
      where: { id: onboardingId },
      include: {
        employee: {
          select: {
            companyId: true,
            reportingManager: {
              select: {
                workEmail: true,
                personalEmail: true,
                mobileWork: true,
                mobilePersonal: true,
              },
            },
            hrPartner: {
              select: {
                workEmail: true,
                personalEmail: true,
                mobileWork: true,
                mobilePersonal: true,
              },
            },
          },
        },
      },
    });

    const explicitEscalationRecipient = dto.escalatedToId
      ? await this.prisma.employee.findUnique({
          where: { id: dto.escalatedToId },
          select: { workEmail: true, personalEmail: true, mobileWork: true, mobilePersonal: true },
        })
      : null;

    const emailRecipients = new Set<string>();
    const smsRecipients = new Set<string>();
    const recipientList = [
      explicitEscalationRecipient,
      onboardingWithContacts?.employee.reportingManager,
      onboardingWithContacts?.employee.hrPartner,
    ];

    for (const recipient of recipientList) {
      if (!recipient) continue;
      if (recipient.workEmail) emailRecipients.add(recipient.workEmail);
      if (recipient.personalEmail) emailRecipients.add(recipient.personalEmail);
      if (recipient.mobileWork) smsRecipients.add(recipient.mobileWork);
      if (recipient.mobilePersonal) smsRecipients.add(recipient.mobilePersonal);
    }

    const dispatchResult = await this.notificationsService.sendSystemNotification({
      subject: 'Onboarding overdue task escalation',
      message: `${tasksToEscalate.length} onboarding task(s) require immediate attention.`,
      companyId: onboardingWithContacts?.employee.companyId || undefined,
      emailRecipients: Array.from(emailRecipients),
      smsRecipients: Array.from(smsRecipients),
    });

    return {
      escalated: tasksToEscalate.length,
      alreadyOpenEscalations: overdueTasks.length - tasksToEscalate.length,
      dispatchResult,
    };
  }

  async getEscalations(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });
    return this.prisma.onboardingEscalation.findMany({
      where: { onboardingId },
      include: {
        task: {
          select: { id: true, title: true, dueDate: true, status: true },
        },
      },
      orderBy: { escalatedAt: 'desc' },
    });
  }

  async resolveEscalation(
    id: string,
    resolutionNotes?: string,
    actor?: OnboardingActorContext | null
  ) {
    const escalation = await this.prisma.onboardingEscalation.findUnique({
      where: { id },
      include: {
        onboarding: {
          select: {
            id: true,
            employeeId: true,
            employee: {
              select: { companyId: true },
            },
          },
        },
      },
    });
    if (!escalation) {
      throw new NotFoundException(`Escalation with ID ${id} not found`);
    }

    this.assertOnboardingAccessRecord(escalation.onboarding, actor, { privilegedOnly: true });

    return this.prisma.onboardingEscalation.update({
      where: { id },
      data: {
        status: OnboardingEscalationStatus.RESOLVED,
        resolvedAt: new Date(),
        resolutionNotes,
      },
    });
  }

  async acknowledgePolicy(
    onboardingId: string,
    dto: AcknowledgePolicyDto,
    acknowledgedById?: string,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingPolicyAcknowledgment.upsert({
      where: {
        onboardingId_policyName: {
          onboardingId,
          policyName: dto.policyName,
        },
      },
      create: {
        onboardingId,
        policyName: dto.policyName,
        policyVersion: dto.policyVersion,
        isAcknowledged: true,
        isAccepted: dto.isAccepted ?? true,
        acknowledgedById,
        acknowledgedAt: new Date(),
        notes: dto.notes,
      },
      update: {
        policyVersion: dto.policyVersion,
        isAcknowledged: true,
        isAccepted: dto.isAccepted ?? true,
        acknowledgedById,
        acknowledgedAt: new Date(),
        notes: dto.notes,
      },
    });
  }

  async getPolicyAcknowledgments(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingPolicyAcknowledgment.findMany({
      where: { onboardingId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async submitForm(
    onboardingId: string,
    dto: SubmitOnboardingFormDto,
    submittedById?: string,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingFormSubmission.upsert({
      where: {
        onboardingId_formType: {
          onboardingId,
          formType: dto.formType,
        },
      },
      create: {
        onboardingId,
        formType: dto.formType,
        formData: dto.formData as Prisma.JsonObject,
        submittedById,
        submittedAt: new Date(),
      },
      update: {
        formData: dto.formData as Prisma.JsonObject,
        submittedById,
        submittedAt: new Date(),
      },
    });
  }

  async getForms(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingFormSubmission.findMany({
      where: { onboardingId },
      orderBy: { submittedAt: 'desc' },
    });
  }

  async approveForm(
    onboardingId: string,
    formId: string,
    dto: ApproveOnboardingFormDto,
    approvedById?: string,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });
    const form = await this.prisma.onboardingFormSubmission.findFirst({
      where: { id: formId, onboardingId },
    });
    if (!form) {
      throw new NotFoundException(`Onboarding form with ID ${formId} not found`);
    }
    const approved = dto.isApproved ?? true;
    return this.prisma.onboardingFormSubmission.update({
      where: { id: formId },
      data: {
        isApproved: approved,
        approvedById: approved ? approvedById : null,
        approvedAt: approved ? new Date() : null,
        remarks: dto.remarks,
      },
    });
  }

  async upsertMilestone(
    onboardingId: string,
    dto: UpsertOnboardingMilestoneDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    // Pass the actor through: findOne re-authorizes (selfOrPrivileged) and would
    // otherwise throw "outside your company" when called without an actor.
    const onboarding = await this.findOne(onboardingId, actor);
    const targetDate = dto.targetDate
      ? new Date(dto.targetDate)
      : this.calculateMilestoneTargetDate(onboarding.startDate, dto.milestoneType);

    return this.prisma.onboardingMilestone.upsert({
      where: {
        onboardingId_milestoneType: {
          onboardingId,
          milestoneType: dto.milestoneType,
        },
      },
      create: {
        onboardingId,
        milestoneType: dto.milestoneType,
        targetDate,
        status: dto.status || MilestoneStatus.PLANNED,
        ownerId: dto.ownerId,
        goalSetting: dto.goalSetting,
        checkInDate: dto.checkInDate ? new Date(dto.checkInDate) : undefined,
        checkInNotes: dto.checkInNotes,
        progressReview: dto.progressReview,
        earlyFeedback: dto.earlyFeedback,
      },
      update: {
        targetDate,
        status: dto.status,
        ownerId: dto.ownerId,
        goalSetting: dto.goalSetting,
        checkInDate: dto.checkInDate ? new Date(dto.checkInDate) : undefined,
        checkInNotes: dto.checkInNotes,
        progressReview: dto.progressReview,
        earlyFeedback: dto.earlyFeedback,
      },
    });
  }

  async getMilestones(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingMilestone.findMany({
      where: { onboardingId },
      orderBy: { targetDate: 'asc' },
    });
  }

  async submitFeedback(
    onboardingId: string,
    dto: SubmitOnboardingFeedbackDto,
    employeeId?: string,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingFeedback.create({
      data: {
        onboardingId,
        milestoneType: dto.milestoneType,
        employeeId,
        rating: dto.rating,
        comments: dto.comments,
        submittedAt: new Date(),
      },
    });
  }

  async getFeedback(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingFeedback.findMany({
      where: { onboardingId },
      orderBy: { submittedAt: 'desc' },
    });
  }

  async createPreBoardingPortalToken(
    onboardingId: string,
    dto: CreatePreBoardingPortalTokenDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const token = randomBytes(32).toString('base64url');
    const expiresAt = this.resolvePortalTokenExpiry(dto);
    const record = await this.prisma.preBoardingPortalToken.create({
      data: {
        onboardingId,
        tokenHash: this.hashPreBoardingToken(token),
        expiresAt,
        createdById: actor?.employeeId,
      },
      select: {
        id: true,
        onboardingId: true,
        status: true,
        expiresAt: true,
        createdById: true,
        createdAt: true,
      },
    });

    return {
      token,
      portalPath: `/preboarding/${token}`,
      tokenRecord: record,
    };
  }

  async getPublicPreBoardingPortal(token: string) {
    const resolved = await this.resolveActivePreBoardingToken(token);
    return this.serializePublicPreBoardingPortal(resolved.onboarding, resolved.tokenId);
  }

  async submitPublicPreBoardingDocument(token: string, dto: SubmitDocumentDto) {
    const resolved = await this.resolveActivePreBoardingToken(token);
    const document = await this.submitDocument(resolved.onboarding.id, dto, undefined, {
      restrictToChecklist: true,
    });
    return {
      document,
      portal: this.serializePublicPreBoardingPortal(
        await this.loadPublicPreBoardingOnboarding(resolved.onboarding.id),
        resolved.tokenId
      ),
    };
  }

  async acknowledgePublicPreBoardingPolicy(token: string, dto: AcknowledgePolicyDto) {
    const resolved = await this.resolveActivePreBoardingToken(token);
    const policy = await this.acknowledgePolicy(resolved.onboarding.id, dto);
    return {
      policy,
      portal: this.serializePublicPreBoardingPortal(
        await this.loadPublicPreBoardingOnboarding(resolved.onboarding.id),
        resolved.tokenId
      ),
    };
  }

  async submitPublicPreBoardingForm(token: string, dto: SubmitOnboardingFormDto) {
    const resolved = await this.resolveActivePreBoardingToken(token);
    const form = await this.submitForm(resolved.onboarding.id, dto);
    return {
      form,
      portal: this.serializePublicPreBoardingPortal(
        await this.loadPublicPreBoardingOnboarding(resolved.onboarding.id),
        resolved.tokenId
      ),
    };
  }

  async acceptPublicNdaWorkflow(
    token: string,
    dto: AcceptNdaWorkflowDto,
    requestMeta?: PublicPortalRequestMeta
  ) {
    const resolved = await this.resolveActivePreBoardingToken(token);
    const ndaWorkflow = await this.acceptNdaWorkflow(
      resolved.onboarding.id,
      dto,
      undefined,
      requestMeta
    );
    return {
      ndaWorkflow,
      portal: this.serializePublicPreBoardingPortal(
        await this.loadPublicPreBoardingOnboarding(resolved.onboarding.id),
        resolved.tokenId
      ),
    };
  }

  async completePublicSafetyTraining(
    token: string,
    trainingId: string,
    dto: CompleteSafetyTrainingDto
  ) {
    const resolved = await this.resolveActivePreBoardingToken(token);
    const safetyTraining = await this.completeSafetyTraining(
      resolved.onboarding.id,
      trainingId,
      dto
    );
    return {
      safetyTraining,
      portal: this.serializePublicPreBoardingPortal(
        await this.loadPublicPreBoardingOnboarding(resolved.onboarding.id),
        resolved.tokenId
      ),
    };
  }

  async acknowledgePublicWelcomeKit(token: string, kitId: string, dto: UpdateWelcomeKitStatusDto) {
    const resolved = await this.resolveActivePreBoardingToken(token);
    const welcomeKit = await this.updateWelcomeKitStatus(resolved.onboarding.id, kitId, {
      ...dto,
      status: WelcomeKitStatus.ACKNOWLEDGED,
    });
    return {
      welcomeKit,
      portal: this.serializePublicPreBoardingPortal(
        await this.loadPublicPreBoardingOnboarding(resolved.onboarding.id),
        resolved.tokenId
      ),
    };
  }

  async getDayOneChecklist(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboarding.findUnique({
      where: { id: onboardingId },
      select: {
        id: true,
        employeeId: true,
        status: true,
        ndaWorkflow: true,
        safetyTrainings: {
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        },
        welcomeKits: {
          orderBy: { createdAt: 'asc' },
        },
        provisioningRequests: {
          orderBy: { requestedAt: 'asc' },
        },
        officeTours: {
          orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });
  }

  async upsertNdaWorkflow(
    onboardingId: string,
    dto: UpsertNdaWorkflowDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const title = String(dto.title || '').trim();
    if (!title) {
      throw new BadRequestException('NDA title is required');
    }

    const status = dto.status || OnboardingNdaStatus.PENDING;
    return this.prisma.onboardingNdaWorkflow.upsert({
      where: { onboardingId },
      create: {
        onboardingId,
        title,
        ndaVersion: this.trimOptional(dto.ndaVersion),
        documentUrl: this.trimOptional(dto.documentUrl),
        status,
        sentAt: status === OnboardingNdaStatus.SENT ? new Date() : undefined,
        waivedAt: status === OnboardingNdaStatus.WAIVED ? new Date() : undefined,
        notes: this.trimOptional(dto.notes),
      },
      update: {
        title,
        ndaVersion: this.trimOptional(dto.ndaVersion),
        documentUrl: this.trimOptional(dto.documentUrl),
        status,
        sentAt: status === OnboardingNdaStatus.SENT ? new Date() : undefined,
        waivedAt: status === OnboardingNdaStatus.WAIVED ? new Date() : undefined,
        notes: this.trimOptional(dto.notes),
      },
    });
  }

  async acceptNdaWorkflow(
    onboardingId: string,
    dto: AcceptNdaWorkflowDto,
    actor?: OnboardingActorContext | null,
    requestMeta?: PublicPortalRequestMeta
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });

    const existing = await this.prisma.onboardingNdaWorkflow.findUnique({
      where: { onboardingId },
    });
    if (!existing) {
      throw new NotFoundException(`NDA workflow for onboarding ${onboardingId} not found`);
    }

    const accepted = dto.isAccepted ?? true;
    return this.prisma.onboardingNdaWorkflow.update({
      where: { onboardingId },
      data: {
        status: accepted ? OnboardingNdaStatus.ACCEPTED : OnboardingNdaStatus.DECLINED,
        acceptedAt: accepted ? new Date() : null,
        declinedAt: accepted ? null : new Date(),
        acceptedByName: accepted ? this.trimOptional(dto.acceptedByName) : null,
        acceptedByEmail: accepted ? this.trimOptional(dto.acceptedByEmail) : null,
        acceptanceIpAddress: accepted ? requestMeta?.ipAddress : null,
        acceptanceUserAgent: accepted ? requestMeta?.userAgent : null,
        notes: this.trimOptional(dto.notes),
      },
    });
  }

  async createSafetyTraining(
    onboardingId: string,
    dto: CreateSafetyTrainingDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const data = this.normalizeSafetyTraining(dto);
    return this.prisma.onboardingSafetyTraining.upsert({
      where: {
        onboardingId_trainingCode: {
          onboardingId,
          trainingCode: data.trainingCode,
        },
      },
      create: {
        onboardingId,
        ...data,
      },
      update: data,
    });
  }

  async completeSafetyTraining(
    onboardingId: string,
    trainingId: string,
    dto: CompleteSafetyTrainingDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });

    const training = await this.prisma.onboardingSafetyTraining.findFirst({
      where: { id: trainingId, onboardingId },
    });
    if (!training) {
      throw new NotFoundException(`Safety training with ID ${trainingId} not found`);
    }

    return this.prisma.onboardingSafetyTraining.update({
      where: { id: trainingId },
      data: {
        status: SafetyTrainingStatus.COMPLETED,
        completedAt: new Date(),
        score: dto.score,
        certificateUrl: this.trimOptional(dto.certificateUrl),
        completionMeta: dto.completionMeta as Prisma.JsonObject | undefined,
      },
    });
  }

  async createWelcomeKit(
    onboardingId: string,
    dto: CreateWelcomeKitDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const data = this.normalizeWelcomeKit(dto);
    return this.prisma.onboardingWelcomeKit.upsert({
      where: {
        onboardingId_kitCode: {
          onboardingId,
          kitCode: data.kitCode,
        },
      },
      create: {
        onboardingId,
        ...data,
      },
      update: data,
    });
  }

  async updateWelcomeKitStatus(
    onboardingId: string,
    kitId: string,
    dto: UpdateWelcomeKitStatusDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });

    const kit = await this.prisma.onboardingWelcomeKit.findFirst({
      where: { id: kitId, onboardingId },
    });
    if (!kit) {
      throw new NotFoundException(`Welcome kit with ID ${kitId} not found`);
    }

    return this.prisma.onboardingWelcomeKit.update({
      where: { id: kitId },
      data: {
        status: dto.status,
        carrier: this.trimOptional(dto.carrier),
        trackingNumber: this.trimOptional(dto.trackingNumber),
        acknowledgedByName: this.trimOptional(dto.acknowledgedByName),
        notes: this.trimOptional(dto.notes),
        shippedAt:
          dto.status === WelcomeKitStatus.SHIPPED && !kit.shippedAt ? new Date() : undefined,
        deliveredAt:
          dto.status === WelcomeKitStatus.DELIVERED && !kit.deliveredAt ? new Date() : undefined,
        acknowledgedAt:
          dto.status === WelcomeKitStatus.ACKNOWLEDGED && !kit.acknowledgedAt
            ? new Date()
            : undefined,
      },
    });
  }

  async createProvisioningRequest(
    onboardingId: string,
    dto: CreateProvisioningRequestDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const data = this.normalizeProvisioningRequest(dto);
    return this.prisma.onboardingProvisioningRequest.upsert({
      where: {
        onboardingId_accountType_systemName: {
          onboardingId,
          accountType: data.accountType,
          systemName: data.systemName,
        },
      },
      create: {
        onboardingId,
        ...data,
        requestedById: actor?.employeeId,
      },
      update: data,
    });
  }

  async updateProvisioningRequestStatus(
    onboardingId: string,
    requestId: string,
    dto: UpdateProvisioningRequestStatusDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const request = await this.prisma.onboardingProvisioningRequest.findFirst({
      where: { id: requestId, onboardingId },
    });
    if (!request) {
      throw new NotFoundException(`Provisioning request with ID ${requestId} not found`);
    }

    return this.prisma.onboardingProvisioningRequest.update({
      where: { id: requestId },
      data: {
        status: dto.status,
        externalRequestId: this.trimOptional(dto.externalRequestId),
        failureReason: this.trimOptional(dto.failureReason),
        automationResult: dto.automationResult as Prisma.JsonObject | undefined,
        provisionedAt:
          dto.status === ProvisioningRequestStatus.PROVISIONED ? new Date() : undefined,
        failedAt: dto.status === ProvisioningRequestStatus.FAILED ? new Date() : undefined,
        revokedAt: dto.status === ProvisioningRequestStatus.REVOKED ? new Date() : undefined,
      },
    });
  }

  /**
   * Records provisioning requests and marks them IN_PROGRESS for manual tracking.
   *
   * NOTE: This is intentionally a manual-tracking-only operation. It does NOT yet
   * dispatch jobs to an external provisioning system; there is no automated worker
   * that flips these requests to PROVISIONED/FAILED. Operators must resolve each
   * request via updateProvisioningRequestStatus, otherwise the requests remain
   * IN_PROGRESS and (because complete() blocks on non-PROVISIONED/WAIVED requests)
   * can hold up onboarding completion.
   *
   * TODO: Wire the upsert below to a real provisioning queue/worker and set the
   * final status from the worker callback once that integration is available.
   */
  async runProvisioningAutomation(
    onboardingId: string,
    dto: RunProvisioningAutomationDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    if (!Array.isArray(dto.requests) || dto.requests.length === 0) {
      throw new BadRequestException('At least one provisioning request is required');
    }

    const upserted = [];
    for (const request of dto.requests) {
      const data = this.normalizeProvisioningRequest(request);
      const saved = await this.prisma.onboardingProvisioningRequest.upsert({
        where: {
          onboardingId_accountType_systemName: {
            onboardingId,
            accountType: data.accountType,
            systemName: data.systemName,
          },
        },
        create: {
          onboardingId,
          ...data,
          requestedById: actor?.employeeId,
          status: ProvisioningRequestStatus.IN_PROGRESS,
          automationResult: {
            mode: 'SYSTEM_ACCESS_QUEUE',
            queuedAt: new Date().toISOString(),
          },
        },
        update: {
          ...data,
          status: ProvisioningRequestStatus.IN_PROGRESS,
          automationResult: {
            mode: 'SYSTEM_ACCESS_QUEUE',
            queuedAt: new Date().toISOString(),
          },
        },
      });
      upserted.push(saved);
    }

    return {
      queued: upserted.length,
      requests: upserted,
    };
  }

  // Office Tour Methods
  async listOfficeTours(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingOfficeTour.findMany({
      where: { onboardingId },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createOfficeTour(
    onboardingId: string,
    dto: CreateOfficeTourDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const data = this.normalizeOfficeTour(dto);
    return this.prisma.onboardingOfficeTour.create({
      data: {
        onboardingId,
        ...data,
      },
    });
  }

  async updateOfficeTour(
    onboardingId: string,
    tourId: string,
    dto: UpdateOfficeTourDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const tour = await this.prisma.onboardingOfficeTour.findFirst({
      where: { id: tourId, onboardingId },
    });
    if (!tour) {
      throw new NotFoundException(`Office tour with ID ${tourId} not found`);
    }

    const scheduledAt = this.parseOptionalDate(dto.scheduledAt);
    const status =
      dto.status ??
      (scheduledAt && tour.status === OnboardingOfficeTourStatus.PENDING
        ? OnboardingOfficeTourStatus.SCHEDULED
        : undefined);

    return this.prisma.onboardingOfficeTour.update({
      where: { id: tourId },
      data: {
        title: this.trimOptional(dto.title),
        mode: dto.mode,
        description: this.trimOptional(dto.description),
        location: this.trimOptional(dto.location),
        meetingLink: this.trimOptional(dto.meetingLink),
        scheduledAt,
        status,
        notes: this.trimOptional(dto.notes),
      },
    });
  }

  async completeOfficeTour(
    onboardingId: string,
    tourId: string,
    dto: CompleteOfficeTourDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });

    const tour = await this.prisma.onboardingOfficeTour.findFirst({
      where: { id: tourId, onboardingId },
    });
    if (!tour) {
      throw new NotFoundException(`Office tour with ID ${tourId} not found`);
    }

    return this.prisma.onboardingOfficeTour.update({
      where: { id: tourId },
      data: {
        status: OnboardingOfficeTourStatus.COMPLETED,
        completedAt: new Date(),
        completedByName: this.trimOptional(dto.completedByName),
        notes: this.trimOptional(dto.notes),
      },
    });
  }

  // Learning Module Methods
  async listLearningModules(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingLearningModule.findMany({
      where: { onboardingId },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createLearningModule(
    onboardingId: string,
    dto: CreateLearningModuleDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const data = this.normalizeLearningModule(dto);
    return this.prisma.onboardingLearningModule.upsert({
      where: {
        onboardingId_moduleCode: {
          onboardingId,
          moduleCode: data.moduleCode,
        },
      },
      create: {
        onboardingId,
        ...data,
      },
      update: data,
    });
  }

  async updateLearningModule(
    onboardingId: string,
    moduleId: string,
    dto: UpdateLearningModuleDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const module = await this.prisma.onboardingLearningModule.findFirst({
      where: { id: moduleId, onboardingId },
    });
    if (!module) {
      throw new NotFoundException(`Learning module with ID ${moduleId} not found`);
    }

    const startedAt =
      dto.status === OnboardingLearningModuleStatus.IN_PROGRESS && !module.startedAt
        ? new Date()
        : undefined;

    return this.prisma.onboardingLearningModule.update({
      where: { id: moduleId },
      data: {
        title: this.trimOptional(dto.title),
        description: this.trimOptional(dto.description),
        provider: this.trimOptional(dto.provider),
        url: this.trimOptional(dto.url),
        durationMinutes: dto.durationMinutes,
        required: dto.required,
        dueDate: this.parseOptionalDate(dto.dueDate),
        status: dto.status,
        startedAt,
      },
    });
  }

  async completeLearningModule(
    onboardingId: string,
    moduleId: string,
    dto: CompleteLearningModuleDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });

    const module = await this.prisma.onboardingLearningModule.findFirst({
      where: { id: moduleId, onboardingId },
    });
    if (!module) {
      throw new NotFoundException(`Learning module with ID ${moduleId} not found`);
    }

    return this.prisma.onboardingLearningModule.update({
      where: { id: moduleId },
      data: {
        status: OnboardingLearningModuleStatus.COMPLETED,
        completedAt: new Date(),
        startedAt: module.startedAt ?? new Date(),
        score: dto.score,
        certificateUrl: this.trimOptional(dto.certificateUrl),
        completionMeta: dto.completionMeta as Prisma.JsonObject | undefined,
      },
    });
  }

  // Meet & Greet Methods
  async listMeetGreets(onboardingId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });
    return this.prisma.onboardingMeetGreet.findMany({
      where: { onboardingId },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createMeetGreet(
    onboardingId: string,
    dto: CreateMeetGreetDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const data = this.normalizeMeetGreet(dto);
    return this.prisma.onboardingMeetGreet.create({
      data: {
        onboardingId,
        ...data,
      },
    });
  }

  async updateMeetGreet(
    onboardingId: string,
    meetGreetId: string,
    dto: UpdateMeetGreetDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { privilegedOnly: true });

    const meetGreet = await this.prisma.onboardingMeetGreet.findFirst({
      where: { id: meetGreetId, onboardingId },
    });
    if (!meetGreet) {
      throw new NotFoundException(`Meet & greet with ID ${meetGreetId} not found`);
    }

    const scheduledAt = this.parseOptionalDate(dto.scheduledAt);
    const status =
      dto.status ??
      (scheduledAt && meetGreet.status === OnboardingMeetGreetStatus.PLANNED
        ? OnboardingMeetGreetStatus.SCHEDULED
        : undefined);

    return this.prisma.onboardingMeetGreet.update({
      where: { id: meetGreetId },
      data: {
        title: this.trimOptional(dto.title),
        withEmployeeId: this.trimOptional(dto.withEmployeeId),
        withName: this.trimOptional(dto.withName),
        mode: dto.mode,
        location: this.trimOptional(dto.location),
        meetingLink: this.trimOptional(dto.meetingLink),
        scheduledAt,
        status,
        notes: this.trimOptional(dto.notes),
      },
    });
  }

  async completeMeetGreet(
    onboardingId: string,
    meetGreetId: string,
    dto: CompleteMeetGreetDto,
    actor?: OnboardingActorContext | null
  ) {
    await this.authorizeOnboarding(onboardingId, actor, { selfOrPrivileged: true });

    const meetGreet = await this.prisma.onboardingMeetGreet.findFirst({
      where: { id: meetGreetId, onboardingId },
    });
    if (!meetGreet) {
      throw new NotFoundException(`Meet & greet with ID ${meetGreetId} not found`);
    }

    return this.prisma.onboardingMeetGreet.update({
      where: { id: meetGreetId },
      data: {
        status: OnboardingMeetGreetStatus.COMPLETED,
        completedAt: new Date(),
        notes: this.trimOptional(dto.notes),
      },
    });
  }

  private normalizeOfficeTour(dto: CreateOfficeTourDto) {
    const scheduledAt = this.parseOptionalDate(dto.scheduledAt);
    return {
      title: this.requireTrimmed(dto.title, 'Office tour title is required'),
      mode: dto.mode || OnboardingOfficeTourMode.PHYSICAL,
      description: this.trimOptional(dto.description),
      location: this.trimOptional(dto.location),
      meetingLink: this.trimOptional(dto.meetingLink),
      scheduledAt,
      status:
        dto.status ||
        (scheduledAt ? OnboardingOfficeTourStatus.SCHEDULED : OnboardingOfficeTourStatus.PENDING),
      notes: this.trimOptional(dto.notes),
    };
  }

  private normalizeLearningModule(dto: CreateLearningModuleDto) {
    return {
      moduleCode: this.requireTrimmed(dto.moduleCode, 'Learning module code is required'),
      title: this.requireTrimmed(dto.title, 'Learning module title is required'),
      description: this.trimOptional(dto.description),
      provider: this.trimOptional(dto.provider),
      url: this.trimOptional(dto.url),
      durationMinutes: dto.durationMinutes,
      required: dto.required ?? true,
      dueDate: this.parseOptionalDate(dto.dueDate),
      status: dto.status || OnboardingLearningModuleStatus.ASSIGNED,
    };
  }

  private normalizeMeetGreet(dto: CreateMeetGreetDto) {
    const scheduledAt = this.parseOptionalDate(dto.scheduledAt);
    return {
      title: this.requireTrimmed(dto.title, 'Meet & greet title is required'),
      withEmployeeId: this.trimOptional(dto.withEmployeeId),
      withName: this.trimOptional(dto.withName),
      mode: dto.mode || OnboardingMeetGreetMode.IN_PERSON,
      location: this.trimOptional(dto.location),
      meetingLink: this.trimOptional(dto.meetingLink),
      scheduledAt,
      status:
        dto.status ||
        (scheduledAt ? OnboardingMeetGreetStatus.SCHEDULED : OnboardingMeetGreetStatus.PLANNED),
      notes: this.trimOptional(dto.notes),
    };
  }

  // Buddy Assignment Methods
  async assignBuddy(
    employeeId: string,
    buddyId: string,
    notes?: string,
    actor?: OnboardingActorContext | null
  ) {
    if (employeeId === buddyId) {
      throw new BadRequestException('Employee and buddy cannot be the same person');
    }

    this.assertPrivilegedActor(actor);

    const [employee, buddy] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { id: true, companyId: true },
      }),
      this.prisma.employee.findUnique({
        where: { id: buddyId },
        select: { id: true, companyId: true },
      }),
    ]);

    if (!employee) {
      throw new NotFoundException(`Employee with ID ${employeeId} not found`);
    }

    if (!buddy) {
      throw new NotFoundException(`Buddy with ID ${buddyId} not found`);
    }

    this.assertCompanyAccess(employee.companyId, actor);
    if (employee.companyId !== buddy.companyId) {
      throw new BadRequestException('Buddy must belong to the same company');
    }

    // Check if assignment already exists
    const existing = await this.prisma.buddyAssignment.findFirst({
      where: { employeeId, buddyId, isActive: true },
    });

    if (existing) {
      throw new BadRequestException('Buddy assignment already exists for this employee');
    }

    const created = await this.prisma.buddyAssignment.create({
      data: {
        employeeId,
        buddyId,
        startDate: new Date(),
        isActive: true,
        notes,
      },
    });
    if (this.domainEvents && employee.companyId) {
      await this.domainEvents.enqueue(this.prisma, {
        companyId: employee.companyId,
        eventKey: 'onboarding.buddy_assigned',
        idempotencyKey: `onboarding.buddy_assigned:${created.id}`,
        payload: {
          recipientEmployeeIds: [employeeId, buddyId],
          entityType: 'buddy_assignment',
          entityId: created.id,
          link: '/onboarding/my-onboarding',
          variables: { title: 'An onboarding buddy was assigned' },
        },
      });
      this.domainEvents.kick();
    }
    return created;
  }

  async getBuddyAssignment(employeeId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeEmployee(employeeId, actor, { selfOrPrivileged: true });
    return this.prisma.buddyAssignment.findFirst({
      where: { employeeId, isActive: true },
    });
  }

  async endBuddyAssignment(id: string, actor?: OnboardingActorContext | null) {
    const assignment = await this.prisma.buddyAssignment.findUnique({
      where: { id },
      select: {
        id: true,
        employeeId: true,
      },
    });

    if (!assignment) {
      throw new NotFoundException(`Buddy assignment with ID ${id} not found`);
    }

    await this.authorizeEmployee(assignment.employeeId, actor, { privilegedOnly: true });

    return this.prisma.buddyAssignment.update({
      where: { id },
      data: {
        isActive: false,
        endDate: new Date(),
      },
    });
  }

  async getMyBuddies(buddyId: string, actor?: OnboardingActorContext | null) {
    await this.authorizeEmployee(buddyId, actor, { selfOrPrivileged: true });
    return this.prisma.buddyAssignment.findMany({
      where: { buddyId, isActive: true },
    });
  }

  private resolvePortalTokenExpiry(dto: CreatePreBoardingPortalTokenDto) {
    if (dto.expiresAt) {
      const explicitExpiry = new Date(dto.expiresAt);
      if (explicitExpiry.getTime() <= Date.now()) {
        throw new BadRequestException('Pre-boarding token expiry must be in the future');
      }
      return explicitExpiry;
    }

    const expiresInDays = dto.expiresInDays ?? 14;
    return new Date(Date.now() + expiresInDays * DAY_MS);
  }

  private hashPreBoardingToken(token: string) {
    const normalized = String(token || '').trim();
    if (!normalized) {
      throw new BadRequestException('Pre-boarding token is required');
    }
    return createHash('sha256').update(normalized).digest('hex');
  }

  private async resolveActivePreBoardingToken(token: string) {
    const tokenHash = this.hashPreBoardingToken(token);
    const portalToken = await this.prisma.preBoardingPortalToken.findUnique({
      where: { tokenHash },
      include: {
        onboarding: {
          include: this.publicPreBoardingPortalInclude(),
        },
      },
    });

    if (!portalToken) {
      throw new NotFoundException('Pre-boarding portal link not found');
    }

    if (portalToken.status !== PreBoardingPortalTokenStatus.ACTIVE) {
      throw new BadRequestException('Pre-boarding portal link is not active');
    }

    if (portalToken.expiresAt.getTime() <= Date.now()) {
      await this.prisma.preBoardingPortalToken.update({
        where: { id: portalToken.id },
        data: {
          status: PreBoardingPortalTokenStatus.EXPIRED,
        },
      });
      throw new BadRequestException('Pre-boarding portal link has expired');
    }

    await this.prisma.preBoardingPortalToken.update({
      where: { id: portalToken.id },
      data: { lastAccessedAt: new Date() },
    });

    return {
      tokenId: portalToken.id,
      onboarding: portalToken.onboarding,
    };
  }

  private async loadPublicPreBoardingOnboarding(onboardingId: string) {
    const onboarding = await this.prisma.onboarding.findUnique({
      where: { id: onboardingId },
      include: this.publicPreBoardingPortalInclude(),
    });

    if (!onboarding) {
      throw new NotFoundException(`Onboarding with ID ${onboardingId} not found`);
    }

    return onboarding;
  }

  private publicPreBoardingPortalInclude() {
    return {
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeCode: true,
        },
      },
      template: {
        select: {
          id: true,
          name: true,
          welcomePageContent: true,
          companyInformation: true,
          teamIntroduction: true,
          formSchema: true,
          policyDocuments: true,
          requiredDocuments: true,
        },
      },
      documents: {
        orderBy: { createdAt: 'asc' as const },
      },
      policyAcknowledgments: {
        orderBy: { createdAt: 'asc' as const },
      },
      forms: {
        orderBy: { submittedAt: 'desc' as const },
      },
      ndaWorkflow: true,
      safetyTrainings: {
        orderBy: [{ dueDate: 'asc' as const }, { createdAt: 'asc' as const }],
      },
      welcomeKits: {
        orderBy: { createdAt: 'asc' as const },
      },
      provisioningRequests: {
        orderBy: { requestedAt: 'asc' as const },
      },
      officeTours: {
        orderBy: [{ scheduledAt: 'asc' as const }, { createdAt: 'asc' as const }],
      },
      learningModules: {
        orderBy: [{ dueDate: 'asc' as const }, { createdAt: 'asc' as const }],
      },
      meetGreets: {
        orderBy: [{ scheduledAt: 'asc' as const }, { createdAt: 'asc' as const }],
      },
    };
  }

  private serializePublicPreBoardingPortal(onboarding: any, tokenId: string) {
    return {
      tokenId,
      onboardingId: onboarding.id,
      employee: onboarding.employee,
      status: onboarding.status,
      startDate: onboarding.startDate,
      expectedEndDate: onboarding.expectedEndDate,
      completionPercentage: onboarding.completionPercentage,
      template: onboarding.template,
      documents: onboarding.documents,
      policyAcknowledgments: onboarding.policyAcknowledgments,
      forms: onboarding.forms,
      ndaWorkflow: onboarding.ndaWorkflow,
      safetyTrainings: onboarding.safetyTrainings,
      welcomeKits: onboarding.welcomeKits,
      provisioningRequests: onboarding.provisioningRequests,
      officeTours: onboarding.officeTours,
      learningModules: onboarding.learningModules,
      meetGreets: onboarding.meetGreets,
    };
  }

  private normalizeStartDayOne(dayOne: StartOnboardingDto['dayOne']) {
    const safetyTrainings = (dayOne?.safetyTrainings || []).map(training =>
      this.normalizeSafetyTraining(training)
    );
    const welcomeKits = (dayOne?.welcomeKits || []).map(kit => this.normalizeWelcomeKit(kit));
    const provisioningRequests = (dayOne?.provisioningRequests || []).map(request =>
      this.normalizeProvisioningRequest(request)
    );

    return {
      nda: dayOne?.nda
        ? {
            title: this.requireTrimmed(dayOne.nda.title, 'NDA title is required'),
            ndaVersion: this.trimOptional(dayOne.nda.ndaVersion),
            documentUrl: this.trimOptional(dayOne.nda.documentUrl),
            status: dayOne.nda.status || OnboardingNdaStatus.PENDING,
            notes: this.trimOptional(dayOne.nda.notes),
          }
        : undefined,
      safetyTrainings,
      welcomeKits,
      provisioningRequests,
    };
  }

  private normalizeSafetyTraining(dto: CreateSafetyTrainingDto) {
    return {
      trainingCode: this.requireTrimmed(dto.trainingCode, 'Safety training code is required'),
      trainingName: this.requireTrimmed(dto.trainingName, 'Safety training name is required'),
      provider: this.trimOptional(dto.provider),
      required: dto.required ?? true,
      dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
      status: dto.status || SafetyTrainingStatus.ASSIGNED,
    };
  }

  private normalizeWelcomeKit(dto: CreateWelcomeKitDto) {
    return {
      kitCode: this.requireTrimmed(dto.kitCode, 'Welcome kit code is required'),
      kitName: this.requireTrimmed(dto.kitName, 'Welcome kit name is required'),
      inventoryReference: this.trimOptional(dto.inventoryReference),
      status: dto.status || WelcomeKitStatus.PENDING,
      carrier: this.trimOptional(dto.carrier),
      trackingNumber: this.trimOptional(dto.trackingNumber),
      notes: this.trimOptional(dto.notes),
    };
  }

  private normalizeProvisioningRequest(dto: CreateProvisioningRequestDto) {
    return {
      accountType: dto.accountType,
      systemName: this.requireTrimmed(dto.systemName, 'Provisioning system name is required'),
      accessLevel: this.trimOptional(dto.accessLevel),
      externalRequestId: this.trimOptional(dto.externalRequestId),
      automationPayload: dto.automationPayload as Prisma.JsonObject | undefined,
    };
  }

  private requireTrimmed(value: string | undefined, message: string) {
    const trimmed = this.trimOptional(value);
    if (!trimmed) {
      throw new BadRequestException(message);
    }
    return trimmed;
  }

  private trimOptional(value: string | undefined | null) {
    const trimmed = String(value || '').trim();
    return trimmed || undefined;
  }

  private isPrivilegedActor(actor?: OnboardingActorContext | null): boolean {
    const roleCode = String(actor?.roleCode || '')
      .trim()
      .toUpperCase();
    return actor?.isSuperAdmin === true || PRIVILEGED_ONBOARDING_ROLES.has(roleCode);
  }

  private actorCompanyId(actor?: OnboardingActorContext | null): string | undefined {
    const companyId = String(actor?.companyId || '').trim();
    return companyId || undefined;
  }

  private assertPrivilegedActor(actor?: OnboardingActorContext | null) {
    // Fail closed: a missing actor is never a privileged actor. The public
    // pre-boarding portal must opt in via the publicPortal access flag instead
    // of relying on actor absence.
    if (!actor || !this.isPrivilegedActor(actor)) {
      throw new ForbiddenException('You do not have permission to manage onboarding records');
    }
  }

  private assertCompanyAccess(
    companyId: string | null | undefined,
    actor?: OnboardingActorContext | null
  ) {
    // Fail closed on a missing actor; only a super-admin is exempt from the
    // per-company check.
    if (!actor) {
      throw new ForbiddenException(
        'You do not have access to onboarding records outside your company'
      );
    }

    if (actor.isSuperAdmin) {
      return;
    }

    const normalizedCompanyId = String(companyId || '').trim();
    const currentCompanyId = this.actorCompanyId(actor);

    if (!normalizedCompanyId || !currentCompanyId || currentCompanyId !== normalizedCompanyId) {
      throw new ForbiddenException(
        'You do not have access to onboarding records outside your company'
      );
    }
  }

  private assertSelfOrPrivileged(employeeId: string, actor?: OnboardingActorContext | null) {
    // Fail closed on a missing actor; the public portal opts in via publicPortal.
    if (!actor) {
      throw new ForbiddenException('You can only access your own onboarding record');
    }

    if (this.isPrivilegedActor(actor)) {
      return;
    }

    const actorEmployeeId = String(actor.employeeId || '').trim();
    if (!actorEmployeeId || actorEmployeeId !== employeeId) {
      throw new ForbiddenException('You can only access your own onboarding record');
    }
  }

  private assertOnboardingAccessRecord(
    onboarding: {
      employeeId: string;
      employee?: { companyId?: string | null } | null;
    },
    actor?: OnboardingActorContext | null,
    options?: OnboardingAccessOptions
  ) {
    // A trusted public pre-boarding portal call (token-resolved) bypasses
    // actor-based authorization; every other path is evaluated against the actor.
    if (options?.publicPortal) {
      return;
    }

    if (options?.privilegedOnly) {
      this.assertPrivilegedActor(actor);
    }

    // The onboarding's OWN employee may always reach their own record (self-service
    // 30-60-90 check-ins, feedback, etc.). Ownership inherently implies the same
    // tenant, so the cross-company guard below must NOT block them — a self-service
    // request may not carry a resolvable actor.companyId (the company lives on the
    // employee record, not the user). The company guard still applies to every other
    // (privileged) actor to prevent cross-tenant onboarding access.
    const actorEmployeeId = String(actor?.employeeId || '').trim();
    const isSelfOwner =
      Boolean(options?.selfOrPrivileged) &&
      actorEmployeeId.length > 0 &&
      actorEmployeeId === onboarding.employeeId;
    if (isSelfOwner) {
      return;
    }

    this.assertCompanyAccess(onboarding.employee?.companyId, actor);

    if (options?.selfOrPrivileged) {
      this.assertSelfOrPrivileged(onboarding.employeeId, actor);
    }
  }

  private async authorizeOnboarding(
    onboardingId: string,
    actor?: OnboardingActorContext | null,
    options?: OnboardingAccessOptions
  ) {
    if (options?.publicPortal) {
      return;
    }

    if (!actor && !options?.privilegedOnly && !options?.selfOrPrivileged) {
      return;
    }

    const onboarding = await this.prisma.onboarding.findUnique({
      where: { id: onboardingId },
      select: {
        id: true,
        employeeId: true,
        employee: {
          select: {
            companyId: true,
          },
        },
      },
    });

    if (!onboarding) {
      throw new NotFoundException(`Onboarding with ID ${onboardingId} not found`);
    }

    this.assertOnboardingAccessRecord(onboarding, actor, options);
  }

  private async authorizeEmployee(
    employeeId: string,
    actor?: OnboardingActorContext | null,
    options?: OnboardingAccessOptions
  ) {
    if (!actor && !options?.privilegedOnly && !options?.selfOrPrivileged) {
      return;
    }

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
      },
    });

    if (!employee) {
      throw new NotFoundException(`Employee with ID ${employeeId} not found`);
    }

    if (options?.privilegedOnly) {
      this.assertPrivilegedActor(actor);
    }

    this.assertCompanyAccess(employee.companyId, actor);

    if (options?.selfOrPrivileged) {
      this.assertSelfOrPrivileged(employee.id, actor);
    }
  }

  private buildDefaultMilestones(startDate: Date) {
    return [
      {
        milestoneType: MilestoneType.DAY_30,
        targetDate: this.calculateMilestoneTargetDate(startDate, MilestoneType.DAY_30),
        status: MilestoneStatus.PLANNED,
      },
      {
        milestoneType: MilestoneType.DAY_60,
        targetDate: this.calculateMilestoneTargetDate(startDate, MilestoneType.DAY_60),
        status: MilestoneStatus.PLANNED,
      },
      {
        milestoneType: MilestoneType.DAY_90,
        targetDate: this.calculateMilestoneTargetDate(startDate, MilestoneType.DAY_90),
        status: MilestoneStatus.PLANNED,
      },
    ];
  }

  private calculateMilestoneTargetDate(startDate: Date, milestoneType: MilestoneType) {
    const dayOffset =
      milestoneType === MilestoneType.DAY_30
        ? 30
        : milestoneType === MilestoneType.DAY_60
          ? 60
          : 90;
    return new Date(startDate.getTime() + dayOffset * DAY_MS);
  }

  private resolveChannel(channel?: string) {
    const normalized = String(channel || 'EMAIL')
      .trim()
      .toUpperCase();
    return {
      email: normalized === 'EMAIL' || normalized === 'BOTH',
      sms: normalized === 'SMS' || normalized === 'BOTH',
    };
  }

  private extractRequiredDocuments(raw: Prisma.JsonValue | null | undefined) {
    if (!Array.isArray(raw)) return [];
    const documents: Array<{ documentType: string; documentName: string; isRequired: boolean }> =
      [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const documentType = String(record.documentType || '').trim();
      const documentName = String(record.documentName || '').trim();
      if (!documentType || !documentName) continue;
      documents.push({
        documentType,
        documentName,
        isRequired: record.isRequired === undefined ? true : Boolean(record.isRequired),
      });
    }
    return documents;
  }

  private extractPolicyDocuments(raw: Prisma.JsonValue | null | undefined) {
    if (!Array.isArray(raw)) return [];
    const policies: Array<{ policyName: string; policyVersion?: string }> = [];
    for (const entry of raw) {
      if (typeof entry === 'string') {
        const name = entry.trim();
        if (name) {
          policies.push({ policyName: name });
        }
        continue;
      }

      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const policyName = String(record.policyName || record.name || '').trim();
      const policyVersion = record.policyVersion ? String(record.policyVersion).trim() : undefined;
      if (!policyName) continue;
      policies.push({ policyName, policyVersion });
    }
    return policies;
  }

  private extractRequiredFormTypes(raw: Prisma.JsonValue | null | undefined): string[] {
    if (!Array.isArray(raw)) return [];
    const formTypes = new Set<string>();
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const formType = String(record.formType || record.name || '').trim();
      const required = record.required === undefined ? true : Boolean(record.required);
      if (required && formType) {
        formTypes.add(formType);
      }
    }
    return Array.from(formTypes);
  }

  private extractTemplateOfficeTours(raw: Prisma.JsonValue | null | undefined) {
    const entries = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const tours: Array<{
      title: string;
      mode: OnboardingOfficeTourMode;
      description?: string;
      location?: string;
      meetingLink?: string;
      scheduledAt?: Date;
      status: OnboardingOfficeTourStatus;
      notes?: string;
    }> = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const title = String(record.title || '').trim();
      if (!title) continue;
      const scheduledAt = this.parseOptionalDate(record.scheduledAt);
      tours.push({
        title,
        mode: this.parseEnumValue(
          record.mode,
          OnboardingOfficeTourMode,
          OnboardingOfficeTourMode.PHYSICAL
        ),
        description: this.trimOptional(record.description as string | undefined),
        location: this.trimOptional(record.location as string | undefined),
        meetingLink: this.trimOptional(record.meetingLink as string | undefined),
        scheduledAt,
        status: this.parseEnumValue(
          record.status,
          OnboardingOfficeTourStatus,
          scheduledAt ? OnboardingOfficeTourStatus.SCHEDULED : OnboardingOfficeTourStatus.PENDING
        ),
        notes: this.trimOptional(record.notes as string | undefined),
      });
    }
    return tours;
  }

  private extractTemplateLearningModules(raw: Prisma.JsonValue | null | undefined) {
    if (!Array.isArray(raw)) return [];
    const modules: Array<{
      moduleCode: string;
      title: string;
      description?: string;
      provider?: string;
      url?: string;
      durationMinutes?: number;
      required: boolean;
      dueDate?: Date;
      status: OnboardingLearningModuleStatus;
    }> = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const moduleCode = String(record.moduleCode || '').trim();
      const title = String(record.title || '').trim();
      if (!moduleCode || !title || seen.has(moduleCode)) continue;
      seen.add(moduleCode);
      modules.push({
        moduleCode,
        title,
        description: this.trimOptional(record.description as string | undefined),
        provider: this.trimOptional(record.provider as string | undefined),
        url: this.trimOptional(record.url as string | undefined),
        durationMinutes: this.parseOptionalInt(record.durationMinutes),
        required: record.required === undefined ? true : Boolean(record.required),
        dueDate: this.parseOptionalDate(record.dueDate),
        status: this.parseEnumValue(
          record.status,
          OnboardingLearningModuleStatus,
          OnboardingLearningModuleStatus.ASSIGNED
        ),
      });
    }
    return modules;
  }

  private extractTemplateMeetGreets(raw: Prisma.JsonValue | null | undefined) {
    if (!Array.isArray(raw)) return [];
    const meetGreets: Array<{
      title: string;
      withEmployeeId?: string;
      withName?: string;
      mode: OnboardingMeetGreetMode;
      location?: string;
      meetingLink?: string;
      scheduledAt?: Date;
      status: OnboardingMeetGreetStatus;
      notes?: string;
    }> = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const title = String(record.title || '').trim();
      if (!title) continue;
      const scheduledAt = this.parseOptionalDate(record.scheduledAt);
      meetGreets.push({
        title,
        withEmployeeId: this.trimOptional(record.withEmployeeId as string | undefined),
        withName: this.trimOptional(record.withName as string | undefined),
        mode: this.parseEnumValue(
          record.mode,
          OnboardingMeetGreetMode,
          OnboardingMeetGreetMode.IN_PERSON
        ),
        location: this.trimOptional(record.location as string | undefined),
        meetingLink: this.trimOptional(record.meetingLink as string | undefined),
        scheduledAt,
        status: this.parseEnumValue(
          record.status,
          OnboardingMeetGreetStatus,
          scheduledAt ? OnboardingMeetGreetStatus.SCHEDULED : OnboardingMeetGreetStatus.PLANNED
        ),
        notes: this.trimOptional(record.notes as string | undefined),
      });
    }
    return meetGreets;
  }

  private parseOptionalDate(value: unknown): Date | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    const date = new Date(value as string | number | Date);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }

  private parseOptionalInt(value: unknown): number | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
  }

  private parseEnumValue<T extends Record<string, string>>(
    value: unknown,
    enumObject: T,
    fallback: T[keyof T]
  ): T[keyof T] {
    const normalized = String(value || '')
      .trim()
      .toUpperCase();
    const values = Object.values(enumObject) as string[];
    return (values.includes(normalized) ? normalized : fallback) as T[keyof T];
  }
}
