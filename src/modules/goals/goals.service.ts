import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  GoalStatus,
  GoalType,
  GoalPriority,
  GoalRevisionStatus,
  GoalCompletionStatus,
  Prisma,
} from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  applyEmployeeIdScope,
  AuthorizationService,
} from '../../common/authorization/authorization.service';
import { DomainEventsService } from '../notifications/domain-events.service';
import {
  CreateGoalDto,
  UpdateGoalDto,
  AddProgressDto,
  RateGoalDto,
  RequestGoalRevisionDto,
  DecideGoalRevisionDto,
  VerifyGoalCompletionDto,
} from './dto';

type NumericLike = Prisma.Decimal | number | string | null | undefined;
type GoalActorContext = {
  roleCodes?: string[];
  employeeId?: string | null;
  userId?: string | null;
  companyId?: string | null;
};
type GoalRevisionChanges = Omit<RequestGoalRevisionDto, 'reason'>;

@Injectable()
export class GoalsService {
  constructor(
    private prisma: PrismaService,
    @Optional() private readonly domainEvents?: DomainEventsService,
    @Optional() private readonly authorization?: AuthorizationService
  ) {}

  private toNumber(value: NumericLike): number {
    if (value === null || value === undefined) return 0;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private toNullableNumber(value: NumericLike): number | null {
    if (value === null || value === undefined) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private toDecimal(value: NumericLike): Prisma.Decimal | undefined {
    if (value === null || value === undefined) return undefined;
    return new Prisma.Decimal(value);
  }

  private normalizeGoalProgress<T extends Record<string, unknown>>(progress: T): T {
    return {
      ...progress,
      previousValue: this.toNullableNumber(progress.previousValue as NumericLike),
      newValue:
        progress.newValue === undefined
          ? undefined
          : this.toNumber(progress.newValue as NumericLike),
      percentComplete: this.toNullableNumber(progress.percentComplete as NumericLike),
    } as T;
  }

  private normalizeGoal<T extends Record<string, unknown>>(goal: T): T {
    const normalized: Record<string, unknown> = { ...goal };

    if ('targetValue' in goal) {
      normalized.targetValue = this.toNullableNumber(goal.targetValue as NumericLike);
    }
    if ('currentValue' in goal) {
      normalized.currentValue = this.toNullableNumber(goal.currentValue as NumericLike);
    }

    if (Array.isArray(goal.progressUpdates)) {
      normalized.progressUpdates = goal.progressUpdates.map(progress =>
        this.normalizeGoalProgress(progress as Record<string, unknown>)
      );
    }

    if (goal.parentGoal && typeof goal.parentGoal === 'object') {
      normalized.parentGoal = this.normalizeGoal(goal.parentGoal as Record<string, unknown>);
    }

    if (Array.isArray(goal.childGoals)) {
      normalized.childGoals = goal.childGoals.map(child =>
        this.normalizeGoal(child as Record<string, unknown>)
      );
    }

    return normalized as T;
  }

  private validateDateRange(startDate: Date, endDate: Date) {
    if (endDate <= startDate) {
      throw new BadRequestException('endDate must be after startDate');
    }
  }

  private roundWeight(value: number) {
    return Math.round(value * 10) / 10;
  }

  /** Other goals for this person whose dates overlap the period, excluding cancelled ones. */
  private async overlappingWeight(input: {
    employeeId: string;
    startDate: Date;
    endDate: Date;
    excludeGoalId?: string;
  }) {
    const goals = await this.prisma.goal.findMany({
      where: {
        employeeId: input.employeeId,
        status: { not: GoalStatus.CANCELLED },
        ...(input.excludeGoalId ? { id: { not: input.excludeGoalId } } : {}),
        startDate: { lt: input.endDate },
        endDate: { gt: input.startDate },
      },
      select: { weight: true },
    });
    return goals.reduce((sum, goal) => sum + Number(goal.weight || 0), 0);
  }

  private async assertWeightFits(input: {
    employeeId: string;
    startDate: Date;
    endDate: Date;
    weight: number;
    excludeGoalId?: string;
    /** Approval and an active plan must land on exactly 100. A draft may stay under 100. */
    exact?: boolean;
  }) {
    if (input.weight < 0.1 || input.weight > 100) {
      throw new BadRequestException('Enter a weight between 0.1 and 100.');
    }
    const others = await this.overlappingWeight(input);
    const total = this.roundWeight(others + input.weight);
    const open = this.roundWeight(Math.max(0, 100 - others));
    if (total > 100) {
      throw new BadRequestException(
        `This weight puts the period over 100%. ${open}% is still open.`
      );
    }
    if (input.exact && Math.abs(total - 100) > 0.05) {
      throw new BadRequestException(
        `Goals for this period add up to ${total}%. They must add up to 100% before approval.`
      );
    }
  }

  private validateSmartGoal(dto: CreateGoalDto) {
    if (!dto.description || dto.description.trim().length < 10) {
      throw new BadRequestException(
        'SMART goal requires a clear description (minimum 10 characters)'
      );
    }

    const metricDrivenTypes = new Set<GoalType>([GoalType.KPI, GoalType.OKR, GoalType.MBO]);

    if (metricDrivenTypes.has(dto.type)) {
      if (dto.targetValue === undefined || dto.targetValue === null) {
        throw new BadRequestException(`targetValue is required for goal type ${dto.type}`);
      }
      if (!dto.metricType || !dto.unit) {
        throw new BadRequestException(
          'metricType and unit are required for measurable SMART goals'
        );
      }
    }
  }

  private async ensureEmployeeExists(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    return employee;
  }

  private async ensureGoalExists(goalId: string, fieldName: string) {
    const goal = await this.prisma.goal.findUnique({
      where: { id: goalId },
      select: { id: true, type: true },
    });
    if (!goal) {
      throw new NotFoundException(`${fieldName} goal not found`);
    }
    return goal;
  }

  private normalizeRoleCodes(actor?: GoalActorContext) {
    return new Set((actor?.roleCodes || []).map(role => String(role).trim().toUpperCase()));
  }

  private assertCanManageGoalScope(type: GoalType, actor?: GoalActorContext) {
    if (!actor) {
      return;
    }

    const roleCodes = this.normalizeRoleCodes(actor);
    const enterpriseRoles = new Set(['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN']);
    const managerRoles = new Set([...enterpriseRoles, 'MANAGER']);
    const hasEnterpriseScope = [...enterpriseRoles].some(role => roleCodes.has(role));
    const hasManagerScope = [...managerRoles].some(role => roleCodes.has(role));

    if (type === GoalType.COMPANY && !hasEnterpriseScope) {
      throw new BadRequestException('Only HR/admin roles can create or update company goals');
    }

    if ((type === GoalType.DEPARTMENT || type === GoalType.TEAM) && !hasManagerScope) {
      throw new BadRequestException(
        'Only manager or HR/admin roles can manage team or department goals'
      );
    }
  }

  private hasEnterpriseGoalScope(actor?: GoalActorContext) {
    const roleCodes = this.normalizeRoleCodes(actor);
    return ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].some(role => roleCodes.has(role));
  }

  /**
   * Walk the reporting chain upward from the goal owner and assert that the acting
   * employee is the owner, the direct manager, or an indirect (skip-level) manager.
   * HR/admin/super-admin roles bypass the reporting-line requirement. When no actor
   * context is supplied (internal/system callers, super-admin scope), the check is
   * skipped so cross-tenant behaviour and existing callers are preserved.
   */
  private async assertActorCanManageEmployeeGoal(
    ownerEmployeeId: string,
    actor?: GoalActorContext
  ) {
    if (!actor) {
      return;
    }
    if (this.hasEnterpriseGoalScope(actor)) {
      return;
    }

    const actorEmployeeId = String(actor.employeeId || '').trim();
    if (!actorEmployeeId) {
      throw new ForbiddenException('You are not allowed to manage this goal');
    }

    // The goal owner may always manage their own goal.
    if (actorEmployeeId === ownerEmployeeId) {
      return;
    }

    // Walk up the reporting line from the owner; stop on the actor, a cycle, or the top.
    const visited = new Set<string>();
    let currentEmployeeId: string | null = ownerEmployeeId;
    while (currentEmployeeId && !visited.has(currentEmployeeId)) {
      visited.add(currentEmployeeId);
      // Explicit annotations break a TS self-referential inference cycle between
      // `currentEmployeeId` (loop input) and `managerId` (loop output).
      const lookupId: string = currentEmployeeId;
      const node: { reportingManagerId: string | null } | null =
        await this.prisma.employee.findUnique({
          where: { id: lookupId },
          select: { reportingManagerId: true },
        });
      const managerId: string | null = node?.reportingManagerId || null;
      if (managerId && managerId === actorEmployeeId) {
        return;
      }
      currentEmployeeId = managerId;
    }

    throw new ForbiddenException(
      'You can only manage goals for yourself or your direct/indirect reports'
    );
  }

  private async validateGoalLinks(input: {
    parentGoalId?: string | null;
    alignedCompanyGoalId?: string | null;
    currentGoalId?: string;
  }) {
    if (input.parentGoalId) {
      if (input.currentGoalId && input.parentGoalId === input.currentGoalId) {
        throw new BadRequestException('A goal cannot be its own parent');
      }
      await this.ensureGoalExists(input.parentGoalId, 'Parent');
    }

    if (input.alignedCompanyGoalId) {
      if (input.currentGoalId && input.alignedCompanyGoalId === input.currentGoalId) {
        throw new BadRequestException('A goal cannot align to itself as the company goal');
      }
      const alignedGoal = await this.ensureGoalExists(
        input.alignedCompanyGoalId,
        'Aligned company'
      );
      if (alignedGoal.type !== GoalType.COMPANY) {
        throw new BadRequestException('alignedCompanyGoalId must reference a COMPANY goal');
      }
    }
  }

  private collectRevisionChanges(dto: RequestGoalRevisionDto): GoalRevisionChanges {
    const keys: Array<keyof GoalRevisionChanges> = [
      'title',
      'description',
      'priority',
      'metricType',
      'targetValue',
      'unit',
      'weight',
      'startDate',
      'endDate',
      'parentGoalId',
      'alignedCompanyGoalId',
    ];

    return keys.reduce((changes, key) => {
      if (dto[key] !== undefined) {
        return { ...changes, [key]: dto[key] };
      }
      return changes;
    }, {} as GoalRevisionChanges);
  }

  private buildRevisionPreviousValues(goal: Record<string, unknown>, changes: GoalRevisionChanges) {
    return Object.keys(changes).reduce(
      (previous, key) => ({
        ...previous,
        [key]:
          key === 'targetValue' || key === 'currentValue'
            ? this.toNullableNumber(goal[key] as NumericLike)
            : goal[key],
      }),
      {} as Record<string, unknown>
    );
  }

  private buildGoalRevisionUpdateData(changes: GoalRevisionChanges): Prisma.GoalUpdateInput {
    return {
      title: changes.title,
      description: changes.description,
      priority: changes.priority,
      metricType: changes.metricType,
      targetValue:
        changes.targetValue === undefined ? undefined : this.toDecimal(changes.targetValue),
      unit: changes.unit,
      weight: changes.weight,
      startDate: changes.startDate ? new Date(changes.startDate) : undefined,
      endDate: changes.endDate ? new Date(changes.endDate) : undefined,
      parentGoal: changes.parentGoalId ? { connect: { id: changes.parentGoalId } } : undefined,
      alignedCompanyGoal: changes.alignedCompanyGoalId
        ? { connect: { id: changes.alignedCompanyGoalId } }
        : undefined,
    };
  }

  async create(employeeId: string, dto: CreateGoalDto, actor?: GoalActorContext) {
    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);
    this.validateDateRange(startDate, endDate);
    this.validateSmartGoal(dto);
    this.assertCanManageGoalScope(dto.type, actor);
    await this.ensureEmployeeExists(employeeId);
    await this.validateGoalLinks({
      parentGoalId: dto.parentGoalId,
      alignedCompanyGoalId: dto.alignedCompanyGoalId,
    });
    if (dto.weight === undefined || dto.weight === null) {
      throw new BadRequestException('Enter how much of the 100% this goal should count for.');
    }
    await this.assertWeightFits({ employeeId, startDate, endDate, weight: dto.weight });

    const createdGoal = await this.prisma.goal.create({
      data: {
        employeeId,
        title: dto.title,
        description: dto.description,
        type: dto.type,
        priority: dto.priority || GoalPriority.MEDIUM,
        metricType: dto.metricType,
        targetValue: this.toDecimal(dto.targetValue),
        unit: dto.unit,
        weight: dto.weight,
        startDate,
        endDate,
        parentGoalId: dto.parentGoalId,
        alignedCompanyGoalId: dto.alignedCompanyGoalId,
        reviewCycleId: dto.reviewCycleId,
        status: GoalStatus.DRAFT,
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        parentGoal: true,
      },
    });

    const ownerCompanyId = (await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { companyId: true },
    }))?.companyId;
    const assignedByOther = Boolean(actor?.employeeId && actor.employeeId !== employeeId);
    if (assignedByOther && this.domainEvents && ownerCompanyId) {
      await this.domainEvents.enqueue(this.prisma, {
        companyId: ownerCompanyId,
        eventKey: 'goal.assigned',
        idempotencyKey: `goal.assigned:${createdGoal.id}`,
        actorUserId: actor?.userId,
        payload: {
          recipientEmployeeIds: [employeeId],
          actorUserId: actor?.userId,
          actorEmployeeId: actor?.employeeId,
          entityType: 'goal',
          entityId: createdGoal.id,
          link: '/performance/my-goals',
          variables: { title: createdGoal.title },
        },
      });
      this.domainEvents.kick();
    }

    return this.normalizeGoal(createdGoal);
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    employeeId?: string;
    status?: GoalStatus;
    type?: GoalType;
    year?: number;
    companyId?: string | null;
    actor?: AuthenticatedUser | null;
  }) {
    const { skip, take, employeeId, status, type, year, companyId, actor } = params;

    const where: Prisma.GoalWhereInput = {};
    if (status) where.status = status;
    if (type) where.type = type;
    if (actor && this.authorization) {
      const scope = await this.authorization.scopeWhere(actor, 'performance.goal.read');
      const scoped = applyEmployeeIdScope(employeeId, scope);
      if (scoped) where.employeeId = scoped;
    } else if (employeeId) {
      where.employeeId = employeeId;
    }
    // Goal has no companyId column; scope through the tenant-isolated employee relation.
    if (companyId) where.employee = { companyId };
    if (year) {
      where.startDate = {
        gte: new Date(`${year}-01-01`),
        lt: new Date(`${year + 1}-01-01`),
      };
    }

    const [data, total] = await Promise.all([
      this.prisma.goal.findMany({
        where,
        skip,
        take,
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          parentGoal: {
            select: { id: true, title: true },
          },
          childGoals: {
            select: { id: true, title: true, status: true },
          },
          _count: {
            select: { progressUpdates: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.goal.count({ where }),
    ]);

    return { data: data.map(goal => this.normalizeGoal(goal)), total, skip, take };
  }

  async findOne(id: string, companyId?: string | null) {
    const goal = await this.prisma.goal.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            companyId: true,
          },
        },
        parentGoal: true,
        childGoals: true,
        progressUpdates: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });

    // Goal has no companyId column; enforce tenant scope via the owning employee.
    // Do not leak existence of cross-tenant records.
    if (!goal || (companyId && goal.employee?.companyId !== companyId)) {
      throw new NotFoundException('Goal not found');
    }
    return this.normalizeGoal(goal);
  }

  async update(
    id: string,
    dto: UpdateGoalDto,
    actor?: GoalActorContext,
    companyId?: string | null
  ) {
    const existingGoal = await this.findOne(id, companyId);
    this.assertCanManageGoalScope((dto as { type?: GoalType }).type || existingGoal.type, actor);
    // BOLA: a non-HR manager may only update goals they own or that belong to a
    // direct/indirect report — the class-level role guard + tenant scope alone is
    // insufficient (any MANAGER could otherwise edit any employee's goal in-tenant).
    await this.assertActorCanManageEmployeeGoal(existingGoal.employeeId, actor);

    const resolvedStartDate = dto.startDate ? new Date(dto.startDate) : existingGoal.startDate;
    const resolvedEndDate = dto.endDate ? new Date(dto.endDate) : existingGoal.endDate;
    this.validateDateRange(resolvedStartDate, resolvedEndDate);
    await this.validateGoalLinks({
      parentGoalId: dto.parentGoalId,
      alignedCompanyGoalId: dto.alignedCompanyGoalId,
      currentGoalId: id,
    });

    const nextStatus = dto.status ?? existingGoal.status;
    if (nextStatus !== GoalStatus.CANCELLED) {
      await this.assertWeightFits({
        employeeId: existingGoal.employeeId,
        startDate: resolvedStartDate,
        endDate: resolvedEndDate,
        weight: dto.weight ?? Number(existingGoal.weight ?? 0),
        excludeGoalId: id,
        exact: nextStatus !== GoalStatus.DRAFT,
      });
    }

    const updatedGoal = await this.prisma.goal.update({
      where: { id },
      data: {
        title: dto.title,
        description: dto.description,
        status: dto.status,
        priority: dto.priority,
        metricType: dto.metricType,
        targetValue: dto.targetValue === undefined ? undefined : this.toDecimal(dto.targetValue),
        unit: dto.unit,
        weight: dto.weight,
        currentValue: dto.currentValue === undefined ? undefined : this.toDecimal(dto.currentValue),
        startDate: dto.startDate ? resolvedStartDate : undefined,
        endDate: dto.endDate ? resolvedEndDate : undefined,
        parentGoalId: dto.parentGoalId,
        alignedCompanyGoalId: dto.alignedCompanyGoalId,
        completedAt: dto.status === GoalStatus.COMPLETED ? new Date() : undefined,
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    return this.normalizeGoal(updatedGoal);
  }

  async requestMidCycleRevision(
    id: string,
    requestedById: string,
    dto: RequestGoalRevisionDto,
    companyId?: string | null,
    actor?: GoalActorContext
  ) {
    const goal = await this.findOne(id, companyId);
    // Ownership gate (owner / manager / HR). Without it any employee could inject mid-cycle
    // revision requests against another employee's goal by id (horizontal IDOR / BOLA).
    await this.assertActorCanManageEmployeeGoal(goal.employeeId, actor);

    if (goal.status !== GoalStatus.ACTIVE && goal.status !== GoalStatus.IN_PROGRESS) {
      throw new BadRequestException('Mid-cycle revisions are only allowed for active goals');
    }

    const changes = this.collectRevisionChanges(dto);
    if (Object.keys(changes).length === 0) {
      throw new BadRequestException('At least one proposed goal change is required');
    }

    const resolvedStartDate = changes.startDate ? new Date(changes.startDate) : goal.startDate;
    const resolvedEndDate = changes.endDate ? new Date(changes.endDate) : goal.endDate;
    this.validateDateRange(resolvedStartDate, resolvedEndDate);
    await this.validateGoalLinks({
      parentGoalId: changes.parentGoalId,
      alignedCompanyGoalId: changes.alignedCompanyGoalId,
      currentGoalId: id,
    });

    return this.prisma.goalRevision.create({
      data: {
        goalId: id,
        requestedById,
        reason: dto.reason,
        previousValues: this.buildRevisionPreviousValues(goal, changes) as Prisma.InputJsonValue,
        proposedValues: changes as Prisma.InputJsonValue,
        status: GoalRevisionStatus.PENDING,
      },
    });
  }

  async decideMidCycleRevision(
    goalId: string,
    revisionId: string,
    reviewedById: string,
    dto: DecideGoalRevisionDto,
    companyId?: string | null
  ) {
    if (dto.status !== GoalRevisionStatus.APPROVED && dto.status !== GoalRevisionStatus.REJECTED) {
      throw new BadRequestException('Revision decision must be APPROVED or REJECTED');
    }

    // Enforce tenant scope on the parent goal before touching its revision.
    const parentGoal = await this.findOne(goalId, companyId);

    const revision = await this.prisma.goalRevision.findFirst({
      where: { id: revisionId, goalId },
    });
    if (!revision) {
      throw new NotFoundException('Goal revision not found');
    }
    if (revision.status !== GoalRevisionStatus.PENDING) {
      throw new BadRequestException('Only pending goal revisions can be decided');
    }

    if (dto.status === GoalRevisionStatus.REJECTED) {
      return this.prisma.goalRevision.update({
        where: { id: revisionId },
        data: {
          status: GoalRevisionStatus.REJECTED,
          reviewedById,
          reviewedAt: new Date(),
          decisionNotes: dto.decisionNotes,
        },
      });
    }

    const changes = revision.proposedValues as GoalRevisionChanges;
    await this.validateGoalLinks({
      parentGoalId: changes.parentGoalId,
      alignedCompanyGoalId: changes.alignedCompanyGoalId,
      currentGoalId: goalId,
    });
    const nextStart = changes.startDate ? new Date(changes.startDate) : parentGoal.startDate;
    const nextEnd = changes.endDate ? new Date(changes.endDate) : parentGoal.endDate;
    await this.assertWeightFits({
      employeeId: parentGoal.employeeId,
      startDate: nextStart,
      endDate: nextEnd,
      weight: changes.weight ?? Number(parentGoal.weight ?? 0),
      excludeGoalId: goalId,
      exact: true,
    });

    const goal = await this.prisma.goal.update({
      where: { id: goalId },
      data: this.buildGoalRevisionUpdateData(changes),
    });
    const appliedRevision = await this.prisma.goalRevision.update({
      where: { id: revisionId },
      data: {
        status: GoalRevisionStatus.APPLIED,
        reviewedById,
        reviewedAt: new Date(),
        decisionNotes: dto.decisionNotes,
      },
    });

    return {
      revision: appliedRevision,
      goal: this.normalizeGoal(goal),
    };
  }

  async getGoalRevisions(goalId: string, companyId?: string | null) {
    await this.findOne(goalId, companyId);
    return this.prisma.goalRevision.findMany({
      where: { goalId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approve(
    id: string,
    approverId: string,
    companyId?: string | null,
    actor?: GoalActorContext
  ) {
    const goal = await this.findOne(id, companyId);
    // BOLA: only the owner's direct/indirect manager (or HR/admin) may approve.
    await this.assertActorCanManageEmployeeGoal(goal.employeeId, actor);
    // Segregation of duties: an actor may never approve their own goal, regardless
    // of role (including approval-admin roles like HR_ADMIN/HR_MANAGER).
    if (goal.employeeId === approverId) {
      throw new ForbiddenException('Cannot approve your own request');
    }
    if (goal.status !== GoalStatus.PENDING_APPROVAL && goal.status !== GoalStatus.DRAFT) {
      throw new BadRequestException('Only goals in DRAFT or PENDING_APPROVAL can be approved');
    }
    await this.assertWeightFits({
      employeeId: goal.employeeId,
      startDate: goal.startDate,
      endDate: goal.endDate,
      weight: Number(goal.weight ?? 0),
      excludeGoalId: goal.id,
      exact: true,
    });

    const write = async (tx: Prisma.TransactionClient | PrismaService) => {
      const approvedGoal = await tx.goal.update({
        where: { id },
        data: {
          status: GoalStatus.ACTIVE,
          approvedById: approverId,
          approvedAt: new Date(),
        },
      });
      const ownerCompanyId =
        (goal as { employee?: { companyId?: string | null } }).employee?.companyId ||
        actor?.companyId;
      if (this.domainEvents && ownerCompanyId) {
        await this.domainEvents.enqueue(tx, {
          companyId: ownerCompanyId,
          eventKey: 'goal.approved',
          idempotencyKey: `goal.approved:${approvedGoal.id}`,
          actorUserId: actor?.userId,
          payload: {
            recipientEmployeeIds: [goal.employeeId],
            actorUserId: actor?.userId,
            actorEmployeeId: actor?.employeeId,
            entityType: 'goal',
            entityId: approvedGoal.id,
            link: '/performance/my-goals',
            variables: { title: approvedGoal.title },
          },
        });
      }
      return this.normalizeGoal(approvedGoal);
    };

    if (this.domainEvents) {
      return this.domainEvents.runInTransaction(this.prisma, tx => write(tx));
    }
    return write(this.prisma);
  }

  async submitForApproval(id: string, employeeId: string, companyId?: string | null) {
    const goal = await this.findOne(id, companyId);

    if (goal.employeeId !== employeeId) {
      throw new BadRequestException('Only the goal owner can submit for approval');
    }

    if (goal.status !== GoalStatus.DRAFT) {
      throw new BadRequestException('Only goals in DRAFT can be submitted for approval');
    }
    await this.assertWeightFits({
      employeeId: goal.employeeId,
      startDate: goal.startDate,
      endDate: goal.endDate,
      weight: Number(goal.weight ?? 0),
      excludeGoalId: goal.id,
      exact: true,
    });

    const submittedGoal = await this.prisma.goal.update({
      where: { id },
      data: {
        status: GoalStatus.PENDING_APPROVAL,
      },
    });

    return this.normalizeGoal(submittedGoal);
  }

  async addProgress(
    id: string,
    updatedById: string,
    dto: AddProgressDto,
    companyId?: string | null,
    actor?: GoalActorContext
  ) {
    const goal = await this.findOne(id, companyId);
    // Ownership gate (owner / manager / HR), like update()/approve()/rateGoal(). Tenant scope
    // alone is insufficient: the route is EMPLOYEE-accessible, so without this any employee
    // could write progress to another employee's goal by id (horizontal IDOR / BOLA).
    await this.assertActorCanManageEmployeeGoal(goal.employeeId, actor);
    const targetValue = this.toNumber(goal.targetValue);
    const currentValue = this.toNumber(goal.currentValue);
    // Progress recorded against the entry: the computed metric ratio is preferred,
    // falling back to a caller-supplied percentComplete only when there is no target.
    const computedPercent =
      targetValue > 0
        ? Math.min(100, Math.max(0, (dto.newValue / targetValue) * 100))
        : undefined;
    const percentComplete = computedPercent ?? dto.percentComplete;

    // Completion is derived from the actual metric (newValue vs targetValue), not a
    // client-supplied percentComplete that may be unrelated to newValue. Use a
    // >= threshold so goals that meet or exceed their target are marked COMPLETED,
    // and clamp to avoid the brittle exact-equality check. For non-measurable goals
    // (no positive target) we honour an explicit percentComplete of 100.
    const isComplete =
      computedPercent !== undefined
        ? computedPercent >= 100
        : (dto.percentComplete ?? 0) >= 100;

    // Create progress entry
    await this.prisma.goalProgress.create({
      data: {
        goalId: id,
        previousValue: this.toDecimal(currentValue),
        newValue: new Prisma.Decimal(dto.newValue),
        percentComplete:
          percentComplete === undefined ? undefined : new Prisma.Decimal(percentComplete),
        notes: dto.notes,
        updatedById,
      },
    });

    // Update goal's current value
    const alreadyClosed = goal.status === GoalStatus.COMPLETED;
    const updatedGoal = await this.prisma.goal.update({
      where: { id },
      data: {
        currentValue: new Prisma.Decimal(dto.newValue),
        status: alreadyClosed ? GoalStatus.COMPLETED : GoalStatus.IN_PROGRESS,
        completedAt: alreadyClosed ? goal.completedAt : null,
        ...(alreadyClosed
          ? {}
          : {
              completionStatus: isComplete
                ? GoalCompletionStatus.PENDING_VERIFICATION
                : GoalCompletionStatus.NOT_SUBMITTED,
              completionSubmittedAt: isComplete ? new Date() : null,
            }),
      },
      include: {
        progressUpdates: {
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
      },
    });

    return this.normalizeGoal(updatedGoal);
  }

  async submitCompletion(id: string, employeeId: string, companyId?: string | null) {
    const goal = await this.findOne(id, companyId);
    if (goal.employeeId !== employeeId) {
      throw new ForbiddenException('Only the goal owner can submit it for verification');
    }
    if (goal.status !== GoalStatus.ACTIVE && goal.status !== GoalStatus.IN_PROGRESS) {
      throw new BadRequestException('Only an active goal can be submitted for verification');
    }
    const updated = await this.prisma.goal.update({
      where: { id },
      data: {
        status: GoalStatus.IN_PROGRESS,
        completionStatus: GoalCompletionStatus.PENDING_VERIFICATION,
        completionSubmittedAt: new Date(),
        completedAt: null,
      },
    });
    const owner = await this.prisma.employee.findUnique({
      where: { id: goal.employeeId },
      select: { companyId: true, reportingManagerId: true },
    });
    if (this.domainEvents && owner?.companyId && owner.reportingManagerId) {
      await this.domainEvents.enqueue(this.prisma, {
        companyId: owner.companyId,
        eventKey: 'goal.completion.submitted',
        idempotencyKey: `goal.completion.submitted:${id}:${updated.completionSubmittedAt?.toISOString()}`,
        payload: {
          recipientEmployeeIds: [owner.reportingManagerId],
          entityType: 'goal',
          entityId: id,
          link: '/performance/goals',
          variables: { title: goal.title },
        },
      });
      this.domainEvents.kick();
    }
    return this.normalizeGoal(updated);
  }

  async verifyCompletion(
    id: string,
    actor: GoalActorContext,
    dto: VerifyGoalCompletionDto,
    companyId?: string | null
  ) {
    const goal = await this.findOne(id, companyId);
    await this.assertActorCanManageEmployeeGoal(goal.employeeId, actor);
    if (actor.employeeId && goal.employeeId === String(actor.employeeId).trim()) {
      throw new ForbiddenException('Cannot approve your own request');
    }
    if (goal.completionStatus !== GoalCompletionStatus.PENDING_VERIFICATION) {
      throw new BadRequestException('This goal is not waiting for verification');
    }
    const approved = dto.decision === 'approve';
    const updated = await this.prisma.goal.update({
      where: { id },
      data: approved
        ? {
            status: GoalStatus.COMPLETED,
            completionStatus: GoalCompletionStatus.VERIFIED,
            completedAt: new Date(),
            completionVerifiedAt: new Date(),
            completionVerifiedById: actor.employeeId,
            completionNotes: dto.notes,
          }
        : {
            status: GoalStatus.IN_PROGRESS,
            completionStatus: GoalCompletionStatus.CHANGES_REQUESTED,
            completionNotes: dto.notes,
          },
    });
    const owner = await this.prisma.employee.findUnique({
      where: { id: goal.employeeId },
      select: { companyId: true, userId: true },
    });
    if (this.domainEvents && owner?.companyId) {
      await this.domainEvents.enqueue(this.prisma, {
        companyId: owner.companyId,
        eventKey: 'goal.completion.verified',
        idempotencyKey: `goal.completion.verified:${id}:${dto.decision}:${updated.updatedAt?.toISOString?.() ?? ''}`,
        actorUserId: actor.userId,
        payload: {
          recipientEmployeeIds: [goal.employeeId],
          actorUserId: actor.userId,
          actorEmployeeId: actor.employeeId,
          entityType: 'goal',
          entityId: id,
          link: '/performance/my-goals',
          variables: { title: goal.title, decision: dto.decision },
        },
      });
      this.domainEvents.kick();
    }
    return this.normalizeGoal(updated);
  }

  async rateGoal(
    id: string,
    dto: RateGoalDto,
    companyId?: string | null,
    actor?: GoalActorContext
  ) {
    const goal = await this.findOne(id, companyId);
    // BOLA: only the owner's direct/indirect manager (or HR/admin) may rate the goal.
    await this.assertActorCanManageEmployeeGoal(goal.employeeId, actor);
    // Segregation of duties: a manager-driven rating cannot target the actor's own goal.
    if (actor?.employeeId && goal.employeeId === String(actor.employeeId).trim()) {
      throw new ForbiddenException('Cannot approve your own request');
    }

    // Mass-assignment: the manager-driven rating endpoint must NOT be able to write
    // the employee's own self-rating. selfRating is set only by the goal owner.
    const ratedGoal = await this.prisma.goal.update({
      where: { id },
      data: {
        managerRating: dto.managerRating,
        finalRating: dto.finalRating,
      },
    });

    return this.normalizeGoal(ratedGoal);
  }

  async getMyGoals(employeeId: string, companyId?: string | null, actor?: GoalActorContext) {
    // BOLA: a non-HR manager may only read their own goals or those of their
    // direct/indirect reports — not any employee in the tenant.
    await this.assertActorCanManageEmployeeGoal(employeeId, actor);
    // SEC-021: Goal has no companyId column — when the caller targets another
    // employee by id, restrict to goals whose employee belongs to the actor's
    // company (do not leak cross-tenant goals).
    const goals = await this.prisma.goal.findMany({
      where: { employeeId, ...(companyId ? { employee: { companyId } } : {}) },
      include: {
        parentGoal: {
          select: { id: true, title: true },
        },
        progressUpdates: {
          orderBy: { createdAt: 'desc' },
          take: 8,
        },
        _count: {
          select: { progressUpdates: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return goals.map(goal => this.normalizeGoal(goal));
  }

  async getTeamGoals(managerId: string, companyId?: string | null, actor?: GoalActorContext) {
    // BOLA: a non-HR manager may only read the team of themselves or a manager who
    // reports (directly/indirectly) to them — not any manager in the tenant.
    await this.assertActorCanManageEmployeeGoal(managerId, actor);
    // Get direct reports
    const directReports = await this.prisma.employee.findMany({
      // SEC-021: only resolve reports within the actor's company so a manager id
      // from another tenant cannot expose that tenant's goals.
      where: { reportingManagerId: managerId, ...(companyId ? { companyId } : {}) },
      select: { id: true },
    });

    const employeeIds = directReports.map(e => e.id);

    const goals = await this.prisma.goal.findMany({
      where: {
        employeeId: { in: employeeIds },
        ...(companyId ? { employee: { companyId } } : {}),
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        parentGoal: {
          select: { id: true, title: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return goals.map(goal => this.normalizeGoal(goal));
  }

  async getDashboardStats(year?: number, companyId?: string | null) {
    const currentYear = year || new Date().getFullYear();
    const startDate = new Date(`${currentYear}-01-01`);
    const endDate = new Date(`${currentYear + 1}-01-01`);
    // SEC-021: scope dashboard aggregates via the employee relation (no companyId column).
    const scope: Prisma.GoalWhereInput = companyId ? { employee: { companyId } } : {};

    const [total, byStatus, byType, measurableGoals] = await Promise.all([
      this.prisma.goal.count({
        where: { ...scope, startDate: { gte: startDate, lt: endDate } },
      }),
      this.prisma.goal.groupBy({
        by: ['status'],
        where: { ...scope, startDate: { gte: startDate, lt: endDate } },
        _count: true,
      }),
      this.prisma.goal.groupBy({
        by: ['type'],
        where: { ...scope, startDate: { gte: startDate, lt: endDate } },
        _count: true,
      }),
      this.prisma.goal.findMany({
        where: {
          ...scope,
          startDate: { gte: startDate, lt: endDate },
          targetValue: { not: null },
        },
        select: {
          targetValue: true,
          currentValue: true,
        },
      }),
    ]);

    const byStatusMap = byStatus.reduce(
      (acc, item) => ({ ...acc, [item.status]: item._count }),
      {} as Record<string, number>
    );
    const measurableGoalRows = measurableGoals || [];
    const avgProgress =
      measurableGoalRows.length > 0
        ? Math.round(
            measurableGoalRows.reduce((sum, goal) => {
              const target = this.toNumber(goal.targetValue);
              if (target <= 0) {
                return sum;
              }
              const current = this.toNumber(goal.currentValue);
              return sum + Math.min(100, Math.max(0, (current / target) * 100));
            }, 0) / measurableGoalRows.length
          )
        : 0;

    return {
      total,
      byStatus: byStatusMap,
      byType: byType.reduce((acc, item) => ({ ...acc, [item.type]: item._count }), {}),
      totalGoals: total,
      activeGoals:
        (byStatusMap[GoalStatus.ACTIVE] || 0) + (byStatusMap[GoalStatus.IN_PROGRESS] || 0),
      completedGoals: byStatusMap[GoalStatus.COMPLETED] || 0,
      avgProgress,
    };
  }
}
