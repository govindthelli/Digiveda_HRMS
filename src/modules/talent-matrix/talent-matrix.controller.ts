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
import { TalentMatrixService } from './talent-matrix.service';
import {
  AutoPopulateTalentMatrixDto,
  CreateCalibrationSessionDto,
  CreateExitPlanDto,
  CreateTalentMatrixEntryDto,
  LockCalibrationSessionDto,
  UpdateExitPlanDto,
  UpdateTalentMatrixEntryDto,
} from './dto';
import { TalentCategory } from '@prisma/client';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@ApiTags('Talent Matrix')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('talent-matrix')
export class TalentMatrixController {
  constructor(private readonly talentMatrixService: TalentMatrixService) {}

  private resolveEmployeeActorId(user: AuthenticatedUser | null, explicitEmployeeId?: string) {
    const resolved = (user?.employee?.id as string | undefined) || explicitEmployeeId;
    if (!resolved) {
      throw new BadRequestException('employeeId is required');
    }
    return resolved;
  }

  @Post()
  @ApiOperation({ summary: 'Create a new talent matrix entry' })
  @ApiResponse({ status: 201, description: 'Talent matrix entry created successfully' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  create(
    @Body() dto: CreateTalentMatrixEntryDto,
    @Body('assessedById') assessedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedAssessedById = this.resolveEmployeeActorId(
      user,
      dto.assessedById || assessedById
    );
    return this.talentMatrixService.create(
      resolvedAssessedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post('auto-populate')
  @ApiOperation({ summary: 'Auto-populate talent matrix from completed performance reviews' })
  @ApiResponse({ status: 201, description: 'Talent matrix auto-populated successfully' })
  autoPopulate(
    @Body() dto: AutoPopulateTalentMatrixDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const assessedById = this.resolveEmployeeActorId(user);
    return this.talentMatrixService.autoPopulate(
      assessedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post('calibration-sessions')
  @ApiOperation({ summary: 'Create a talent calibration session' })
  @ApiResponse({ status: 201, description: 'Calibration session created successfully' })
  createCalibrationSession(
    @Body() dto: CreateCalibrationSessionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.talentMatrixService.createCalibrationSession(user?.employee?.id, dto);
  }

  @Get('calibration-sessions')
  @ApiOperation({ summary: 'List talent calibration sessions' })
  @ApiResponse({ status: 200, description: 'Calibration sessions retrieved successfully' })
  listCalibrationSessions(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('year') year?: string
  ) {
    return this.talentMatrixService.listCalibrationSessions(
      year ? parseInt(year) : undefined,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('calibration-sessions/:id/lock')
  @ApiOperation({ summary: 'Lock a talent calibration session' })
  @ApiResponse({ status: 200, description: 'Calibration session locked successfully' })
  lockCalibrationSession(
    @Param('id') id: string,
    @Body() dto: LockCalibrationSessionDto,
    @Body('lockedById') lockedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedLockedById = this.resolveEmployeeActorId(user, lockedById);
    return this.talentMatrixService.lockCalibrationSession(
      id,
      resolvedLockedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('calibration-sessions/:id/unlock')
  @ApiOperation({ summary: 'Unlock a talent calibration session' })
  @ApiResponse({ status: 200, description: 'Calibration session unlocked successfully' })
  unlockCalibrationSession(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser | null,
    @Body('notes') notes?: string
  ) {
    return this.talentMatrixService.unlockCalibrationSession(
      id,
      resolveTenantScopeCompanyId(user ?? undefined),
      notes
    );
  }

  @Get()
  @ApiOperation({ summary: 'Get all talent matrix entries with optional filters' })
  @ApiResponse({ status: 200, description: 'Talent matrix entries retrieved successfully' })
  findAll(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('year') year?: string,
    @Query('quarter') quarter?: string,
    @Query('category') category?: TalentCategory,
    @Query('departmentId') departmentId?: string
  ) {
    return this.talentMatrixService.findAll({
      year: year ? parseInt(year) : undefined,
      quarter: quarter ? parseInt(quarter) : undefined,
      category,
      departmentId,
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    });
  }

  @Get('grid')
  @ApiOperation({ summary: 'Get talent matrix grid data' })
  @ApiResponse({ status: 200, description: 'Grid data retrieved successfully' })
  getGrid(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('year') year: string,
    @Query('quarter') quarter?: string
  ) {
    return this.talentMatrixService.getGridData(
      parseInt(year) || new Date().getFullYear(),
      quarter ? parseInt(quarter) : undefined,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('analytics')
  @ApiOperation({ summary: 'Get talent matrix analytics' })
  @ApiResponse({ status: 200, description: 'Analytics retrieved successfully' })
  getAnalytics(@CurrentUser() user: AuthenticatedUser | null, @Query('year') year: string) {
    return this.talentMatrixService.getAnalytics(
      parseInt(year) || new Date().getFullYear(),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get(':id/recommendations')
  @ApiOperation({ summary: 'Get action recommendations for a talent matrix entry' })
  @ApiResponse({ status: 200, description: 'Recommendations retrieved successfully' })
  getRecommendations(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.talentMatrixService.getActionRecommendations(
      id,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get(':id/exit-plans')
  @ApiOperation({ summary: 'List exit plans for a talent matrix entry' })
  @ApiResponse({ status: 200, description: 'Exit plans retrieved successfully' })
  getExitPlans(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.talentMatrixService.getExitPlans(
      id,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post(':id/exit-plans')
  @ApiOperation({ summary: 'Create an exit-planning workflow for a talent matrix entry' })
  @ApiResponse({ status: 201, description: 'Exit plan created successfully' })
  createExitPlan(
    @Param('id') id: string,
    @Body() dto: CreateExitPlanDto,
    @Body('initiatedById') initiatedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedInitiatedById = this.resolveEmployeeActorId(user, initiatedById);
    return this.talentMatrixService.createExitPlan(
      id,
      resolvedInitiatedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('exit-plans/:planId')
  @ApiOperation({ summary: 'Update a talent exit-planning workflow' })
  @ApiResponse({ status: 200, description: 'Exit plan updated successfully' })
  updateExitPlan(
    @Param('planId') planId: string,
    @Body() dto: UpdateExitPlanDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.talentMatrixService.updateExitPlan(
      planId,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a talent matrix entry by ID' })
  @ApiResponse({ status: 200, description: 'Talent matrix entry retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Talent matrix entry not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.talentMatrixService.findOne(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a talent matrix entry' })
  @ApiResponse({ status: 200, description: 'Talent matrix entry updated successfully' })
  @ApiResponse({ status: 404, description: 'Talent matrix entry not found' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateTalentMatrixEntryDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.talentMatrixService.update(id, dto, resolveTenantScopeCompanyId(user ?? undefined));
  }
}
