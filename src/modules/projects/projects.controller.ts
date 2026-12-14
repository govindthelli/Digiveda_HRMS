import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseBoolPipe,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  ProjectLifecycleStatus,
  ProjectMilestoneStatus,
  ProjectResourceStatus,
  ProjectTaskStatus,
  TimesheetEntryStatus,
} from '@prisma/client';
import { CurrentUser, Roles, RequirePermission } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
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
  SubmitTimesheetDto,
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
import { ProjectsActorContext, ProjectsService } from './projects.service';

const PROJECT_MEMBER_ROLES = [
  'EMPLOYEE',
  'MANAGER',
  'HR_MANAGER',
  'HR_ADMIN',
  'SUPER_ADMIN',
] as const;
const PROJECT_SETUP_ROLES = ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'] as const;
const TIMESHEET_REVIEW_ROLES = ['MANAGER', 'HR_MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'] as const;
const PROJECT_REPORT_ROLES = ['MANAGER', 'HR_MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'] as const;
// Locking/unlocking freezes or re-opens every timesheet in the company for the period.
const TIMESHEET_LOCK_ADMIN_ROLES = ['HR_ADMIN', 'SUPER_ADMIN'] as const;

@ApiTags('Projects & Timesheets')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly service: ProjectsService) {}

  @Post()
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Create project' })
  createProject(@Body() dto: CreateProjectDto, @CurrentUser() user: AuthenticatedUser | null) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createProject(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get()
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'List projects' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: ProjectLifecycleStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findProjects(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('status') status?: ProjectLifecycleStatus,
    @CurrentUser() user?: AuthenticatedUser | null,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user ?? null);
    return this.service.findProjects(
      companyId,
      status,
      this.toPagination(page, limit),
      this.toActorContext(user ?? null, companyId)
    );
  }

  @Get('hierarchy')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Project hierarchy tree' })
  @ApiQuery({ name: 'companyId', required: false })
  getProjectHierarchy(
    @Query('companyId') requestedCompanyId: string | undefined,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user ?? null);
    return this.service.findProjectHierarchy(companyId, this.toActorContext(user ?? null, companyId));
  }

  @Post(':projectId/tasks')
  @Roles(...PROJECT_SETUP_ROLES)
  @RequirePermission('project.assignment.create')
  @ApiOperation({ summary: 'Create project task' })
  createProjectTask(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateProjectTaskDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.createProjectTask(
      projectId,
      {
        ...dto,
        companyId: this.resolveCompanyId(dto.companyId, user),
      },
      this.toActorContext(user)
    );
  }

  @Get(':projectId/tasks')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'List project tasks' })
  @ApiQuery({ name: 'status', required: false, enum: ProjectTaskStatus })
  @ApiQuery({ name: 'assigneeEmployeeId', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findProjectTasks(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query('status') status?: ProjectTaskStatus,
    @Query('assigneeEmployeeId') assigneeEmployeeId?: string,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.service.findProjectTasks(
      projectId,
      status,
      assigneeEmployeeId,
      this.toPagination(page, limit),
      this.toActorContext(user ?? null)
    );
  }

  @Patch(':projectId/tasks/:taskId')
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Update project task' })
  updateProjectTask(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: UpdateProjectTaskDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateProjectTask(projectId, taskId, dto, this.toActorContext(user));
  }

  @Post(':projectId/milestones')
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Create project milestone' })
  createProjectMilestone(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateProjectMilestoneDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.createProjectMilestone(
      projectId,
      {
        ...dto,
        companyId: this.resolveCompanyId(dto.companyId, user),
      },
      this.toActorContext(user)
    );
  }

  @Get(':projectId/milestones')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'List project milestones' })
  @ApiQuery({ name: 'status', required: false, enum: ProjectMilestoneStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findProjectMilestones(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query('status') status?: ProjectMilestoneStatus,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.service.findProjectMilestones(
      projectId,
      status,
      this.toPagination(page, limit),
      this.toActorContext(user ?? null)
    );
  }

  @Patch(':projectId/milestones/:milestoneId')
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Update project milestone' })
  updateProjectMilestone(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('milestoneId', ParseUUIDPipe) milestoneId: string,
    @Body() dto: UpdateProjectMilestoneDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateProjectMilestone(
      projectId,
      milestoneId,
      dto,
      this.toActorContext(user)
    );
  }

  @Post(':projectId/resources')
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Create project resource allocation' })
  createProjectResourceAllocation(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateProjectResourceAllocationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.createProjectResourceAllocation(
      projectId,
      {
        ...dto,
        companyId: this.resolveCompanyId(dto.companyId, user),
      },
      this.toActorContext(user)
    );
  }

  @Get(':projectId/resources')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'List project resource allocations' })
  @ApiQuery({ name: 'status', required: false, enum: ProjectResourceStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findProjectResourceAllocations(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query('status') status?: ProjectResourceStatus,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.service.findProjectResourceAllocations(
      projectId,
      status,
      this.toPagination(page, limit),
      this.toActorContext(user ?? null)
    );
  }

  @Patch(':projectId/resources/:allocationId')
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Update project resource allocation' })
  updateProjectResourceAllocation(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('allocationId', ParseUUIDPipe) allocationId: string,
    @Body() dto: UpdateProjectResourceAllocationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateProjectResourceAllocation(
      projectId,
      allocationId,
      dto,
      this.toActorContext(user)
    );
  }

  @Post(':projectId/budget-allocations')
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Create project budget allocation' })
  createProjectBudgetAllocation(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateProjectBudgetAllocationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.createProjectBudgetAllocation(
      projectId,
      {
        ...dto,
        companyId: this.resolveCompanyId(dto.companyId, user),
      },
      this.toActorContext(user)
    );
  }

  @Get(':projectId/budget-allocations')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'List project budget allocations' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findProjectBudgetAllocations(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.service.findProjectBudgetAllocations(
      projectId,
      this.toPagination(page, limit),
      this.toActorContext(user ?? null)
    );
  }

  @Patch(':projectId/budget-allocations/:allocationId')
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Update project budget allocation' })
  updateProjectBudgetAllocation(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('allocationId', ParseUUIDPipe) allocationId: string,
    @Body() dto: UpdateProjectBudgetAllocationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateProjectBudgetAllocation(
      projectId,
      allocationId,
      dto,
      this.toActorContext(user)
    );
  }

  @Get(':projectId/tracking')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Project tracking summary' })
  getProjectTracking(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.getProjectTracking(projectId, this.toActorContext(user));
  }

  @Post('timesheets')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Create timesheet entry' })
  createTimesheetEntry(
    @Body() dto: CreateTimesheetEntryDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createTimesheetEntry(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Post('timesheets/weekly')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Create weekly timesheet entries atomically' })
  createWeeklyTimesheetEntries(
    @Body() dto: CreateWeeklyTimesheetEntriesDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createWeeklyTimesheetEntries(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('timesheets/list')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'List timesheet entries' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: TimesheetEntryStatus })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findTimesheetEntries(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: TimesheetEntryStatus,
    @Query('projectId') projectId?: string,
    @CurrentUser() user?: AuthenticatedUser | null,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user ?? null);
    return this.service.findTimesheetEntries(
      companyId,
      employeeId,
      status,
      projectId,
      this.toActorContext(user ?? null, companyId),
      this.toPagination(page, limit)
    );
  }

  @Patch('timesheets/:id')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Update timesheet entry' })
  updateTimesheetEntry(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTimesheetEntryDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateTimesheetEntry(id, dto, this.toActorContext(user));
  }

  @Post('timesheets/:id/submit')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Submit a draft/rejected timesheet entry for approval' })
  submitTimesheetEntry(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _dto: SubmitTimesheetDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.submitTimesheetEntry(id, this.toActorContext(user));
  }

  @Post('timesheets/:id/review')
  @Roles(...TIMESHEET_REVIEW_ROLES)
  @ApiOperation({ summary: 'Approve/reject/request revision for a submitted timesheet entry' })
  reviewTimesheetEntry(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewTimesheetDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.reviewTimesheetEntry(id, dto, this.toActorContext(user));
  }

  @Post('timesheets/timer/start')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Start timesheet timer' })
  startTimer(@Body() dto: StartTimesheetTimerDto, @CurrentUser() user: AuthenticatedUser | null) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.startTimer(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Post('timesheets/timer/stop')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Stop timesheet timer and create draft entry' })
  stopTimer(@Body() dto: StopTimesheetTimerDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.service.stopTimer(dto, this.toActorContext(user));
  }

  @Post('timesheets/copy-previous-week')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Copy previous week timesheets into current week as drafts' })
  copyPreviousWeek(
    @Body() dto: CopyPreviousWeekDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.copyPreviousWeek(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Post('timesheets/lock-periods')
  @Roles(...TIMESHEET_LOCK_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create timesheet lock period' })
  createTimesheetLockPeriod(
    @Body() dto: CreateTimesheetLockPeriodDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createTimesheetLockPeriod(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('timesheets/lock-periods')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'List timesheet lock periods' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'isLocked', required: false, type: Boolean })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findTimesheetLockPeriods(
    @Query('companyId', new ParseUUIDPipe({ optional: true })) requestedCompanyId?: string,
    @Query('isLocked', new ParseBoolPipe({ optional: true })) isLocked?: boolean,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user ?? null);
    return this.service.findTimesheetLockPeriods(
      companyId,
      isLocked,
      this.toPagination(page, limit),
      this.toActorContext(user ?? null, companyId)
    );
  }

  @Patch('timesheets/lock-periods/:id')
  @Roles(...TIMESHEET_LOCK_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update timesheet lock period' })
  updateTimesheetLockPeriod(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTimesheetLockPeriodDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    if (dto.companyId !== undefined) {
      // Reject a body companyId that differs from the authenticated tenant.
      this.resolveCompanyId(dto.companyId, user);
    }
    return this.service.updateTimesheetLockPeriod(id, dto, this.toActorContext(user));
  }

  @Post('timesheets/favorites')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Create timesheet favorite template' })
  createTimesheetFavorite(
    @Body() dto: CreateTimesheetFavoriteDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createTimesheetFavorite(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('timesheets/favorites')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'List timesheet favorite templates' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findTimesheetFavorites(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @Query('includeInactive', new ParseBoolPipe({ optional: true })) includeInactive?: boolean,
    @CurrentUser() user?: AuthenticatedUser | null,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user ?? null);
    return this.service.findTimesheetFavorites(
      companyId,
      employeeId,
      includeInactive ?? false,
      this.toActorContext(user ?? null, companyId),
      this.toPagination(page, limit)
    );
  }

  @Patch('timesheets/favorites/:id')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Update timesheet favorite template' })
  updateTimesheetFavorite(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTimesheetFavoriteDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateTimesheetFavorite(id, dto, this.toActorContext(user));
  }

  @Get('timesheets/compliance')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Timesheet compliance summary for current month' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'dateFrom', required: false })
  @ApiQuery({ name: 'dateTo', required: false })
  getComplianceSummary(
    @Query() query: TimesheetComplianceQueryDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.service.getComplianceSummary(
      {
        ...query,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('reports/project-time-analysis')
  @Roles(...PROJECT_REPORT_ROLES)
  @ApiOperation({ summary: 'Project time analysis report' })
  getProjectTimeAnalysis(
    @Query() query: TimesheetReportQueryDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.service.getProjectTimeAnalysis(
      {
        ...query,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('reports/resource-utilization')
  @Roles(...PROJECT_REPORT_ROLES)
  @ApiOperation({ summary: 'Resource utilization report' })
  getResourceUtilizationReport(
    @Query() query: TimesheetReportQueryDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.service.getResourceUtilizationReport(
      {
        ...query,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('reports/billing')
  @Roles(...PROJECT_REPORT_ROLES)
  @ApiOperation({ summary: 'Billing report' })
  getBillingReport(
    @Query() query: TimesheetReportQueryDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.service.getBillingReport(
      {
        ...query,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('dashboard/summary')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Projects and timesheets dashboard summary' })
  @ApiQuery({ name: 'companyId', required: false })
  getDashboard(
    @Query('companyId') requestedCompanyId: string | undefined,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user ?? null);
    return this.service.getDashboard(companyId, this.toActorContext(user ?? null, companyId));
  }

  @Get(':id')
  @Roles(...PROJECT_MEMBER_ROLES)
  @ApiOperation({ summary: 'Get project by ID' })
  findProjectById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findProjectById(id, this.toActorContext(user));
  }

  @Patch(':id')
  @Roles(...PROJECT_SETUP_ROLES)
  @ApiOperation({ summary: 'Update project' })
  updateProject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProjectDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateProject(id, dto, this.toActorContext(user));
  }

  private resolveCompanyId(
    explicitCompanyId: string | undefined,
    user: AuthenticatedUser | null
  ): string {
    const requestedCompanyId = String(explicitCompanyId || '').trim();
    const actorCompanyId = String(user?.employee?.companyId || user?.companyId || '').trim();

    // Platform-global only (tenant-unbound). A tenant-bound SUPER_ADMIN must NOT widen scope
    // to a caller-supplied companyId — it is pinned to its own tenant below (cross-tenant
    // hardening, consistent with jwt.strategy/admin-config). user.isSuperAdmin is gated on
    // companyId===null. This does not affect the actor-context isSuperAdmin passed to services.
    if (user?.isSuperAdmin === true) {
      if (requestedCompanyId) {
        return requestedCompanyId;
      }
      if (actorCompanyId) {
        return actorCompanyId;
      }
      throw new BadRequestException('companyId is required');
    }

    if (!actorCompanyId) {
      throw new BadRequestException('Company context is required for this operation');
    }

    if (requestedCompanyId && requestedCompanyId !== actorCompanyId) {
      throw new BadRequestException('companyId does not match your company context');
    }

    return actorCompanyId;
  }

  private toPagination(
    page?: number,
    limit?: number
  ): { page?: number; limit?: number } | undefined {
    if (page === undefined && limit === undefined) {
      return undefined;
    }
    return { page, limit };
  }

  private actorEmployeeId(user?: AuthenticatedUser | null): string | undefined {
    const employeeId = String(user?.employee?.id || '').trim();
    return employeeId || undefined;
  }

  private roleCodeFor(user?: AuthenticatedUser | null): string | null {
    const roleCode = String(user?.role?.code || user?.role?.name || '')
      .trim()
      .toUpperCase();
    return roleCode || null;
  }

  /**
   * Break-glass is the platform-global flag only (ARCHITECTURE.md). A tenant-bound SUPER_ADMIN
   * role stays a company-wide administrator of its own tenant via roleCode.
   */
  private isSuperAdmin(user?: AuthenticatedUser | null): boolean {
    return user?.isSuperAdmin === true;
  }

  private toActorContext(
    user?: AuthenticatedUser | null,
    companyId?: string
  ): ProjectsActorContext {
    return {
      companyId:
        companyId || String(user?.employee?.companyId || user?.companyId || '').trim() || undefined,
      employeeId: this.actorEmployeeId(user),
      userId: user?.id,
      roleCode: this.roleCodeFor(user),
      isSuperAdmin: this.isSuperAdmin(user),
    };
  }
}
