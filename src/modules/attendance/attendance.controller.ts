import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { AttendanceService } from './attendance.service';
import { AttendanceWorkspaceService } from './attendance-workspace.service';
import { AttendanceSetupService } from './attendance-setup.service';
import { AttendanceSchemeService } from './attendance-scheme.service';
import {
  CheckInDto,
  CheckOutDto,
  AttendanceFilterDto,
  MonthlyReportQueryDto,
  VerifyLocationDto,
  BreakDto,
  ExportReportDto,
  AutoCheckoutDto,
} from './dto';
import { PunchCorrectionDto } from './dto/punch-correction.dto';
import { KioskPunchDto } from './dto/kiosk-punch.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

const PRIVILEGED_ATTENDANCE_ROLES = new Set(['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN']);

@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly attendanceSetupService: AttendanceSetupService,
    private readonly workspace: AttendanceWorkspaceService,
    private readonly schemes: AttendanceSchemeService
  ) {}

  @Post('kiosk/punch')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Punch an employee code on a registered tablet' })
  kioskPunch(@Body() dto: KioskPunchDto) {
    return this.attendanceService.punchFromKiosk(dto);
  }

  @Post('check-in')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Check-in for the authenticated employee or an authorized reportee' })
  async checkIn(@CurrentUser() user: AuthenticatedUser, @Body() checkInDto: CheckInDto) {
    const employeeId = await this.resolveAttendanceSubject(user, checkInDto.employeeId);
    const companyId = String(user.employee?.companyId || user.companyId || '');
    const decision = await this.schemes.assertPunchAllowed({
      companyId,
      employeeId,
      method: checkInDto.method,
      swipeMethod: checkInDto.swipeMethod,
      photo: checkInDto.photo,
    });
    return this.attendanceService.checkIn({
      ...checkInDto,
      employeeId,
      method: decision.storedMethod,
    });
  }

  @Post('check-out')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Check-out for the authenticated employee or an authorized reportee' })
  async checkOut(@CurrentUser() user: AuthenticatedUser, @Body() checkOutDto: CheckOutDto) {
    const employeeId = await this.resolveAttendanceSubject(user, checkOutDto.employeeId);
    const companyId = String(user.employee?.companyId || user.companyId || '');
    const decision = await this.schemes.assertPunchAllowed({
      companyId,
      employeeId,
      method: checkOutDto.method,
      swipeMethod: checkOutDto.swipeMethod,
      photo: checkOutDto.photo,
    });
    return this.attendanceService.checkOut({
      ...checkOutDto,
      employeeId,
      method: decision.storedMethod,
    });
  }

  @Get('today')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: "Get today's attendance status for the authenticated employee" })
  async getOwnTodayStatus(@CurrentUser() user: AuthenticatedUser) {
    const employeeId = await this.resolveAttendanceSubject(user);
    return this.attendanceService.getTodayStatus(employeeId);
  }

  @Get('today/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      "Get today's attendance status for the authenticated employee or an authorized reportee",
  })
  async getTodayStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId') employeeId: string
  ) {
    const scopedEmployeeId = await this.resolveAttendanceSubject(user, employeeId);
    return this.attendanceService.getTodayStatus(scopedEmployeeId);
  }

  @Get('history')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get attendance history for the authenticated employee' })
  async getOwnHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Query() filters: AttendanceFilterDto
  ) {
    const employeeId = await this.resolveAttendanceSubject(user);
    return this.attendanceService.getHistory(employeeId, filters);
  }

  @Get('history/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({
    summary: 'Get attendance history for the authenticated employee or an authorized reportee',
  })
  async getHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId') employeeId: string,
    @Query() filters: AttendanceFilterDto
  ) {
    const scopedEmployeeId = await this.resolveAttendanceSubject(user, employeeId);
    return this.attendanceService.getHistory(scopedEmployeeId, filters);
  }

  @Get('monthly-summary')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get monthly attendance summary for the authenticated employee' })
  async getOwnMonthlySummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MonthlyReportQueryDto
  ) {
    const employeeId = await this.resolveAttendanceSubject(user);
    return this.attendanceService.getMonthlySummary(employeeId, query.year, query.month);
  }

  @Get('monthly-summary/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({
    summary:
      'Get monthly attendance summary for the authenticated employee or an authorized reportee',
  })
  async getMonthlySummary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId') employeeId: string,
    @Query() query: MonthlyReportQueryDto
  ) {
    const scopedEmployeeId = await this.resolveAttendanceSubject(user, employeeId);
    return this.attendanceService.getMonthlySummary(scopedEmployeeId, query.year, query.month);
  }

  @Get('setup-status')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Attendance configuration health for the current company' })
  getSetupStatus(@CurrentUser() user: AuthenticatedUser) {
    const companyId =
      resolveTenantScopeCompanyId(user) ||
      String(user?.companyId || user?.employee?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required');
    }
    return this.attendanceSetupService.getSetupHealth(companyId);
  }

  @Get('report')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get attendance report for a company' })
  async getReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId: string,
    @Query('date') date: string,
    @Query('departmentId') departmentId?: string
  ) {
    this.assertCompanyScope(user, companyId);
    return this.attendanceService.getReport(companyId, this.parseRequiredDate(date), departmentId);
  }

  @Get('team-day')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Attendance for a manager team, or the company for HR, on one date' })
  getTeamDay(@CurrentUser() user: AuthenticatedUser, @Query('date') date: string) {
    return this.workspace.getTeamDay(user, this.parseRequiredDate(date));
  }

  @Post('punch-correction')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Correct a punch. The reason is stored on the audit log.' })
  correctPunch(@CurrentUser() user: AuthenticatedUser, @Body() body: PunchCorrectionDto) {
    return this.workspace.correctPunch(user, body);
  }

  @Post('verify-location')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Verify if coordinates are within geo-fence' })
  verifyLocation(@Body() body: VerifyLocationDto) {
    return this.attendanceService.verifyGeoFence(
      body.latitude,
      body.longitude,
      body.locationId,
      body.floorZoneName
    );
  }

  @Post('break/start')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Start break for today attendance session' })
  async startBreak(@CurrentUser() user: AuthenticatedUser, @Body() body: BreakDto) {
    const employeeId = await this.resolveAttendanceSubject(user, body.employeeId);
    return this.attendanceService.startBreak(employeeId, body.date);
  }

  @Post('break/end')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'End break for today attendance session' })
  async endBreak(@CurrentUser() user: AuthenticatedUser, @Body() body: BreakDto) {
    const employeeId = await this.resolveAttendanceSubject(user, body.employeeId);
    return this.attendanceService.endBreak(employeeId, body.date);
  }

  @Get('standard-report/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get standard attendance report by report type' })
  getStandardReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Query('reportType')
    reportType:
      | 'DAILY_ATTENDANCE'
      | 'MONTHLY_SUMMARY'
      | 'LATE_ARRIVAL'
      | 'EARLY_DEPARTURE'
      | 'ABSENTEEISM'
      | 'OVERTIME'
      | 'WFH'
      | 'CLIENT_VISIT',
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('departmentId') departmentId?: string,
    @Query('locationId') locationId?: string
  ) {
    this.assertCompanyScope(user, companyId);
    this.assertValidDateString(startDate, 'startDate');
    this.assertValidDateString(endDate, 'endDate');
    return this.attendanceService.getStandardReport(
      companyId,
      reportType,
      startDate,
      endDate,
      departmentId,
      locationId
    );
  }

  @Get('analytics-detailed/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get detailed attendance analytics' })
  getDetailedAnalytics(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('departmentId') departmentId?: string,
    @Query('locationId') locationId?: string
  ) {
    this.assertCompanyScope(user, companyId);
    this.assertValidDateString(startDate, 'startDate');
    this.assertValidDateString(endDate, 'endDate');
    return this.attendanceService.getAttendanceAnalyticsDetailed(
      companyId,
      startDate,
      endDate,
      departmentId,
      locationId
    );
  }

  @Post('export/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Export attendance report (Excel/PDF/CSV/Payroll/Custom template)' })
  exportReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Body() body: ExportReportDto
  ) {
    this.assertCompanyScope(user, companyId);
    return this.attendanceService.exportAttendanceReport(
      companyId,
      body.reportType,
      body.startDate,
      body.endDate,
      body.exportFormat,
      {
        departmentId: body.departmentId,
        locationId: body.locationId,
        templateCode: body.templateCode,
      }
    );
  }

  @Post('auto-checkout-reminders/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Generate auto check-out reminder alerts for open sessions' })
  autoCheckoutReminders(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Body() body: AutoCheckoutDto
  ) {
    this.assertCompanyScope(user, companyId);
    return this.attendanceService.generateAutoCheckoutReminders(companyId, body?.date);
  }

  /**
   * Reject a client-supplied companyId that does not match the authenticated actor's
   * tenant (super-admins, whose tenant scope is null, may target any company).
   */
  private assertCompanyScope(user: AuthenticatedUser, companyId: string): void {
    const scope = resolveTenantScopeCompanyId(user);
    if (scope && companyId && companyId !== scope) {
      throw new ForbiddenException('You cannot access reports for another company');
    }
  }

  /**
   * Reject missing/malformed date query strings before they become an Invalid
   * Date (NaN) that silently corrupts Prisma range filters and report file names.
   */
  private assertValidDateString(value: string | undefined | null, field: string): void {
    const raw = String(value ?? '').trim();
    if (!raw || Number.isNaN(new Date(raw).getTime())) {
      throw new BadRequestException(`Invalid or missing ${field}`);
    }
  }

  private parseRequiredDate(value: string | undefined | null, field = 'date'): Date {
    this.assertValidDateString(value, field);
    return new Date(String(value).trim());
  }

  private async resolveAttendanceSubject(
    user: AuthenticatedUser,
    requestedEmployeeId?: string | null
  ): Promise<string> {
    const roleCode = String(user?.role?.code || user?.roleCode || '')
      .trim()
      .toUpperCase();
    const requested = String(requestedEmployeeId || '').trim() || null;
    const currentEmployeeId = String(user?.employee?.id || '').trim() || null;

    if (!PRIVILEGED_ATTENDANCE_ROLES.has(roleCode)) {
      if (!currentEmployeeId) {
        throw new ForbiddenException('Authenticated employee profile is required');
      }
      return currentEmployeeId;
    }

    if (!requested) {
      if (currentEmployeeId) {
        return currentEmployeeId;
      }
      throw new ForbiddenException('Employee ID is required for privileged attendance access');
    }

    if (!currentEmployeeId || requested !== currentEmployeeId) {
      await this.attendanceService.assertAttendanceAccess(user, requested);
    }

    return requested;
  }
}
