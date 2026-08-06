import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  DefaultValuePipe,
  ParseIntPipe,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { MoodWellnessService } from './mood-wellness.service';
import {
  CreateMoodCheckInDto,
  CreateWellnessProgramDto,
  UpdateWellnessProgramDto,
  EnrollWellnessDto,
  UpdateWellnessEnrollmentDto,
  SyncHealthIntegrationDto,
} from './dto';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const MOOD_ACCESS_ROLES = ['EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const MOOD_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;

@ApiTags('Mood & Wellness')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...MOOD_ACCESS_ROLES)
@Controller('mood-wellness')
export class MoodWellnessController {
  constructor(private readonly moodWellnessService: MoodWellnessService) {}

  // ===== Mood =====
  @Post('mood/check-in')
  @ApiOperation({ summary: 'Submit a mood check-in' })
  @ApiResponse({ status: 201, description: 'Mood check-in recorded' })
  checkIn(@Body() dto: CreateMoodCheckInDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.moodWellnessService.checkIn(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('mood/history/:employeeId')
  @ApiOperation({ summary: 'Get mood history for an employee' })
  @ApiResponse({ status: 200, description: 'Mood history data' })
  getMoodHistory(
    @Param('employeeId') employeeId: string,
    @Query('days', new DefaultValuePipe(30), ParseIntPipe) days: number,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.moodWellnessService.getMyMoodHistory(
      this.resolveEmployeeScope(user, employeeId),
      days,
      resolveTenantScopeCompanyId(user ?? undefined),
      this.actorFor(user)
    );
  }

  @Get('mood/team/:managerId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Get team mood dashboard for a manager' })
  @ApiResponse({ status: 200, description: 'Team mood data' })
  getTeamMood(
    @Param('managerId') managerId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const roleCode = String(user?.role?.code || user?.roleCode || '')
      .trim()
      .toUpperCase();
    // HR/admin roles may view any manager's team; a plain MANAGER is restricted to their own.
    const isPrivileged = roleCode !== 'MANAGER';
    return this.moodWellnessService.getTeamMoodDashboard(
      managerId,
      {
        employeeId: String(user?.employee?.id || '').trim() || null,
        isPrivileged,
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('mood/analytics')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Get overall mood analytics' })
  @ApiResponse({ status: 200, description: 'Mood analytics data' })
  getMoodAnalytics(@CurrentUser() user: AuthenticatedUser | null) {
    return this.moodWellnessService.getMoodAnalytics(
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // ===== Wellness Programs =====
  @Post('programs')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create a wellness program' })
  @ApiResponse({ status: 201, description: 'Wellness program created' })
  createProgram(
    @Body() dto: CreateWellnessProgramDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.moodWellnessService.createProgram(
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('programs')
  @ApiOperation({ summary: 'Get all wellness programs' })
  @ApiResponse({ status: 200, description: 'List of wellness programs' })
  findAllPrograms(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('category') category?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.moodWellnessService.findAllPrograms(
      {
        category,
        isActive: isActive !== undefined ? isActive === 'true' : undefined,
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('wellness/resources')
  @ApiOperation({ summary: 'Get wellness resources' })
  @ApiResponse({ status: 200, description: 'Wellness resources grouped by category' })
  getResources(@CurrentUser() user: AuthenticatedUser | null) {
    return this.moodWellnessService.getWellnessResources(
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('wellness/tips/:employeeId')
  @ApiOperation({ summary: 'Get personalized wellness tips for an employee' })
  @ApiResponse({ status: 200, description: 'Personalized wellness tips' })
  getWellnessTips(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.moodWellnessService.getWellnessTips(
      this.resolveEmployeeScope(user, employeeId),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('programs/:id')
  @ApiOperation({ summary: 'Get a wellness program by ID' })
  @ApiResponse({ status: 200, description: 'Wellness program details' })
  findOneProgram(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.moodWellnessService.findOneProgram(
      id,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('programs/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update a wellness program' })
  @ApiResponse({ status: 200, description: 'Wellness program updated' })
  updateProgram(
    @Param('id') id: string,
    @Body() dto: UpdateWellnessProgramDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.moodWellnessService.updateProgram(
      id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // ===== Enrollments =====
  @Post('programs/enroll')
  @ApiOperation({ summary: 'Enroll in a wellness program' })
  @ApiResponse({ status: 201, description: 'Enrolled successfully' })
  enroll(@Body() dto: EnrollWellnessDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.moodWellnessService.enrollInProgram(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('enrollments/:id')
  @Roles(...MOOD_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a wellness enrollment' })
  @ApiResponse({ status: 200, description: 'Enrollment updated' })
  updateEnrollment(
    @Param('id') id: string,
    @Body() dto: UpdateWellnessEnrollmentDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.moodWellnessService.updateEnrollment(id, dto, this.actorFor(user));
  }

  @Get('enrollments/:employeeId')
  @ApiOperation({ summary: 'Get enrollments for an employee' })
  @ApiResponse({ status: 200, description: 'List of enrollments' })
  getMyEnrollments(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.moodWellnessService.getMyEnrollments(
      this.resolveEmployeeScope(user, employeeId),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // ===== Dashboard =====
  @Get('dashboard')
  @Roles(...MOOD_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get mood & wellness dashboard stats' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user: AuthenticatedUser | null) {
    return this.moodWellnessService.getDashboardStats(
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post('wellness/integrations/sync')
  @ApiOperation({ summary: 'Sync employee health metrics from external provider' })
  @ApiResponse({ status: 200, description: 'Health metrics sync status' })
  syncHealthMetrics(
    @Body() dto: SyncHealthIntegrationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.moodWellnessService.syncHealthMetrics(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('wellness/metrics/:employeeId')
  @ApiOperation({ summary: 'Get persisted health metrics for an employee' })
  @ApiResponse({ status: 200, description: 'Persisted health metrics with per-type summary' })
  getHealthMetrics(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('metricType') metricType?: string,
    @Query('days') days?: string
  ) {
    return this.moodWellnessService.getHealthMetrics(
      this.resolveEmployeeScope(user, employeeId),
      {
        metricType,
        days: days !== undefined ? Number(days) : undefined,
      },
      resolveTenantScopeCompanyId(user ?? undefined),
      this.actorFor(user)
    );
  }

  private resolveEmployeeScope(
    user: AuthenticatedUser | null,
    requestedEmployeeId?: string | null
  ): string {
    const actorEmployeeId = String(user?.employee?.id || '').trim();
    const requested = String(requestedEmployeeId || '').trim();
    const roleCode = String(user?.role?.code || user?.roleCode || '')
      .trim()
      .toUpperCase();

    if (['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(roleCode)) {
      return requested || actorEmployeeId;
    }

    if (!actorEmployeeId) {
      throw new ForbiddenException('Authenticated employee profile is required');
    }
    if (requested && requested !== actorEmployeeId) {
      throw new ForbiddenException('You can only access your own wellness data');
    }
    return actorEmployeeId;
  }

  private actorFor(user: AuthenticatedUser | null) {
    return {
      userId: String(user?.id || '').trim() || null,
      employeeId: String(user?.employee?.id || '').trim() || null,
      roleCode: String(user?.role?.code || user?.roleCode || '').trim() || null,
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    };
  }
}
