import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '@common/interfaces/authenticated-request.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { EmployeeReferralsService } from './employee-referrals.service';
import {
  CreateReferralDto,
  FilterReferralsDto,
  ProcessRewardDto,
  UpdateReferralMilestoneDto,
  UpdateReferralStatusDto,
  UpsertReferralPolicyDto,
} from './dto';

const REFERRAL_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const REFERRAL_ACCESS_ROLES = ['EMPLOYEE', ...REFERRAL_ADMIN_ROLES] as const;

@ApiTags('Employee Referrals')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...REFERRAL_ADMIN_ROLES)
@Controller('employee-referrals')
export class EmployeeReferralsController {
  constructor(private readonly referralsService: EmployeeReferralsService) {}

  @Post()
  @Roles(...REFERRAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Create a new employee referral' })
  @ApiResponse({ status: 201, description: 'Employee referral created successfully' })
  create(@Request() req: AuthenticatedRequest, @Body() dto: CreateReferralDto) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.referralsService.create(employeeId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all employee referrals' })
  findAll(@Query() filters: FilterReferralsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.referralsService.findAll(filters, user);
  }

  @Get('my-referrals')
  @Roles(...REFERRAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get current employee referrals' })
  myReferrals(@Request() req: AuthenticatedRequest) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.referralsService.findMyReferrals(employeeId);
  }

  @Get('leaderboard')
  @Roles(...REFERRAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get referral leaderboard' })
  getLeaderboard(@CurrentUser() user: AuthenticatedUser, @Query('companyId') companyId?: string) {
    return this.referralsService.getLeaderboard(companyId, user);
  }

  @Get('reports')
  @ApiOperation({ summary: 'Get referral analytics reports' })
  getReports(@CurrentUser() user: AuthenticatedUser, @Query('companyId') companyId?: string) {
    return this.referralsService.getReferralReports(companyId, user);
  }

  @Get('policies')
  @Roles(...REFERRAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get referral bonus policy list' })
  getPolicies(@CurrentUser() user: AuthenticatedUser, @Query('companyId') companyId?: string) {
    return this.referralsService.getPolicies(companyId, user);
  }

  @Post('policies')
  @ApiOperation({ summary: 'Create or replace active referral policy for company' })
  upsertPolicy(@Request() req: AuthenticatedRequest, @Body() dto: UpsertReferralPolicyDto) {
    return this.referralsService.upsertPolicy(req.user.employee?.id, dto, req.user);
  }

  @Get('policies/:id')
  @Roles(...REFERRAL_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get referral policy by id' })
  getPolicy(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.referralsService.getPolicy(id, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an employee referral by ID' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.referralsService.findOne(id, user);
  }

  @Post(':id/status')
  @ApiOperation({ summary: 'Update employee referral status and notify referrer' })
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateReferralStatusDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.referralsService.updateStatus(id, dto, user);
  }

  @Post(':id/milestone')
  @ApiOperation({ summary: 'Update referral milestone progress' })
  updateMilestone(
    @Param('id') id: string,
    @Body() dto: UpdateReferralMilestoneDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.referralsService.updateMilestone(id, dto, user);
  }

  @Post(':id/reward')
  @ApiOperation({ summary: 'Process reward for hired referral based on policy/tier' })
  processReward(
    @Param('id') id: string,
    @Body() dto: ProcessRewardDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.referralsService.processReward(id, dto, user);
  }
}
