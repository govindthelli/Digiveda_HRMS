import { Controller, Get, Post, Body, Param, Query, Patch, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { RegularizationsService } from './regularizations.service';
import {
  CreateRegularizationDto,
  ApprovalDto,
  RegularizationListQueryDto,
  RegularizationReportQueryDto,
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Attendance Regularizations')
@ApiBearerAuth()
@Controller('regularizations')
export class RegularizationsController {
  constructor(private readonly service: RegularizationsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a regularization request' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() createDto: CreateRegularizationDto) {
    return this.service.create(createDto, user);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all regularization requests' })
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() query: RegularizationListQueryDto) {
    return this.service.findAll(query.employeeId, query.status, user, {
      page: query.page,
      limit: query.limit,
    });
  }

  @Get('pending-approvals/:approverId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get pending requests for approval' })
  findPendingForApproval(@CurrentUser() user: AuthenticatedUser) {
    return this.service.findPendingForApproval(user);
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve a regularization request' })
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() approvalDto: ApprovalDto
  ) {
    return this.service.approve(id, approvalDto, user);
  }

  @Patch(':id/reject')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Reject a regularization request' })
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() approvalDto: ApprovalDto
  ) {
    return this.service.reject(id, approvalDto, user);
  }

  @Patch(':id/cancel')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Cancel a regularization request' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('employeeId') employeeId: string
  ) {
    return this.service.cancel(id, employeeId, user);
  }

  @Post('detect-missing')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Detect missing check-ins/check-outs and create alerts' })
  detectMissingAttendance(
    @CurrentUser() user: AuthenticatedUser,
    @Body('companyId') companyId: string,
    @Body('date') date: string
  ) {
    return this.service.detectMissingAttendance(companyId, date, user);
  }

  @Get('report/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get regularization report' })
  getRegularizationReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Query() query: RegularizationReportQueryDto
  ) {
    return this.service.getRegularizationReport(companyId, query.startDate, query.endDate, user);
  }

  @Get('abuse-detection/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get regularization abuse detection report (read-only)' })
  getAbuseReport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Query() query: RegularizationReportQueryDto
  ) {
    return this.service.getAbuseDetectionReport(companyId, query.startDate, query.endDate, user);
  }

  @Post('abuse-detection/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({
    summary: 'Run regularization abuse detection and raise alerts (de-duplicated)',
  })
  runAbuseDetection(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Query() query: RegularizationReportQueryDto
  ) {
    return this.service.runAbuseDetection(companyId, query.startDate, query.endDate, user);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get regularization request by ID' })
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.findOne(id, user);
  }
}
