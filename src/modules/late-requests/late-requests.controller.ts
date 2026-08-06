import { Controller, Get, Post, Body, Param, Query, Patch, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { LateRequestsService } from './late-requests.service';
import {
  CreateLateRequestDto,
  ApprovalDto,
  BulkApprovalDto,
  LateMonthlyQueryDto,
  LateRequestListQueryDto,
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Late Arrival Requests')
@ApiBearerAuth()
@Controller('late-requests')
export class LateRequestsController {
  constructor(private readonly service: LateRequestsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a late arrival request' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() createDto: CreateLateRequestDto) {
    return this.service.create(createDto, user);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all late arrival requests' })
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() query: LateRequestListQueryDto) {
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

  @Get('monthly-count/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get monthly late arrival count for employee' })
  getMonthlyCount(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId') employeeId: string,
    @Query() query: LateMonthlyQueryDto
  ) {
    return this.service.getMonthlyCount(employeeId, query.year, query.month, user);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get late arrival request by ID' })
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.findOne(id, user);
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve a late arrival request' })
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() approvalDto: ApprovalDto
  ) {
    return this.service.approve(id, approvalDto, user);
  }

  @Patch('bulk-approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Bulk approve late arrival requests' })
  bulkApprove(@CurrentUser() user: AuthenticatedUser, @Body() dto: BulkApprovalDto) {
    return this.service.bulkApprove(dto, user);
  }

  @Post('escalate')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Auto-escalate stale pending late requests based on policy' })
  autoEscalate(@CurrentUser() user: AuthenticatedUser, @Body('companyId') companyId: string) {
    return this.service.autoEscalatePending(companyId, user);
  }

  @Get('insights/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get late arrival pattern insights' })
  getLateInsights(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId') companyId: string,
    @Query() query: LateMonthlyQueryDto
  ) {
    return this.service.getLateInsights(companyId, query.year, query.month, user);
  }

  @Patch(':id/reject')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Reject a late arrival request' })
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
  @ApiOperation({ summary: 'Cancel a late arrival request' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('employeeId') employeeId: string
  ) {
    return this.service.cancel(id, employeeId, user);
  }
}
