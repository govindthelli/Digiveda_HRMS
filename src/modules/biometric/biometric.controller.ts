import {
  Body,
  Controller,
  Delete,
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
import { BiometricService } from './biometric.service';
import {
  CreateBiometricDeviceDto,
  UpdateBiometricHealthDto,
  CreateBiometricSyncLogDto,
  CreateBiometricEnrollmentDto,
  UpdateBiometricEnrollmentDto,
  BiometricRetentionFilterDto,
  EnforceBiometricRetentionDto,
} from './dto';

@ApiTags('Biometric Integration')
@ApiBearerAuth('JWT-auth')
@Controller('biometric')
export class BiometricController {
  constructor(private readonly biometricService: BiometricService) {}

  @Post('devices')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create biometric device configuration' })
  createDevice(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBiometricDeviceDto
  ) {
    return this.biometricService.createDevice(dto, user);
  }

  @Get('devices')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List biometric devices for company' })
  findAllDevices(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId: string
  ) {
    return this.biometricService.findAllDevices(companyId, user);
  }

  @Get('devices/:id')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get biometric device details with recent sync logs' })
  findDevice(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.biometricService.findDevice(id, user);
  }

  @Patch('devices/:id/health')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update device health and heartbeat' })
  updateHealth(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateBiometricHealthDto
  ) {
    return this.biometricService.updateHealth(id, dto, user);
  }

  @Post('devices/:id/sync-logs')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create biometric sync log entry (real-time/batch)' })
  createSyncLog(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateBiometricSyncLogDto
  ) {
    return this.biometricService.createSyncLog(id, dto, user);
  }

  @Get('health/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get biometric device health dashboard' })
  getHealthDashboard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string
  ) {
    return this.biometricService.getHealthDashboard(companyId, user);
  }

  @Post('enrollments')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Enroll employee biometric template' })
  enrollEmployee(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBiometricEnrollmentDto
  ) {
    return this.biometricService.enrollEmployee(dto, user);
  }

  @Get('enrollments')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List biometric enrollments' })
  getEnrollments(
    @CurrentUser() user: AuthenticatedUser,
    @Query('employeeId') employeeId?: string,
    @Query('companyId') companyId?: string
  ) {
    return this.biometricService.getEnrollments(employeeId, companyId, user);
  }

  @Patch('enrollments/:id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update biometric enrollment / template metadata' })
  updateEnrollment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateBiometricEnrollmentDto
  ) {
    return this.biometricService.updateEnrollment(id, dto, user);
  }

  @Delete('enrollments/:id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Deactivate biometric enrollment (soft delete)' })
  deactivateEnrollment(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.biometricService.deactivateEnrollment(id, user);
  }

  @Get('enrollments/retention-due')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List biometric enrollments due for retention cleanup' })
  getRetentionDue(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: BiometricRetentionFilterDto
  ) {
    return this.biometricService.getRetentionDueEnrollments(query.companyId, query.asOfDate, user);
  }

  @Post('enrollments/enforce-retention')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Enforce biometric retention policy (dry-run supported)' })
  enforceRetention(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: EnforceBiometricRetentionDto
  ) {
    return this.biometricService.enforceRetentionPolicy(
      {
        companyId: dto.companyId,
        asOfDate: dto.asOfDate,
        dryRun: dto.dryRun,
        processedByEmployeeId: dto.processedByEmployeeId,
      },
      user
    );
  }
}
