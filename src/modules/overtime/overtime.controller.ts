import { Controller, Get, Post, Body, Param, Query, Patch, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { OvertimeService } from './overtime.service';
import {
  CreateOvertimeDto,
  UpdateOvertimeDto,
  ApprovalDto,
  HrApprovalDto,
  ProcessPayoutDto,
  MonthlyReportQueryDto,
  CompanyMonthlyReportQueryDto,
  OvertimeListQueryDto,
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Overtime')
@ApiBearerAuth()
@Controller('overtime')
export class OvertimeController {
  constructor(private readonly service: OvertimeService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create an overtime request' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() createDto: CreateOvertimeDto) {
    return this.service.create(createDto, user);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all overtime requests' })
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() query: OvertimeListQueryDto) {
    return this.service.findAll(query.employeeId, query.status, query.month, query.year, user, {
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

  @Get('monthly-summary/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get monthly overtime summary for employee' })
  getMonthlySummary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId') employeeId: string,
    @Query() query: MonthlyReportQueryDto
  ) {
    return this.service.getMonthlySummary(employeeId, query.year, query.month, user);
  }

  @Get('company-report')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get company overtime report' })
  getCompanyReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CompanyMonthlyReportQueryDto
  ) {
    return this.service.getCompanyOvertimeReport(query.companyId, query.year, query.month, user);
  }

  @Get('policy-insights/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get overtime policy insights for a month' })
  getPolicyInsights(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Query() query: MonthlyReportQueryDto
  ) {
    return this.service.getPolicyInsights(companyId, query.year, query.month, user);
  }

  @Get('pending-payouts/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get approved overtime requests pending payout processing' })
  getPendingPayouts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Query() query: MonthlyReportQueryDto
  ) {
    return this.service.getPendingPayouts(companyId, query.year, query.month, user);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get overtime request by ID' })
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.findOne(id, user);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update an overtime request' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() updateDto: UpdateOvertimeDto
  ) {
    return this.service.update(id, updateDto, user);
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve an overtime request' })
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() approvalDto: ApprovalDto
  ) {
    return this.service.approve(id, approvalDto, user);
  }

  @Patch(':id/hr-approve')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'HR approve overtime request requiring HR approval' })
  hrApprove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: HrApprovalDto
  ) {
    return this.service.hrApprove(id, dto, user);
  }

  @Patch(':id/reject')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Reject an overtime request' })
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
  @ApiOperation({ summary: 'Cancel an overtime request' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('employeeId') employeeId: string
  ) {
    return this.service.cancel(id, employeeId, user);
  }

  @Patch(':id/process-payout')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Process overtime payout and mark payout reference' })
  processPayout(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ProcessPayoutDto
  ) {
    return this.service.processPayout(id, dto, user);
  }
}
