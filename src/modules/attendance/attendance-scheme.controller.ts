import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AttendanceSchemeService } from './attendance-scheme.service';
import { UpsertAttendanceSchemeDto } from './dto/attendance-scheme.dto';

@ApiTags('Attendance schemes')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('attendance/schemes')
export class AttendanceSchemeController {
  constructor(private readonly schemes: AttendanceSchemeService) {}

  @Get('mine')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @RequirePermission('attendance.scheme.read')
  mine(@CurrentUser() user: AuthenticatedUser) {
    const companyId = String(user.employee?.companyId || user.companyId || '');
    const employeeId = String(user.employee?.id || '');
    return this.schemes.forEmployee(companyId, employeeId);
  }

  @Get()
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.scheme.manage')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.schemes.list(String(user.employee?.companyId || user.companyId || ''));
  }

  @Post()
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.scheme.manage')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpsertAttendanceSchemeDto) {
    return this.schemes.create(String(user.employee?.companyId || user.companyId || ''), dto);
  }

  @Patch(':id')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.scheme.manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpsertAttendanceSchemeDto
  ) {
    return this.schemes.update(String(user.employee?.companyId || user.companyId || ''), id, dto);
  }
}
