import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationStage,
  ApplicationStatus,
  EmploymentStatus,
  Gender,
  OfferStatus,
  Prisma,
  VerificationType,
} from '@prisma/client';
import PDFDocument from 'pdfkit';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import {
  asIntegrationConfig,
  assertWebhookSecret,
  readIntegrationString,
} from '../../common/utils/outbound-integration.util';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { Optional } from '@nestjs/common';
import { CandidatesService } from '../candidates/candidates.service';
import { EmployeesService } from '../employees/employees.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OnboardingService } from '../onboarding/onboarding.service';
import { SalaryStructuresService } from '../salary-structures/salary-structures.service';
import {
  ApproveOfferStepDto,
  CounterOfferDto,
  CreateOfferDto,
  FilterOffersDto,
  OfferDocumentDto,
  OfferEsignDto,
  RespondCounterOfferDto,
  UpdateOfferDto,
} from './dto';

type OfferWorkflowStepType = 'MANAGER' | 'HR' | 'FINANCE' | 'FINAL';

const OFFER_STEP_ALLOWED_ROLES: Record<OfferWorkflowStepType, string[]> = {
  MANAGER: ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'],
  HR: ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'],
  // Separation of duties: only a dedicated FINANCE_ADMIN (or SUPER_ADMIN
  // break-glass) may clear the finance gate. HR_ADMIN is intentionally excluded
  // so an HR principal cannot self-clear financial sign-off.
  FINANCE: ['FINANCE_ADMIN', 'SUPER_ADMIN'],
  FINAL: ['HR_ADMIN', 'SUPER_ADMIN'],
};

type OfferWorkflowStep = {
  type: OfferWorkflowStepType;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  approvedById?: string;
  approvedAt?: string;
  remarks?: string;
};

type OfferWorkflow = {
  currentStep: OfferWorkflowStepType | null;
  submittedAt?: string;
  rejectionReason?: string;
  steps: OfferWorkflowStep[];
};

const OFFER_DETAIL_INCLUDE = {
  application: {
    include: {
      candidate: true,
      requisition: true,
    },
  },
  approver: { select: { id: true, firstName: true, lastName: true } },
  salaryStructure: { select: { id: true, name: true, code: true, isDefault: true } },
  hiredEmployee: {
    select: { id: true, employeeCode: true, firstName: true, lastName: true, workEmail: true },
  },
} satisfies Prisma.OfferInclude;

@Injectable()
export class OffersService {
  private readonly logger = new Logger(OffersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly employeesService: EmployeesService,
    private readonly onboardingService: OnboardingService,
    private readonly salaryStructuresService: SalaryStructuresService,
    @Optional() private readonly candidatesService?: CandidatesService
  ) {}

  async create(dto: CreateOfferDto, actor?: AuthenticatedUser) {
    const existing = await this.prisma.offer.findUnique({
      where: { applicationId: dto.applicationId },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Offer already exists for this application');
    }

    const application = this.candidatesService
      ? await this.candidatesService.getApplicationForOffer(dto.applicationId, actor)
      : await this.prisma.jobApplication.findUnique({
          where: { id: dto.applicationId },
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

    // Tenant scoping: the application (and its requisition) is not auto-scoped by
    // the Prisma middleware, so reject a cross-tenant application before creating
    // an offer that would expose B's salary band / candidate PII and force B's
    // pipeline to OFFER. Reuse the same relation-based scope guard used elsewhere.
    this.assertOfferInActorScope({ application }, actor);

    this.validateOfferBand(
      application.requisition.minSalary,
      application.requisition.maxSalary,
      dto.ctc
    );
    this.validateExpectedBudget(application.requisition.expectedCost, dto.ctc);

    const salaryStructureId = await this.resolveSalaryStructureId(
      application.requisition.companyId,
      dto.salaryStructureId
    );

    const revision = {
      version: 1,
      createdAt: new Date().toISOString(),
      payload: {
        designation: dto.designation,
        joiningDate: dto.joiningDate,
        ctc: dto.ctc,
        basicSalary: dto.basicSalary,
        variables: dto.variables,
        bonus: dto.bonus,
        validUntil: dto.validUntil,
        salaryStructureId,
      },
    };

    const offer = await this.prisma.$transaction(async tx => {
      const created = await tx.offer.create({
        data: {
          applicationId: dto.applicationId,
          designation: dto.designation,
          departmentId: dto.departmentId,
          locationId: dto.locationId,
          joiningDate: new Date(dto.joiningDate),
          ctc: dto.ctc,
          basicSalary: dto.basicSalary,
          variables: dto.variables,
          bonus: dto.bonus,
          validUntil: dto.validUntil ? new Date(dto.validUntil) : null,
          status: OfferStatus.DRAFT,
          templateId: dto.templateId,
          templateVariables: this.toJsonValue(dto.templateVariables || {}),
          documentsRequired: this.toJsonValue(dto.documentsRequired || []),
          revisions: this.toJsonValue([revision]),
          eSignatureProvider: dto.eSignatureProvider,
          salaryStructureId,
          workflow: this.toJsonValue(this.createDefaultWorkflow()),
        },
        include: OFFER_DETAIL_INCLUDE,
      });
      if (this.candidatesService) {
        await this.candidatesService.markApplicationOffered(tx, dto.applicationId);
      } else {
        await tx.jobApplication.update({
          where: { id: dto.applicationId },
          data: {
            stage: ApplicationStage.OFFER,
            status: ApplicationStatus.ACTIVE,
          },
        });
      }
      return created;
    });

    return offer;
  }

  async findAll(filters: FilterOffersDto, actor?: AuthenticatedUser) {
    const { status, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;

    const companyId = resolveTenantScopeCompanyId(actor);
    const where: Prisma.OfferWhereInput = {};
    if (status) where.status = status;
    if (companyId) {
      where.application = { requisition: { companyId } };
    }

    const [data, total] = await Promise.all([
      this.prisma.offer.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: OFFER_DETAIL_INCLUDE,
      }),
      this.prisma.offer.count({ where }),
    ]);

    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async listSalaryStructures(actor?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(actor);
    if (!companyId) {
      throw new BadRequestException('Company context is required');
    }
    return this.salaryStructuresService.findAllStructures(companyId);
  }

  async findOne(id: string, actor?: AuthenticatedUser) {
    const offer = await this.prisma.offer.findUnique({
      where: { id },
      include: OFFER_DETAIL_INCLUDE,
    });

    if (!offer) {
      throw new NotFoundException('Offer not found');
    }

    this.assertOfferInActorScope(offer, actor);

    return offer;
  }

  private assertOfferInActorScope(
    offer: { application?: { requisition?: { companyId?: string | null } | null } | null },
    actor?: AuthenticatedUser
  ) {
    const companyId = resolveTenantScopeCompanyId(actor);
    if (!companyId) {
      return;
    }

    const offerCompanyId = offer.application?.requisition?.companyId || null;
    if (offerCompanyId !== companyId) {
      // Do not leak existence of cross-tenant offers.
      throw new NotFoundException('Offer not found');
    }
  }

  private assertActorCanApproveStep(
    stepType: OfferWorkflowStepType,
    requesterId: string | null | undefined,
    actor?: AuthenticatedUser,
    priorSteps: OfferWorkflowStep[] = []
  ) {
    if (!actor) {
      return;
    }

    const roleCode = String(actor.role?.code || actor.role?.name || '')
      .trim()
      .toUpperCase();
    const allowedRoles = OFFER_STEP_ALLOWED_ROLES[stepType] || [];
    if (allowedRoles.length > 0 && !allowedRoles.includes(roleCode)) {
      throw new ForbiddenException(
        `Your role is not permitted to approve the ${stepType} approval step`
      );
    }

    const actorEmployeeId =
      typeof actor.employee?.id === 'string' && actor.employee.id.trim()
        ? actor.employee.id.trim()
        : null;
    if (requesterId && actorEmployeeId && requesterId === actorEmployeeId) {
      throw new ForbiddenException('You cannot approve an offer for a requisition you raised');
    }

    // Separation of duties across steps: a single individual must not approve
    // more than one step of the same offer (e.g. an HR_ADMIN sequentially
    // clearing MANAGER + HR + FINAL). Reject if the actor already approved any
    // other step. SUPER_ADMIN break-glass is exempt so a sole platform admin can
    // still unblock a stuck workflow.
    if (actorEmployeeId && roleCode !== 'SUPER_ADMIN') {
      const alreadyApproved = priorSteps.some(
        step => step.status === 'APPROVED' && step.approvedById === actorEmployeeId
      );
      if (alreadyApproved) {
        throw new ForbiddenException(
          'You have already approved a prior step of this offer; a different approver is required'
        );
      }
    }
  }

  async update(id: string, dto: UpdateOfferDto, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);

    if (offer.status !== OfferStatus.DRAFT) {
      throw new BadRequestException('Can only update draft offers');
    }

    if (dto.ctc !== undefined) {
      this.validateOfferBand(
        offer.application.requisition.minSalary,
        offer.application.requisition.maxSalary,
        dto.ctc
      );
      this.validateExpectedBudget(offer.application.requisition.expectedCost, dto.ctc);
    }

    const salaryStructureId =
      dto.salaryStructureId !== undefined
        ? await this.resolveSalaryStructureId(
            offer.application.requisition.companyId,
            dto.salaryStructureId
          )
        : undefined;

    const revisions = this.toArray(offer.revisions);
    revisions.push({
      version: revisions.length + 1,
      createdAt: new Date().toISOString(),
      // Record a curated allowlist of compensation/terms fields (mirroring
      // create()) rather than the raw dto, so unrelated DTO fields (e.g.
      // templateVariables) are never persisted verbatim into the audit log.
      payload: {
        designation: dto.designation,
        joiningDate: dto.joiningDate,
        ctc: dto.ctc,
        basicSalary: dto.basicSalary,
        variables: dto.variables,
        bonus: dto.bonus,
        validUntil: dto.validUntil,
        salaryStructureId: dto.salaryStructureId,
      },
    });

    return this.prisma.offer.update({
      where: { id },
      data: {
        designation: dto.designation,
        joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : undefined,
        ctc: dto.ctc,
        basicSalary: dto.basicSalary,
        variables: dto.variables,
        bonus: dto.bonus,
        validUntil: dto.validUntil ? new Date(dto.validUntil) : undefined,
        templateVariables: this.toJsonValue(dto.templateVariables),
        documentsRequired: this.toJsonValue(dto.documentsRequired),
        eSignatureProvider: dto.eSignatureProvider,
        salaryStructureId,
        revisions: this.toJsonValue(revisions),
      },
    });
  }

  async submitForApproval(id: string, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);

    if (offer.status !== OfferStatus.DRAFT) {
      throw new BadRequestException('Offer is not in draft status');
    }

    return this.prisma.offer.update({
      where: { id },
      data: {
        status: OfferStatus.PENDING_APPROVAL,
        workflow: this.toJsonValue(this.createDefaultWorkflow(new Date().toISOString())),
      },
    });
  }

  async approve(
    id: string,
    approverId: string,
    dto: ApproveOfferStepDto = {},
    actor?: AuthenticatedUser
  ) {
    const offer = await this.findOne(id, actor);

    if (offer.status !== OfferStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Offer is not pending approval');
    }

    const targetStep = dto.stepType || this.parseWorkflow(offer.workflow).currentStep;
    if (!targetStep) {
      throw new BadRequestException('No current approval step available');
    }

    // Separation of duties: bind each approval step to the allowed roles, forbid
    // the requisition requester from approving their own offer, and reject an
    // actor who already approved a prior step. We re-read the workflow under a
    // row lock below to evaluate these against the authoritative state.
    // RELIABILITY: the workflow JSON / status mutation is a read-modify-write, so
    // we lock the row (SELECT ... FOR UPDATE) inside an interactive transaction
    // and re-validate against the locked snapshot. This serialises concurrent
    // approve calls so two callers cannot both write APPROVED for the same step.
    return this.prisma.$transaction(async tx => {
      const [locked] = await tx.$queryRaw<Array<{ status: OfferStatus; workflow: unknown }>>(
        Prisma.sql`SELECT "status", "workflow" FROM "offers" WHERE "id" = ${id} FOR UPDATE`
      );

      if (!locked) {
        throw new NotFoundException('Offer not found');
      }
      if (locked.status !== OfferStatus.PENDING_APPROVAL) {
        throw new BadRequestException('Offer is not pending approval');
      }

      const workflow = this.parseWorkflow(locked.workflow);
      this.assertActorCanApproveStep(
        targetStep,
        offer.application.requisition.requesterId,
        actor,
        workflow.steps
      );

      const stepIndex = workflow.steps.findIndex(
        step => step.type === targetStep && step.status === 'PENDING'
      );

      if (stepIndex === -1) {
        throw new BadRequestException('Requested approval step is not pending');
      }

      workflow.steps[stepIndex] = {
        ...workflow.steps[stepIndex],
        status: 'APPROVED',
        approvedById: approverId,
        approvedAt: new Date().toISOString(),
        remarks: dto.remarks,
      };

      const nextPending = workflow.steps.find(step => step.status === 'PENDING');
      workflow.currentStep = nextPending ? nextPending.type : null;

      return tx.offer.update({
        where: { id },
        data: {
          status: nextPending ? OfferStatus.PENDING_APPROVAL : OfferStatus.APPROVED,
          approverId: nextPending ? offer.approverId : approverId,
          approvedAt: nextPending ? offer.approvedAt : new Date(),
          workflow: this.toJsonValue(workflow),
        },
      });
    });
  }

  async send(id: string, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);

    if (offer.status !== OfferStatus.APPROVED) {
      throw new BadRequestException('Offer must be approved before sending');
    }

    if (offer.validUntil && offer.validUntil.getTime() < Date.now()) {
      throw new BadRequestException('Offer validity has already expired');
    }

    // One conditional update: a second release loses when the row is no longer APPROVED.
    const released = await this.prisma.offer.updateMany({
      where: { id, status: OfferStatus.APPROVED },
      data: { status: OfferStatus.SENT },
    });
    if (released.count !== 1) {
      throw new BadRequestException('Offer must be approved before sending');
    }

    const templateVariables = this.toObject(offer.templateVariables);
    const revisionCount = this.toArray(offer.revisions).length || 1;
    const letterUrl = offer.letterUrl || (await this.generateOfferLetterUrl(offer, revisionCount));
    const candidateName =
      `${offer.application.candidate.firstName} ${offer.application.candidate.lastName}`.trim();

    const updated = await this.prisma.offer.update({
      where: { id },
      data: {
        letterUrl,
        templateVariables: this.toJsonValue({
          ...templateVariables,
          candidateName,
          designation: offer.designation,
          joiningDate: offer.joiningDate.toISOString().split('T')[0],
          offerId: offer.id,
        }),
      },
    });

    const joiningDate = offer.joiningDate.toISOString().slice(0, 10);
    const letterPdf = await this.buildOfferLetterPdf({
      candidateName,
      jobTitle: offer.application.requisition.title,
      joiningDate,
      designation: offer.designation,
    });
    const emailNotification = await this.sendOfferNotification(
      offer.application.candidate.email,
      `Offer released: ${offer.application.requisition.title}`,
      [
        `Hello ${candidateName},`,
        '',
        `Your offer for ${offer.application.requisition.title} has been released.`,
        `Offer reference: ${offer.id}`,
        `Joining date: ${joiningDate}`,
        offer.validUntil ? `Expiry: ${offer.validUntil.toISOString().split('T')[0]}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      {
        template: 'offer-released',
        variables: { candidateName, jobTitle: offer.application.requisition.title, joiningDate },
        pdf: letterPdf,
        companyId: offer.application.requisition.companyId,
        offerId: offer.id,
      }
    );

    return { ...updated, emailNotification };
  }

  async accept(id: string, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);

    if (offer.status === OfferStatus.ACCEPTED) {
      await this.convertAcceptedOfferToEmployee(id, actor);
      return this.findOne(id, actor);
    }

    if (offer.status !== OfferStatus.SENT) {
      throw new BadRequestException('Offer is not in sent status');
    }

    if (offer.validUntil && offer.validUntil.getTime() < Date.now()) {
      return this.expire(id, 'Offer expired before acceptance', actor);
    }

    const verificationTypes: VerificationType[] = [
      VerificationType.IDENTITY,
      VerificationType.ADDRESS,
      VerificationType.EDUCATION,
      VerificationType.EMPLOYMENT,
      VerificationType.CRIMINAL,
      VerificationType.CREDIT,
      VerificationType.DRUG_TEST,
      VerificationType.REFERENCE,
    ];

    await this.prisma.$transaction(async tx => {
      // RELIABILITY: lock the offer row and re-assert SENT inside the transaction
      // so a race-to-double-accept cannot both run the HIRED transition /
      // notifications. The second caller observes the already-ACCEPTED row and
      // is rejected. Mirrors the SELECT ... FOR UPDATE pattern used elsewhere.
      const [locked] = await tx.$queryRaw<Array<{ status: OfferStatus }>>(
        Prisma.sql`SELECT "status" FROM "offers" WHERE "id" = ${id} FOR UPDATE`
      );

      if (!locked) {
        throw new NotFoundException('Offer not found');
      }
      if (locked.status !== OfferStatus.SENT) {
        throw new BadRequestException('Offer is not in sent status');
      }

      await tx.offer.update({
        where: { id },
        data: {
          status: OfferStatus.ACCEPTED,
          respondedAt: new Date(),
          eSignatureStatus: offer.eSignatureStatus || 'ACCEPTED',
          backgroundVerificationTriggeredAt: new Date(),
          onboardingInitiatedAt: new Date(),
        },
      });

      await tx.jobApplication.update({
        where: { id: offer.applicationId },
        data: {
          stage: ApplicationStage.HIRED,
          status: ApplicationStatus.HIRED,
          hiredAt: new Date(),
        },
      });

      const existingChecks = await tx.backgroundVerification.findMany({
        where: { candidateId: offer.application.candidateId },
        select: { verificationType: true },
      });
      const existingTypeSet = new Set(existingChecks.map(check => check.verificationType));

      const newChecks = verificationTypes
        .filter(type => !existingTypeSet.has(type))
        .map(type => ({
          candidateId: offer.application.candidateId,
          verificationType: type,
          status: 'PENDING' as const,
          initiatedFromOfferId: offer.id,
        }));

      if (newChecks.length > 0) {
        await tx.backgroundVerification.createMany({ data: newChecks });
      }
    });

    await this.convertAcceptedOfferToEmployee(id, actor);

    const hired = await this.findOne(id, actor);
    const employeeCode = hired.hiredEmployee?.employeeCode;

    const acceptedName = `${offer.application.candidate.firstName} ${offer.application.candidate.lastName}`.trim();
    const acceptedJoining = offer.joiningDate.toISOString().slice(0, 10);
    const acceptedPdf = await this.buildOfferLetterPdf({
      candidateName: acceptedName,
      jobTitle: offer.application.requisition.title,
      joiningDate: acceptedJoining,
      designation: offer.designation,
    });
    const emailNotification = await this.sendOfferNotification(
      offer.application.candidate.email,
      `Offer accepted: ${offer.application.requisition.title}`,
      [
        `Hello ${acceptedName},`,
        '',
        'Your offer acceptance has been recorded.',
        employeeCode ? `Employee code: ${employeeCode}` : '',
        'Background verification has been initiated and onboarding has been started.',
      ]
        .filter(Boolean)
        .join('\n'),
      {
        template: 'offer-accepted',
        variables: {
          candidateName: acceptedName,
          jobTitle: offer.application.requisition.title,
          joiningDate: acceptedJoining,
        },
        pdf: acceptedPdf,
        companyId: offer.application.requisition.companyId,
        offerId: offer.id,
      }
    );

    return { ...hired, emailNotification };
  }

  async reject(
    id: string,
    reason: string,
    stepType?: OfferWorkflowStepType,
    actor?: AuthenticatedUser
  ) {
    const offer = await this.findOne(id, actor);

    if (offer.status === OfferStatus.PENDING_APPROVAL) {
      const workflow = this.parseWorkflow(offer.workflow);
      const targetStep = stepType || workflow.currentStep;
      if (!targetStep) {
        throw new BadRequestException('No current approval step available');
      }

      const stepIndex = workflow.steps.findIndex(
        step => step.type === targetStep && step.status === 'PENDING'
      );

      if (stepIndex === -1) {
        throw new BadRequestException('Requested rejection step is not pending');
      }

      workflow.steps[stepIndex] = {
        ...workflow.steps[stepIndex],
        status: 'REJECTED',
        approvedAt: new Date().toISOString(),
        remarks: reason,
      };
      workflow.currentStep = null;
      workflow.rejectionReason = reason;

      return this.prisma.offer.update({
        where: { id },
        data: {
          status: OfferStatus.DRAFT,
          rejectionReason: reason,
          workflow: this.toJsonValue(workflow),
        },
      });
    }

    if (offer.status !== OfferStatus.SENT) {
      throw new BadRequestException('Offer is not in sent status');
    }

    const updated = await this.prisma.$transaction(async tx => {
      const rejectedOffer = await tx.offer.update({
        where: { id },
        data: {
          status: OfferStatus.REJECTED,
          respondedAt: new Date(),
          rejectionReason: reason,
        },
      });

      await tx.jobApplication.update({
        where: { id: offer.applicationId },
        data: {
          stage: ApplicationStage.REJECTED,
          status: ApplicationStatus.REJECTED,
          rejectionReason: reason,
          rejectedAt: new Date(),
        },
      });

      return rejectedOffer;
    });

    await this.sendOfferNotification(
      offer.application.candidate.email,
      `Offer update: ${offer.application.requisition.title}`,
      [
        `Hello ${offer.application.candidate.firstName} ${offer.application.candidate.lastName},`,
        '',
        'Your offer has been marked as rejected.',
        `Reason: ${reason}`,
      ].join('\n')
    );

    return updated;
  }

  async withdraw(id: string, reason?: string, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);

    if (offer.status === OfferStatus.WITHDRAWN || offer.status === OfferStatus.EXPIRED) {
      throw new BadRequestException('Offer is already closed');
    }
    if (offer.status === OfferStatus.ACCEPTED) {
      throw new BadRequestException('Accepted offer cannot be withdrawn');
    }

    const updated = await this.prisma.$transaction(async tx => {
      const withdrawnOffer = await tx.offer.update({
        where: { id },
        data: {
          status: OfferStatus.WITHDRAWN,
          withdrawnReason: reason,
        },
      });

      if (
        offer.application.status === ApplicationStatus.ACTIVE &&
        (offer.application.stage === ApplicationStage.OFFER ||
          offer.application.stage === ApplicationStage.FINAL_ROUND)
      ) {
        await tx.jobApplication.update({
          where: { id: offer.applicationId },
          data: {
            stage: ApplicationStage.REJECTED,
            status: ApplicationStatus.REJECTED,
            rejectionReason: reason || 'Offer withdrawn by employer',
            rejectedAt: new Date(),
          },
        });
      }

      return withdrawnOffer;
    });

    await this.sendOfferNotification(
      offer.application.candidate.email,
      `Offer withdrawn: ${offer.application.requisition.title}`,
      [
        `Hello ${offer.application.candidate.firstName} ${offer.application.candidate.lastName},`,
        '',
        'The offer has been withdrawn.',
        reason ? `Reason: ${reason}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    );

    return updated;
  }

  async submitCounterOffer(id: string, dto: CounterOfferDto, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);

    // An ACCEPTED offer must NOT be reopened via a counter-offer: respond/accept
    // would otherwise silently rewrite an already-accepted offer's compensation
    // and flip its status back to SENT, bypassing the approval workflow.
    if (offer.status !== OfferStatus.SENT) {
      throw new BadRequestException('Counter-offer is allowed only for sent offers');
    }

    const counterOffers = this.toArray(offer.counterOffers);
    const latestVersion = counterOffers.length + 1;

    counterOffers.push({
      version: latestVersion,
      createdAt: new Date().toISOString(),
      status: 'PENDING',
      ctc: dto.ctc,
      joiningDate: dto.joiningDate,
      remarks: dto.remarks,
    });

    return this.prisma.offer.update({
      where: { id },
      data: {
        counterOffers: this.toJsonValue(counterOffers),
      },
    });
  }

  async respondCounterOffer(id: string, dto: RespondCounterOfferDto, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);
    const counterOffers = this.toArray(offer.counterOffers);

    if (counterOffers.length === 0) {
      throw new BadRequestException('No counter-offer exists for this offer');
    }

    const latest = counterOffers[counterOffers.length - 1];
    if (latest.status !== 'PENDING') {
      throw new BadRequestException('Latest counter-offer already resolved');
    }

    latest.status = dto.decision;
    latest.respondedAt = new Date().toISOString();
    latest.responseRemarks = dto.remarks;

    const data: Prisma.OfferUpdateInput = {
      counterOffers: this.toJsonValue(counterOffers),
    };

    if (dto.decision === 'ACCEPT') {
      if (typeof latest.ctc === 'number') {
        // Re-enforce the requisition salary band / expected-budget guards that
        // create()/update() apply, so an accepted counter-offer CTC cannot
        // exceed the requisition's maxSalary / expectedCost.
        this.validateOfferBand(
          offer.application.requisition.minSalary,
          offer.application.requisition.maxSalary,
          latest.ctc
        );
        this.validateExpectedBudget(offer.application.requisition.expectedCost, latest.ctc);
        data.ctc = latest.ctc;
      }
      if (typeof latest.joiningDate === 'string') {
        data.joiningDate = new Date(latest.joiningDate);
      }
      data.status = OfferStatus.SENT;
    }

    return this.prisma.offer.update({
      where: { id },
      data,
    });
  }

  async addDocument(id: string, dto: OfferDocumentDto, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);
    const documents = this.toArray(offer.documentsReceived);

    documents.push({
      documentType: dto.documentType,
      url: dto.url,
      submittedAt: new Date().toISOString(),
    });

    return this.prisma.offer.update({
      where: { id },
      data: {
        documentsReceived: this.toJsonValue(documents),
      },
    });
  }

  async updateEsignStatus(
    id: string,
    dto: OfferEsignDto,
    actor?: AuthenticatedUser,
    headers?: Record<string, unknown>
  ) {
    const offer = await this.findOne(id, actor);

    // SECURITY (OWASP A04 / CWE-840): this route is documented as a provider
    // callback and, when the reported status is terminal, it forces SENT ->
    // ACCEPTED (marking the application HIRED and spawning background checks).
    // A free-text status from a human admin role must NEVER drive a real
    // candidate "acceptance". We therefore require the offer's configured
    // e-signature provider integration to carry a webhook secret and verify the
    // inbound signature against it (fail-closed) BEFORE deriving acceptance, and
    // we bind the callback to this offer's envelope. Mirrors the verified
    // provider-webhook pattern in BackgroundVerificationService.handleVendorWebhook.
    await this.assertVerifiedEsignCallback(offer, dto, headers);

    const updated = await this.prisma.offer.update({
      where: { id },
      data: {
        eSignatureStatus: dto.status,
        eSignatureEnvelopeId: dto.envelopeId,
      },
    });

    const normalizedStatus = dto.status.trim().toUpperCase();
    if (
      offer.status === OfferStatus.SENT &&
      ['SIGNED', 'COMPLETED', 'ACCEPTED'].includes(normalizedStatus)
    ) {
      return this.accept(id, actor);
    }

    return updated;
  }

  /**
   * Verify that an e-signature status update genuinely originates from the
   * offer's configured e-signature provider before it can transition the offer
   * to ACCEPTED. Fail-closed: if no e-signature provider integration with a
   * configured webhook secret exists for the offer's company, a status that
   * would trigger acceptance is rejected. `assertWebhookSecret` performs the
   * HMAC-over-body / shared-secret verification against the request headers.
   */
  private async assertVerifiedEsignCallback(
    offer: {
      eSignatureProvider?: string | null;
      eSignatureEnvelopeId?: string | null;
      application: { requisition: { companyId: string } };
    },
    dto: OfferEsignDto,
    headers?: Record<string, unknown>
  ) {
    const normalizedStatus = dto.status.trim().toUpperCase();
    const isTerminal = ['SIGNED', 'COMPLETED', 'ACCEPTED'].includes(normalizedStatus);

    const integration = await this.findEsignIntegration(
      offer.application.requisition.companyId,
      offer.eSignatureProvider
    );

    const webhookSecret = readIntegrationString(
      asIntegrationConfig(integration?.config).webhookSecret ||
        asIntegrationConfig(integration?.config).signingSecret
    );

    // A terminal status drives a state change with real-world consequences; it
    // must be attributable to the provider. Without a configured secret we
    // cannot verify the callback, so we refuse rather than trust a posted string.
    if (isTerminal && !webhookSecret) {
      throw new ForbiddenException(
        'E-signature acceptance requires a configured provider integration with a webhook secret'
      );
    }

    if (webhookSecret) {
      // Throws BadRequest on an invalid/missing signature or secret header.
      assertWebhookSecret(integration?.config, headers);
    }

    // Bind the callback to this offer's envelope so a valid signature for one
    // envelope cannot be replayed to accept a different offer.
    if (isTerminal && offer.eSignatureEnvelopeId) {
      const providedEnvelopeId = readIntegrationString(dto.envelopeId);
      if (!providedEnvelopeId || providedEnvelopeId !== offer.eSignatureEnvelopeId) {
        throw new ForbiddenException('E-signature envelope does not match this offer');
      }
    }
  }

  private async findEsignIntegration(companyId: string, provider?: string | null) {
    const providerName = readIntegrationString(provider);
    return this.prisma.integrationConfig.findFirst({
      where: {
        companyId,
        isActive: true,
        OR: [
          ...(providerName
            ? [{ name: { contains: providerName, mode: 'insensitive' as const } }]
            : []),
          { name: { contains: 'esign', mode: 'insensitive' as const } },
          { name: { contains: 'signature', mode: 'insensitive' as const } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async expire(id: string, reason?: string, actor?: AuthenticatedUser) {
    const offer = await this.findOne(id, actor);

    if (offer.status !== OfferStatus.SENT) {
      throw new BadRequestException('Only sent offers can be expired');
    }

    return this.prisma.offer.update({
      where: { id },
      data: {
        status: OfferStatus.EXPIRED,
        expiredAt: new Date(),
        rejectionReason: reason || undefined,
      },
    });
  }

  async processExpiredOffers(actor?: AuthenticatedUser) {
    const now = new Date();

    // SECURITY (OWASP A01 / CWE-639): Offer has no companyId column and is
    // relation-scoped via application.requisition.companyId, so a bare
    // updateMany is NOT constrained by tenant isolation. Scope the bulk
    // expiry to the actor's own company; a super-admin / unbound principal
    // (null scope) is allowed to process across tenants, preserving existing
    // cross-tenant behaviour for those callers only.
    const companyId = resolveTenantScopeCompanyId(actor);
    const where: Prisma.OfferWhereInput = {
      status: OfferStatus.SENT,
      validUntil: { lt: now },
    };
    if (companyId) {
      where.application = { requisition: { companyId } };
    }

    const expiringOffers = await this.prisma.offer.findMany({
      where,
      select: { id: true },
    });

    if (expiringOffers.length === 0) {
      return { expiredCount: 0 };
    }

    await this.prisma.offer.updateMany({
      where: {
        id: { in: expiringOffers.map(offer => offer.id) },
      },
      data: {
        status: OfferStatus.EXPIRED,
        expiredAt: now,
      },
    });

    return { expiredCount: expiringOffers.length };
  }

  private validateOfferBand(minSalary: unknown, maxSalary: unknown, offeredCtc: number) {
    const min = Number(minSalary || 0);
    const max = Number(maxSalary || 0);

    if (offeredCtc < min) {
      throw new BadRequestException(
        `Offer CTC ${offeredCtc} is below requisition minimum salary ${min}`
      );
    }
    if (max > 0 && offeredCtc > max) {
      throw new BadRequestException(
        `Offer CTC ${offeredCtc} exceeds requisition maximum salary ${max}`
      );
    }
  }

  private validateExpectedBudget(expectedCost: unknown, offeredCtc: number) {
    const expected = Number(expectedCost || 0);
    if (expected > 0 && offeredCtc > expected) {
      throw new BadRequestException(
        `Offer CTC ${offeredCtc} exceeds requisition expected cost ${expected}`
      );
    }
  }

  private createDefaultWorkflow(submittedAt?: string): OfferWorkflow {
    return {
      currentStep: submittedAt ? 'MANAGER' : null,
      submittedAt,
      steps: [
        { type: 'MANAGER', status: 'PENDING' },
        { type: 'HR', status: 'PENDING' },
        { type: 'FINANCE', status: 'PENDING' },
        { type: 'FINAL', status: 'PENDING' },
      ],
    };
  }

  private parseWorkflow(rawWorkflow: unknown): OfferWorkflow {
    const fallback = this.createDefaultWorkflow(new Date().toISOString());

    if (!rawWorkflow || typeof rawWorkflow !== 'object' || Array.isArray(rawWorkflow)) {
      return fallback;
    }

    const workflow = rawWorkflow as Partial<OfferWorkflow>;
    if (!Array.isArray(workflow.steps) || workflow.steps.length === 0) {
      return fallback;
    }

    const steps = workflow.steps
      .map(rawStep => {
        if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
          return null;
        }
        const step = rawStep as Partial<OfferWorkflowStep>;
        const allowedTypes: OfferWorkflowStepType[] = ['MANAGER', 'HR', 'FINANCE', 'FINAL'];
        const allowedStatuses: Array<'PENDING' | 'APPROVED' | 'REJECTED'> = [
          'PENDING',
          'APPROVED',
          'REJECTED',
        ];

        if (!step.type || !allowedTypes.includes(step.type)) {
          return null;
        }
        if (!step.status || !allowedStatuses.includes(step.status)) {
          return null;
        }

        return {
          type: step.type,
          status: step.status,
          approvedById: typeof step.approvedById === 'string' ? step.approvedById : undefined,
          approvedAt: typeof step.approvedAt === 'string' ? step.approvedAt : undefined,
          remarks: typeof step.remarks === 'string' ? step.remarks : undefined,
        } as OfferWorkflowStep;
      })
      .filter((step): step is OfferWorkflowStep => Boolean(step));

    if (steps.length === 0) {
      return fallback;
    }

    return {
      currentStep:
        workflow.currentStep && ['MANAGER', 'HR', 'FINANCE', 'FINAL'].includes(workflow.currentStep)
          ? workflow.currentStep
          : steps.find(step => step.status === 'PENDING')?.type || null,
      submittedAt: workflow.submittedAt,
      rejectionReason: workflow.rejectionReason,
      steps,
    };
  }

  private toObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return { ...(value as Record<string, unknown>) };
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

  private async sendOfferNotification(
    email: string | null,
    subject: string,
    message: string,
    options?: {
      template?: string;
      variables?: Record<string, unknown>;
      pdf?: Buffer;
      companyId?: string;
      offerId?: string;
    }
  ) {
    if (!email) {
      return { sent: false, failed: false };
    }

    const result = await this.notificationsService.sendSystemNotification({
      subject,
      message,
      emailRecipients: [email],
      companyId: options?.companyId,
      ...(options?.template
        ? { emailTemplate: options.template, templateVariables: options.variables || {} }
        : {}),
      ...(options?.pdf
        ? {
            attachments: [
              {
                filename: 'offer-letter.pdf',
                content: options.pdf,
                contentType: 'application/pdf',
              },
            ],
          }
        : {}),
      ...(options?.offerId
        ? {
            trace: {
              event: options.template || 'offer-notification',
              entityType: 'offer',
              entityId: options.offerId,
              companyId: options.companyId,
            },
          }
        : {}),
    });
    const sent = Number(result?.emailSent || 0) > 0;
    const failed = Array.isArray(result?.errors)
      ? result.errors.some(entry => String(entry).startsWith('EMAIL'))
      : !sent;
    return { sent, failed };
  }

  async rebuildOfferLetterAttachment(offerId: string) {
    const offer = await this.prisma.offer.findUnique({
      where: { id: offerId },
      include: {
        application: {
          include: {
            candidate: { select: { firstName: true, lastName: true } },
            requisition: { select: { title: true } },
          },
        },
      },
    });
    if (!offer?.application?.candidate || !offer.application.requisition || !offer.joiningDate) {
      return null;
    }
    const candidateName =
      `${offer.application.candidate.firstName} ${offer.application.candidate.lastName}`.trim();
    const content = await this.buildOfferLetterPdf({
      candidateName,
      jobTitle: offer.application.requisition.title,
      joiningDate: offer.joiningDate.toISOString().slice(0, 10),
      designation: offer.designation,
    });
    return {
      filename: 'offer-letter.pdf',
      content,
      contentType: 'application/pdf',
    };
  }

  private buildOfferLetterPdf(input: {
    candidateName: string;
    jobTitle: string;
    joiningDate: string;
    designation: string;
  }): Promise<Buffer> {
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });
    doc.fontSize(18).text('Offer letter');
    doc.moveDown();
    doc.fontSize(12).text(`Candidate: ${input.candidateName}`);
    doc.text(`Position: ${input.jobTitle}`);
    doc.text(`Designation: ${input.designation}`);
    doc.text(`Joining date: ${input.joiningDate}`);
    doc.end();
    return done;
  }

  private async generateOfferLetterUrl(
    offer: {
      id: string;
      designation: string;
      joiningDate: Date;
      ctc: unknown;
      basicSalary: unknown;
      variables: unknown;
      bonus: unknown;
      application: {
        requisition: { companyId: string; title: string; requisitionCode: string };
        candidate: { firstName: string; lastName: string; email: string | null };
      };
      templateVariables: unknown;
    },
    revisionCount: number
  ) {
    const integration = await this.prisma.integrationConfig.findFirst({
      where: {
        companyId: offer.application.requisition.companyId,
        isActive: true,
        syncEnabled: true,
        OR: [
          { name: { contains: 'offer', mode: 'insensitive' } },
          { name: { contains: 'letter', mode: 'insensitive' } },
          { provider: 'CUSTOM' },
        ],
      },
      orderBy: { updatedAt: 'desc' },
    });

    const endpoint = this.resolveEndpoint(integration?.config);
    if (endpoint) {
      try {
        const safeEndpoint = await assertSafeOutboundUrl(endpoint);
        const response = await fetch(safeEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...this.resolveHeaders(integration?.config),
          },
          body: JSON.stringify({
            offerId: offer.id,
            revision: revisionCount,
            requisition: offer.application.requisition,
            candidate: offer.application.candidate,
            templateVariables: offer.templateVariables,
            payload: {
              designation: offer.designation,
              joiningDate: offer.joiningDate.toISOString().split('T')[0],
              ctc: Number(offer.ctc || 0),
              basicSalary: Number(offer.basicSalary || 0),
              variables: Number(offer.variables || 0),
              bonus: Number(offer.bonus || 0),
            },
          }),
        });

        const raw = await response.text();
        if (response.ok) {
          let parsed: unknown = raw;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = raw;
          }

          const payload =
            parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : {};
          const generatedUrl = [
            payload.letterUrl,
            payload.documentUrl,
            payload.url,
            payload.downloadUrl,
          ].find(value => typeof value === 'string' && value.trim()) as string | undefined;

          if (generatedUrl) {
            return generatedUrl.trim();
          }
        }
      } catch {
        // Fallback URL is returned below when integration call fails.
      }
    }

    const webBaseUrl = String(process.env.WEB_URL || process.env.APP_BASE_URL || '')
      .trim()
      .replace(/\/$/, '');
    if (!webBaseUrl) {
      throw new BadRequestException(
        'WEB_URL or APP_BASE_URL must be configured for offer letter links'
      );
    }
    return `${webBaseUrl}/offers/${offer.id}/letter?version=${revisionCount}`;
  }

  private resolveEndpoint(config: unknown) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return null;
    }

    const cfg = config as Record<string, unknown>;
    const keys = [
      'letterEndpoint',
      'documentEndpoint',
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

  private resolveHeaders(config: unknown): Record<string, string> {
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

  private asUuid(value?: string | null): string | undefined {
    const trimmed = String(value || '').trim();
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      trimmed
    )
      ? trimmed
      : undefined;
  }

  private async resolveSalaryStructureId(
    companyId: string,
    requestedId?: string | null
  ): Promise<string | null> {
    if (requestedId) {
      const structure = await this.prisma.salaryStructure.findFirst({
        where: { id: requestedId, companyId, isActive: true },
        select: { id: true },
      });
      if (!structure) {
        throw new BadRequestException('Salary structure is not available for this company');
      }
      return structure.id;
    }

    const fallback = await this.prisma.salaryStructure.findFirst({
      where: { companyId, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      select: { id: true },
    });
    return fallback?.id ?? null;
  }

  private async convertAcceptedOfferToEmployee(offerId: string, actor?: AuthenticatedUser) {
    const offer = await this.findOne(offerId, actor);
    if (offer.hiredEmployeeId) {
      await this.ensureOnboardingStarted(offer.hiredEmployeeId, offer.joiningDate, actor);
      return;
    }

    const companyId = offer.application.requisition.companyId;
    const candidate = offer.application.candidate;
    const email = String(candidate.email || '')
      .trim()
      .toLowerCase();

    const existingEmployee = email
      ? await this.prisma.employee.findFirst({
          where: {
            companyId,
            OR: [{ workEmail: email }, { personalEmail: email }],
          },
          select: { id: true },
        })
      : null;

    const designation = await this.prisma.designation.findFirst({
      where: {
        companyId,
        isActive: true,
        deletedAt: null,
        name: { equals: offer.designation, mode: 'insensitive' },
      },
      select: { id: true },
    });

    let employee = existingEmployee;
    if (!employee) {
      const gender =
        candidate.gender && Object.values(Gender).includes(candidate.gender as Gender)
          ? (candidate.gender as Gender)
          : undefined;
      try {
        employee = await this.employeesService.create({
          companyId,
          firstName: candidate.firstName,
          lastName: candidate.lastName || candidate.firstName,
          personalEmail: email || undefined,
          workEmail: email || undefined,
          mobilePersonal: candidate.phone || undefined,
          gender,
          departmentId: offer.departmentId,
          locationId: offer.locationId,
          designationId: designation?.id,
          reportingManagerId: this.asUuid(offer.application.requisition.requesterId),
          dateOfJoining: new Date(offer.joiningDate).toISOString().split('T')[0],
          employmentStatus: EmploymentStatus.PROBATION,
          createUserAccount: false,
        });
      } catch (error) {
        if (!(error instanceof ConflictException) || !email) {
          throw error;
        }
        employee = await this.prisma.employee.findFirst({
          where: {
            companyId,
            OR: [{ workEmail: email }, { personalEmail: email }],
          },
          select: { id: true },
        });
        if (!employee) {
          throw error;
        }
      }
    }

    await this.prisma.offer.update({
      where: { id: offer.id },
      data: { hiredEmployeeId: employee.id },
    });

    const structureId = await this.resolveSalaryStructureId(companyId, offer.salaryStructureId);
    if (structureId) {
      try {
        const monthlyGross = Number(offer.ctc || 0) / 12;
        const breakdown = await this.salaryStructuresService.calculateSalaryBreakdown(
          monthlyGross,
          structureId
        );
        await this.salaryStructuresService.assignSalary(
          {
            employeeId: employee.id,
            structureId,
            annualCTC: Number(offer.ctc || 0),
            monthlyGross,
            revisionReason: `Offer ${offer.id} accepted`,
            effectiveFrom: new Date(offer.joiningDate).toISOString().split('T')[0],
            components: breakdown.map(item => ({
              componentId: item.componentId,
              monthlyAmount: item.monthly,
              annualAmount: item.annual,
            })),
          },
          companyId
        );
      } catch (error) {
        this.logger.warn(
          `Salary assignment failed for offer ${offer.id}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    await this.ensureOnboardingStarted(employee.id, new Date(offer.joiningDate), actor);
  }

  private async ensureOnboardingStarted(
    employeeId: string,
    joiningDate: Date,
    actor?: AuthenticatedUser
  ) {
    try {
      await this.onboardingService.startOnboarding(
        {
          employeeId,
          startDate: joiningDate.toISOString().split('T')[0],
        },
        {
          companyId: resolveTenantScopeCompanyId(actor) || undefined,
          employeeId: actor?.employee?.id,
          roleCode: actor?.role?.code || actor?.role?.name,
          isSuperAdmin: actor?.isSuperAdmin === true,
        }
      );
    } catch (error) {
      if (error instanceof BadRequestException) {
        return;
      }
      this.logger.warn(
        `Onboarding start failed for employee ${employeeId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
}
