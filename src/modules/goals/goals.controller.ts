import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { GoalsService } from './goals.service';
import {
  CreateGoalDto,
  UpdateGoalDto,
  AddProgressDto,
  RateGoalDto,
  RequestGoalRevisionDto,
  DecideGoalRevisionDto,
  VerifyGoalCompletionDto,
} from './dto';
import { GoalStatus, GoalType } from '@prisma/client';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';

const GOAL_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const GOAL_ACCESS_ROLES = ['EMPLOYEE', ...GOAL_ADMIN_ROLES] as const;

@ApiTags('Goals')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...GOAL_ADMIN_ROLES)
@Controller('goals')
export class GoalsController {
  constructor(private readonly goalsService: GoalsService) {}

  private resolveEmployeeActorId(user: AuthenticatedUser | null, explicitEmployeeId?: string) {
    const resolved = (user?.employee?.id as string | undefined) || explicitEmployeeId;
    if (!resolved) {
      throw new BadRequestException('employeeId is required');
    }
    return resolved;
  }

  private getActorRoleCodes(user: AuthenticatedUser | null) {
    return [
      user?.role?.code,
      user?.roleCode,
      ...(Array.isArray((user as { roles?: Array<{ code?: string } | string> } | null)?.roles)
        ? ((user as { roles?: Array<{ code?: string } | string> }).roles || []).map(role =>
            typeof role === 'string' ? role : role.code
          )
        : []),
    ]
      .filter(Boolean)
      .map(role => String(role).trim().toUpperCase());
  }

  @Post()
  @Roles(...GOAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Create a new goal' })
  @ApiResponse({ status: 201, description: 'Goal created successfully' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  create(@Body() dto: CreateGoalDto, @CurrentUser() user: AuthenticatedUser | null) {
    const employeeId = this.resolveRequestedEmployeeId(user, dto.employeeId);
    return this.goalsService.create(employeeId, dto, {
      roleCodes: this.getActorRoleCodes(user),
      employeeId: (user?.employee?.id as string | undefined) ?? null,
      userId: user?.id ?? null,
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    });
  }

  @Get()
  @ApiOperation({ summary: 'Get all goals with optional filters' })
  @ApiResponse({ status: 200, description: 'Goals retrieved successfully' })
  findAll(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: GoalStatus,
    @Query('type') type?: GoalType,
    @Query('year') year?: string
  ) {
    return this.goalsService.findAll({
      skip: skip ? parseInt(skip) : undefined,
      take: take ? parseInt(take) : undefined,
      employeeId,
      status,
      type,
      year: year ? parseInt(year) : undefined,
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
      actor: user,
    });
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get goals dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard stats retrieved successfully' })
  getDashboard(@CurrentUser() user: AuthenticatedUser | null, @Query('year') year?: string) {
    return this.goalsService.getDashboardStats(
      year ? parseInt(year) : undefined,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post(':id/submit-for-approval')
  @Roles(...GOAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Submit a goal for manager approval' })
  @ApiResponse({ status: 200, description: 'Goal submitted for approval successfully' })
  @ApiResponse({ status: 404, description: 'Goal not found' })
  submitForApproval(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    const employeeId = this.resolveEmployeeActorId(user);
    return this.goalsService.submitForApproval(
      id,
      employeeId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('my-goals')
  @Roles(...GOAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get goals for authenticated employee' })
  @ApiResponse({ status: 200, description: 'Employee goals retrieved successfully' })
  getAuthenticatedUserGoals(@CurrentUser() user: AuthenticatedUser | null) {
    const employeeId = this.resolveEmployeeActorId(user);
    return this.goalsService.getMyGoals(employeeId);
  }

  @Get('my-goals/:employeeId')
  @ApiOperation({ summary: 'Get goals for a specific employee' })
  @ApiResponse({ status: 200, description: 'Employee goals retrieved successfully' })
  getMyGoals(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.goalsService.getMyGoals(employeeId, resolveTenantScopeCompanyId(user ?? undefined), {
      roleCodes: this.getActorRoleCodes(user),
      employeeId: (user?.employee?.id as string | undefined) ?? null,
    });
  }

  @Get('team-goals/:managerId')
  @ApiOperation({ summary: "Get goals for a manager's team" })
  @ApiResponse({ status: 200, description: 'Team goals retrieved successfully' })
  getTeamGoals(
    @Param('managerId') managerId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.goalsService.getTeamGoals(
      managerId,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        roleCodes: this.getActorRoleCodes(user),
        employeeId: (user?.employee?.id as string | undefined) ?? null,
      }
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a goal by ID' })
  @ApiResponse({ status: 200, description: 'Goal retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Goal not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.goalsService.findOne(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a goal' })
  @ApiResponse({ status: 200, description: 'Goal updated successfully' })
  @ApiResponse({ status: 404, description: 'Goal not found' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateGoalDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.goalsService.update(
      id,
      dto,
      {
        roleCodes: this.getActorRoleCodes(user),
        employeeId: (user?.employee?.id as string | undefined) ?? null,
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get(':id/revisions')
  @ApiOperation({ summary: 'Get mid-cycle revision requests for a goal' })
  @ApiResponse({ status: 200, description: 'Goal revisions retrieved successfully' })
  getRevisions(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.goalsService.getGoalRevisions(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Post(':id/revisions')
  @Roles(...GOAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Request a mid-cycle revision for an active goal' })
  @ApiResponse({ status: 201, description: 'Goal revision requested successfully' })
  requestRevision(
    @Param('id') id: string,
    @Body() dto: RequestGoalRevisionDto,
    @Body('requestedById') requestedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedRequestedById = this.resolveEmployeeActorId(user, requestedById);
    return this.goalsService.requestMidCycleRevision(
      id,
      resolvedRequestedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        roleCodes: this.getActorRoleCodes(user),
        employeeId: (user?.employee?.id as string | undefined) ?? null,
      }
    );
  }

  @Patch(':id/revisions/:revisionId')
  @ApiOperation({ summary: 'Approve or reject a mid-cycle goal revision' })
  @ApiResponse({ status: 200, description: 'Goal revision decided successfully' })
  decideRevision(
    @Param('id') id: string,
    @Param('revisionId') revisionId: string,
    @Body() dto: DecideGoalRevisionDto,
    @Body('reviewedById') reviewedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedReviewedById = this.resolveEmployeeActorId(user, reviewedById);
    return this.goalsService.decideMidCycleRevision(
      id,
      revisionId,
      resolvedReviewedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch(':id/approve')
  @RequirePermission('performance.goal.assign')
  @ApiOperation({ summary: 'Approve a goal' })
  @ApiResponse({ status: 200, description: 'Goal approved successfully' })
  @ApiResponse({ status: 404, description: 'Goal not found' })
  approve(
    @Param('id') id: string,
    @Body('approverId') approverId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedApproverId = this.resolveEmployeeActorId(user, approverId);
    return this.goalsService.approve(
      id,
      resolvedApproverId,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        roleCodes: this.getActorRoleCodes(user),
        employeeId: (user?.employee?.id as string | undefined) ?? null,
        userId: user?.id ?? null,
        companyId: resolveTenantScopeCompanyId(user ?? undefined),
      }
    );
  }

  @Post(':id/submit-completion')
  @Roles(...GOAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Submit a finished goal for manager verification' })
  submitCompletion(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.goalsService.submitCompletion(
      id,
      this.resolveEmployeeActorId(user),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch(':id/verify-completion')
  @RequirePermission('performance.goal.assign')
  @ApiOperation({ summary: 'Verify or send back a completed goal' })
  verifyCompletion(
    @Param('id') id: string,
    @Body() dto: VerifyGoalCompletionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.goalsService.verifyCompletion(
      id,
      {
        roleCodes: this.getActorRoleCodes(user),
        employeeId: (user?.employee?.id as string | undefined) ?? null,
        userId: user?.id ?? null,
        companyId: resolveTenantScopeCompanyId(user ?? undefined),
      },
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post(':id/progress')
  @Roles(...GOAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Add progress to a goal' })
  @ApiResponse({ status: 201, description: 'Progress added successfully' })
  @ApiResponse({ status: 404, description: 'Goal not found' })
  addProgress(
    @Param('id') id: string,
    @Body() dto: AddProgressDto,
    @Body('updatedById') updatedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedUpdatedById = this.resolveEmployeeActorId(user, updatedById);
    return this.goalsService.addProgress(
      id,
      resolvedUpdatedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        roleCodes: this.getActorRoleCodes(user),
        employeeId: (user?.employee?.id as string | undefined) ?? null,
      }
    );
  }

  @Patch(':id/rating')
  @ApiOperation({ summary: 'Rate a goal' })
  @ApiResponse({ status: 200, description: 'Goal rated successfully' })
  @ApiResponse({ status: 404, description: 'Goal not found' })
  rateGoal(
    @Param('id') id: string,
    @Body() dto: RateGoalDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.goalsService.rateGoal(id, dto, resolveTenantScopeCompanyId(user ?? undefined), {
      roleCodes: this.getActorRoleCodes(user),
      employeeId: (user?.employee?.id as string | undefined) ?? null,
    });
  }

  private resolveRequestedEmployeeId(
    user: AuthenticatedUser | null,
    requestedEmployeeId?: string
  ): string {
    const actorEmployeeId = this.resolveEmployeeActorId(user);
    const roleCode = String(user?.role?.code || user?.roleCode || '')
      .trim()
      .toUpperCase();
    const requested = String(requestedEmployeeId || '').trim();

    if (!requested || requested === actorEmployeeId) {
      return actorEmployeeId;
    }

    if (GOAL_ADMIN_ROLES.includes(roleCode as (typeof GOAL_ADMIN_ROLES)[number])) {
      return requested;
    }

    return actorEmployeeId;
  }
}
