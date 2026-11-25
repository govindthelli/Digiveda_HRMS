import { BadRequestException, Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { AttendanceReviewService } from './attendance-review.service';
import { DecideSelfieDto, RegisterKioskDto } from './dto/attendance-review.dto';

@ApiTags('Attendance review')
@ApiBearerAuth()
@Controller('attendance/review')
@UseGuards(RolesGuard)
@Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
export class AttendanceReviewController {
  constructor(private readonly review: AttendanceReviewService) {}

  @Get('selfies')
  @RequirePermission('attendance.scheme.read')
  selfies(@CurrentUser() user: AuthenticatedUser) {
    return this.review.selfieQueue(this.companyOf(user));
  }

  @Post('selfies/:id/decide')
  @RequirePermission('attendance.scheme.manage')
  decide(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: DecideSelfieDto) {
    return this.review.decideSelfie(this.companyOf(user), id, dto.status, dto.note, user.employee?.id);
  }

  @Get('devices')
  @RequirePermission('attendance.scheme.read')
  devices(@CurrentUser() user: AuthenticatedUser) {
    return this.review.devices(this.companyOf(user));
  }

  @Post('devices/:employeeId/reset')
  @RequirePermission('attendance.scheme.manage')
  resetDevice(@CurrentUser() user: AuthenticatedUser, @Param('employeeId') employeeId: string) {
    return this.review.resetDevice(this.companyOf(user), employeeId);
  }

  @Get('flags')
  @RequirePermission('attendance.scheme.read')
  flags(@CurrentUser() user: AuthenticatedUser) {
    return this.review.flags(this.companyOf(user));
  }

  @Patch('flags/:id/resolve')
  @RequirePermission('attendance.scheme.manage')
  resolve(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.review.resolveFlag(this.companyOf(user), id, user.employee?.id);
  }

  @Get('kiosks')
  @RequirePermission('attendance.scheme.read')
  kiosks(@CurrentUser() user: AuthenticatedUser) {
    return this.review.kiosks(this.companyOf(user));
  }

  @Post('kiosks')
  @RequirePermission('attendance.scheme.manage')
  register(@CurrentUser() user: AuthenticatedUser, @Body() dto: RegisterKioskDto) {
    return this.review.registerKiosk(this.companyOf(user), dto.name, dto.locationId);
  }

  @Post('kiosks/:id/revoke')
  @RequirePermission('attendance.scheme.manage')
  revoke(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.review.revokeKiosk(this.companyOf(user), id);
  }

  private companyOf(user: AuthenticatedUser) {
    const companyId =
      resolveTenantScopeCompanyId(user) ||
      String(user.employee?.companyId || user.companyId || '');
    if (!companyId) throw new BadRequestException('Company context is required');
    return companyId;
  }
}
