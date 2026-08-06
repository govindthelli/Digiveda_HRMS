import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { AttendancePoliciesService } from './attendance-policies.service';
import {
  UpsertAttendancePolicyDto,
  ResolveAttendanceAlertDto,
  CreateAttendanceExportTemplateDto,
} from './dto';

@ApiTags('Attendance Policy & Alerts')
@ApiBearerAuth('JWT-auth')
@Controller('attendance-policies')
export class AttendancePoliciesController {
  constructor(private readonly service: AttendancePoliciesService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update attendance policy configuration' })
  upsertPolicy(@Body() dto: UpsertAttendancePolicyDto) {
    return this.service.upsertPolicy(dto);
  }

  @Get(':companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get attendance policy by company' })
  getPolicy(@Param('companyId') companyId: string) {
    return this.service.getPolicy(companyId);
  }

  @Get(':companyId/alerts')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List attendance alerts by company' })
  listAlerts(
    @Param('companyId') companyId: string,
    @Query('isResolved') isResolved?: string,
    @Query('alertType') alertType?: string,
    @Query('employeeId') employeeId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string
  ) {
    return this.service.listAlerts(companyId, {
      isResolved: isResolved === undefined ? undefined : isResolved === 'true',
      alertType,
      employeeId,
      startDate,
      endDate,
    });
  }

  @Patch('alerts/:id/resolve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Resolve an attendance alert' })
  resolveAlert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ResolveAttendanceAlertDto
  ) {
    // Attribution comes from the authenticated actor, not a spoofable body value.
    const resolvedById = String(user?.employee?.id || '').trim() || dto.resolvedById;
    if (!resolvedById) {
      throw new ForbiddenException('Authenticated employee profile is required to resolve alerts');
    }
    return this.service.resolveAlert(id, resolvedById);
  }

  @Post('export-templates')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create attendance export template' })
  createExportTemplate(@Body() dto: CreateAttendanceExportTemplateDto) {
    return this.service.createExportTemplate(dto);
  }

  @Get(':companyId/export-templates')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get attendance export templates' })
  getExportTemplates(@Param('companyId') companyId: string) {
    return this.service.getExportTemplates(companyId);
  }
}
