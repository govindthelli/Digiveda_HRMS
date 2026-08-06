import { Controller, Get, Post, Body, Param, Query, Patch, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { WfhRequestsService } from './wfh-requests.service';
import {
  CreateWfhRequestDto,
  ApprovalDto,
  WfhLocationVerificationDto,
  WfhActivitySampleDto,
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';

@ApiTags('WFH Requests')
@ApiBearerAuth()
@Controller('wfh-requests')
export class WfhRequestsController {
  constructor(private readonly service: WfhRequestsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a WFH request' })
  create(@Body() createDto: CreateWfhRequestDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.create(createDto, user);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all WFH requests' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: string
  ) {
    return this.service.findAll(user, employeeId, status);
  }

  @Get('pending-approvals/:approverId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get pending requests for approval' })
  findPendingForApproval(@CurrentUser() user: AuthenticatedUser) {
    // The approver is bound to the authenticated user; the path param is ignored
    // for authorization and kept only for backwards-compatible routing.
    return this.service.findPendingForApproval(user);
  }

  @Get('monthly-count/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get monthly WFH days count for employee' })
  getWfhDaysCount(
    @Param('employeeId') employeeId: string,
    @Query('year') year: number,
    @Query('month') month: number,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getWfhDaysCount(employeeId, Number(year), Number(month), user);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get WFH request by ID' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.findOne(id, user);
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve a WFH request' })
  approve(
    @Param('id') id: string,
    @Body() approvalDto: ApprovalDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.approve(id, approvalDto, user);
  }

  @Patch(':id/reject')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Reject a WFH request' })
  reject(
    @Param('id') id: string,
    @Body() approvalDto: ApprovalDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.reject(id, approvalDto, user);
  }

  @Patch(':id/cancel')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Cancel a WFH request' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.cancel(id, user);
  }

  @Post('check-in')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'WFH check-in from home' })
  checkInFromHome(@CurrentUser() user: AuthenticatedUser, @Body('date') date?: string) {
    return this.service.checkInFromHome(user, date);
  }

  @Post('check-out')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'WFH check-out from home' })
  checkOutFromHome(@CurrentUser() user: AuthenticatedUser, @Body('date') date?: string) {
    return this.service.checkOutFromHome(user, date);
  }

  @Post('verify-location')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Periodic location verification for active WFH session' })
  verifyPeriodicLocation(
    @Body() body: WfhLocationVerificationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.verifyPeriodicLocation(user, body.date, {
      latitude: body.latitude,
      longitude: body.longitude,
      ipAddress: body.ipAddress,
    });
  }

  @Post('activity-samples')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Record an activity sample for an active WFH session' })
  recordActivitySample(@Body() body: WfhActivitySampleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.recordActivitySample(body, user);
  }

  @Post('jobs/location-challenges/run')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Manually run WFH periodic location challenge generation' })
  runLocationChallengeJob() {
    return this.service.generatePeriodicLocationChallenges();
  }

  @Post('jobs/activity-tracking/run')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Manually run WFH activity tracking gap detection' })
  runActivityTrackingJob() {
    return this.service.processActivityTrackingGaps();
  }
}
