import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RequisitionStatus } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { ManpowerPlanningService } from '../manpower-planning/manpower-planning.service';
import { CreateJobRequisitionDto, FilterJobRequisitionsDto, UpdateJobRequisitionDto } from './dto';

type RequisitionWorkflowStepType = 'MANAGER' | 'HR' | 'FINANCE' | 'FINAL';

const REQUISITION_STEP_ALLOWED_ROLES: Record<RequisitionWorkflowStepType, string[]> = {
  MANAGER: ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'],
  HR: ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'],
  FINANCE: ['FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN'],
  FINAL: ['HR_ADMIN', 'SUPER_ADMIN'],
};

type RequisitionWorkflowStep = {
  type: RequisitionWorkflowStepType;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  approvedById?: string;
  approvedAt?: string;
  remarks?: string;
};

type RequisitionWorkflow = {
  currentStep: RequisitionWorkflowStepType | null;
  submittedAt?: string;
  rejectionReason?: string;
  sendBackReason?: string;
  steps: RequisitionWorkflowStep[];
};

@Injectable()
export class JobRequisitionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly manpowerPlanningService: ManpowerPlanningService,
    private readonly adminConfigService: AdminConfigService
  ) {}

  private async generateRequisitionCode(companyId: string, attempt: number): Promise<string> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { code: true },
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const configuredPattern = await this.resolveRequisitionPattern(companyId);
    const patternTemplate = configuredPattern || 'REQ-{YYYY}-{SEQ4}';
    const seqTokenRegex = /\{SEQ(\d+)?\}/;
    const patternWithSeq = seqTokenRegex.test(patternTemplate)
      ? patternTemplate
      : `${patternTemplate}-{SEQ4}`;
    const seqTokenMatch = patternWithSeq.match(seqTokenRegex);
    const seqToken = seqTokenMatch?.[0] || '{SEQ4}';
    const seqLength = Math.max(1, Number(seqTokenMatch?.[1] || 4));

    const year = new Date().getFullYear();
    const companyCode = this.sanitizeCodeSegment(company.code);
    const patternWithMarker = patternWithSeq.replace(seqToken, '__SEQ__');
    const resolvedPattern = patternWithMarker
      .replace(/\{COMPANY\}/g, companyCode)
      .replace(/\{YYYY\}/g, String(year))
      .replace(/\{YY\}/g, String(year).slice(-2))
      .replace(/\{MM\}/g, `${new Date().getMonth() + 1}`.padStart(2, '0'));

    const markerIndex = resolvedPattern.indexOf('__SEQ__');
    const prefix = markerIndex >= 0 ? resolvedPattern.slice(0, markerIndex) : `REQ-${year}-`;
    const suffix = markerIndex >= 0 ? resolvedPattern.slice(markerIndex + '__SEQ__'.length) : '';

    const existingCodes = await this.prisma.jobRequisition.findMany({
      where: {
        companyId,
        requisitionCode: {
          startsWith: prefix,
          ...(suffix ? { endsWith: suffix } : {}),
        },
      },
      select: { requisitionCode: true },
    });

    const codeRegex = new RegExp(
      `^${this.escapeRegExp(prefix)}(\\d{${Math.max(1, seqLength)},})${this.escapeRegExp(suffix)}$`
    );
    let maxSequence = 0;
    for (const item of existingCodes) {
      const match = item.requisitionCode.match(codeRegex);
      if (!match) continue;
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxSequence) {
        maxSequence = parsed;
      }
    }

    const nextSequence = maxSequence + 1 + attempt;
    return `${prefix}${String(nextSequence).padStart(seqLength, '0')}${suffix}`;
  }

  async create(requesterId: string, dto: CreateJobRequisitionDto) {
    let requisitionCode = '';
    let attempts = 0;
    let created = null as Awaited<ReturnType<typeof this.prisma.jobRequisition.create>> | null;

    const validation = await this.manpowerPlanningService.validateRequisitionAgainstPlan({
      companyId: dto.companyId,
      departmentId: dto.departmentId,
      positions: dto.positions || 1,
      maxSalary: dto.maxSalary,
      targetJoinDate: dto.targetJoinDate,
    });

    while (!created && attempts < 5) {
      requisitionCode = await this.generateRequisitionCode(dto.companyId, attempts);
      try {
        created = await this.prisma.jobRequisition.create({
          data: {
            requisitionCode,
            title: dto.title,
            description: dto.description,
            hiringReason: dto.hiringReason,
            recruiterId: dto.recruiterId,
            replacementEmployeeId: dto.replacementEmployeeId,
            companyId: dto.companyId,
            departmentId: dto.departmentId,
            locationId: dto.locationId,
            requiredSkills: dto.requiredSkills || [],
            minExperience: dto.minExperience || 0,
            maxExperience: dto.maxExperience,
            qualifications: dto.qualifications || [],
            minSalary: dto.minSalary,
            maxSalary: dto.maxSalary,
            positions: dto.positions || 1,
            expectedCost: dto.expectedCost,
            requisitionType: dto.requisitionType,
            priority: dto.priority,
            targetJoinDate: dto.targetJoinDate ? new Date(dto.targetJoinDate) : null,
            internalPostingEnabled: dto.internalPostingEnabled ?? true,
            status: RequisitionStatus.DRAFT,
            requesterId,
            budgetValidationStatus: validation.isValid ? 'VALID' : 'INVALID',
            budgetValidationMessage: validation.message,
            manpowerPlanId: validation.planId || undefined,
          },
          include: {
            company: true,
            department: true,
            location: true,
            requester: { select: { id: true, firstName: true, lastName: true } },
          },
        });
      } catch (error) {
        attempts += 1;
        const isConflict =
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: string }).code === 'P2002';
        if (!isConflict || attempts >= 5) {
          throw error;
        }
      }
    }

    if (!created) {
      throw new BadRequestException('Unable to generate unique requisition code');
    }

    return created;
  }

  private async resolveRequisitionPattern(companyId: string) {
    try {
      const numberingSchemes = await this.adminConfigService.getNumberingSchemes(companyId);
      const configured = numberingSchemes.requisitionNumbering?.pattern;
      if (typeof configured === 'string' && configured.trim()) {
        return configured.trim().toUpperCase();
      }
    } catch {
      // Fallback to default pattern.
    }
    return undefined;
  }

  private sanitizeCodeSegment(value?: string | null): string {
    const sanitized = (value || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return sanitized || 'REQ';
  }

  private escapeRegExp(input: string): string {
    return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  async findAll(filters: FilterJobRequisitionsDto) {
    const { companyId, departmentId, status, priority, requesterId, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = {};
    if (companyId) where.companyId = companyId;
    if (departmentId) where.departmentId = departmentId;
    if (status) where.status = status;
    if (priority) where.priority = priority;
    if (requesterId) where.requesterId = requesterId;

    const [data, total] = await Promise.all([
      this.prisma.jobRequisition.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          company: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
          requester: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { applications: true } },
        },
      }),
      this.prisma.jobRequisition.count({ where }),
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
    const requisition = await this.prisma.jobRequisition.findUnique({
      where: { id },
      include: {
        company: true,
        department: true,
        location: true,
        requester: { select: { id: true, firstName: true, lastName: true, workEmail: true } },
        approver: { select: { id: true, firstName: true, lastName: true, workEmail: true } },
        applications: {
          include: {
            candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
          },
        },
      },
    });

    if (!requisition) {
      throw new NotFoundException('Job requisition not found');
    }

    return requisition;
  }

  async update(id: string, dto: UpdateJobRequisitionDto) {
    const requisition = await this.findOne(id);

    if (requisition.status !== RequisitionStatus.DRAFT) {
      throw new BadRequestException('Can only update draft requisitions');
    }

    return this.prisma.jobRequisition.update({
      where: { id },
      data: {
        ...dto,
        targetJoinDate: dto.targetJoinDate ? new Date(dto.targetJoinDate) : undefined,
      },
      include: {
        company: true,
        department: true,
        location: true,
      },
    });
  }

  async submitForApproval(id: string) {
    const requisition = await this.findOne(id);

    if (requisition.status !== RequisitionStatus.DRAFT) {
      throw new BadRequestException('Requisition is not in draft status');
    }

    const validation = await this.manpowerPlanningService.validateRequisitionAgainstPlan({
      companyId: requisition.companyId,
      departmentId: requisition.departmentId,
      positions: requisition.positions,
      maxSalary: Number(requisition.maxSalary),
      targetJoinDate: requisition.targetJoinDate
        ? requisition.targetJoinDate.toISOString()
        : undefined,
    });

    if (!validation.isValid) {
      throw new BadRequestException(`Manpower/budget validation failed: ${validation.message}`);
    }

    const workflow: RequisitionWorkflow = {
      currentStep: 'MANAGER',
      submittedAt: new Date().toISOString(),
      steps: [
        { type: 'MANAGER', status: 'PENDING' },
        { type: 'HR', status: 'PENDING' },
        { type: 'FINANCE', status: 'PENDING' },
        { type: 'FINAL', status: 'PENDING' },
      ],
    };

    return this.prisma.jobRequisition.update({
      where: { id },
      data: {
        status: RequisitionStatus.PENDING_APPROVAL,
        workflow,
        budgetValidationStatus: 'VALID',
        budgetValidationMessage: validation.message,
        manpowerPlanId: validation.planId || requisition.manpowerPlanId || undefined,
      },
    });
  }

  async approve(
    id: string,
    approverId: string,
    stepType?: RequisitionWorkflowStepType,
    remarks?: string,
    actor?: AuthenticatedUser
  ) {
    const requisition = await this.findOne(id);

    if (requisition.status !== RequisitionStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Requisition is not pending approval');
    }

    const workflow = this.parseWorkflow(requisition.workflow);
    const targetStep = stepType || workflow.currentStep;
    const stepIndex = workflow.steps.findIndex(
      step => step.type === targetStep && step.status === 'PENDING'
    );

    if (stepIndex === -1) {
      throw new BadRequestException('Requested approval step is not pending');
    }

    // Separation of duties: bind each approval step to the allowed roles and
    // forbid the requester from approving their own requisition.
    this.assertActorCanApproveStep(
      workflow.steps[stepIndex].type,
      requisition.requesterId,
      approverId,
      actor
    );

    workflow.steps[stepIndex] = {
      ...workflow.steps[stepIndex],
      status: 'APPROVED',
      approvedById: approverId,
      approvedAt: new Date().toISOString(),
      remarks,
    };

    const nextPending = workflow.steps.find(step => step.status === 'PENDING');
    workflow.currentStep = nextPending ? nextPending.type : null;

    return this.prisma.jobRequisition.update({
      where: { id },
      data: {
        status: nextPending ? RequisitionStatus.PENDING_APPROVAL : RequisitionStatus.APPROVED,
        approverId: nextPending ? requisition.approverId : approverId,
        approvedAt: nextPending ? requisition.approvedAt : new Date(),
        workflow,
      },
    });
  }

  async open(id: string) {
    const requisition = await this.findOne(id);

    if (requisition.status !== RequisitionStatus.APPROVED) {
      throw new BadRequestException('Requisition must be approved before opening');
    }

    return this.prisma.jobRequisition.update({
      where: { id },
      data: { status: RequisitionStatus.OPEN },
    });
  }

  async reject(
    id: string,
    reason: string,
    stepType?: RequisitionWorkflowStepType,
    rejectedById?: string,
    actor?: AuthenticatedUser
  ) {
    const requisition = await this.findOne(id);

    if (requisition.status !== RequisitionStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Requisition is not pending approval');
    }

    const workflow = this.parseWorkflow(requisition.workflow);

    const stepIndex = workflow.steps.findIndex(
      step => step.type === (stepType || workflow.currentStep) && step.status === 'PENDING'
    );

    if (stepIndex === -1) {
      throw new BadRequestException('Requested rejection step is not pending');
    }

    // Separation of duties: rejection must be subject to the same per-step role
    // enforcement as approval, and the requester may not reject their own
    // pending requisition. Without this a MANAGER could unilaterally cancel a
    // requisition sitting at the HR/FINANCE/FINAL step.
    this.assertActorCanApproveStep(
      workflow.steps[stepIndex].type,
      requisition.requesterId,
      rejectedById || '',
      actor
    );

    workflow.steps[stepIndex] = {
      ...workflow.steps[stepIndex],
      status: 'REJECTED',
      approvedById: rejectedById || workflow.steps[stepIndex].approvedById,
      approvedAt: new Date().toISOString(),
      remarks: reason,
    };
    workflow.currentStep = null;
    workflow.rejectionReason = reason;

    return this.prisma.jobRequisition.update({
      where: { id },
      data: {
        status: RequisitionStatus.CANCELLED,
        workflow,
      },
    });
  }

  async sendBack(
    id: string,
    reason: string,
    employeeId: string,
    actor?: AuthenticatedUser
  ) {
    const requisition = await this.findOne(id);
    if (requisition.status !== RequisitionStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Requisition is not pending approval');
    }
    const workflow = this.parseWorkflow(requisition.workflow);
    const stepIndex = workflow.steps.findIndex(
      step => step.type === workflow.currentStep && step.status === 'PENDING'
    );
    if (stepIndex === -1) {
      throw new BadRequestException('Requested approval step is not pending');
    }
    this.assertActorCanApproveStep(
      workflow.steps[stepIndex].type,
      requisition.requesterId,
      employeeId,
      actor
    );
    workflow.steps[stepIndex] = {
      ...workflow.steps[stepIndex],
      remarks: reason,
    };
    workflow.currentStep = null;
    workflow.sendBackReason = reason;
    return this.prisma.jobRequisition.update({
      where: { id },
      data: {
        status: RequisitionStatus.DRAFT,
        workflow,
      },
    });
  }

  async resume(id: string) {
    const requisition = await this.findOne(id);
    if (requisition.status !== RequisitionStatus.ON_HOLD) {
      throw new BadRequestException('Requisition is not on hold');
    }
    return this.prisma.jobRequisition.update({
      where: { id },
      data: { status: RequisitionStatus.OPEN },
    });
  }

  async close(id: string) {
    await this.findOne(id);

    return this.prisma.jobRequisition.update({
      where: { id },
      data: {
        status: RequisitionStatus.CLOSED,
        closedAt: new Date(),
      },
    });
  }

  async hold(id: string) {
    await this.findOne(id);

    return this.prisma.jobRequisition.update({
      where: { id },
      data: { status: RequisitionStatus.ON_HOLD },
    });
  }

  private assertActorCanApproveStep(
    stepType: RequisitionWorkflowStepType,
    requesterId: string | null | undefined,
    approverEmployeeId: string,
    actor?: AuthenticatedUser
  ) {
    // Requester may never approve their own requisition (segregation of duties).
    if (requesterId && approverEmployeeId && requesterId === approverEmployeeId) {
      throw new ForbiddenException('You cannot approve a requisition you raised');
    }

    if (!actor) {
      return;
    }

    const roleCode = String(actor.role?.code || actor.role?.name || '')
      .trim()
      .toUpperCase();
    const allowedRoles = REQUISITION_STEP_ALLOWED_ROLES[stepType] || [];
    if (allowedRoles.length > 0 && !allowedRoles.includes(roleCode)) {
      throw new ForbiddenException(
        `Your role is not permitted to approve the ${stepType} approval step`
      );
    }
  }

  private parseWorkflow(payload: unknown): RequisitionWorkflow {
    const defaultWorkflow: RequisitionWorkflow = {
      currentStep: 'MANAGER',
      steps: [
        { type: 'MANAGER', status: 'PENDING' },
        { type: 'HR', status: 'PENDING' },
        { type: 'FINANCE', status: 'PENDING' },
        { type: 'FINAL', status: 'PENDING' },
      ],
    };

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return defaultWorkflow;
    }

    const raw = payload as Partial<RequisitionWorkflow>;
    if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
      return defaultWorkflow;
    }

    const normalizedSteps = raw.steps
      .map(rawStep => {
        if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
          return null;
        }

        const step = rawStep as Partial<RequisitionWorkflowStep>;
        const allowedTypes: RequisitionWorkflowStepType[] = ['MANAGER', 'HR', 'FINANCE', 'FINAL'];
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
        } as RequisitionWorkflowStep;
      })
      .filter((step): step is RequisitionWorkflowStep => Boolean(step));

    if (normalizedSteps.length === 0) {
      return defaultWorkflow;
    }

    return {
      currentStep:
        raw.currentStep && ['MANAGER', 'HR', 'FINANCE', 'FINAL'].includes(raw.currentStep)
          ? raw.currentStep
          : normalizedSteps.find(step => step.status === 'PENDING')?.type || null,
      submittedAt: raw.submittedAt,
      rejectionReason: raw.rejectionReason,
      steps: normalizedSteps,
    };
  }
}
