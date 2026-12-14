import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  ProjectLifecycleStatus,
  ProjectMilestoneStatus,
  ProjectResourceStatus,
  ProjectTaskPriority,
  ProjectTaskStatus,
  TimesheetEntrySource,
  TimesheetEntryStatus,
  TimesheetEntryType,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  CreateWeeklyTimesheetEntriesDto,
  CopyPreviousWeekDto,
  CreateProjectBudgetAllocationDto,
  CreateProjectDto,
  CreateProjectMilestoneDto,
  CreateProjectResourceAllocationDto,
  CreateProjectTaskDto,
  CreateTimesheetEntryDto,
  CreateTimesheetFavoriteDto,
  CreateTimesheetLockPeriodDto,
  ReviewTimesheetDto,
  StartTimesheetTimerDto,
  StopTimesheetTimerDto,
  TimesheetComplianceQueryDto,
  TimesheetReportQueryDto,
  UpdateProjectBudgetAllocationDto,
  UpdateProjectDto,
  UpdateProjectMilestoneDto,
  UpdateProjectResourceAllocationDto,
  UpdateProjectTaskDto,
  UpdateTimesheetEntryDto,
  UpdateTimesheetFavoriteDto,
  UpdateTimesheetLockPeriodDto,
} from './dto';
import { getRequiredNumberEnv } from '../../config/env.util';
import { Optional } from '@nestjs/common';
import { DomainEventsService } from '../notifications/domain-events.service';

type NumericLike = Prisma.Decimal | number | string | null | undefined;

export type ProjectsActorContext = {
  companyId?: string;
  employeeId?: string;
  userId?: string;
  roleCode?: string | null;
  isSuperAdmin?: boolean;
};

type PaginationInput = {
  page?: number;
  limit?: number;
};

@Injectable()
export class ProjectsService {
  private readonly lockAfterDays = getRequiredNumberEnv('TIMESHEET_LOCK_AFTER_DAYS');

  // Hard upper bound applied to every list/report query so a single request can never load an
  // unbounded number of rows into memory (DoS / latency guard). The shared PaginationDto already
  // caps an explicit `limit` at 100; this is the ceiling used when no page size is requested and
  // the absolute cap for report aggregations that reduce in memory.
  private static readonly MAX_LIST_TAKE = 200;
  private static readonly MAX_REPORT_ROWS = 50000;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly domainEvents?: DomainEventsService
  ) {}

  /**
   * Resolve { skip, take } for a list query. Always returns a bounded `take`: an explicit
   * page/limit is honoured (limit clamped to MAX_LIST_TAKE), otherwise the first page of
   * MAX_LIST_TAKE rows is returned so the result set is never unbounded.
   */
  private resolveListBounds(pagination?: PaginationInput): { skip: number; take: number } {
    const rawLimit = pagination?.limit;
    const take =
      rawLimit && Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), ProjectsService.MAX_LIST_TAKE)
        : ProjectsService.MAX_LIST_TAKE;
    const rawPage = pagination?.page;
    const page = rawPage && Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
    return { skip: (page - 1) * take, take };
  }

  private toNumber(value: NumericLike): number {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private toDate(value: string | Date): Date {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid date provided');
    }
    return parsed;
  }

  private normalizeDateOnly(value: Date): Date {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }

  private ensureDateRange(
    start?: Date,
    end?: Date,
    message = 'Start date cannot be after end date'
  ) {
    if (start && end && start.getTime() > end.getTime()) {
      throw new BadRequestException(message);
    }
  }

  private normalizeRoleCode(actor?: ProjectsActorContext): string {
    return String(actor?.roleCode || '')
      .trim()
      .toUpperCase();
  }

  /**
   * Platform-global (tenant-unbound) super admin only. This is the sole break-glass that skips
   * company checks (ARCHITECTURE.md "Authorization"). A tenant-bound SUPER_ADMIN role is a
   * company-wide administrator of its own tenant, handled by isPrivilegedProjectsActor.
   */
  private isSuperAdminActor(actor?: ProjectsActorContext): boolean {
    return actor?.isSuperAdmin === true;
  }

  /** Company-wide project administrator: platform super admin, tenant SUPER_ADMIN, HR_ADMIN. */
  private isPrivilegedProjectsActor(actor?: ProjectsActorContext): boolean {
    if (this.isSuperAdminActor(actor)) {
      return true;
    }

    const roleCode = this.normalizeRoleCode(actor);
    return roleCode === 'SUPER_ADMIN' || roleCode === 'HR_ADMIN';
  }

  /** The actor is the project's assigned manager (Project.managerEmployeeId). */
  private isProjectManagerOf(
    project: { managerEmployeeId?: string | null },
    actor?: ProjectsActorContext
  ): boolean {
    const actorEmployeeId = String(actor?.employeeId || '').trim();
    return Boolean(actorEmployeeId) && project.managerEmployeeId === actorEmployeeId;
  }

  /**
   * Who may change a project and its tasks, milestones, team and budget, and who may see its
   * financial data (budget, budget lines, hourly rates, billing amounts): company-wide project
   * administrators and the project's own manager. Holding the MANAGER role is not enough.
   * No actor means a trusted internal caller (no HTTP request).
   */
  private canManageProject(
    project: { managerEmployeeId?: string | null },
    actor?: ProjectsActorContext
  ): boolean {
    if (!actor) {
      return true;
    }
    return this.isPrivilegedProjectsActor(actor) || this.isProjectManagerOf(project, actor);
  }

  private canViewProjectFinancials(
    project: { managerEmployeeId?: string | null },
    actor?: ProjectsActorContext
  ): boolean {
    return this.canManageProject(project, actor);
  }

  private isTeamTimesheetReviewer(actor?: ProjectsActorContext): boolean {
    const roleCode = this.normalizeRoleCode(actor);
    return roleCode === 'MANAGER' || roleCode === 'HR_MANAGER';
  }

  private canViewCompanyWideTimesheetData(actor?: ProjectsActorContext): boolean {
    return this.isPrivilegedProjectsActor(actor);
  }

  /**
   * Only company-wide project administrators see every project. MANAGER and HR_MANAGER see the
   * projects they manage plus projects their team works on; everyone else sees projects they
   * manage, are allocated to, are assigned tasks on, or have logged time against.
   */
  private canSeeAllCompanyProjects(actor?: ProjectsActorContext): boolean {
    return this.isPrivilegedProjectsActor(actor);
  }

  private async resolveVisibleProjectWhere(
    companyId: string,
    actor?: ProjectsActorContext
  ): Promise<{
    companyId: string;
    OR?: Array<Record<string, unknown>>;
  }> {
    if (!actor || this.canSeeAllCompanyProjects(actor)) {
      return { companyId };
    }

    const actorEmployeeId = String(actor.employeeId || '').trim();
    if (!actorEmployeeId) {
      return {
        companyId,
        OR: [{ id: { in: [] as string[] } }],
      };
    }

    if (this.isTeamTimesheetReviewer(actor)) {
      const teamIds = await this.listTeamEmployeeIds(companyId, actorEmployeeId);
      return {
        companyId,
        OR: [
          { managerEmployeeId: actorEmployeeId },
          { resourceAllocations: { some: { employeeId: { in: teamIds } } } },
          { tasks: { some: { assigneeEmployeeId: { in: teamIds } } } },
          { timesheets: { some: { employeeId: { in: teamIds } } } },
        ],
      };
    }

    return {
      companyId,
      OR: [
        { managerEmployeeId: actorEmployeeId },
        { resourceAllocations: { some: { employeeId: actorEmployeeId } } },
        { tasks: { some: { assigneeEmployeeId: actorEmployeeId } } },
        { timesheets: { some: { employeeId: actorEmployeeId } } },
      ],
    };
  }

  /**
   * By-id read guard used by every project-scoped route (detail, tasks, milestones, team,
   * budget, tracking). Applies the same visibility rule as the list so a project UUID alone
   * grants nothing. Cross-company and out-of-scope projects are both reported as 404 so their
   * existence is not leaked.
   */
  private async ensureProjectReadable(projectId: string, actor?: ProjectsActorContext) {
    const project = await this.ensureProjectInActorCompany(projectId, actor);
    if (!actor || this.canSeeAllCompanyProjects(actor) || this.isProjectManagerOf(project, actor)) {
      return project;
    }

    const visibilityWhere = await this.resolveVisibleProjectWhere(project.companyId, actor);
    const visible = await this.prisma.project.findFirst({
      where: { ...visibilityWhere, id: project.id },
      select: { id: true },
    });
    if (!visible) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  /**
   * Mutation guard: the project must be readable (404 otherwise), then the actor must manage it
   * (403 otherwise, since the project's existence is already known to a reader).
   */
  private async ensureProjectManageable(
    projectId: string,
    actor?: ProjectsActorContext,
    message = 'Only the project manager or an HR administrator can change this project'
  ) {
    const project = await this.ensureProjectReadable(projectId, actor);
    if (!this.canManageProject(project, actor)) {
      throw new ForbiddenException(message);
    }
    return project;
  }

  /** Timesheet entries, timers and favorites may only reference projects the actor can see. */
  private async ensureProjectUsableForTimesheet(
    projectId: string | undefined | null,
    actor?: ProjectsActorContext
  ) {
    if (!projectId || !actor) {
      return;
    }
    await this.ensureProjectReadable(projectId, actor);
  }

  private static readonly PROJECT_FINANCIAL_FIELDS = ['budget', 'budgetUtilized'] as const;
  private static readonly ALLOCATION_DETAIL_FIELDS = [
    'allocationPercent',
    'plannedHours',
    'actualHours',
    'notes',
  ] as const;

  private omitKeys<T extends Record<string, unknown>>(row: T, keys: readonly string[]): T {
    const copy = { ...row } as Record<string, unknown>;
    for (const key of keys) {
      delete copy[key];
    }
    return copy as T;
  }

  /** Removes budget figures from a project row the actor may not see financially. */
  private redactProjectFinancials<T extends { managerEmployeeId?: string | null }>(
    project: T,
    actor?: ProjectsActorContext
  ): T {
    if (this.canViewProjectFinancials(project, actor)) {
      return project;
    }
    return this.omitKeys(
      project as unknown as Record<string, unknown>,
      ProjectsService.PROJECT_FINANCIAL_FIELDS
    ) as unknown as T;
  }

  /**
   * Team roster rows are visible to anyone who can read the project. Hourly rates are financial
   * and only shown to managers of the project; allocation details (%, planned/actual hours,
   * notes) are shown to managers, to the allocated employee and to that employee's reporting
   * manager.
   */
  private async redactResourceAllocations<
    T extends { employeeId: string; hourlyRate?: unknown },
  >(
    project: { companyId: string; managerEmployeeId?: string | null },
    rows: T[],
    actor?: ProjectsActorContext
  ): Promise<T[]> {
    if (this.canManageProject(project, actor)) {
      return rows;
    }
    const actorEmployeeId = String(actor?.employeeId || '').trim();
    const detailEmployeeIds = new Set<string>(actorEmployeeId ? [actorEmployeeId] : []);
    if (actorEmployeeId && this.isTeamTimesheetReviewer(actor)) {
      (await this.listTeamEmployeeIds(project.companyId, actorEmployeeId)).forEach(id =>
        detailEmployeeIds.add(id)
      );
    }
    return rows.map(row => {
      const hidden: string[] = ['hourlyRate'];
      if (!detailEmployeeIds.has(row.employeeId)) {
        hidden.push(...ProjectsService.ALLOCATION_DETAIL_FIELDS);
      }
      return this.omitKeys(row as unknown as Record<string, unknown>, hidden) as unknown as T;
    });
  }

  /** Project ids whose billing amounts a non-administrator may see (the projects they manage). */
  private async listManagedProjectIds(companyId: string, actor: ProjectsActorContext) {
    const actorEmployeeId = String(actor.employeeId || '').trim();
    if (!actorEmployeeId) {
      return [] as string[];
    }
    const rows = await this.prisma.project.findMany({
      where: { companyId, managerEmployeeId: actorEmployeeId },
      select: { id: true },
    });
    return rows.map(row => row.id);
  }

  private async listTeamEmployeeIds(
    companyId: string,
    managerEmployeeId: string
  ): Promise<string[]> {
    const reportees = await this.prisma.employee.findMany({
      where: { companyId, reportingManagerId: managerEmployeeId },
      select: { id: true },
    });
    return [managerEmployeeId, ...reportees.map(row => row.id)];
  }

  private async resolveTimesheetEmployeeWhere(
    requestedEmployeeId: string | undefined,
    actor: ProjectsActorContext | undefined,
    companyId: string
  ): Promise<{ employeeId?: string | { in: string[] } }> {
    const normalizedRequested = String(requestedEmployeeId || '').trim() || undefined;
    if (!actor) {
      return normalizedRequested ? { employeeId: normalizedRequested } : {};
    }

    if (this.canViewCompanyWideTimesheetData(actor)) {
      return normalizedRequested ? { employeeId: normalizedRequested } : {};
    }

    if (this.isTeamTimesheetReviewer(actor)) {
      const actorEmployeeId = this.requireActorEmployeeId(
        actor,
        'Employee profile is required to access team timesheet records'
      );
      const teamIds = await this.listTeamEmployeeIds(companyId, actorEmployeeId);
      if (normalizedRequested) {
        if (!teamIds.includes(normalizedRequested)) {
          throw new ForbiddenException('You can only access timesheet records for your team');
        }
        return { employeeId: normalizedRequested };
      }
      return { employeeId: { in: teamIds } };
    }

    const actorEmployeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required to access your timesheet records'
    );
    if (normalizedRequested && normalizedRequested !== actorEmployeeId) {
      throw new ForbiddenException('You can only access your own timesheet records');
    }
    return { employeeId: actorEmployeeId };
  }

  private requireActorEmployeeId(
    actor?: ProjectsActorContext,
    message = 'Employee profile is required for this operation'
  ): string {
    const employeeId = String(actor?.employeeId || '').trim();
    if (!employeeId) {
      throw new ForbiddenException(message);
    }
    return employeeId;
  }

  private assertCompanyAccess(companyId: string, actor?: ProjectsActorContext): void {
    if (!actor || this.isSuperAdminActor(actor)) {
      return;
    }

    const actorCompanyId = String(actor.companyId || '').trim();
    if (!actorCompanyId) {
      throw new ForbiddenException('Company context is required for this operation');
    }
    if (actorCompanyId !== companyId) {
      throw new ForbiddenException('companyId does not match your company context');
    }
  }

  private resolveTargetEmployeeId(
    requestedEmployeeId: string | undefined,
    actor?: ProjectsActorContext,
    allowPrivilegedOverride = true
  ): string {
    const normalizedRequested = String(requestedEmployeeId || '').trim();
    if (!actor) {
      if (!normalizedRequested) {
        throw new BadRequestException('employeeId is required');
      }
      return normalizedRequested;
    }

    const actorEmployeeId = String(actor.employeeId || '').trim();
    if (allowPrivilegedOverride && this.isPrivilegedProjectsActor(actor)) {
      if (normalizedRequested) {
        return normalizedRequested;
      }
      if (actorEmployeeId) {
        return actorEmployeeId;
      }
      throw new ForbiddenException('Employee profile is required for this operation');
    }

    if (!actorEmployeeId) {
      throw new ForbiddenException('Employee profile is required for this operation');
    }
    if (normalizedRequested && normalizedRequested !== actorEmployeeId) {
      throw new ForbiddenException('You can only act on your own timesheet records');
    }
    return actorEmployeeId;
  }

  private employeeIdWhere(
    clause: { employeeId?: string | { in: string[] } }
  ): { employeeId?: string | { in: string[] } } {
    return clause.employeeId ? { employeeId: clause.employeeId } : {};
  }

  private ensureTimesheetEntryAccess(
    entry: { employeeId: string; companyId: string },
    actor?: ProjectsActorContext,
    message = 'You can only manage your own timesheet entries.'
  ) {
    if (!actor) {
      return;
    }

    this.assertCompanyAccess(entry.companyId, actor);
    if (this.isPrivilegedProjectsActor(actor)) {
      return;
    }

    const actorEmployeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required for this operation'
    );
    if (entry.employeeId !== actorEmployeeId) {
      throw new ForbiddenException(message);
    }
  }

  private ensureFavoriteAccess(
    favorite: { employeeId: string; companyId: string },
    actor?: ProjectsActorContext
  ) {
    if (!actor) {
      return;
    }

    this.assertCompanyAccess(favorite.companyId, actor);
    if (this.isPrivilegedProjectsActor(actor)) {
      return;
    }

    const actorEmployeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required for this operation'
    );
    if (favorite.employeeId !== actorEmployeeId) {
      throw new ForbiddenException('You can only manage your own timesheet favorites.');
    }
  }

  private normalizeNonProjectTimeType(
    entryType: TimesheetEntryType,
    nonProjectTimeType?: string | null
  ) {
    if (entryType === TimesheetEntryType.PROJECT) {
      if (String(nonProjectTimeType || '').trim()) {
        throw new BadRequestException('nonProjectTimeType is only allowed for non-project entries');
      }
      return null;
    }

    return String(nonProjectTimeType || '').trim() || entryType;
  }

  private hasOwn<T extends object>(value: T, key: keyof T): boolean {
    return Object.prototype.hasOwnProperty.call(value, key);
  }

  private async ensureEmployeeInCompany(companyId: string, employeeId?: string) {
    if (!employeeId) {
      return;
    }
    const exists = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Invalid employeeId for company');
    }
  }

  private async ensureDepartmentInCompany(companyId: string, departmentId?: string) {
    if (!departmentId) {
      return;
    }
    const exists = await this.prisma.department.findFirst({
      where: { id: departmentId, companyId },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Invalid departmentId for company');
    }
  }

  private async ensureProjectExists(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  /**
   * Tenant guard for by-id project access. Project/Task/Milestone/Allocation are
   * addressed directly by id (UUID) from the controller, so without verifying the
   * owning project's company against the actor a user could read/mutate another
   * tenant's project by guessing its id. Surfaced as NotFound (not Forbidden) so
   * the existence of another tenant's project is not leaked. Super-admins pass.
   */
  private assertProjectInActorCompany(
    project: { companyId: string },
    actor?: ProjectsActorContext
  ): void {
    if (!actor || this.isSuperAdminActor(actor)) {
      return;
    }
    const actorCompanyId = String(actor.companyId || '').trim();
    if (!actorCompanyId || actorCompanyId !== project.companyId) {
      throw new NotFoundException('Project not found');
    }
  }

  private async ensureProjectInActorCompany(projectId: string, actor?: ProjectsActorContext) {
    const project = await this.ensureProjectExists(projectId);
    this.assertProjectInActorCompany(project, actor);
    return project;
  }

  private async ensureTaskExists(taskId: string) {
    const task = await this.prisma.projectTask.findUnique({ where: { id: taskId } });
    if (!task) {
      throw new NotFoundException('Project task not found');
    }
    return task;
  }

  private async ensureProjectParentIsValid(
    projectId: string | undefined,
    parentProjectId: string,
    companyId: string
  ) {
    if (projectId && projectId === parentProjectId) {
      throw new BadRequestException('Project cannot be parent of itself');
    }

    let cursor = await this.ensureProjectExists(parentProjectId);
    if (cursor.companyId !== companyId) {
      throw new BadRequestException('Parent project must belong to same company');
    }

    const visited = new Set<string>([cursor.id]);
    while (cursor.parentProjectId) {
      if (projectId && cursor.parentProjectId === projectId) {
        throw new BadRequestException('Parent project cannot be a descendant of current project');
      }
      if (visited.has(cursor.parentProjectId)) {
        throw new BadRequestException('Invalid project hierarchy: cyclic parent chain detected');
      }
      cursor = await this.ensureProjectExists(cursor.parentProjectId);
      if (cursor.companyId !== companyId) {
        throw new BadRequestException('Parent project hierarchy must belong to same company');
      }
      visited.add(cursor.id);
    }
  }

  private async ensureParentTaskIsValid(
    projectId: string,
    taskId: string | undefined,
    parentTaskId: string
  ) {
    if (taskId && taskId === parentTaskId) {
      throw new BadRequestException('Task cannot be parent of itself');
    }

    let cursor = await this.ensureTaskExists(parentTaskId);
    if (cursor.projectId !== projectId) {
      throw new BadRequestException('Parent task must belong to same project');
    }

    const visited = new Set<string>([cursor.id]);
    while (cursor.parentTaskId) {
      if (taskId && cursor.parentTaskId === taskId) {
        throw new BadRequestException('Parent task cannot be a descendant of current task');
      }
      if (visited.has(cursor.parentTaskId)) {
        throw new BadRequestException('Invalid task hierarchy: cyclic parent chain detected');
      }
      cursor = await this.ensureTaskExists(cursor.parentTaskId);
      if (cursor.projectId !== projectId) {
        throw new BadRequestException('Parent task hierarchy must belong to same project');
      }
      visited.add(cursor.id);
    }
  }

  private async ensureWorkDateIsEditable(companyId: string, workDate: Date): Promise<void> {
    const normalized = this.normalizeDateOnly(workDate);

    if (this.lockAfterDays >= 0) {
      const today = this.normalizeDateOnly(new Date());
      const elapsedDays = Math.floor(
        (today.getTime() - normalized.getTime()) / (1000 * 60 * 60 * 24)
      );
      if (elapsedDays > this.lockAfterDays) {
        throw new BadRequestException(
          `Timesheet lock period exceeded. Entries older than ${this.lockAfterDays} days are locked.`
        );
      }
    }

    const activeLock = await this.prisma.timesheetLockPeriod.findFirst({
      where: {
        companyId,
        isLocked: true,
        periodStart: { lte: normalized },
        periodEnd: { gte: normalized },
      },
      select: { id: true },
    });
    if (activeLock) {
      throw new BadRequestException('Timesheet is locked for the selected period');
    }
  }

  private deriveEntryType(
    dto: CreateTimesheetEntryDto | CreateWeeklyTimesheetEntriesDto | UpdateTimesheetEntryDto
  ): TimesheetEntryType {
    if (dto.entryType) {
      return dto.entryType;
    }
    if (dto.isNonProjectTime) {
      return TimesheetEntryType.OTHER;
    }
    return TimesheetEntryType.PROJECT;
  }

  private async syncProjectAggregates(projectId: string) {
    const [tasks, milestones, timeSums, budgetSums, plannedResourceSums] = await Promise.all([
      this.prisma.projectTask.findMany({
        where: { projectId },
        select: { id: true, progressPercent: true, status: true },
      }),
      this.prisma.projectMilestone.findMany({
        where: { projectId },
        select: { progressPercent: true, weight: true, status: true },
      }),
      this.prisma.timesheetEntry.aggregate({
        where: {
          projectId,
          status: {
            notIn: [TimesheetEntryStatus.REJECTED, TimesheetEntryStatus.REVISION_REQUESTED],
          },
        },
        _sum: { hours: true },
      }),
      this.prisma.projectBudgetAllocation.aggregate({
        where: { projectId },
        _sum: { allocatedAmount: true, utilizedAmount: true },
      }),
      this.prisma.projectResourceAllocation.aggregate({
        where: {
          projectId,
          status: { in: [ProjectResourceStatus.PLANNED, ProjectResourceStatus.ACTIVE] },
        },
        _sum: { plannedHours: true },
      }),
    ]);

    const billableHoursAgg = await this.prisma.timesheetEntry.aggregate({
      where: {
        projectId,
        isBillable: true,
        status: {
          notIn: [TimesheetEntryStatus.REJECTED, TimesheetEntryStatus.REVISION_REQUESTED],
        },
      },
      _sum: { hours: true },
    });

    const nonBillableHoursAgg = await this.prisma.timesheetEntry.aggregate({
      where: {
        projectId,
        isBillable: false,
        status: {
          notIn: [TimesheetEntryStatus.REJECTED, TimesheetEntryStatus.REVISION_REQUESTED],
        },
      },
      _sum: { hours: true },
    });

    const taskProgress =
      tasks.length > 0
        ? tasks.reduce((sum, row) => sum + this.toNumber(row.progressPercent), 0) / tasks.length
        : 0;

    const milestoneWeight = milestones.reduce((sum, row) => sum + this.toNumber(row.weight), 0);
    const milestoneProgress =
      milestoneWeight > 0
        ? (milestones.reduce(
            (sum, row) =>
              sum + this.toNumber(row.weight) * (this.toNumber(row.progressPercent) / 100),
            0
          ) *
            100) /
          milestoneWeight
        : 0;

    const combinedProgress =
      tasks.length > 0 && milestones.length > 0
        ? taskProgress * 0.7 + milestoneProgress * 0.3
        : tasks.length > 0
          ? taskProgress
          : milestoneProgress;

    const plannedResourceHours = this.toNumber(plannedResourceSums._sum.plannedHours);
    const actualResourceHours = this.toNumber(timeSums._sum.hours);
    const resourceUtilizationPercent =
      plannedResourceHours > 0 ? (actualResourceHours / plannedResourceHours) * 100 : 0;

    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        actualHours: this.toNumber(timeSums._sum.hours),
        billableHours: this.toNumber(billableHoursAgg._sum.hours),
        nonBillableHours: this.toNumber(nonBillableHoursAgg._sum.hours),
        budgetUtilized: this.toNumber(budgetSums._sum.utilizedAmount),
        progressPercent: Number(combinedProgress.toFixed(2)),
        resourceUtilizationPercent: Number(resourceUtilizationPercent.toFixed(2)),
      },
    });

    const taskHours = await this.prisma.timesheetEntry.groupBy({
      by: ['taskId'],
      where: {
        projectId,
        taskId: { not: null },
        status: {
          notIn: [TimesheetEntryStatus.REJECTED, TimesheetEntryStatus.REVISION_REQUESTED],
        },
      },
      _sum: { hours: true },
    });
    const taskHoursById = new Map(
      taskHours
        .filter(row => row.taskId)
        .map(row => [row.taskId as string, this.toNumber(row._sum.hours)])
    );
    await Promise.all(
      tasks.map(task =>
        this.prisma.projectTask.update({
          where: { id: task.id },
          data: { loggedHours: taskHoursById.get(task.id) ?? 0 },
        })
      )
    );
  }

  async createProject(dto: CreateProjectDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(dto.companyId, actor);
    if (actor && !this.isPrivilegedProjectsActor(actor)) {
      // A non-administrator (MANAGER role) can only create projects they will manage
      // themselves. Naming someone else as project manager is an HR administrator action.
      const actorEmployeeId = this.requireActorEmployeeId(
        actor,
        'Employee profile is required to create a project'
      );
      const requestedManagerId = String(dto.managerEmployeeId || '').trim();
      if (requestedManagerId && requestedManagerId !== actorEmployeeId) {
        throw new ForbiddenException(
          'Only an HR administrator can assign another employee as project manager'
        );
      }
      dto = { ...dto, managerEmployeeId: actorEmployeeId };
      if (dto.parentProjectId) {
        await this.ensureProjectManageable(
          dto.parentProjectId,
          actor,
          'You can only create sub-projects under projects you manage'
        );
      }
    }

    const startDate = dto.startDate ? this.toDate(dto.startDate) : undefined;
    const endDate = dto.endDate ? this.toDate(dto.endDate) : undefined;
    const actualStartDate = dto.actualStartDate ? this.toDate(dto.actualStartDate) : undefined;
    const actualEndDate = dto.actualEndDate ? this.toDate(dto.actualEndDate) : undefined;

    this.ensureDateRange(startDate, endDate, 'Project startDate cannot be after endDate');
    this.ensureDateRange(
      actualStartDate,
      actualEndDate,
      'Project actualStartDate cannot be after actualEndDate'
    );

    if (dto.parentProjectId) {
      await this.ensureProjectParentIsValid(undefined, dto.parentProjectId, dto.companyId);
    }
    await this.ensureEmployeeInCompany(dto.companyId, dto.managerEmployeeId);

    return this.prisma.project.create({
      data: {
        companyId: dto.companyId,
        code: dto.code,
        name: dto.name,
        description: dto.description,
        parentProjectId: dto.parentProjectId,
        managerEmployeeId: dto.managerEmployeeId,
        startDate,
        endDate,
        actualStartDate,
        actualEndDate,
        budget: dto.budget,
        plannedHours: dto.plannedHours,
        status: dto.status ?? ProjectLifecycleStatus.PLANNED,
      },
    });
  }

  async findProjects(
    companyId: string,
    status?: ProjectLifecycleStatus,
    pagination?: PaginationInput,
    actor?: ProjectsActorContext
  ) {
    this.assertCompanyAccess(companyId, actor);
    const { skip, take } = this.resolveListBounds(pagination);
    const visibilityWhere = await this.resolveVisibleProjectWhere(companyId, actor);
    const projects = await this.prisma.project.findMany({
      where: {
        ...visibilityWhere,
        ...(status ? { status } : {}),
      },
      include: {
        _count: {
          select: {
            tasks: true,
            milestones: true,
            resourceAllocations: true,
            budgetAllocations: true,
            timesheets: true,
          },
        },
      },
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
      skip,
      take,
    });
    return projects.map(project => this.redactProjectFinancials(project, actor));
  }

  async findProjectHierarchy(companyId: string, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(companyId, actor);
    const visibilityWhere = await this.resolveVisibleProjectWhere(companyId, actor);
    const projects = await this.prisma.project.findMany({
      where: visibilityWhere,
      orderBy: [{ name: 'asc' }],
    });

    const byId = new Map(
      projects.map(project => [
        project.id,
        {
          ...this.redactProjectFinancials(project, actor),
          children: [] as Array<Record<string, unknown>>,
        },
      ])
    );

    const roots: Array<Record<string, unknown>> = [];
    byId.forEach(node => {
      if (node.parentProjectId && byId.has(node.parentProjectId)) {
        byId.get(node.parentProjectId)?.children.push(node);
      } else {
        roots.push(node);
      }
    });

    return roots;
  }

  /** Unredacted project with children. Callers must have authorized the actor already. */
  private async loadProjectWithDetails(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        tasks: { orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }] },
        milestones: { orderBy: [{ targetDate: 'asc' }, { createdAt: 'asc' }] },
        resourceAllocations: { orderBy: [{ startDate: 'asc' }] },
        budgetAllocations: { orderBy: [{ category: 'asc' }] },
      },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  async findProjectById(id: string, actor?: ProjectsActorContext) {
    await this.ensureProjectReadable(id, actor);
    const project = await this.loadProjectWithDetails(id);
    if (this.canViewProjectFinancials(project, actor)) {
      return project;
    }
    const { budgetAllocations: _budgetAllocations, ...rest } = project;
    return {
      ...this.redactProjectFinancials(rest, actor),
      resourceAllocations: await this.redactResourceAllocations(
        project,
        project.resourceAllocations,
        actor
      ),
    };
  }

  async updateProject(id: string, dto: UpdateProjectDto, actor?: ProjectsActorContext) {
    const existing = await this.ensureProjectManageable(id, actor);
    if (
      actor &&
      !this.isPrivilegedProjectsActor(actor) &&
      dto.managerEmployeeId !== undefined &&
      dto.managerEmployeeId !== existing.managerEmployeeId
    ) {
      throw new ForbiddenException(
        'Only an HR administrator can change the project manager'
      );
    }
    if (dto.parentProjectId && actor && !this.isPrivilegedProjectsActor(actor)) {
      await this.ensureProjectManageable(
        dto.parentProjectId,
        actor,
        'You can only move a project under a project you manage'
      );
    }

    const startDate = dto.startDate ? this.toDate(dto.startDate) : undefined;
    const endDate = dto.endDate ? this.toDate(dto.endDate) : undefined;
    const actualStartDate = dto.actualStartDate ? this.toDate(dto.actualStartDate) : undefined;
    const actualEndDate = dto.actualEndDate ? this.toDate(dto.actualEndDate) : undefined;

    this.ensureDateRange(startDate, endDate, 'Project startDate cannot be after endDate');
    this.ensureDateRange(
      actualStartDate,
      actualEndDate,
      'Project actualStartDate cannot be after actualEndDate'
    );

    if (dto.parentProjectId) {
      await this.ensureProjectParentIsValid(id, dto.parentProjectId, existing.companyId);
    }
    await this.ensureEmployeeInCompany(existing.companyId, dto.managerEmployeeId);

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        code: dto.code,
        name: dto.name,
        description: dto.description,
        parentProjectId: dto.parentProjectId,
        managerEmployeeId: dto.managerEmployeeId,
        startDate,
        endDate,
        actualStartDate,
        actualEndDate,
        budget: dto.budget,
        plannedHours: dto.plannedHours,
        status: dto.status,
      },
    });

    await this.syncProjectAggregates(id);
    return updated;
  }

  async createProjectTask(
    projectId: string,
    dto: CreateProjectTaskDto,
    actor?: ProjectsActorContext
  ) {
    const project = await this.ensureProjectManageable(projectId, actor);
    if (project.companyId !== dto.companyId) {
      throw new BadRequestException('Company mismatch for project task');
    }

    const startDate = dto.startDate ? this.toDate(dto.startDate) : undefined;
    const dueDate = dto.dueDate ? this.toDate(dto.dueDate) : undefined;
    this.ensureDateRange(startDate, dueDate, 'Task startDate cannot be after dueDate');

    if (dto.parentTaskId) {
      await this.ensureParentTaskIsValid(projectId, undefined, dto.parentTaskId);
    }
    await this.ensureEmployeeInCompany(project.companyId, dto.assigneeEmployeeId);

    const task = await this.prisma.projectTask.create({
      data: {
        companyId: dto.companyId,
        projectId,
        parentTaskId: dto.parentTaskId,
        title: dto.title,
        code: dto.code,
        description: dto.description,
        status: dto.status ?? ProjectTaskStatus.TODO,
        priority: dto.priority ?? ProjectTaskPriority.MEDIUM,
        startDate,
        dueDate,
        estimatedHours: dto.estimatedHours,
        progressPercent: dto.progressPercent ?? 0,
        assigneeEmployeeId: dto.assigneeEmployeeId,
        isMilestone: dto.isMilestone ?? false,
        isBillable: dto.isBillable ?? true,
      },
    });

    await this.syncProjectAggregates(projectId);
    if (this.domainEvents && task.assigneeEmployeeId && task.companyId) {
      await this.domainEvents.enqueue(this.prisma, {
        companyId: task.companyId,
        eventKey: 'project.assigned',
        idempotencyKey: `project.assigned:${task.id}:${task.assigneeEmployeeId}`,
        payload: {
          recipientEmployeeIds: [task.assigneeEmployeeId],
          entityType: 'project_task',
          entityId: task.id,
          link: '/projects',
          variables: { title: task.title },
        },
      });
      this.domainEvents.kick();
    }
    return task;
  }

  async findProjectTasks(
    projectId: string,
    status?: ProjectTaskStatus,
    assigneeEmployeeId?: string,
    pagination?: PaginationInput,
    actor?: ProjectsActorContext
  ) {
    await this.ensureProjectReadable(projectId, actor);
    const { skip, take } = this.resolveListBounds(pagination);
    return this.prisma.projectTask.findMany({
      where: {
        projectId,
        ...(status ? { status } : {}),
        ...(assigneeEmployeeId ? { assigneeEmployeeId } : {}),
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      skip,
      take,
    });
  }

  async updateProjectTask(
    projectId: string,
    taskId: string,
    dto: UpdateProjectTaskDto,
    actor?: ProjectsActorContext
  ) {
    await this.ensureProjectManageable(projectId, actor);
    const task = await this.prisma.projectTask.findFirst({ where: { id: taskId, projectId } });
    if (!task) {
      throw new NotFoundException('Project task not found');
    }
    await this.ensureEmployeeInCompany(task.companyId, dto.assigneeEmployeeId);
    const startDate = dto.startDate ? this.toDate(dto.startDate) : undefined;
    const dueDate = dto.dueDate ? this.toDate(dto.dueDate) : undefined;
    this.ensureDateRange(startDate, dueDate, 'Task startDate cannot be after dueDate');
    if (dto.parentTaskId) {
      await this.ensureParentTaskIsValid(projectId, taskId, dto.parentTaskId);
    }

    const nextStatus = dto.status ?? task.status;
    const nextProgress = dto.progressPercent ?? this.toNumber(task.progressPercent);
    const shouldComplete = nextStatus === ProjectTaskStatus.DONE || nextProgress >= 100;

    const updated = await this.prisma.projectTask.update({
      where: { id: taskId },
      data: {
        title: dto.title,
        code: dto.code,
        description: dto.description,
        parentTaskId: dto.parentTaskId,
        status: shouldComplete ? ProjectTaskStatus.DONE : dto.status,
        priority: dto.priority,
        startDate,
        dueDate,
        estimatedHours: dto.estimatedHours,
        progressPercent: shouldComplete ? 100 : dto.progressPercent,
        assigneeEmployeeId: dto.assigneeEmployeeId,
        isMilestone: dto.isMilestone,
        isBillable: dto.isBillable,
        completedAt: shouldComplete ? new Date() : dto.status ? null : undefined,
      },
    });

    await this.syncProjectAggregates(projectId);
    return updated;
  }

  async createProjectMilestone(
    projectId: string,
    dto: CreateProjectMilestoneDto,
    actor?: ProjectsActorContext
  ) {
    const project = await this.ensureProjectManageable(projectId, actor);
    if (project.companyId !== dto.companyId) {
      throw new BadRequestException('Company mismatch for project milestone');
    }
    const targetDate = dto.targetDate ? this.toDate(dto.targetDate) : undefined;
    const completedDate = dto.completedDate ? this.toDate(dto.completedDate) : undefined;
    this.ensureDateRange(
      targetDate,
      completedDate,
      'Milestone targetDate cannot be after completedDate'
    );

    const milestone = await this.prisma.projectMilestone.create({
      data: {
        companyId: dto.companyId,
        projectId,
        name: dto.name,
        description: dto.description,
        targetDate,
        completedDate,
        status: dto.status ?? ProjectMilestoneStatus.PENDING,
        progressPercent: dto.progressPercent ?? 0,
        weight: dto.weight ?? 1,
        notes: dto.notes,
      },
    });
    await this.syncProjectAggregates(projectId);
    return milestone;
  }

  async findProjectMilestones(
    projectId: string,
    status?: ProjectMilestoneStatus,
    pagination?: PaginationInput,
    actor?: ProjectsActorContext
  ) {
    await this.ensureProjectReadable(projectId, actor);
    const { skip, take } = this.resolveListBounds(pagination);
    return this.prisma.projectMilestone.findMany({
      where: {
        projectId,
        ...(status ? { status } : {}),
      },
      orderBy: [{ targetDate: 'asc' }, { createdAt: 'asc' }],
      skip,
      take,
    });
  }

  async updateProjectMilestone(
    projectId: string,
    milestoneId: string,
    dto: UpdateProjectMilestoneDto,
    actor?: ProjectsActorContext
  ) {
    await this.ensureProjectManageable(projectId, actor);
    const milestone = await this.prisma.projectMilestone.findFirst({
      where: { id: milestoneId, projectId },
    });
    if (!milestone) {
      throw new NotFoundException('Project milestone not found');
    }
    const targetDate = dto.targetDate ? this.toDate(dto.targetDate) : undefined;
    const completedDate = dto.completedDate ? this.toDate(dto.completedDate) : undefined;
    this.ensureDateRange(
      targetDate,
      completedDate,
      'Milestone targetDate cannot be after completedDate'
    );

    const updated = await this.prisma.projectMilestone.update({
      where: { id: milestoneId },
      data: {
        name: dto.name,
        description: dto.description,
        targetDate,
        completedDate,
        status: dto.status,
        progressPercent: dto.progressPercent,
        weight: dto.weight,
        notes: dto.notes,
      },
    });
    await this.syncProjectAggregates(projectId);
    return updated;
  }

  async createProjectResourceAllocation(
    projectId: string,
    dto: CreateProjectResourceAllocationDto,
    actor?: ProjectsActorContext
  ) {
    const project = await this.ensureProjectManageable(projectId, actor);
    if (project.companyId !== dto.companyId) {
      throw new BadRequestException('Company mismatch for project resource allocation');
    }
    await this.ensureEmployeeInCompany(project.companyId, dto.employeeId);
    const startDate = this.toDate(dto.startDate);
    const endDate = dto.endDate ? this.toDate(dto.endDate) : undefined;
    this.ensureDateRange(
      startDate,
      endDate,
      'Resource allocation startDate cannot be after endDate'
    );

    const allocation = await this.prisma.projectResourceAllocation.create({
      data: {
        companyId: dto.companyId,
        projectId,
        employeeId: dto.employeeId,
        roleName: dto.roleName,
        allocationPercent: dto.allocationPercent ?? 100,
        plannedHours: dto.plannedHours,
        hourlyRate: dto.hourlyRate,
        startDate,
        endDate,
        status: dto.status ?? ProjectResourceStatus.PLANNED,
        notes: dto.notes,
      },
    });
    await this.syncProjectAggregates(projectId);
    return allocation;
  }

  async findProjectResourceAllocations(
    projectId: string,
    status?: ProjectResourceStatus,
    pagination?: PaginationInput,
    actor?: ProjectsActorContext
  ) {
    const project = await this.ensureProjectReadable(projectId, actor);
    const { skip, take } = this.resolveListBounds(pagination);
    const rows = await this.prisma.projectResourceAllocation.findMany({
      where: {
        projectId,
        ...(status ? { status } : {}),
      },
      orderBy: [{ startDate: 'asc' }],
      skip,
      take,
    });
    return this.redactResourceAllocations(project, rows, actor);
  }

  async updateProjectResourceAllocation(
    projectId: string,
    allocationId: string,
    dto: UpdateProjectResourceAllocationDto,
    actor?: ProjectsActorContext
  ) {
    await this.ensureProjectManageable(projectId, actor);
    const existing = await this.prisma.projectResourceAllocation.findFirst({
      where: { id: allocationId, projectId },
    });
    if (!existing) {
      throw new NotFoundException('Project resource allocation not found');
    }
    await this.ensureEmployeeInCompany(existing.companyId, dto.employeeId ?? existing.employeeId);
    const startDate = dto.startDate ? this.toDate(dto.startDate) : undefined;
    const endDate = dto.endDate ? this.toDate(dto.endDate) : undefined;
    this.ensureDateRange(
      startDate ?? existing.startDate,
      endDate ?? existing.endDate ?? undefined,
      'Resource allocation startDate cannot be after endDate'
    );

    const updated = await this.prisma.projectResourceAllocation.update({
      where: { id: allocationId },
      data: {
        employeeId: dto.employeeId,
        roleName: dto.roleName,
        allocationPercent: dto.allocationPercent,
        plannedHours: dto.plannedHours,
        hourlyRate: dto.hourlyRate,
        startDate,
        endDate,
        status: dto.status,
        notes: dto.notes,
      },
    });
    await this.syncProjectAggregates(projectId);
    return updated;
  }

  async createProjectBudgetAllocation(
    projectId: string,
    dto: CreateProjectBudgetAllocationDto,
    actor?: ProjectsActorContext
  ) {
    const project = await this.ensureProjectManageable(projectId, actor);
    if (project.companyId !== dto.companyId) {
      throw new BadRequestException('Company mismatch for project budget allocation');
    }
    if (actor) {
      // Attribution comes from the authenticated identity, never from the request body.
      dto = { ...dto, createdByEmployeeId: String(actor.employeeId || '').trim() || undefined };
    }
    await Promise.all([
      this.ensureDepartmentInCompany(project.companyId, dto.departmentId),
      this.ensureEmployeeInCompany(project.companyId, dto.createdByEmployeeId),
    ]);
    if (dto.utilizedAmount !== undefined && dto.utilizedAmount > dto.allocatedAmount) {
      throw new BadRequestException('utilizedAmount cannot exceed allocatedAmount');
    }

    const allocation = await this.prisma.projectBudgetAllocation.create({
      data: {
        companyId: dto.companyId,
        projectId,
        category: dto.category,
        departmentId: dto.departmentId,
        allocatedAmount: dto.allocatedAmount,
        utilizedAmount: dto.utilizedAmount ?? 0,
        notes: dto.notes,
        createdByEmployeeId: dto.createdByEmployeeId,
      },
    });
    await this.syncProjectAggregates(projectId);
    return allocation;
  }

  async findProjectBudgetAllocations(
    projectId: string,
    pagination?: PaginationInput,
    actor?: ProjectsActorContext
  ) {
    await this.ensureProjectManageable(
      projectId,
      actor,
      'Only the project manager or an HR administrator can view project budget allocations'
    );
    const { skip, take } = this.resolveListBounds(pagination);
    return this.prisma.projectBudgetAllocation.findMany({
      where: { projectId },
      orderBy: [{ category: 'asc' }, { createdAt: 'asc' }],
      skip,
      take,
    });
  }

  async updateProjectBudgetAllocation(
    projectId: string,
    allocationId: string,
    dto: UpdateProjectBudgetAllocationDto,
    actor?: ProjectsActorContext
  ) {
    await this.ensureProjectManageable(projectId, actor);
    const existing = await this.prisma.projectBudgetAllocation.findFirst({
      where: { id: allocationId, projectId },
    });
    if (!existing) {
      throw new NotFoundException('Project budget allocation not found');
    }
    if (actor) {
      // createdByEmployeeId records who created the line; a client cannot rewrite it.
      dto = { ...dto, createdByEmployeeId: undefined };
    }
    await Promise.all([
      this.ensureDepartmentInCompany(
        existing.companyId,
        dto.departmentId ?? existing.departmentId ?? undefined
      ),
      this.ensureEmployeeInCompany(
        existing.companyId,
        dto.createdByEmployeeId ?? existing.createdByEmployeeId ?? undefined
      ),
    ]);
    const allocated = this.toNumber(dto.allocatedAmount ?? existing.allocatedAmount);
    const utilized = this.toNumber(dto.utilizedAmount ?? existing.utilizedAmount);
    if (utilized > allocated) {
      throw new BadRequestException('utilizedAmount cannot exceed allocatedAmount');
    }

    const updated = await this.prisma.projectBudgetAllocation.update({
      where: { id: allocationId },
      data: {
        category: dto.category,
        departmentId: dto.departmentId,
        allocatedAmount: dto.allocatedAmount,
        utilizedAmount: dto.utilizedAmount,
        notes: dto.notes,
        createdByEmployeeId: dto.createdByEmployeeId,
      },
    });
    await this.syncProjectAggregates(projectId);
    return updated;
  }

  async getProjectTracking(projectId: string, actor?: ProjectsActorContext) {
    await this.ensureProjectReadable(projectId, actor);
    await this.syncProjectAggregates(projectId);
    const project = await this.loadProjectWithDetails(projectId);
    const canViewFinancials = this.canViewProjectFinancials(project, actor);

    const totalTaskCount = project.tasks.length;
    const doneTaskCount = project.tasks.filter(
      task => task.status === ProjectTaskStatus.DONE
    ).length;
    const completedMilestones = project.milestones.filter(
      milestone => milestone.status === ProjectMilestoneStatus.COMPLETED
    ).length;

    const totalAllocatedBudget = project.budgetAllocations.reduce(
      (sum, row) => sum + this.toNumber(row.allocatedAmount),
      0
    );
    const totalUtilizedBudget = project.budgetAllocations.reduce(
      (sum, row) => sum + this.toNumber(row.utilizedAmount),
      0
    );

    const budgetBaseline = this.toNumber(project.budget) || totalAllocatedBudget;
    const budgetUtilizationPct =
      budgetBaseline > 0 ? (totalUtilizedBudget / budgetBaseline) * 100 : 0;

    return {
      projectId: project.id,
      code: project.code,
      name: project.name,
      status: project.status,
      progressPercent: this.toNumber(project.progressPercent),
      taskTracking: {
        totalTaskCount,
        doneTaskCount,
        completionPct: totalTaskCount > 0 ? (doneTaskCount / totalTaskCount) * 100 : 0,
      },
      milestoneTracking: {
        totalMilestones: project.milestones.length,
        completedMilestones,
      },
      // Budget figures are financial data: only project managers and HR administrators.
      budgetTracking: canViewFinancials
        ? {
            totalAllocatedBudget,
            totalUtilizedBudget,
            budgetUtilizationPct,
          }
        : null,
      resourceTracking: {
        plannedHours: this.toNumber(project.plannedHours),
        actualHours: this.toNumber(project.actualHours),
        resourceUtilizationPercent: this.toNumber(project.resourceUtilizationPercent),
      },
    };
  }

  async createTimesheetEntry(dto: CreateTimesheetEntryDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(dto.companyId, actor);
    const entryType = this.deriveEntryType(dto);
    const source = dto.source ?? TimesheetEntrySource.WEB;
    const workDate = this.normalizeDateOnly(this.toDate(dto.workDate));
    await this.ensureWorkDateIsEditable(dto.companyId, workDate);
    const employeeId = this.resolveTargetEmployeeId(dto.employeeId, actor);
    await this.ensureEmployeeInCompany(dto.companyId, employeeId);

    let projectId = dto.projectId;
    if (projectId) {
      const project = await this.ensureProjectExists(projectId);
      if (project.companyId !== dto.companyId) {
        throw new BadRequestException('Project does not belong to company');
      }
    }

    const taskId = dto.taskId;
    if (taskId) {
      const task = await this.ensureTaskExists(taskId);
      if (task.companyId !== dto.companyId) {
        throw new BadRequestException('Task does not belong to company');
      }
      if (projectId && task.projectId !== projectId) {
        throw new BadRequestException('Task does not belong to selected project');
      }
      projectId = projectId ?? task.projectId;
    }

    if (entryType === TimesheetEntryType.PROJECT && !projectId) {
      throw new BadRequestException('projectId or taskId is required for PROJECT entry type');
    }
    if (entryType !== TimesheetEntryType.PROJECT && (projectId || taskId)) {
      throw new BadRequestException('Non-project entry types cannot include projectId/taskId');
    }
    // Logging time grants project visibility, so the project must already be visible to the
    // actor; otherwise a known UUID would open the project's tasks and team to anyone.
    await this.ensureProjectUsableForTimesheet(projectId, actor);

    if (dto.status && dto.status !== TimesheetEntryStatus.DRAFT) {
      throw new BadRequestException('New timesheet entries must be created in DRAFT status');
    }
    const nonProjectTimeType = this.normalizeNonProjectTimeType(entryType, dto.nonProjectTimeType);

    const entry = await this.prisma.timesheetEntry.create({
      data: {
        companyId: dto.companyId,
        projectId,
        taskId,
        employeeId,
        workDate,
        hours: dto.hours,
        description: dto.description,
        entryType,
        source,
        isBillable: dto.isBillable ?? true,
        isFavorite: dto.isFavorite ?? false,
        nonProjectTimeType,
        status: TimesheetEntryStatus.DRAFT,
      },
    });

    if (dto.isFavorite) {
      await this.prisma.timesheetFavorite.create({
        data: {
          companyId: dto.companyId,
          employeeId,
          projectId: projectId ?? undefined,
          taskId: taskId ?? undefined,
          label: `${entryType}_${new Date().toISOString().slice(0, 10)}`,
          description: dto.description,
          defaultHours: dto.hours,
          isBillable: dto.isBillable ?? true,
          entryType,
          nonProjectTimeType,
          isActive: true,
        },
      });
    }

    if (projectId) {
      await this.syncProjectAggregates(projectId);
    }
    return entry;
  }

  async createWeeklyTimesheetEntries(
    dto: CreateWeeklyTimesheetEntriesDto,
    actor?: ProjectsActorContext
  ) {
    this.assertCompanyAccess(dto.companyId, actor);
    const entryType = this.deriveEntryType(dto);
    const source = dto.source ?? TimesheetEntrySource.WEB;
    const employeeId = this.resolveTargetEmployeeId(dto.employeeId, actor);
    await this.ensureEmployeeInCompany(dto.companyId, employeeId);

    let projectId = dto.projectId;
    if (projectId) {
      const project = await this.ensureProjectExists(projectId);
      if (project.companyId !== dto.companyId) {
        throw new BadRequestException('Project does not belong to company');
      }
    }

    const taskId = dto.taskId;
    if (taskId) {
      const task = await this.ensureTaskExists(taskId);
      if (task.companyId !== dto.companyId) {
        throw new BadRequestException('Task does not belong to company');
      }
      if (projectId && task.projectId !== projectId) {
        throw new BadRequestException('Task does not belong to selected project');
      }
      projectId = projectId ?? task.projectId;
    }

    if (entryType === TimesheetEntryType.PROJECT && !projectId) {
      throw new BadRequestException('projectId or taskId is required for PROJECT entry type');
    }
    if (entryType !== TimesheetEntryType.PROJECT && (projectId || taskId)) {
      throw new BadRequestException('Non-project entry types cannot include projectId/taskId');
    }
    await this.ensureProjectUsableForTimesheet(projectId, actor);

    const nonProjectTimeType = this.normalizeNonProjectTimeType(entryType, dto.nonProjectTimeType);
    const weekStart = this.normalizeDateOnly(this.toDate(dto.weekStartDate));
    const workDates = Array.from({ length: 7 }, (_, index) => {
      const workDate = new Date(weekStart);
      workDate.setDate(weekStart.getDate() + index);
      return this.normalizeDateOnly(workDate);
    });

    for (const workDate of workDates) {
      await this.ensureWorkDateIsEditable(dto.companyId, workDate);
    }

    const createdEntries = await this.prisma.$transaction(
      workDates.map(workDate =>
        this.prisma.timesheetEntry.create({
          data: {
            companyId: dto.companyId,
            projectId,
            taskId,
            employeeId,
            workDate,
            hours: dto.dailyHours,
            description: dto.description,
            entryType,
            source,
            isBillable: dto.isBillable ?? true,
            nonProjectTimeType,
            status: TimesheetEntryStatus.DRAFT,
          },
        })
      )
    );

    if (projectId) {
      await this.syncProjectAggregates(projectId);
    }

    return {
      success: true,
      created: createdEntries.length,
      data: createdEntries,
    };
  }

  async findTimesheetEntries(
    companyId: string,
    employeeId?: string,
    status?: TimesheetEntryStatus,
    projectId?: string,
    actor?: ProjectsActorContext,
    pagination?: PaginationInput
  ) {
    this.assertCompanyAccess(companyId, actor);
    const employeeWhere = await this.resolveTimesheetEmployeeWhere(employeeId, actor, companyId);
    const { skip, take } = this.resolveListBounds(pagination);
    return this.prisma.timesheetEntry.findMany({
      where: {
        companyId,
        ...this.employeeIdWhere(employeeWhere),
        ...(status ? { status } : {}),
        ...(projectId ? { projectId } : {}),
      },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
      skip,
      take,
    });
  }

  async updateTimesheetEntry(
    id: string,
    dto: UpdateTimesheetEntryDto,
    actor?: ProjectsActorContext
  ) {
    const entry = await this.prisma.timesheetEntry.findUnique({ where: { id } });
    if (!entry) {
      throw new NotFoundException('Timesheet entry not found');
    }

    this.ensureTimesheetEntryAccess(entry, actor);

    if (
      entry.status === TimesheetEntryStatus.APPROVED ||
      entry.status === TimesheetEntryStatus.LOCKED
    ) {
      throw new BadRequestException('Approved/locked entries cannot be updated');
    }
    if (dto.status !== undefined) {
      throw new BadRequestException(
        'Timesheet status can only be changed via submit/review workflow actions'
      );
    }
    this.assertCompanyAccess(entry.companyId, actor);

    const workDate = dto.workDate ? this.normalizeDateOnly(this.toDate(dto.workDate)) : undefined;
    await this.ensureWorkDateIsEditable(
      entry.companyId,
      workDate ?? this.normalizeDateOnly(entry.workDate)
    );
    const employeeIdProvided = this.hasOwn(dto, 'employeeId');
    const nextEmployeeId = employeeIdProvided
      ? this.resolveTargetEmployeeId(dto.employeeId, actor)
      : entry.employeeId;
    await this.ensureEmployeeInCompany(entry.companyId, nextEmployeeId);

    const projectIdProvided = this.hasOwn(dto, 'projectId');
    const taskIdProvided = this.hasOwn(dto, 'taskId');
    let nextProjectId: string | undefined = projectIdProvided
      ? (dto.projectId ?? undefined)
      : (entry.projectId ?? undefined);
    let nextTaskId: string | undefined = taskIdProvided
      ? (dto.taskId ?? undefined)
      : (entry.taskId ?? undefined);

    if (nextProjectId) {
      const project = await this.ensureProjectExists(nextProjectId);
      if (project.companyId !== entry.companyId) {
        throw new BadRequestException('Project does not belong to company');
      }
    }
    if (nextTaskId) {
      const task = await this.ensureTaskExists(nextTaskId);
      if (task.companyId !== entry.companyId) {
        throw new BadRequestException('Task does not belong to company');
      }
      if (nextProjectId && task.projectId !== nextProjectId) {
        throw new BadRequestException('Task does not belong to selected project');
      }
      nextProjectId = nextProjectId ?? task.projectId;
    }

    if (dto.projectId && entry.taskId && !taskIdProvided) {
      const existingTask = await this.ensureTaskExists(entry.taskId);
      if (existingTask.projectId !== dto.projectId) {
        throw new BadRequestException(
          'Current task does not belong to updated project. Provide matching taskId.'
        );
      }
    }

    const effectiveEntryType = dto.entryType ?? entry.entryType;
    if (effectiveEntryType !== TimesheetEntryType.PROJECT) {
      nextProjectId = undefined;
      nextTaskId = undefined;
    }
    if (effectiveEntryType === TimesheetEntryType.PROJECT && !nextProjectId) {
      throw new BadRequestException('projectId or taskId is required for PROJECT entry type');
    }
    if (effectiveEntryType !== TimesheetEntryType.PROJECT && (nextProjectId || nextTaskId)) {
      throw new BadRequestException('Non-project entry types cannot include projectId/taskId');
    }
    if (nextProjectId && nextProjectId !== entry.projectId) {
      // Only a move to a different project is checked, so existing entries stay editable.
      await this.ensureProjectUsableForTimesheet(nextProjectId, actor);
    }

    const nonProjectTimeType = this.normalizeNonProjectTimeType(
      effectiveEntryType,
      dto.nonProjectTimeType ?? entry.nonProjectTimeType
    );

    const updated = await this.prisma.timesheetEntry.update({
      where: { id },
      data: {
        projectId:
          effectiveEntryType === TimesheetEntryType.PROJECT
            ? projectIdProvided || taskIdProvided
              ? nextProjectId
              : undefined
            : null,
        taskId:
          effectiveEntryType === TimesheetEntryType.PROJECT
            ? taskIdProvided
              ? nextTaskId
              : undefined
            : null,
        employeeId: employeeIdProvided ? nextEmployeeId : undefined,
        workDate,
        hours: dto.hours,
        description: dto.description,
        entryType: dto.entryType,
        source: dto.source,
        isBillable: dto.isBillable,
        isFavorite: dto.isFavorite,
        nonProjectTimeType:
          dto.entryType !== undefined || dto.nonProjectTimeType !== undefined
            ? nonProjectTimeType
            : undefined,
      },
    });

    if (entry.projectId) {
      await this.syncProjectAggregates(entry.projectId);
    }
    if (updated.projectId && updated.projectId !== entry.projectId) {
      await this.syncProjectAggregates(updated.projectId);
    }
    return updated;
  }

  async startTimer(dto: StartTimesheetTimerDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(dto.companyId, actor);
    const employeeId = this.resolveTargetEmployeeId(dto.employeeId, actor);
    await this.ensureEmployeeInCompany(dto.companyId, employeeId);

    let projectId = dto.projectId;
    if (projectId) {
      const project = await this.ensureProjectExists(projectId);
      if (project.companyId !== dto.companyId) {
        throw new BadRequestException('Project does not belong to company');
      }
    }
    if (dto.taskId) {
      const task = await this.ensureTaskExists(dto.taskId);
      if (task.companyId !== dto.companyId) {
        throw new BadRequestException('Task does not belong to company');
      }
      if (projectId && task.projectId !== projectId) {
        throw new BadRequestException('Task does not belong to selected project');
      }
      projectId = projectId ?? task.projectId;
    }
    await this.ensureProjectUsableForTimesheet(projectId, actor);

    // Run the "no active timer" check and the create in one transaction so two concurrent
    // (or double-clicked) start requests for the same employee cannot both pass the check
    // and insert duplicate open sessions. The schema has no partial-unique guard, so the
    // serialized check-then-create inside the transaction is the integrity boundary.
    const timer = await this.prisma.$transaction(async tx => {
      const active = await tx.timesheetTimerSession.findFirst({
        where: { employeeId, stoppedAt: null },
      });
      if (active) {
        throw new ConflictException('An active timer already exists for this employee.');
      }
      return tx.timesheetTimerSession.create({
        data: {
          companyId: dto.companyId,
          projectId,
          taskId: dto.taskId,
          employeeId,
          startedAt: new Date(),
          description: dto.description,
          isBillable: dto.isBillable ?? true,
          source: dto.source ?? TimesheetEntrySource.WEB,
        },
      });
    });

    return {
      success: true,
      message: 'Timer started successfully.',
      startedAt: timer.startedAt,
      timerId: timer.id,
    };
  }

  async stopTimer(dto: StopTimesheetTimerDto, actor?: ProjectsActorContext) {
    const employeeId = this.resolveTargetEmployeeId(dto.employeeId, actor);
    const timer = await this.prisma.timesheetTimerSession.findFirst({
      where: { employeeId, stoppedAt: null },
      orderBy: { startedAt: 'desc' },
    });
    if (!timer) {
      throw new NotFoundException('No active timer found for this employee.');
    }
    this.assertCompanyAccess(timer.companyId, actor);

    const endedAt = new Date();
    const elapsedHours = (endedAt.getTime() - timer.startedAt.getTime()) / (1000 * 60 * 60);
    const roundedHours = Number(Math.max(0.25, elapsedHours).toFixed(2));
    const workDate = this.normalizeDateOnly(dto.workDate ? this.toDate(dto.workDate) : endedAt);
    await this.ensureWorkDateIsEditable(timer.companyId, workDate);

    const updatedTimer = await this.prisma.timesheetTimerSession.update({
      where: { id: timer.id },
      data: {
        stoppedAt: endedAt,
        durationHours: roundedHours,
      },
    });

    const entryType =
      dto.entryType ?? (timer.projectId ? TimesheetEntryType.PROJECT : TimesheetEntryType.INTERNAL);
    if (entryType === TimesheetEntryType.PROJECT && !timer.projectId && !timer.taskId) {
      throw new BadRequestException('PROJECT timer entries require a project or task context');
    }
    if (entryType !== TimesheetEntryType.PROJECT && (timer.projectId || timer.taskId)) {
      throw new BadRequestException(
        'Non-project timer entries cannot be created from project/task timer sessions'
      );
    }
    const nonProjectTimeType = this.normalizeNonProjectTimeType(entryType, dto.nonProjectTimeType);

    const entry = await this.prisma.timesheetEntry.create({
      data: {
        companyId: timer.companyId,
        projectId: entryType === TimesheetEntryType.PROJECT ? timer.projectId : undefined,
        taskId: entryType === TimesheetEntryType.PROJECT ? timer.taskId : undefined,
        employeeId,
        workDate,
        hours: roundedHours,
        description: timer.description,
        entryType,
        source: TimesheetEntrySource.TIMER,
        isBillable: timer.isBillable,
        nonProjectTimeType,
        status: TimesheetEntryStatus.DRAFT,
        isTimerGenerated: true,
        timerSessionId: timer.id,
      },
    });

    if (timer.projectId) {
      await this.syncProjectAggregates(timer.projectId);
    }

    return {
      success: true,
      message: 'Timer stopped and draft timesheet entry created.',
      entry,
      elapsedHours: roundedHours,
      timer: updatedTimer,
    };
  }

  async copyPreviousWeek(dto: CopyPreviousWeekDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(dto.companyId, actor);
    const employeeId = this.resolveTargetEmployeeId(dto.employeeId, actor);
    await this.ensureEmployeeInCompany(dto.companyId, employeeId);
    const weekStart = this.normalizeDateOnly(this.toDate(dto.weekStartDate));
    const previousWeekStart = new Date(weekStart);
    previousWeekStart.setDate(previousWeekStart.getDate() - 7);
    const previousWeekEnd = new Date(previousWeekStart);
    previousWeekEnd.setDate(previousWeekEnd.getDate() + 6);

    const sourceEntries = await this.prisma.timesheetEntry.findMany({
      where: {
        companyId: dto.companyId,
        employeeId,
        workDate: { gte: previousWeekStart, lte: previousWeekEnd },
      },
      orderBy: { workDate: 'asc' },
    });

    if (!sourceEntries.length) {
      return {
        success: true,
        copied: 0,
        message: 'No entries found in previous week.',
      };
    }

    const uniqueTargetDates = new Set<string>();
    sourceEntries.forEach(entry => {
      const newWorkDate = this.normalizeDateOnly(new Date(entry.workDate));
      newWorkDate.setDate(newWorkDate.getDate() + 7);
      uniqueTargetDates.add(newWorkDate.toISOString().slice(0, 10));
    });
    for (const dateOnly of uniqueTargetDates) {
      await this.ensureWorkDateIsEditable(dto.companyId, new Date(dateOnly));
    }

    const createdEntries = await this.prisma.$transaction(
      sourceEntries.map(entry => {
        const newWorkDate = this.normalizeDateOnly(new Date(entry.workDate));
        newWorkDate.setDate(newWorkDate.getDate() + 7);
        return this.prisma.timesheetEntry.create({
          data: {
            companyId: entry.companyId,
            projectId: entry.projectId,
            taskId: entry.taskId,
            employeeId: entry.employeeId,
            workDate: newWorkDate,
            hours: entry.hours,
            description: entry.description,
            entryType: entry.entryType,
            source: entry.source,
            isBillable: entry.isBillable,
            isFavorite: entry.isFavorite,
            nonProjectTimeType: entry.nonProjectTimeType,
            status: TimesheetEntryStatus.DRAFT,
          },
        });
      })
    );

    for (const projectId of Array.from(
      new Set(createdEntries.map(row => row.projectId).filter(Boolean))
    )) {
      await this.syncProjectAggregates(projectId as string);
    }

    return {
      success: true,
      copied: createdEntries.length,
      data: createdEntries,
    };
  }

  async submitTimesheetEntry(id: string, actor?: ProjectsActorContext) {
    const entry = await this.prisma.timesheetEntry.findUnique({ where: { id } });
    if (!entry) {
      throw new NotFoundException('Timesheet entry not found');
    }
    this.ensureTimesheetEntryAccess(
      entry,
      actor,
      'You can only submit your own timesheet entries.'
    );
    const submittableStatuses: TimesheetEntryStatus[] = [
      TimesheetEntryStatus.DRAFT,
      TimesheetEntryStatus.REJECTED,
      TimesheetEntryStatus.REVISION_REQUESTED,
    ];
    if (!submittableStatuses.includes(entry.status)) {
      throw new BadRequestException(
        'Only draft/rejected/revision-requested entries can be submitted.'
      );
    }
    await this.ensureWorkDateIsEditable(entry.companyId, entry.workDate);

    const updated = await this.prisma.timesheetEntry.update({
      where: { id },
      data: {
        status: TimesheetEntryStatus.SUBMITTED,
        submittedAt: new Date(),
        rejectedReason: null,
        revisionReason: null,
        revisionRequestedAt: null,
      },
    });

    if (updated.projectId) {
      await this.syncProjectAggregates(updated.projectId);
    }
    return updated;
  }

  async reviewTimesheetEntry(id: string, dto: ReviewTimesheetDto, actor?: ProjectsActorContext) {
    const entry = await this.prisma.timesheetEntry.findUnique({ where: { id } });
    if (!entry) {
      throw new NotFoundException('Timesheet entry not found');
    }
    this.assertCompanyAccess(entry.companyId, actor);
    if (this.canViewCompanyWideTimesheetData(actor)) {
      // Company HR/admin may review anyone except themselves (checked below).
    } else if (this.isTeamTimesheetReviewer(actor)) {
      const actorEmployeeId = this.requireActorEmployeeId(
        actor,
        'Employee profile is required to review timesheet entries'
      );
      const teamIds = await this.listTeamEmployeeIds(entry.companyId, actorEmployeeId);
      if (!teamIds.includes(entry.employeeId) || entry.employeeId === actorEmployeeId) {
        throw new ForbiddenException('You can only review timesheet entries for your team.');
      }
    } else {
      throw new ForbiddenException(
        'Only managers and administrators can review timesheet entries.'
      );
    }
    const approverEmployeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required to review timesheet entries'
    );
    await this.ensureEmployeeInCompany(entry.companyId, approverEmployeeId);
    if (entry.status !== TimesheetEntryStatus.SUBMITTED) {
      throw new BadRequestException('Only submitted entries can be reviewed.');
    }
    if (entry.employeeId === approverEmployeeId) {
      throw new ForbiddenException('You cannot review your own timesheet entries.');
    }
    if (dto.status !== 'APPROVED' && !dto.rejectedReason?.trim()) {
      throw new BadRequestException('Reason is required for rejected/revision-requested status');
    }

    const updated = await this.prisma.timesheetEntry.update({
      where: { id },
      data: {
        status:
          dto.status === 'APPROVED'
            ? TimesheetEntryStatus.APPROVED
            : dto.status === 'REJECTED'
              ? TimesheetEntryStatus.REJECTED
              : TimesheetEntryStatus.REVISION_REQUESTED,
        approverEmployeeId,
        approvedAt: dto.status === 'APPROVED' ? new Date() : null,
        reviewedAt: new Date(),
        rejectedReason: dto.status === 'REJECTED' ? dto.rejectedReason || null : null,
        revisionReason: dto.status === 'REVISION_REQUESTED' ? dto.rejectedReason || null : null,
        revisionRequestedAt: dto.status === 'REVISION_REQUESTED' ? new Date() : null,
      },
    });

    if (updated.projectId) {
      await this.syncProjectAggregates(updated.projectId);
    }
    return updated;
  }

  /**
   * Detach entries from a lock period and revert any auto-locked (APPROVED→LOCKED) entries
   * back to APPROVED so they remain billable/visible once the period is unlocked.
   */
  private async revertLockedEntries(lockPeriodId: string) {
    await this.prisma.timesheetEntry.updateMany({
      where: { lockPeriodId, status: TimesheetEntryStatus.LOCKED },
      data: { status: TimesheetEntryStatus.APPROVED },
    });
    await this.prisma.timesheetEntry.updateMany({
      where: { lockPeriodId },
      data: { lockPeriodId: null },
    });
  }

  /**
   * Stamp the lock period onto every entry in range and transition APPROVED entries to the
   * terminal LOCKED status (LOCKED is treated as billable alongside APPROVED in reports).
   */
  private async applyLockToEntries(
    companyId: string,
    lockPeriodId: string,
    periodStart: Date,
    periodEnd: Date
  ) {
    await this.prisma.timesheetEntry.updateMany({
      where: { companyId, workDate: { gte: periodStart, lte: periodEnd } },
      data: { lockPeriodId },
    });
    await this.prisma.timesheetEntry.updateMany({
      where: { companyId, lockPeriodId, status: TimesheetEntryStatus.APPROVED },
      data: { status: TimesheetEntryStatus.LOCKED },
    });
  }

  /**
   * Lock periods freeze (and unlocking re-opens) every timesheet in the company for the range,
   * so they are a company-wide HR administration action, not a line-manager one.
   */
  private assertCanManageLockPeriods(actor?: ProjectsActorContext) {
    if (actor && !this.isPrivilegedProjectsActor(actor)) {
      throw new ForbiddenException('Only HR administrators can lock or unlock timesheet periods');
    }
  }

  /** Attribution is the authenticated actor; the body value is honoured only for internal calls. */
  private resolveLockedByEmployeeId(
    requested: string | undefined,
    actor?: ProjectsActorContext
  ): string | undefined {
    if (!actor) {
      return requested;
    }
    return String(actor.employeeId || '').trim() || undefined;
  }

  async createTimesheetLockPeriod(
    dto: CreateTimesheetLockPeriodDto,
    actor?: ProjectsActorContext
  ) {
    this.assertCompanyAccess(dto.companyId, actor);
    this.assertCanManageLockPeriods(actor);
    dto = { ...dto, lockedByEmployeeId: this.resolveLockedByEmployeeId(dto.lockedByEmployeeId, actor) };
    const periodStart = this.normalizeDateOnly(this.toDate(dto.periodStart));
    const periodEnd = this.normalizeDateOnly(this.toDate(dto.periodEnd));
    this.ensureDateRange(periodStart, periodEnd, 'periodStart cannot be after periodEnd');
    await this.ensureEmployeeInCompany(dto.companyId, dto.lockedByEmployeeId);

    const lockPeriod = await this.prisma.timesheetLockPeriod.upsert({
      where: {
        companyId_periodStart_periodEnd: {
          companyId: dto.companyId,
          periodStart,
          periodEnd,
        },
      },
      update: {
        isLocked: dto.isLocked ?? true,
        reason: dto.reason,
        lockedByEmployeeId: dto.lockedByEmployeeId,
        lockedAt: new Date(),
      },
      create: {
        companyId: dto.companyId,
        periodStart,
        periodEnd,
        isLocked: dto.isLocked ?? true,
        reason: dto.reason,
        lockedByEmployeeId: dto.lockedByEmployeeId,
      },
    });

    await this.revertLockedEntries(lockPeriod.id);

    if (lockPeriod.isLocked) {
      await this.applyLockToEntries(dto.companyId, lockPeriod.id, periodStart, periodEnd);
    }

    return lockPeriod;
  }

  async findTimesheetLockPeriods(
    companyId: string,
    isLocked?: boolean,
    pagination?: PaginationInput,
    actor?: ProjectsActorContext
  ) {
    this.assertCompanyAccess(companyId, actor);
    const { skip, take } = this.resolveListBounds(pagination);
    return this.prisma.timesheetLockPeriod.findMany({
      where: {
        companyId,
        ...(isLocked === undefined ? {} : { isLocked }),
      },
      orderBy: [{ periodStart: 'desc' }],
      skip,
      take,
    });
  }

  async updateTimesheetLockPeriod(
    id: string,
    dto: UpdateTimesheetLockPeriodDto,
    actor?: ProjectsActorContext
  ) {
    const existing = await this.prisma.timesheetLockPeriod.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Timesheet lock period not found');
    }
    if (actor && !this.isSuperAdminActor(actor)) {
      const actorCompanyId = String(actor.companyId || '').trim();
      if (!actorCompanyId || actorCompanyId !== existing.companyId) {
        // Another tenant's lock period: do not reveal that it exists.
        throw new NotFoundException('Timesheet lock period not found');
      }
    }
    this.assertCanManageLockPeriods(actor);
    if (actor && dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId does not match the lock period');
    }
    dto = {
      ...dto,
      lockedByEmployeeId: actor
        ? this.resolveLockedByEmployeeId(dto.lockedByEmployeeId, actor)
        : dto.lockedByEmployeeId,
    };
    await this.ensureEmployeeInCompany(existing.companyId, dto.lockedByEmployeeId);

    const nextPeriodStart = dto.periodStart
      ? this.normalizeDateOnly(this.toDate(dto.periodStart))
      : existing.periodStart;
    const nextPeriodEnd = dto.periodEnd
      ? this.normalizeDateOnly(this.toDate(dto.periodEnd))
      : existing.periodEnd;
    this.ensureDateRange(nextPeriodStart, nextPeriodEnd, 'periodStart cannot be after periodEnd');

    const updated = await this.prisma.timesheetLockPeriod.update({
      where: { id },
      data: {
        periodStart: dto.periodStart ? nextPeriodStart : undefined,
        periodEnd: dto.periodEnd ? nextPeriodEnd : undefined,
        isLocked: dto.isLocked,
        reason: dto.reason,
        lockedByEmployeeId: dto.lockedByEmployeeId,
        lockedAt: dto.isLocked !== undefined ? new Date() : undefined,
      },
    });

    await this.revertLockedEntries(id);

    if (updated.isLocked) {
      await this.applyLockToEntries(existing.companyId, id, updated.periodStart, updated.periodEnd);
    }

    return updated;
  }

  async createTimesheetFavorite(dto: CreateTimesheetFavoriteDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(dto.companyId, actor);
    const employeeId = this.resolveTargetEmployeeId(dto.employeeId, actor, false);
    await this.ensureEmployeeInCompany(dto.companyId, employeeId);
    let projectId = dto.projectId;
    if (projectId) {
      const project = await this.ensureProjectExists(projectId);
      if (project.companyId !== dto.companyId) {
        throw new BadRequestException('Project does not belong to company');
      }
    }
    const taskId = dto.taskId;
    if (taskId) {
      const task = await this.ensureTaskExists(taskId);
      if (task.companyId !== dto.companyId) {
        throw new BadRequestException('Task does not belong to company');
      }
      if (projectId && task.projectId !== projectId) {
        throw new BadRequestException('Task does not belong to selected project');
      }
      projectId = projectId ?? task.projectId;
    }
    await this.ensureProjectUsableForTimesheet(projectId, actor);

    const entryType =
      dto.entryType ??
      (projectId || taskId ? TimesheetEntryType.PROJECT : TimesheetEntryType.INTERNAL);
    if (entryType === TimesheetEntryType.PROJECT && !projectId) {
      throw new BadRequestException('projectId or taskId is required for PROJECT favorite');
    }
    if (entryType !== TimesheetEntryType.PROJECT && (projectId || taskId)) {
      throw new BadRequestException('Non-project favorites cannot include projectId/taskId');
    }
    const nonProjectTimeType = this.normalizeNonProjectTimeType(entryType, dto.nonProjectTimeType);

    return this.prisma.timesheetFavorite.create({
      data: {
        companyId: dto.companyId,
        employeeId,
        label: dto.label,
        projectId,
        taskId,
        description: dto.description,
        defaultHours: dto.defaultHours,
        isBillable: dto.isBillable ?? true,
        entryType,
        nonProjectTimeType,
        isActive: dto.isActive ?? true,
      },
    });
  }

  async findTimesheetFavorites(
    companyId: string,
    employeeId: string | undefined,
    includeInactive = false,
    actor?: ProjectsActorContext,
    pagination?: PaginationInput
  ) {
    this.assertCompanyAccess(companyId, actor);
    const scopedEmployeeId = this.resolveTargetEmployeeId(employeeId, actor, false);
    const { skip, take } = this.resolveListBounds(pagination);
    return this.prisma.timesheetFavorite.findMany({
      where: {
        companyId,
        employeeId: scopedEmployeeId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
      skip,
      take,
    });
  }

  async updateTimesheetFavorite(
    id: string,
    dto: UpdateTimesheetFavoriteDto,
    actor?: ProjectsActorContext
  ) {
    const existing = await this.prisma.timesheetFavorite.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Timesheet favorite not found');
    }
    this.ensureFavoriteAccess(existing, actor);

    const projectIdProvided = this.hasOwn(dto, 'projectId');
    const taskIdProvided = this.hasOwn(dto, 'taskId');
    let projectId = projectIdProvided
      ? (dto.projectId ?? undefined)
      : (existing.projectId ?? undefined);
    if (projectId) {
      const project = await this.ensureProjectExists(projectId);
      if (project.companyId !== existing.companyId) {
        throw new BadRequestException('Project does not belong to company');
      }
    }
    let taskId = taskIdProvided ? (dto.taskId ?? undefined) : (existing.taskId ?? undefined);
    if (taskId) {
      const task = await this.ensureTaskExists(taskId);
      if (task.companyId !== existing.companyId) {
        throw new BadRequestException('Task does not belong to company');
      }
      if (projectId && task.projectId !== projectId) {
        throw new BadRequestException('Task does not belong to selected project');
      }
      projectId = projectId ?? task.projectId;
    }

    const entryType = dto.entryType ?? existing.entryType;
    if (entryType === TimesheetEntryType.PROJECT && !projectId) {
      throw new BadRequestException('projectId or taskId is required for PROJECT favorite');
    }
    if (entryType !== TimesheetEntryType.PROJECT && (projectId || taskId)) {
      throw new BadRequestException('Non-project favorites cannot include projectId/taskId');
    }
    if (entryType !== TimesheetEntryType.PROJECT) {
      projectId = undefined;
      taskId = undefined;
    }
    if (projectId && projectId !== existing.projectId) {
      await this.ensureProjectUsableForTimesheet(projectId, actor);
    }
    const nonProjectTimeType = this.normalizeNonProjectTimeType(
      entryType,
      dto.nonProjectTimeType ?? existing.nonProjectTimeType
    );

    return this.prisma.timesheetFavorite.update({
      where: { id },
      data: {
        label: dto.label,
        projectId:
          dto.entryType !== undefined && dto.entryType !== TimesheetEntryType.PROJECT
            ? null
            : projectIdProvided || taskIdProvided
              ? projectId
              : undefined,
        taskId:
          dto.entryType !== undefined && dto.entryType !== TimesheetEntryType.PROJECT
            ? null
            : taskIdProvided
              ? taskId
              : undefined,
        description: dto.description,
        defaultHours: dto.defaultHours,
        isBillable: dto.isBillable,
        entryType: dto.entryType,
        nonProjectTimeType:
          dto.nonProjectTimeType !== undefined || dto.entryType !== undefined
            ? nonProjectTimeType
            : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async getComplianceSummary(query: TimesheetComplianceQueryDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(query.companyId, actor);
    const current = this.normalizeDateOnly(new Date());
    const { dateFrom, dateTo } = this.buildReportDateRange(query);
    const periodStart =
      dateFrom ?? new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), 1));
    const periodEnd = dateTo ?? current;
    const employeeWhere = await this.resolveTimesheetEmployeeWhere(
      query.employeeId,
      actor,
      query.companyId
    );

    const where = {
      companyId: query.companyId,
      ...this.employeeIdWhere(employeeWhere),
      workDate: { gte: periodStart, lte: periodEnd },
    };

    const [entries, submitted, approved, rejected, revisionRequested, locked, employeeCount] =
      await Promise.all([
        this.prisma.timesheetEntry.count({ where }),
        this.prisma.timesheetEntry.count({
          where: { ...where, status: TimesheetEntryStatus.SUBMITTED },
        }),
        this.prisma.timesheetEntry.count({
          where: { ...where, status: TimesheetEntryStatus.APPROVED },
        }),
        this.prisma.timesheetEntry.count({
          where: { ...where, status: TimesheetEntryStatus.REJECTED },
        }),
        this.prisma.timesheetEntry.count({
          where: { ...where, status: TimesheetEntryStatus.REVISION_REQUESTED },
        }),
        this.prisma.timesheetEntry.count({
          where: { ...where, status: TimesheetEntryStatus.LOCKED },
        }),
        employeeWhere.employeeId
          ? Promise.resolve(
              typeof employeeWhere.employeeId === 'string' ? 1 : employeeWhere.employeeId.in.length
            )
          : this.prisma.employee.count({ where: { companyId: query.companyId, isActive: true } }),
      ]);

    const daysElapsed = Math.max(
      1,
      Math.floor(
        (periodEnd.getTime() - this.normalizeDateOnly(periodStart).getTime()) /
          (1000 * 60 * 60 * 24)
      ) + 1
    );
    const expectedEntries = employeeCount * daysElapsed;
    const compliancePct = expectedEntries > 0 ? (entries / expectedEntries) * 100 : 0;

    return {
      periodStart: periodStart.toISOString().slice(0, 10),
      periodEnd: periodEnd.toISOString().slice(0, 10),
      totalEntries: entries,
      submitted,
      approved,
      rejected,
      revisionRequested,
      locked,
      // Subtract LOCKED too so locked (previously approved) hours are not mis-bucketed as DRAFT.
      draft: Math.max(0, entries - submitted - approved - rejected - revisionRequested - locked),
      expectedEntries,
      compliancePct: Number(compliancePct.toFixed(2)),
    };
  }

  private buildReportDateRange(query: TimesheetReportQueryDto) {
    const dateFrom = query.dateFrom
      ? this.normalizeDateOnly(this.toDate(query.dateFrom))
      : undefined;
    const dateTo = query.dateTo ? this.normalizeDateOnly(this.toDate(query.dateTo)) : undefined;
    this.ensureDateRange(dateFrom, dateTo, 'dateFrom cannot be after dateTo');
    return { dateFrom, dateTo };
  }

  async getProjectTimeAnalysis(query: TimesheetReportQueryDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(query.companyId, actor);
    const employeeWhere = await this.resolveTimesheetEmployeeWhere(
      query.employeeId,
      actor,
      query.companyId
    );
    const { dateFrom, dateTo } = this.buildReportDateRange(query);
    const rows = await this.prisma.timesheetEntry.findMany({
      where: {
        companyId: query.companyId,
        // Exclude rejected / revision-requested hours so the analysis matches
        // syncProjectAggregates and the billing/utilization reports (no inflated time).
        status: {
          notIn: [TimesheetEntryStatus.REJECTED, TimesheetEntryStatus.REVISION_REQUESTED],
        },
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...this.employeeIdWhere(employeeWhere),
        ...(dateFrom || dateTo
          ? {
              workDate: {
                ...(dateFrom ? { gte: dateFrom } : {}),
                ...(dateTo ? { lte: dateTo } : {}),
              },
            }
          : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        task: { select: { id: true, title: true } },
      },
      // Hard cap so the in-memory reduce below can never process an unbounded row count.
      take: ProjectsService.MAX_REPORT_ROWS,
    });

    const summary = new Map<
      string,
      {
        projectId: string;
        projectCode: string;
        projectName: string;
        totalHours: number;
        billableHours: number;
        nonBillableHours: number;
      }
    >();
    rows.forEach(row => {
      const key = row.projectId ?? 'NON_PROJECT';
      const current = summary.get(key) ?? {
        projectId: key,
        projectCode: row.project?.code ?? 'NON_PROJECT',
        projectName: row.project?.name ?? 'Non Project Time',
        totalHours: 0,
        billableHours: 0,
        nonBillableHours: 0,
      };
      const hours = this.toNumber(row.hours);
      current.totalHours += hours;
      if (row.isBillable) {
        current.billableHours += hours;
      } else {
        current.nonBillableHours += hours;
      }
      summary.set(key, current);
    });

    return {
      totalEntries: rows.length,
      totalHours: rows.reduce((sum, row) => sum + this.toNumber(row.hours), 0),
      projects: Array.from(summary.values()).sort((a, b) => b.totalHours - a.totalHours),
    };
  }

  async getResourceUtilizationReport(query: TimesheetReportQueryDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(query.companyId, actor);
    const employeeWhere = await this.resolveTimesheetEmployeeWhere(
      query.employeeId,
      actor,
      query.companyId
    );
    const { dateFrom, dateTo } = this.buildReportDateRange(query);
    const allocations = await this.prisma.projectResourceAllocation.findMany({
      where: {
        companyId: query.companyId,
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...this.employeeIdWhere(employeeWhere),
      },
      orderBy: [{ projectId: 'asc' }, { employeeId: 'asc' }],
      take: ProjectsService.MAX_REPORT_ROWS,
    });

    const timesheets = await this.prisma.timesheetEntry.findMany({
      where: {
        companyId: query.companyId,
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...this.employeeIdWhere(employeeWhere),
        ...(dateFrom || dateTo
          ? {
              workDate: {
                ...(dateFrom ? { gte: dateFrom } : {}),
                ...(dateTo ? { lte: dateTo } : {}),
              },
            }
          : {}),
        status: {
          in: [
            TimesheetEntryStatus.APPROVED,
            TimesheetEntryStatus.SUBMITTED,
            TimesheetEntryStatus.LOCKED,
          ],
        },
      },
      select: {
        projectId: true,
        employeeId: true,
        hours: true,
      },
      take: ProjectsService.MAX_REPORT_ROWS,
    });

    const actualByResource = new Map<string, number>();
    timesheets.forEach(row => {
      const key = `${row.projectId ?? 'NONE'}:${row.employeeId}`;
      actualByResource.set(key, (actualByResource.get(key) ?? 0) + this.toNumber(row.hours));
    });

    const rows = allocations.map(allocation => {
      const key = `${allocation.projectId}:${allocation.employeeId}`;
      const actualHours = actualByResource.get(key) ?? 0;
      const plannedHours = this.toNumber(allocation.plannedHours);
      return {
        allocationId: allocation.id,
        projectId: allocation.projectId,
        employeeId: allocation.employeeId,
        plannedHours,
        actualHours,
        utilizationPct: plannedHours > 0 ? (actualHours / plannedHours) * 100 : 0,
        allocationPercent: this.toNumber(allocation.allocationPercent),
        status: allocation.status,
      };
    });

    return {
      totalAllocations: rows.length,
      rows,
    };
  }

  /**
   * Pick the hourly rate that applies to a timesheet entry's workDate from the candidate
   * allocations for a project:employee pair. Prefers the allocation whose [startDate, endDate]
   * window covers the workDate; falls back to the most recent allocation (candidates are
   * pre-sorted by startDate desc). Returns 0 when there are no rated allocations.
   */
  private resolveAllocationRate(
    candidates: Array<{ rate: number; startDate: Date | null; endDate: Date | null }> | undefined,
    workDate: Date
  ): number {
    if (!candidates || candidates.length === 0) {
      return 0;
    }
    const work = this.normalizeDateOnly(workDate).getTime();
    const covering = candidates.find(candidate => {
      const startsOk =
        !candidate.startDate || this.normalizeDateOnly(candidate.startDate).getTime() <= work;
      const endsOk =
        !candidate.endDate || this.normalizeDateOnly(candidate.endDate).getTime() >= work;
      return startsOk && endsOk;
    });
    return covering ? covering.rate : candidates[0].rate;
  }

  async getBillingReport(query: TimesheetReportQueryDto, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(query.companyId, actor);
    const employeeWhere = await this.resolveTimesheetEmployeeWhere(
      query.employeeId,
      actor,
      query.companyId
    );
    const { dateFrom, dateTo } = this.buildReportDateRange(query);
    // Billing amounts are derived from hourly rates (financial data). Outside HR administration,
    // they are limited to projects the actor manages; team scoping by employee still applies.
    let projectFilter: { projectId?: string | { in: string[] } } = query.projectId
      ? { projectId: query.projectId }
      : {};
    if (actor && !this.isPrivilegedProjectsActor(actor)) {
      const managedProjectIds = await this.listManagedProjectIds(query.companyId, actor);
      if (query.projectId && !managedProjectIds.includes(query.projectId)) {
        throw new ForbiddenException('You can only view billing for projects you manage');
      }
      projectFilter = query.projectId
        ? { projectId: query.projectId }
        : { projectId: { in: managedProjectIds } };
    }
    const billableEntries = await this.prisma.timesheetEntry.findMany({
      where: {
        companyId: query.companyId,
        isBillable: true,
        status: { in: [TimesheetEntryStatus.APPROVED, TimesheetEntryStatus.LOCKED] },
        ...projectFilter,
        ...this.employeeIdWhere(employeeWhere),
        ...(dateFrom || dateTo
          ? {
              workDate: {
                ...(dateFrom ? { gte: dateFrom } : {}),
                ...(dateTo ? { lte: dateTo } : {}),
              },
            }
          : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
      },
      take: ProjectsService.MAX_REPORT_ROWS,
    });

    const rates = await this.prisma.projectResourceAllocation.findMany({
      where: {
        companyId: query.companyId,
        ...projectFilter,
        ...this.employeeIdWhere(employeeWhere),
        hourlyRate: { not: null },
      },
      select: {
        projectId: true,
        employeeId: true,
        hourlyRate: true,
        startDate: true,
        endDate: true,
      },
      // Most-recently-starting allocation first so it is the deterministic fallback
      // when no allocation period covers a given entry's workDate.
      orderBy: [{ startDate: 'desc' }],
      take: ProjectsService.MAX_REPORT_ROWS,
    });
    // An employee may have multiple rated allocations on one project (renewals, parallel
    // roles). Keep every allocation per project:employee key and resolve the applicable rate
    // per timesheet entry by its workDate instead of last-write-wins on a single-value Map.
    const rateMap = new Map<
      string,
      Array<{ rate: number; startDate: Date | null; endDate: Date | null }>
    >();
    rates.forEach(row => {
      const key = `${row.projectId}:${row.employeeId}`;
      const list = rateMap.get(key) ?? [];
      list.push({
        rate: this.toNumber(row.hourlyRate),
        startDate: row.startDate ?? null,
        endDate: row.endDate ?? null,
      });
      rateMap.set(key, list);
    });

    const byProject = new Map<
      string,
      {
        projectId: string;
        projectCode: string;
        projectName: string;
        billableHours: number;
        billableAmount: number;
      }
    >();
    billableEntries.forEach(entry => {
      const key = entry.projectId ?? 'NON_PROJECT';
      const current = byProject.get(key) ?? {
        projectId: key,
        projectCode: entry.project?.code ?? 'NON_PROJECT',
        projectName: entry.project?.name ?? 'Non Project Time',
        billableHours: 0,
        billableAmount: 0,
      };
      const hours = this.toNumber(entry.hours);
      const rate = entry.projectId
        ? this.resolveAllocationRate(
            rateMap.get(`${entry.projectId}:${entry.employeeId}`),
            entry.workDate
          )
        : 0;
      current.billableHours += hours;
      current.billableAmount += hours * rate;
      byProject.set(key, current);
    });

    return {
      totalBillableHours: billableEntries.reduce((sum, row) => sum + this.toNumber(row.hours), 0),
      totalBillableAmount: Array.from(byProject.values()).reduce(
        (sum, row) => sum + row.billableAmount,
        0
      ),
      projects: Array.from(byProject.values()).sort((a, b) => b.billableAmount - a.billableAmount),
    };
  }

  async getDashboard(companyId: string, actor?: ProjectsActorContext) {
    this.assertCompanyAccess(companyId, actor);
    const employeeWhere = await this.resolveTimesheetEmployeeWhere(undefined, actor, companyId);
    const projectWhere = await this.resolveVisibleProjectWhere(companyId, actor);
    const [projects, activeProjects, timesheetHours, entriesByStatus] = await Promise.all([
      this.prisma.project.count({ where: projectWhere }),
      this.prisma.project.count({
        where: { ...projectWhere, status: ProjectLifecycleStatus.ACTIVE },
      }),
      this.prisma.timesheetEntry.aggregate({
        where: { companyId, ...this.employeeIdWhere(employeeWhere) },
        _sum: { hours: true },
      }),
      this.prisma.timesheetEntry.groupBy({
        by: ['status'],
        where: { companyId, ...this.employeeIdWhere(employeeWhere) },
        _count: { _all: true },
      }),
    ]);

    return {
      totalProjects: projects,
      activeProjects,
      totalLoggedHours: Number(timesheetHours._sum.hours ?? 0),
      timesheetsByStatus: entriesByStatus.reduce<Record<string, number>>((acc, row) => {
        acc[row.status] = row._count._all;
        return acc;
      }, {}),
    };
  }
}
