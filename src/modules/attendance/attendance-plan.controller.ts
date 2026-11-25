import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { AttendanceProcessingService } from './attendance-processing.service';
import { AttendanceTrackingService } from './attendance-tracking.service';
import {
  IngestTrackingDto,
  MonthLockDto,
  RegisterKioskDto,
  ReprocessDayDto,
  SetFeatureDto,
  StoreLopDto,
} from './dto/attendance-plan.dto';
import { FeatureEntitlementsService } from './feature-entitlements.service';
import { toCalendarDate } from '../../common/utils/calendar-date.util';

@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('attendance')
@UseGuards(RolesGuard)
export class AttendancePlanController {
  constructor(
    private readonly features: FeatureEntitlementsService,
    private readonly processing: AttendanceProcessingService,
    private readonly tracking: AttendanceTrackingService
  ) {}

  @Get('features')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.feature.read')
  listFeatures(@CurrentUser() user: AuthenticatedUser) {
    const companyId = user.employee?.companyId || user.companyId;
    return this.features.list(String(companyId || ''));
  }

  @Post('features')
  @Roles('SUPER_ADMIN')
  @RequirePermission('attendance.feature.manage')
  setFeature(@CurrentUser() user: AuthenticatedUser, @Body() dto: SetFeatureDto) {
    return this.features.setEnabled(user, dto.companyId, dto.featureKey, dto.enabled);
  }

  @Post('processing/day')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.processing.run')
  reprocessDay(@Body() dto: ReprocessDayDto) {
    return this.processing.reprocessDay(dto.employeeId, toCalendarDate(dto.date, 'Asia/Kolkata'));
  }

  @Post('month-lock')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.processing.run')
  lockMonth(@CurrentUser() user: AuthenticatedUser, @Body() dto: MonthLockDto) {
    const companyId = String(user.employee?.companyId || user.companyId || '');
    return this.processing.lockMonth(companyId, dto.year, dto.month, user.employee?.id);
  }

  @Post('month-unlock')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.processing.run')
  unlockMonth(@CurrentUser() user: AuthenticatedUser, @Body() dto: MonthLockDto) {
    const companyId = String(user.employee?.companyId || user.companyId || '');
    return this.processing.unlockMonth(companyId, dto.year, dto.month, dto.reason || 'HR unlock');
  }

  @Post('lop-inputs')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.processing.run')
  storeLop(@CurrentUser() user: AuthenticatedUser, @Body() dto: StoreLopDto) {
    const companyId = String(user.employee?.companyId || user.companyId || '');
    return this.processing.storeLopDays(companyId, dto.employeeId, dto.year, dto.month);
  }

  @Get('tracking/mine')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.read')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.tracking.mine(user);
  }

  @Post('tracking/simulate')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.write')
  simulate(@CurrentUser() user: AuthenticatedUser) {
    return this.tracking.simulate(user);
  }

  @Get('tracking/report')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.read')
  report(@CurrentUser() user: AuthenticatedUser, @Query('day') day: string) {
    return this.tracking.reportCsv(user, day || new Date().toISOString().slice(0, 10));
  }

  @Post('tracking/consent')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.write')
  acceptConsent(@CurrentUser() user: AuthenticatedUser) {
    return this.tracking.acceptConsent(user);
  }

  @Post('tracking/sessions')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.write')
  startDuty(@CurrentUser() user: AuthenticatedUser) {
    return this.tracking.startDuty(user);
  }

  @Post('tracking/sessions/:id/end')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.write')
  endDuty(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.tracking.endDuty(user, id);
  }

  @Post('tracking/sessions/:id/points')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.write')
  ingest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: IngestTrackingDto
  ) {
    return this.tracking.ingest(user, id, dto.points);
  }

  @Get('tracking/live')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.read')
  live(@CurrentUser() user: AuthenticatedUser) {
    return this.tracking.live(user);
  }

  @Get('tracking/trail')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.tracking.read')
  trail(
    @CurrentUser() user: AuthenticatedUser,
    @Query('employeeId', ParseUUIDPipe) employeeId: string,
    @Query('day') day: string
  ) {
    return this.tracking.viewTrail(user, employeeId, day);
  }

  @Post('tracking/purge')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('attendance.processing.run')
  purge(@CurrentUser() user: AuthenticatedUser) {
    const companyId = String(user.employee?.companyId || user.companyId || '');
    return this.tracking.purgeExpired(companyId);
  }

  @Post('kiosks')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.feature.manage')
  registerKiosk(@CurrentUser() user: AuthenticatedUser, @Body() dto: RegisterKioskDto) {
    return this.tracking.registerKiosk(user, dto.name, dto.locationId);
  }
}
