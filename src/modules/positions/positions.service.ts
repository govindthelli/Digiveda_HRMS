import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PositionApprovalStepStatus,
  PositionWorkflowStatus,
  Prisma,
  Priority,
  RequisitionType,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { PaginatedResponseDto } from '../../common/dto';
import { safeSortBy } from '../../common/utils/safe-sort.util';
import { AdminConfigService } from '../admin-config/admin-config.service';

const POSITION_SORT_FIELDS = ['title', 'code', 'status', 'createdAt', 'updatedAt'] as const;
import {
  AssignPositionDto,
  ClonePositionDto,
  CreatePositionDto,
  CreatePositionRequisitionDto,
  PositionFilterDto,
  PositionApprovalStepInputDto,
  ReviewPositionApprovalStepDto,
  UpdatePositionDto,
  UpdatePositionWorkflowDto,
} from './dto';

@Injectable()
export class PositionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminConfigService: AdminConfigService
  ) {}

  private toJsonValue(value: unknown): Prisma.InputJsonValue {
    return value as Prisma.InputJsonValue;
  }

  private normalizeCode(code: string): string {
    return code.trim().toUpperCase();
  }

  private mapDate(value?: string): Date | undefined {
    return value ? new Date(value) : undefined;
  }

  private validateDateRange(effectiveFrom?: string, effectiveTo?: string) {
    if (!effectiveFrom || !effectiveTo) return;
    const from = new Date(effectiveFrom);
    const to = new Date(effectiveTo);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('Invalid effective date range');
    }
    if (from > to) {
      throw new BadRequestException('effectiveFrom must be before or equal to effectiveTo');
    }
  }

  private async validateEmployee(companyId: string, employeeId?: string) {
    if (!employeeId) return;
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId, isActive: true },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found in company');
    }
  }

  private normalizeRoleCode(roleCode?: string) {
    const normalized = roleCode?.trim().toUpperCase();
    return normalized || undefined;
  }

  private async validateApprovalSteps(companyId: string, steps: PositionApprovalStepInputDto[]) {
    if (steps.length === 0) {
      throw new BadRequestException('At least one approval step is required');
    }

    const stepOrders = steps.map(step => step.stepOrder);
    if (new Set(stepOrders).size !== stepOrders.length) {
      throw new BadRequestException('Approval step order must be unique');
    }

    for (const step of steps) {
      const roleCode = this.normalizeRoleCode(step.approverRoleCode);
      if (!step.approverEmployeeId && !roleCode) {
        throw new BadRequestException(
          'Each approval step requires approverEmployeeId or approverRoleCode'
        );
      }
      if (step.approverEmployeeId) {
        await this.validateEmployee(companyId, step.approverEmployeeId);
      }
      if (roleCode) {
        const role = await this.prisma.role.findFirst({
          where: { code: roleCode, OR: [{ companyId }, { companyId: null }], isActive: true },
          select: { id: true },
        });
        if (!role) {
          throw new NotFoundException(`Approver role ${roleCode} not found`);
        }
      }
    }
  }

  private async replaceApprovalSteps(
    tx: Prisma.TransactionClient,
    positionId: string,
    companyId: string,
    steps: PositionApprovalStepInputDto[]
  ) {
    await tx.positionApprovalStep.deleteMany({ where: { positionId } });
    await tx.positionApprovalStep.createMany({
      data: steps
        .slice()
        .sort((a, b) => a.stepOrder - b.stepOrder)
        .map(step => ({
          companyId,
          positionId,
          stepOrder: step.stepOrder,
          approverEmployeeId: step.approverEmployeeId,
          approverRoleCode: this.normalizeRoleCode(step.approverRoleCode),
          status: PositionApprovalStepStatus.PENDING,
        })),
    });
  }

  private async getApprovalStepRows(positionId: string) {
    return this.prisma.positionApprovalStep.findMany({
      where: { positionId },
      orderBy: { stepOrder: 'asc' },
      include: {
        approverEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        actedByEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });
  }

  private async validateDepartment(companyId: string, departmentId?: string) {
    if (!departmentId) return;
    const department = await this.prisma.department.findFirst({
      where: { id: departmentId, companyId, isActive: true },
      select: { id: true },
    });
    if (!department) {
      throw new NotFoundException('Department not found in company');
    }
  }

  private async validateLocation(companyId: string, locationId?: string) {
    if (!locationId) return;
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, companyId, isActive: true },
      select: { id: true },
    });
    if (!location) {
      throw new NotFoundException('Location not found in company');
    }
  }

  private async validateGrade(companyId: string, gradeId?: string) {
    if (!gradeId) return;
    const grade = await this.prisma.grade.findFirst({
      where: { id: gradeId, companyId, isActive: true },
      select: { id: true },
    });
    if (!grade) {
      throw new NotFoundException('Grade not found in company');
    }
  }

  private async validateDesignation(companyId: string, designationId?: string) {
    if (!designationId) return;
    const designation = await this.prisma.designation.findFirst({
      where: { id: designationId, companyId, isActive: true },
      select: { id: true },
    });
    if (!designation) {
      throw new NotFoundException('Designation not found in company');
    }
  }

  private async validateReportsToPosition(companyId: string, reportsToPositionId?: string) {
    if (!reportsToPositionId) return;
    const managerPosition = await this.prisma.position.findFirst({
      where: { id: reportsToPositionId, companyId, isActive: true },
      select: { id: true },
    });
    if (!managerPosition) {
      throw new NotFoundException('Reports-to position not found in company');
    }
  }

  private async validateReferences(
    companyId: string,
    data: {
      departmentId?: string;
      locationId?: string;
      gradeId?: string;
      designationId?: string;
      currentEmployeeId?: string;
      reportsToPositionId?: string;
    }
  ) {
    await Promise.all([
      this.validateDepartment(companyId, data.departmentId),
      this.validateLocation(companyId, data.locationId),
      this.validateGrade(companyId, data.gradeId),
      this.validateDesignation(companyId, data.designationId),
      this.validateEmployee(companyId, data.currentEmployeeId),
      this.validateReportsToPosition(companyId, data.reportsToPositionId),
    ]);
  }

  private async assertUniqueCode(companyId: string, code: string, ignoreId?: string) {
    const existing = await this.prisma.position.findFirst({
      where: {
        companyId,
        code,
        ...(ignoreId ? { NOT: { id: ignoreId } } : {}),
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('Position code already exists in company');
    }
  }

  private async createHistory(
    positionId: string,
    companyId: string,
    payload: {
      actorEmployeeId?: string;
      action: string;
      fromState?: Record<string, unknown> | null;
      toState?: Record<string, unknown> | null;
      notes?: string;
    }
  ) {
    await this.prisma.positionHistory.create({
      data: {
        companyId,
        positionId,
        actorEmployeeId: payload.actorEmployeeId,
        action: payload.action,
        fromState:
          payload.fromState === undefined ? undefined : this.toJsonValue(payload.fromState),
        toState: payload.toState === undefined ? undefined : this.toJsonValue(payload.toState),
        notes: payload.notes,
      },
    });
  }

  private async enrichPositions<
    T extends {
      id: string;
      companyId: string;
      departmentId: string | null;
      locationId: string | null;
      gradeId: string | null;
      designationId: string | null;
      currentEmployeeId: string | null;
      reportsToPositionId: string | null;
      headcount: number;
      filledCount: number;
    },
  >(positions: T[]) {
    if (positions.length === 0) return [];

    const departmentIds = [
      ...new Set(positions.map(p => p.departmentId).filter(Boolean) as string[]),
    ];
    const locationIds = [...new Set(positions.map(p => p.locationId).filter(Boolean) as string[])];
    const gradeIds = [...new Set(positions.map(p => p.gradeId).filter(Boolean) as string[])];
    const designationIds = [
      ...new Set(positions.map(p => p.designationId).filter(Boolean) as string[]),
    ];
    const employeeIds = [
      ...new Set(positions.map(p => p.currentEmployeeId).filter(Boolean) as string[]),
    ];
    const managerPositionIds = [
      ...new Set(positions.map(p => p.reportsToPositionId).filter(Boolean) as string[]),
    ];

    const [departments, locations, grades, designations, employees, managerPositions] =
      await Promise.all([
        departmentIds.length > 0
          ? this.prisma.department.findMany({
              where: { id: { in: departmentIds } },
              select: { id: true, name: true, code: true },
            })
          : [],
        locationIds.length > 0
          ? this.prisma.location.findMany({
              where: { id: { in: locationIds } },
              select: { id: true, name: true, code: true },
            })
          : [],
        gradeIds.length > 0
          ? this.prisma.grade.findMany({
              where: { id: { in: gradeIds } },
              select: { id: true, name: true, code: true, level: true },
            })
          : [],
        designationIds.length > 0
          ? this.prisma.designation.findMany({
              where: { id: { in: designationIds } },
              select: { id: true, name: true, code: true },
            })
          : [],
        employeeIds.length > 0
          ? this.prisma.employee.findMany({
              where: { id: { in: employeeIds } },
              select: { id: true, employeeCode: true, firstName: true, lastName: true },
            })
          : [],
        managerPositionIds.length > 0
          ? this.prisma.position.findMany({
              where: { id: { in: managerPositionIds } },
              select: { id: true, code: true, title: true },
            })
          : [],
      ]);

    const departmentMap = new Map(departments.map(item => [item.id, item]));
    const locationMap = new Map(locations.map(item => [item.id, item]));
    const gradeMap = new Map(grades.map(item => [item.id, item]));
    const designationMap = new Map(designations.map(item => [item.id, item]));
    const employeeMap = new Map(employees.map(item => [item.id, item]));
    const managerPositionMap = new Map(managerPositions.map(item => [item.id, item]));

    return positions.map(position => ({
      ...position,
      department: position.departmentId ? departmentMap.get(position.departmentId) || null : null,
      location: position.locationId ? locationMap.get(position.locationId) || null : null,
      grade: position.gradeId ? gradeMap.get(position.gradeId) || null : null,
      designation: position.designationId
        ? designationMap.get(position.designationId) || null
        : null,
      currentEmployee: position.currentEmployeeId
        ? employeeMap.get(position.currentEmployeeId) || null
        : null,
      reportsToPosition: position.reportsToPositionId
        ? managerPositionMap.get(position.reportsToPositionId) || null
        : null,
      vacancyCount: Math.max(0, position.headcount - position.filledCount),
      isVacant: position.filledCount < position.headcount,
    }));
  }

  async create(dto: CreatePositionDto, actorEmployeeId?: string) {
    const code = this.normalizeCode(dto.code);
    this.validateDateRange(dto.effectiveFrom, dto.effectiveTo);

    const headcount = dto.headcount ?? 1;
    const filledCount = dto.currentEmployeeId ? 1 : (dto.filledCount ?? 0);

    if (filledCount > headcount) {
      throw new BadRequestException('filledCount cannot exceed headcount');
    }

    await this.assertUniqueCode(dto.companyId, code);
    await this.validateReferences(dto.companyId, {
      departmentId: dto.departmentId,
      locationId: dto.locationId,
      gradeId: dto.gradeId,
      designationId: dto.designationId,
      currentEmployeeId: dto.currentEmployeeId,
      reportsToPositionId: dto.reportsToPositionId,
    });

    const data: Prisma.PositionUncheckedCreateInput = {
      companyId: dto.companyId,
      code,
      title: dto.title.trim(),
      description: dto.description?.trim(),
      departmentId: dto.departmentId,
      locationId: dto.locationId,
      gradeId: dto.gradeId,
      designationId: dto.designationId,
      reportsToPositionId: dto.reportsToPositionId,
      currentEmployeeId: dto.currentEmployeeId,
      headcount,
      filledCount,
      budgetMin: dto.budgetMin,
      budgetMax: dto.budgetMax,
      effectiveFrom: this.mapDate(dto.effectiveFrom),
      effectiveTo: this.mapDate(dto.effectiveTo),
      ...(dto.customAttributes !== undefined
        ? { customAttributes: this.toJsonValue(dto.customAttributes) }
        : {}),
      createdByEmployeeId: actorEmployeeId,
    };

    const created = await this.prisma.position.create({
      data,
    });

    await this.createHistory(created.id, created.companyId, {
      actorEmployeeId,
      action: 'CREATED',
      toState: {
        code: created.code,
        title: created.title,
        headcount: created.headcount,
        filledCount: created.filledCount,
      },
    });

    return this.findOne(created.id);
  }

  async findAll(companyId: string, filter: PositionFilterDto) {
    const {
      page = 1,
      limit = 10,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      status,
      workflowStatus,
      departmentId,
      locationId,
      vacantOnly,
      includeInactive,
    } = filter;
    const skip = (page - 1) * limit;

    const where: Prisma.PositionWhereInput = {
      companyId,
      ...(includeInactive ? {} : { isActive: true }),
      ...(status ? { status } : {}),
      ...(workflowStatus ? { workflowStatus } : {}),
      ...(departmentId ? { departmentId } : {}),
      ...(locationId ? { locationId } : {}),
      // A position is vacant when filledCount < headcount. Push this into the DB
      // where clause (via a Prisma field reference comparing the two columns) so
      // skip/take/count and the vacancy predicate operate on the same set; filtering
      // in memory after the page slice would corrupt the page contents and total.
      ...(vacantOnly ? { filledCount: { lt: this.prisma.position.fields.headcount } } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' as const } },
              { code: { contains: search, mode: 'insensitive' as const } },
              { description: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [positions, total] = await Promise.all([
      this.prisma.position.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, POSITION_SORT_FIELDS, 'createdAt', sortOrder),
      }),
      this.prisma.position.count({ where }),
    ]);

    const enriched = await this.enrichPositions(positions);
    const approvalSteps = await this.prisma.positionApprovalStep.findMany({
      where: { positionId: { in: positions.map(position => position.id) } },
      orderBy: [{ positionId: 'asc' }, { stepOrder: 'asc' }],
      include: {
        approverEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        actedByEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });
    const stepsByPositionId = new Map<string, typeof approvalSteps>();
    for (const step of approvalSteps) {
      const current = stepsByPositionId.get(step.positionId) || [];
      current.push(step);
      stepsByPositionId.set(step.positionId, current);
    }
    const withApprovalSteps = enriched.map(position => ({
      ...position,
      approvalSteps: stepsByPositionId.get(position.id) || [],
    }));

    return new PaginatedResponseDto(withApprovalSteps, total, page, limit);
  }

  async findOne(id: string) {
    const position = await this.prisma.position.findUnique({ where: { id } });
    if (!position) {
      throw new NotFoundException('Position not found');
    }

    const [enriched] = await this.enrichPositions([position]);
    const [history, approvalSteps] = await Promise.all([
      this.prisma.positionHistory.findMany({
        where: { positionId: id },
        orderBy: { createdAt: 'desc' },
      }),
      this.getApprovalStepRows(id),
    ]);

    return { ...enriched, history, approvalSteps };
  }

  async update(id: string, dto: UpdatePositionDto, actorEmployeeId?: string) {
    const existing = await this.prisma.position.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Position not found');
    }

    this.validateDateRange(dto.effectiveFrom, dto.effectiveTo);

    if (dto.reportsToPositionId === id) {
      throw new BadRequestException('Position cannot report to itself');
    }

    const code = dto.code ? this.normalizeCode(dto.code) : existing.code;
    if (code !== existing.code) {
      await this.assertUniqueCode(existing.companyId, code, id);
    }

    await this.validateReferences(existing.companyId, {
      departmentId: dto.departmentId,
      locationId: dto.locationId,
      gradeId: dto.gradeId,
      designationId: dto.designationId,
      currentEmployeeId: dto.currentEmployeeId,
      reportsToPositionId: dto.reportsToPositionId,
    });

    const mergedHeadcount = dto.headcount ?? existing.headcount;
    const mergedFilledCount = dto.currentEmployeeId
      ? 1
      : (dto.filledCount ?? (dto.currentEmployeeId === '' ? 0 : existing.filledCount));

    if (mergedFilledCount > mergedHeadcount) {
      throw new BadRequestException('filledCount cannot exceed headcount');
    }

    const data: Prisma.PositionUncheckedUpdateInput = {};
    if (dto.code !== undefined) data.code = code;
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.departmentId !== undefined) data.departmentId = dto.departmentId || null;
    if (dto.locationId !== undefined) data.locationId = dto.locationId || null;
    if (dto.gradeId !== undefined) data.gradeId = dto.gradeId || null;
    if (dto.designationId !== undefined) data.designationId = dto.designationId || null;
    if (dto.reportsToPositionId !== undefined) {
      data.reportsToPositionId = dto.reportsToPositionId || null;
    }
    if (dto.currentEmployeeId !== undefined) data.currentEmployeeId = dto.currentEmployeeId || null;
    if (dto.headcount !== undefined) data.headcount = dto.headcount;
    if (dto.filledCount !== undefined || dto.currentEmployeeId !== undefined) {
      data.filledCount = dto.currentEmployeeId ? 1 : mergedFilledCount;
    }
    if (dto.budgetMin !== undefined) data.budgetMin = dto.budgetMin;
    if (dto.budgetMax !== undefined) data.budgetMax = dto.budgetMax;
    if (dto.effectiveFrom !== undefined) {
      data.effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : null;
    }
    if (dto.effectiveTo !== undefined) {
      data.effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    }
    if (dto.customAttributes !== undefined) {
      data.customAttributes = this.toJsonValue(dto.customAttributes);
    }
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    const updated = await this.prisma.position.update({
      where: { id },
      data,
    });

    await this.createHistory(id, existing.companyId, {
      actorEmployeeId,
      action: 'UPDATED',
      fromState: {
        code: existing.code,
        title: existing.title,
        headcount: existing.headcount,
        filledCount: existing.filledCount,
        status: existing.status,
        workflowStatus: existing.workflowStatus,
      },
      toState: {
        code: updated.code,
        title: updated.title,
        headcount: updated.headcount,
        filledCount: updated.filledCount,
        status: updated.status,
        workflowStatus: updated.workflowStatus,
      },
    });

    return this.findOne(id);
  }

  async updateWorkflow(id: string, dto: UpdatePositionWorkflowDto, actorEmployeeId?: string) {
    const position = await this.prisma.position.findUnique({ where: { id } });
    if (!position) {
      throw new NotFoundException('Position not found');
    }

    if (
      !dto.workflowStatus &&
      !dto.status &&
      dto.remarks === undefined &&
      dto.approvalSteps === undefined
    ) {
      throw new BadRequestException('No workflow change provided');
    }

    if (
      dto.workflowStatus === PositionWorkflowStatus.APPROVED &&
      position.workflowStatus === PositionWorkflowStatus.REJECTED
    ) {
      throw new BadRequestException(
        'Rejected workflow must be moved to pending approval before approval'
      );
    }

    if (dto.status === 'FILLED' && !position.currentEmployeeId) {
      throw new BadRequestException(
        'Cannot set position status to FILLED without employee assignment'
      );
    }

    if (dto.approvalSteps !== undefined) {
      await this.validateApprovalSteps(position.companyId, dto.approvalSteps);
    }

    const currentSteps = await this.prisma.positionApprovalStep.findMany({
      where: { positionId: id },
      orderBy: { stepOrder: 'asc' },
    });

    if (
      dto.workflowStatus === PositionWorkflowStatus.PENDING_APPROVAL &&
      currentSteps.length === 0 &&
      (!dto.approvalSteps || dto.approvalSteps.length === 0)
    ) {
      throw new BadRequestException('Approval chain is required before pending approval');
    }

    if (dto.workflowStatus === PositionWorkflowStatus.APPROVED) {
      if (currentSteps.length === 0) {
        throw new BadRequestException('Position approval chain is required before approval');
      }
      const hasBlockingStep = currentSteps.some(
        step =>
          step.status !== PositionApprovalStepStatus.APPROVED &&
          step.status !== PositionApprovalStepStatus.SKIPPED
      );
      if (hasBlockingStep) {
        throw new BadRequestException('All position approval steps must be approved or skipped');
      }
    }

    await this.prisma.$transaction(async tx => {
      if (dto.approvalSteps !== undefined) {
        await this.replaceApprovalSteps(tx, id, position.companyId, dto.approvalSteps);
      }

      const updated = await tx.position.update({
        where: { id },
        data: {
          ...(dto.workflowStatus ? { workflowStatus: dto.workflowStatus } : {}),
          ...(dto.status ? { status: dto.status } : {}),
          ...(dto.remarks !== undefined ? { workflowRemarks: dto.remarks || null } : {}),
          ...(dto.workflowStatus === PositionWorkflowStatus.PENDING_APPROVAL
            ? { approvedByEmployeeId: null, approvedAt: null }
            : {}),
          ...(dto.workflowStatus === PositionWorkflowStatus.APPROVED
            ? {
                approvedByEmployeeId: actorEmployeeId,
                approvedAt: new Date(),
              }
            : {}),
        },
      });

      await tx.positionHistory.create({
        data: {
          companyId: position.companyId,
          positionId: id,
          actorEmployeeId,
          action: 'WORKFLOW_UPDATED',
          fromState: this.toJsonValue({
            status: position.status,
            workflowStatus: position.workflowStatus,
            workflowRemarks: position.workflowRemarks,
          }),
          toState: this.toJsonValue({
            status: updated.status,
            workflowStatus: updated.workflowStatus,
            workflowRemarks: updated.workflowRemarks,
            approvalStepsReplaced: dto.approvalSteps !== undefined,
          }),
          notes: dto.remarks,
        },
      });
    });

    return this.findOne(id);
  }

  async getApprovalSteps(positionId: string) {
    const position = await this.prisma.position.findUnique({
      where: { id: positionId },
      select: { id: true },
    });
    if (!position) {
      throw new NotFoundException('Position not found');
    }
    return this.getApprovalStepRows(positionId);
  }

  async setApprovalSteps(
    positionId: string,
    steps: PositionApprovalStepInputDto[],
    actorEmployeeId?: string
  ) {
    const position = await this.prisma.position.findUnique({ where: { id: positionId } });
    if (!position) {
      throw new NotFoundException('Position not found');
    }

    await this.validateApprovalSteps(position.companyId, steps);

    await this.prisma.$transaction(async tx => {
      await this.replaceApprovalSteps(tx, positionId, position.companyId, steps);
      const updated = await tx.position.update({
        where: { id: positionId },
        data: {
          workflowStatus: PositionWorkflowStatus.PENDING_APPROVAL,
          approvedByEmployeeId: null,
          approvedAt: null,
        },
      });

      await tx.positionHistory.create({
        data: {
          companyId: position.companyId,
          positionId,
          actorEmployeeId,
          action: 'APPROVAL_CHAIN_SET',
          fromState: this.toJsonValue({
            workflowStatus: position.workflowStatus,
          }),
          toState: this.toJsonValue({
            workflowStatus: updated.workflowStatus,
            approvalStepCount: steps.length,
          }),
        },
      });
    });

    return this.findOne(positionId);
  }

  async reviewApprovalStep(
    positionId: string,
    stepId: string,
    dto: ReviewPositionApprovalStepDto,
    actorEmployeeId: string
  ) {
    // An approval action must be attributable to a real approver. Never gate the
    // authorization checks below on the optionality of actorEmployeeId, otherwise a
    // privileged user without a linked employee profile would bypass them entirely
    // and drive the position to APPROVED with actedByEmployeeId=null.
    if (!actorEmployeeId) {
      throw new ForbiddenException('Employee profile is required to review an approval step');
    }
    if (
      dto.decision !== PositionApprovalStepStatus.APPROVED &&
      dto.decision !== PositionApprovalStepStatus.REJECTED
    ) {
      throw new BadRequestException('Position approval step decision must be APPROVED or REJECTED');
    }

    const [position, step] = await Promise.all([
      this.prisma.position.findUnique({ where: { id: positionId } }),
      this.prisma.positionApprovalStep.findFirst({
        where: { id: stepId, positionId },
      }),
    ]);
    if (!position) {
      throw new NotFoundException('Position not found');
    }
    if (!step) {
      throw new NotFoundException('Position approval step not found');
    }
    if (step.status !== PositionApprovalStepStatus.PENDING) {
      throw new BadRequestException('Only pending approval steps can be reviewed');
    }

    const actor = await this.prisma.employee.findUnique({
      where: { id: actorEmployeeId },
      include: { user: { include: { role: true } } },
    });
    if (!actor || actor.companyId !== position.companyId) {
      throw new BadRequestException('Approver employee is not in the position company');
    }
    if (step.approverEmployeeId && step.approverEmployeeId !== actorEmployeeId) {
      throw new BadRequestException('This approval step is assigned to another approver');
    }
    if (
      !step.approverEmployeeId &&
      step.approverRoleCode &&
      actor.user?.role?.code !== step.approverRoleCode
    ) {
      throw new BadRequestException('Approver role does not match this approval step');
    }

    await this.prisma.$transaction(async tx => {
      await tx.positionApprovalStep.update({
        where: { id: stepId },
        data: {
          status: dto.decision,
          actedByEmployeeId: actorEmployeeId,
          actedAt: new Date(),
          remarks: dto.remarks?.trim(),
        },
      });

      const nextSteps = await tx.positionApprovalStep.findMany({
        where: { positionId },
        orderBy: { stepOrder: 'asc' },
      });

      const updateData: Prisma.PositionUncheckedUpdateInput = {};
      if (dto.decision === PositionApprovalStepStatus.REJECTED) {
        updateData.workflowStatus = PositionWorkflowStatus.REJECTED;
        updateData.workflowRemarks = dto.remarks?.trim() || 'Rejected in approval chain';
      } else {
        const complete = nextSteps.every(
          row =>
            row.status === PositionApprovalStepStatus.APPROVED ||
            row.status === PositionApprovalStepStatus.SKIPPED
        );
        if (complete) {
          updateData.workflowStatus = PositionWorkflowStatus.APPROVED;
          updateData.status = position.currentEmployeeId ? 'FILLED' : 'OPEN';
          updateData.approvedByEmployeeId = actorEmployeeId;
          updateData.approvedAt = new Date();
          updateData.workflowRemarks = dto.remarks?.trim() || 'Approved by approval chain';
        } else {
          updateData.workflowStatus = PositionWorkflowStatus.PENDING_APPROVAL;
        }
      }

      const updated = await tx.position.update({ where: { id: positionId }, data: updateData });

      await tx.positionHistory.create({
        data: {
          companyId: position.companyId,
          positionId,
          actorEmployeeId,
          action:
            dto.decision === PositionApprovalStepStatus.APPROVED
              ? 'APPROVAL_STEP_APPROVED'
              : 'APPROVAL_STEP_REJECTED',
          fromState: this.toJsonValue({
            workflowStatus: position.workflowStatus,
            stepId,
            stepStatus: step.status,
          }),
          toState: this.toJsonValue({
            workflowStatus: updated.workflowStatus,
            stepId,
            stepStatus: dto.decision,
          }),
          notes: dto.remarks,
        },
      });
    });

    return this.findOne(positionId);
  }

  async assignEmployee(id: string, dto: AssignPositionDto, actorEmployeeId?: string) {
    const position = await this.prisma.position.findUnique({ where: { id } });
    if (!position) {
      throw new NotFoundException('Position not found');
    }

    await this.validateEmployee(position.companyId, dto.employeeId);

    const assigned = Boolean(dto.employeeId);
    const status = assigned
      ? 'FILLED'
      : position.workflowStatus === 'APPROVED'
        ? 'OPEN'
        : position.status;

    const updated = await this.prisma.position.update({
      where: { id },
      data: {
        currentEmployeeId: dto.employeeId || null,
        filledCount: assigned ? 1 : 0,
        status,
      },
    });

    await this.createHistory(id, position.companyId, {
      actorEmployeeId,
      action: assigned ? 'ASSIGNED' : 'UNASSIGNED',
      fromState: {
        currentEmployeeId: position.currentEmployeeId,
        filledCount: position.filledCount,
        status: position.status,
      },
      toState: {
        currentEmployeeId: updated.currentEmployeeId,
        filledCount: updated.filledCount,
        status: updated.status,
      },
    });

    return this.findOne(id);
  }

  async clone(id: string, dto: ClonePositionDto, actorEmployeeId?: string) {
    const source = await this.prisma.position.findUnique({ where: { id } });
    if (!source) {
      throw new NotFoundException('Position not found');
    }

    const newCode = this.normalizeCode(dto.code);
    await this.assertUniqueCode(source.companyId, newCode);

    const cloned = await this.prisma.position.create({
      data: {
        companyId: source.companyId,
        code: newCode,
        title: dto.title?.trim() || source.title,
        description: source.description,
        departmentId: source.departmentId,
        locationId: source.locationId,
        gradeId: source.gradeId,
        designationId: source.designationId,
        reportsToPositionId: source.reportsToPositionId,
        headcount: source.headcount,
        filledCount: 0,
        budgetMin: source.budgetMin,
        budgetMax: source.budgetMax,
        status: 'DRAFT',
        workflowStatus: 'DRAFT',
        workflowRemarks: `Cloned from ${source.code}`,
        createdByEmployeeId: actorEmployeeId,
        effectiveFrom: source.effectiveFrom,
        effectiveTo: source.effectiveTo,
        customAttributes:
          source.customAttributes === null ? undefined : this.toJsonValue(source.customAttributes),
      },
    });

    await this.createHistory(cloned.id, cloned.companyId, {
      actorEmployeeId,
      action: 'CLONED',
      notes: `Cloned from position ${source.id}`,
      toState: {
        sourcePositionId: source.id,
        sourceCode: source.code,
      },
    });

    return this.findOne(cloned.id);
  }

  private async generateUniqueRequisitionCode(companyId: string) {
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

    for (let i = 0; i < 10; i += 1) {
      const candidate = maxSequence + 1 + i;
      const code = `${prefix}${String(candidate).padStart(seqLength, '0')}${suffix}`;
      const exists = await this.prisma.jobRequisition.findUnique({
        where: { requisitionCode: code },
        select: { id: true },
      });
      if (!exists) {
        return code;
      }
    }

    throw new ConflictException('Unable to generate unique requisition code');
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

  async createRequisitionFromPosition(
    id: string,
    dto: CreatePositionRequisitionDto,
    requesterEmployeeId: string
  ) {
    const position = await this.prisma.position.findUnique({ where: { id } });
    if (!position) {
      throw new NotFoundException('Position not found');
    }

    if (!position.departmentId || !position.locationId) {
      throw new BadRequestException(
        'Position must have department and location before creating requisition'
      );
    }

    await this.validateEmployee(position.companyId, requesterEmployeeId);

    const requisitionCode = await this.generateUniqueRequisitionCode(position.companyId);
    const minSalary = dto.minSalary ?? Number(position.budgetMin ?? 0);
    const maxSalary = dto.maxSalary ?? Number(position.budgetMax ?? minSalary);
    if (maxSalary < minSalary) {
      throw new BadRequestException('maxSalary must be greater than or equal to minSalary');
    }

    const positions = dto.positions ?? Math.max(1, position.headcount - position.filledCount);

    const requisition = await this.prisma.jobRequisition.create({
      data: {
        requisitionCode,
        title: dto.title?.trim() || position.title,
        description:
          dto.description?.trim() ||
          position.description ||
          `Generated from position ${position.code} (${position.title})`,
        companyId: position.companyId,
        departmentId: position.departmentId,
        locationId: position.locationId,
        requiredSkills: dto.requiredSkills || [],
        minExperience: dto.minExperience ?? 0,
        maxExperience: dto.maxExperience,
        qualifications: dto.qualifications || [],
        minSalary,
        maxSalary,
        positions,
        requisitionType: dto.requisitionType || RequisitionType.NEW_POSITION,
        priority: dto.priority || Priority.MEDIUM,
        targetJoinDate: dto.targetJoinDate ? new Date(dto.targetJoinDate) : undefined,
        requesterId: requesterEmployeeId,
      },
    });

    await this.prisma.position.update({
      where: { id },
      data: {
        requisitionId: requisition.id,
        workflowRemarks: `Requisition ${requisition.requisitionCode} created from position`,
      },
    });

    await this.createHistory(id, position.companyId, {
      actorEmployeeId: requesterEmployeeId,
      action: 'REQUISITION_CREATED',
      notes: `Requisition ${requisition.requisitionCode} created`,
      toState: {
        requisitionId: requisition.id,
        requisitionCode: requisition.requisitionCode,
      },
    });

    return requisition;
  }

  async getHistory(id: string) {
    const exists = await this.prisma.position.findUnique({ where: { id }, select: { id: true } });
    if (!exists) {
      throw new NotFoundException('Position not found');
    }
    return this.prisma.positionHistory.findMany({
      where: { positionId: id },
      orderBy: { createdAt: 'desc' },
    });
  }

  async remove(id: string) {
    const position = await this.prisma.position.findUnique({
      where: { id },
      include: { _count: { select: { reporteePositions: true } } },
    });

    if (!position) {
      throw new NotFoundException('Position not found');
    }

    if (position.currentEmployeeId || position._count.reporteePositions > 0) {
      return this.prisma.position.update({
        where: { id },
        data: {
          isActive: false,
          status: 'CLOSED',
        },
      });
    }

    await this.prisma.position.delete({ where: { id } });
    return { message: 'Position deleted successfully' };
  }
}
