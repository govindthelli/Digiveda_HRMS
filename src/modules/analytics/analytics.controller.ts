import { Controller, ForbiddenException, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AnalyticsAccessGuard } from '../../common/guards/analytics-access.guard';
import { AnalyticsFeatureAccess } from '../../common/decorators/analytics-feature.decorator';
import { AnalyticsService } from './analytics.service';
import { AnalyticsFilterDto } from './dto';
import { CurrentUser } from '../../common/decorators';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@ApiTags('Analytics')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, AnalyticsAccessGuard)
@AnalyticsFeatureAccess('dashboards')
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN', 'FINANCE_ADMIN')
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  /**
   * Resolve the company the caller is allowed to scope to and reconcile it with any companyId
   * supplied on the query/path. Super-admins (null scope) may target any company; every other
   * caller is pinned to their own company and a mismatched companyId is rejected explicitly
   * rather than silently overwritten by the tenant-isolation middleware.
   */
  private scopeFilters(user: AuthenticatedUser, filters: AnalyticsFilterDto): AnalyticsFilterDto {
    const scopeCompanyId = resolveTenantScopeCompanyId(user);
    if (scopeCompanyId === null) {
      // Super-admin / unbound API client: honour the supplied companyId as-is.
      return filters;
    }
    const requested = String(filters.companyId || '').trim();
    if (requested && requested !== scopeCompanyId) {
      throw new ForbiddenException('Cross-company analytics access is not allowed');
    }
    return { ...filters, companyId: scopeCompanyId };
  }

  /**
   * Validate a companyId supplied on a path param against the caller's scope. Returns the
   * effective companyId (the caller's own for non-super-admins).
   */
  private scopeCompanyId(user: AuthenticatedUser, requestedCompanyId: string): string {
    const scopeCompanyId = resolveTenantScopeCompanyId(user);
    if (scopeCompanyId === null) {
      return requestedCompanyId;
    }
    const requested = String(requestedCompanyId || '').trim();
    if (requested && requested !== scopeCompanyId) {
      throw new ForbiddenException('Cross-company analytics access is not allowed');
    }
    return scopeCompanyId;
  }

  @Get('executive-dashboard')
  @ApiOperation({ summary: 'Get executive dashboard with high-level metrics' })
  getExecutiveDashboard(
    @Query() filters: AnalyticsFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.analyticsService.getExecutiveDashboard(this.scopeFilters(user, filters));
  }

  @Get('hr-operations')
  @ApiOperation({ summary: 'Get HR operations dashboard with pending approvals and tasks' })
  getHrOperationsDashboard(
    @Query() filters: AnalyticsFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.analyticsService.getHrOperationsDashboard(this.scopeFilters(user, filters));
  }

  /**
   * Roles permitted to view ANY manager's team dashboard within their own tenant.
   * Everyone else (e.g. a plain MANAGER) may only view their OWN team — they cannot
   * enumerate other managers' direct-report PII by guessing managerId.
   */
  private static readonly MANAGER_DASHBOARD_ADMIN_ROLES = new Set([
    'HR_ADMIN',
    'HR_MANAGER',
    'SUPER_ADMIN',
    'ADMIN',
  ]);

  private isManagerDashboardAdmin(user: AuthenticatedUser): boolean {
    const code = String(user.role?.code || '')
      .trim()
      .toUpperCase();
    return AnalyticsController.MANAGER_DASHBOARD_ADMIN_ROLES.has(code);
  }

  @Get('manager/:managerId')
  @ApiOperation({ summary: 'Get manager dashboard with team metrics' })
  getManagerDashboard(
    @Param('managerId') managerId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    // Non-admin callers (e.g. MANAGER, FINANCE_ADMIN) may only inspect their own team.
    if (!this.isManagerDashboardAdmin(user)) {
      const ownEmployeeId = user.employee?.id || user.id;
      if (managerId !== ownEmployeeId) {
        throw new ForbiddenException('You may only view your own team dashboard');
      }
    }
    // The service additionally asserts the target manager is within the caller's tenant.
    return this.analyticsService.getManagerDashboard(managerId, user);
  }

  @Get('manager')
  @ApiOperation({ summary: 'Get manager dashboard for current user' })
  getMyManagerDashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getManagerDashboard(user.employee?.id || user.id, user);
  }

  @Get('people')
  @ApiOperation({ summary: 'Get people analytics (demographics, tenure, distribution)' })
  getPeopleAnalytics(@Query() filters: AnalyticsFilterDto, @CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getPeopleAnalytics(this.scopeFilters(user, filters));
  }

  @Get('geo-distribution')
  @ApiOperation({
    summary: 'Get geographic workforce distribution (points + aggregates by country/state/city)',
  })
  getGeoDistribution(@Query() filters: AnalyticsFilterDto, @CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getGeoDistribution(this.scopeFilters(user, filters));
  }

  @Get('headcount')
  @ApiOperation({ summary: 'Get headcount summary' })
  async getHeadcountSummary(
    @Query() filters: AnalyticsFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const scoped = this.scopeFilters(user, filters);
    const where: Record<string, unknown> = {};
    if (scoped.companyId) where.companyId = scoped.companyId;
    if (scoped.departmentId) where.departmentId = scoped.departmentId;
    return this.analyticsService.getHeadcountSummary(where);
  }

  @Get('attendance')
  @ApiOperation({ summary: 'Get attendance analytics' })
  getAttendanceAnalytics(
    @Query() filters: AnalyticsFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.analyticsService.getAttendanceAnalytics(this.scopeFilters(user, filters));
  }

  @Get('leaves')
  @ApiOperation({ summary: 'Get leave analytics' })
  getLeaveAnalytics(@Query() filters: AnalyticsFilterDto, @CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getLeaveAnalytics(this.scopeFilters(user, filters));
  }

  @Get('payroll')
  @ApiOperation({ summary: 'Get payroll analytics' })
  getPayrollAnalytics(
    @Query() filters: AnalyticsFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.analyticsService.getPayrollAnalytics(this.scopeFilters(user, filters));
  }

  @Get('recruitment')
  @ApiOperation({ summary: 'Get recruitment analytics' })
  getRecruitmentAnalytics(
    @Query() filters: AnalyticsFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.analyticsService.getRecruitmentAnalytics(this.scopeFilters(user, filters));
  }

  @Post('recruitment/snapshot/:companyId')
  @ApiOperation({ summary: 'Capture recruitment analytics snapshot for historical trend analysis' })
  captureRecruitmentSnapshot(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('snapshotDate') snapshotDate?: string
  ) {
    return this.analyticsService.captureRecruitmentSnapshot(
      this.scopeCompanyId(user, companyId),
      snapshotDate
    );
  }

  @Get('recruitment/snapshots/:companyId')
  @ApiOperation({ summary: 'Get recruitment metric snapshots by date range' })
  getRecruitmentSnapshots(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string
  ) {
    return this.analyticsService.getRecruitmentSnapshots(
      this.scopeCompanyId(user, companyId),
      startDate,
      endDate
    );
  }

  @Get('performance')
  @ApiOperation({ summary: 'Get performance analytics' })
  getPerformanceAnalytics(
    @Query() filters: AnalyticsFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.analyticsService.getPerformanceAnalytics(this.scopeFilters(user, filters));
  }

  @Get('engagement')
  @ApiOperation({ summary: 'Get engagement analytics' })
  getEngagementAnalytics(
    @Query() filters: AnalyticsFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.analyticsService.getEngagementAnalytics(this.scopeFilters(user, filters));
  }

  @Get('hiring-trends')
  @ApiOperation({ summary: 'Get hiring trends' })
  getHiringTrends(@Query() filters: AnalyticsFilterDto, @CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getHiringTrends(this.scopeFilters(user, filters));
  }

  @Get('attrition-trends')
  @ApiOperation({ summary: 'Get attrition trends' })
  getAttritionTrends(@Query() filters: AnalyticsFilterDto, @CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getAttritionTrends(this.scopeFilters(user, filters));
  }

  @Post('snapshot/:companyId')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Capture analytics snapshot for a company' })
  captureSnapshot(@Param('companyId') companyId: string) {
    return this.analyticsService.captureSnapshot(companyId);
  }

  @Get('snapshots/:companyId')
  @ApiOperation({ summary: 'Get historical analytics snapshots' })
  getSnapshots(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('category') category: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string
  ) {
    return this.analyticsService.getHistoricalSnapshots(
      this.scopeCompanyId(user, companyId),
      category,
      startDate,
      endDate
    );
  }
}
