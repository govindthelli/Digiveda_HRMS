import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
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
  CompensationCycleStatus,
  CompensationPlanningType,
  CompensationRecommendationStatus,
  CompensationWhatIfStatus,
} from '@prisma/client';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  CreateCompensationApprovalStepDto,
  CreateCompensationBenchmarkDto,
  CreateCompensationBudgetAllocationDto,
  CreateCompensationCalibrationDto,
  CreateCompensationCycleDto,
  CreateCompensationJobMatchDto,
  CreateCompensationMarketDataProviderDto,
  CreateCompensationRecommendationDto,
  CreateCompensationWhatIfScenarioDto,
  RunCompensationMarketDataSyncDto,
  UpdateCompensationApprovalStepDto,
  UpdateCompensationBenchmarkDto,
  UpdateCompensationBudgetAllocationDto,
  UpdateCompensationCycleDto,
  UpdateCompensationJobMatchDto,
  UpdateCompensationMarketDataProviderDto,
  UpdateCompensationRecommendationDto,
  UpdateCompensationWhatIfScenarioDto,
} from './dto';
import {
  CompensationActorContext,
  CompensationPlanningService,
} from './compensation-planning.service';

@ApiTags('Compensation Planning')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('compensation-planning')
export class CompensationPlanningController {
  constructor(private readonly service: CompensationPlanningService) {}

  @Post('cycles')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create compensation cycle' })
  createCycle(
    @Body() dto: CreateCompensationCycleDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createCycle({
      ...dto,
      companyId,
    });
  }

  @Get('cycles')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List compensation cycles' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: CompensationCycleStatus })
  findCycles(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('status') status: CompensationCycleStatus | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findCycles(this.resolveCompanyId(requestedCompanyId, user), status);
  }

  @Get('cycles/:id')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get compensation cycle detail' })
  findCycleById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findCycleById(id, this.toActorContext(user));
  }

  @Patch('cycles/:id')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update compensation cycle' })
  updateCycle(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCompensationCycleDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.updateCycle(
      id,
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Post('cycles/:cycleId/allocations')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create compensation budget allocation' })
  createAllocation(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Body() dto: CreateCompensationBudgetAllocationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createAllocation(
      cycleId,
      {
        ...dto,
        companyId,
        createdByEmployeeId: this.requireEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('cycles/:cycleId/allocations')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List compensation budget allocations' })
  @ApiQuery({ name: 'planType', required: false, enum: CompensationPlanningType })
  findAllocations(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Query('planType') planType: CompensationPlanningType | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findAllocations(cycleId, planType, this.toActorContext(user));
  }

  @Patch('cycles/:cycleId/allocations/:allocationId')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update compensation budget allocation' })
  updateAllocation(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('allocationId', ParseUUIDPipe) allocationId: string,
    @Body() dto: UpdateCompensationBudgetAllocationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.updateAllocation(
      cycleId,
      allocationId,
      {
        ...dto,
        companyId,
        createdByEmployeeId: dto.createdByEmployeeId ?? this.requireEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Post('cycles/:cycleId/recommendations')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create manager compensation recommendation' })
  createRecommendation(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Body() dto: CreateCompensationRecommendationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createRecommendation(
      cycleId,
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('cycles/:cycleId/recommendations')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List compensation recommendations' })
  @ApiQuery({ name: 'status', required: false, enum: CompensationRecommendationStatus })
  @ApiQuery({ name: 'planType', required: false, enum: CompensationPlanningType })
  @ApiQuery({ name: 'managerEmployeeId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  findRecommendations(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Query('status') status: CompensationRecommendationStatus | undefined,
    @Query('planType') planType: CompensationPlanningType | undefined,
    @Query('managerEmployeeId') managerEmployeeId: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findRecommendations(
      cycleId,
      {
        status,
        planType,
        managerEmployeeId,
        employeeId,
      },
      this.toActorContext(user)
    );
  }

  @Patch('cycles/:cycleId/recommendations/:recommendationId')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update compensation recommendation' })
  updateRecommendation(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('recommendationId', ParseUUIDPipe) recommendationId: string,
    @Body() dto: UpdateCompensationRecommendationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.updateRecommendation(
      cycleId,
      recommendationId,
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Post('cycles/:cycleId/recommendations/:recommendationId/calibrations')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create recommendation calibration record' })
  createCalibration(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('recommendationId', ParseUUIDPipe) recommendationId: string,
    @Body() dto: CreateCompensationCalibrationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createCalibration(
      cycleId,
      recommendationId,
      {
        ...dto,
        companyId,
        calibratedByEmployeeId: this.requireEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('cycles/:cycleId/recommendations/:recommendationId/calibrations')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List recommendation calibrations' })
  findCalibrations(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('recommendationId', ParseUUIDPipe) recommendationId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findCalibrations(cycleId, recommendationId, this.toActorContext(user));
  }

  @Post('cycles/:cycleId/recommendations/:recommendationId/approval-steps')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create approval workflow step' })
  createApprovalStep(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('recommendationId', ParseUUIDPipe) recommendationId: string,
    @Body() dto: CreateCompensationApprovalStepDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createApprovalStep(
      cycleId,
      recommendationId,
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('cycles/:cycleId/recommendations/:recommendationId/approval-steps')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List approval workflow steps' })
  findApprovalSteps(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('recommendationId', ParseUUIDPipe) recommendationId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findApprovalSteps(cycleId, recommendationId, this.toActorContext(user));
  }

  @Patch('cycles/:cycleId/recommendations/:recommendationId/approval-steps/:approvalStepId')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update approval workflow step' })
  updateApprovalStep(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('recommendationId', ParseUUIDPipe) recommendationId: string,
    @Param('approvalStepId', ParseUUIDPipe) approvalStepId: string,
    @Body() dto: UpdateCompensationApprovalStepDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.updateApprovalStep(
      cycleId,
      recommendationId,
      approvalStepId,
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Post('cycles/:cycleId/what-if-scenarios')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create compensation what-if scenario' })
  createWhatIfScenario(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Body() dto: CreateCompensationWhatIfScenarioDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createWhatIfScenario(
      cycleId,
      {
        ...dto,
        companyId,
        createdByEmployeeId: this.requireEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('cycles/:cycleId/what-if-scenarios')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List compensation what-if scenarios' })
  @ApiQuery({ name: 'status', required: false, enum: CompensationWhatIfStatus })
  findWhatIfScenarios(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Query('status') status: CompensationWhatIfStatus | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findWhatIfScenarios(cycleId, status, this.toActorContext(user));
  }

  @Patch('cycles/:cycleId/what-if-scenarios/:scenarioId')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update compensation what-if scenario' })
  updateWhatIfScenario(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @Param('scenarioId', ParseUUIDPipe) scenarioId: string,
    @Body() dto: UpdateCompensationWhatIfScenarioDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.updateWhatIfScenario(
      cycleId,
      scenarioId,
      {
        ...dto,
        companyId,
        createdByEmployeeId: dto.createdByEmployeeId ?? this.requireEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('cycles/:cycleId/pay-equity-analysis')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get cycle pay equity analysis' })
  getCyclePayEquityAnalysis(
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.getCyclePayEquityAnalysis(cycleId, this.toActorContext(user));
  }

  @Post('providers')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create compensation market data provider' })
  createMarketDataProvider(
    @Body() dto: CreateCompensationMarketDataProviderDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createMarketDataProvider(
      {
        ...dto,
        companyId,
        createdByEmployeeId: this.requireEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('providers')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List compensation market data providers' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'isActive', required: false, type: Boolean })
  findMarketDataProviders(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('isActive', new ParseBoolPipe({ optional: true })) isActive?: boolean,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.service.findMarketDataProviders(
      this.resolveCompanyId(requestedCompanyId, user ?? null),
      isActive
    );
  }

  @Patch('providers/:providerId')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update compensation market data provider' })
  updateMarketDataProvider(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Body() dto: UpdateCompensationMarketDataProviderDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateMarketDataProvider(providerId, dto, this.toActorContext(user));
  }

  @Post('providers/:providerId/sync')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Run compensation market benchmark sync' })
  runMarketDataSync(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Body() dto: RunCompensationMarketDataSyncDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto?.companyId, user);
    return this.service.runMarketDataSync(
      providerId,
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('providers/:providerId/sync-logs')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List market data sync logs' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findMarketDataSyncLogs(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit: number | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findMarketDataSyncLogs(providerId, this.toActorContext(user), limit);
  }

  @Post('benchmarks/:benchmarkId/job-matches')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create benchmark job match' })
  createJobMatch(
    @Param('benchmarkId', ParseUUIDPipe) benchmarkId: string,
    @Body() dto: CreateCompensationJobMatchDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createJobMatch(
      benchmarkId,
      {
        ...dto,
        companyId,
        benchmarkId,
        createdByEmployeeId: this.requireEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('benchmarks/:benchmarkId/job-matches')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List benchmark job matches' })
  @ApiQuery({ name: 'isActive', required: false, type: Boolean })
  findJobMatches(
    @Param('benchmarkId', ParseUUIDPipe) benchmarkId: string,
    @Query('isActive', new ParseBoolPipe({ optional: true })) isActive: boolean | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findJobMatches(benchmarkId, isActive, this.toActorContext(user));
  }

  @Patch('benchmarks/:benchmarkId/job-matches/:jobMatchId')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update benchmark job match' })
  updateJobMatch(
    @Param('benchmarkId', ParseUUIDPipe) benchmarkId: string,
    @Param('jobMatchId', ParseUUIDPipe) jobMatchId: string,
    @Body() dto: UpdateCompensationJobMatchDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateJobMatch(
      benchmarkId,
      jobMatchId,
      {
        ...dto,
        benchmarkId,
        createdByEmployeeId: dto.createdByEmployeeId ?? this.requireEmployeeId(user),
      },
      this.toActorContext(user)
    );
  }

  @Get('percentile-positioning')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get compensation percentile positioning' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'cycleId', required: false })
  getPercentilePositioning(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('cycleId') cycleId: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getPercentilePositioning(
      companyId,
      cycleId,
      this.toActorContext(user, companyId)
    );
  }

  @Get('competitive-analysis')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get compensation competitiveness analysis' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'cycleId', required: false })
  getCompetitiveAnalysis(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('cycleId') cycleId: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getCompetitiveAnalysis(
      companyId,
      cycleId,
      this.toActorContext(user, companyId)
    );
  }

  @Get('pay-ratio-analysis')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get compensation pay ratio analysis' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'cycleId', required: false })
  getPayRatioAnalysis(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('cycleId') cycleId: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getPayRatioAnalysis(
      companyId,
      cycleId,
      this.toActorContext(user, companyId)
    );
  }

  @Get('equity-analysis')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get compensation equity analysis' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'cycleId', required: false })
  getEquityAnalysis(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('cycleId') cycleId: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getBenchmarkEquityAnalysis(
      companyId,
      cycleId,
      this.toActorContext(user, companyId)
    );
  }

  @Post('benchmarks')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create compensation benchmark' })
  createBenchmark(
    @Body() dto: CreateCompensationBenchmarkDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createBenchmark(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('benchmarks')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List compensation benchmarks' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'role', required: false })
  @ApiQuery({ name: 'location', required: false })
  findBenchmarks(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('role') role: string | undefined,
    @Query('location') location: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.findBenchmarks(
      this.resolveCompanyId(requestedCompanyId, user),
      role,
      location
    );
  }

  @Patch('benchmarks/:id')
  @Roles('FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update compensation benchmark' })
  updateBenchmark(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCompensationBenchmarkDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.updateBenchmark(id, dto, this.toActorContext(user));
  }

  @Get('dashboard')
  @Roles('MANAGER', 'FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Compensation planning dashboard summary' })
  @ApiQuery({ name: 'companyId', required: false })
  getDashboard(
    @Query('companyId') requestedCompanyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getDashboard(companyId);
  }

  private resolveCompanyId(
    requestedCompanyId: string | undefined,
    user: AuthenticatedUser | null
  ): string {
    const actorCompanyId =
      (user?.employee?.companyId as string | undefined) ?? (user?.companyId as string | undefined);
    if (!requestedCompanyId) {
      if (actorCompanyId) {
        return actorCompanyId;
      }
      throw new BadRequestException('companyId is required');
    }
    // Platform-global only (tenant-unbound). A tenant-bound SUPER_ADMIN must NOT widen scope
    // to a caller-supplied companyId — it is pinned to its own tenant below (cross-tenant
    // hardening, consistent with jwt.strategy/admin-config). user.isSuperAdmin is gated on
    // companyId===null. This does not affect the actor-context isSuperAdmin passed to services.
    if (user?.isSuperAdmin === true) {
      return requestedCompanyId;
    }
    if (!actorCompanyId) {
      throw new BadRequestException('companyId is required');
    }
    if (actorCompanyId !== requestedCompanyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }
    return actorCompanyId;
  }

  private requireEmployeeId(user: AuthenticatedUser | null): string {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new ForbiddenException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private isSuperAdmin(user: AuthenticatedUser | null): boolean {
    const role = user?.role as { code?: string; name?: string } | undefined;
    return (role?.code ?? role?.name)?.toUpperCase() === 'SUPER_ADMIN';
  }

  private toActorContext(
    user: AuthenticatedUser | null,
    companyId?: string
  ): CompensationActorContext {
    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId: user?.employee?.id,
      companyId: companyId ?? (user?.employee?.companyId as string | undefined) ?? user?.companyId,
      roleCode: role?.code ?? role?.name,
      isSuperAdmin: this.isSuperAdmin(user),
    };
  }
}
