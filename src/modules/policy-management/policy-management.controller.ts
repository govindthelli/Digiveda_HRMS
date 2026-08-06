import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { getRequestIpAddress } from '../../common/utils/request-ip.util';
import { PolicyManagementService } from './policy-management.service';
import {
  AcknowledgePolicyDto,
  CreatePolicyDto,
  CreatePolicyVersionDto,
  PublishPolicyDto,
  UpdatePolicyDto,
} from './dto';

@ApiTags('Policy Management')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('documents/policies-management')
export class PolicyManagementController {
  constructor(private readonly policyManagementService: PolicyManagementService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create policy document' })
  @ApiResponse({ status: 201, description: 'Policy created' })
  create(@Body() dto: CreatePolicyDto, @CurrentUser() user: AuthenticatedUser) {
    return this.policyManagementService.createPolicy(
      dto,
      this.requireEmployeeId(user),
      this.requireCompanyId(user)
    );
  }

  @Get('metadata')
  @ApiOperation({ summary: 'Get policy module metadata' })
  getMetadata(@CurrentUser() user?: AuthenticatedUser) {
    return this.policyManagementService.getMetadata(this.toActorContext(user));
  }

  @Get()
  @ApiOperation({ summary: 'List policy documents' })
  findAll(
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('policyCode') policyCode?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.policyManagementService.findPolicies(
      {
        status,
        category,
        search,
        policyCode,
        skip,
        take,
      },
      this.toActorContext(user)
    );
  }

  @Get('dashboard')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Get policy management dashboard stats' })
  getDashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.policyManagementService.getDashboardStats(this.toActorContext(user));
  }

  @Get('my/pending')
  @ApiOperation({ summary: 'Get my pending policy acknowledgements' })
  getMyPending(@CurrentUser() user: AuthenticatedUser) {
    return this.policyManagementService.getMyPendingPolicies(
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get policy details' })
  findOne(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.policyManagementService.findOnePolicy(id, this.toActorContext(user));
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update policy' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePolicyDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.policyManagementService.updatePolicy(id, dto, this.toActorContext(user));
  }

  @Post(':id/versions')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create policy new version' })
  createVersion(
    @Param('id') id: string,
    @Body() dto: CreatePolicyVersionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    // Forward the FULL actor context so userId/sessionId survive into
    // findOnePolicy → withSecureFile → toSignedDownloadAccess (a file-backed
    // policy would otherwise 400 on the missing signed-download user context).
    return this.policyManagementService.createVersion(
      id,
      dto,
      this.requireEmployeeId(user),
      this.requireCompanyId(user),
      this.toActorContext(user)
    );
  }

  @Patch(':id/publish')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Publish policy' })
  publish(
    @Param('id') id: string,
    @Body() dto: PublishPolicyDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.policyManagementService.publishPolicy(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Post(':id/acknowledge')
  @ApiOperation({ summary: 'Acknowledge policy' })
  acknowledge(
    @Param('id') id: string,
    @Body() dto: AcknowledgePolicyDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request
  ) {
    // Capture the audit trail (IP + device) from the request rather than trusting the
    // client body, so the acknowledgement record always has tamper-resistant provenance.
    const userAgentHeader = request.headers['user-agent'];
    const acknowledgement: AcknowledgePolicyDto = {
      ...dto,
      ipAddress: getRequestIpAddress(request) ?? dto.ipAddress,
      userAgent:
        (typeof userAgentHeader === 'string' ? userAgentHeader : undefined) ?? dto.userAgent,
    };
    return this.policyManagementService.acknowledgePolicy(
      id,
      this.requireEmployeeId(user),
      acknowledgement,
      this.toActorContext(user)
    );
  }

  @Get(':id/acknowledgements/stats')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Get policy acknowledgement stats' })
  acknowledgementStats(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.policyManagementService.getAcknowledgementStats(id, this.toActorContext(user));
  }

  private requireEmployeeId(user: AuthenticatedUser): string {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private requireCompanyId(user: AuthenticatedUser): string {
    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for this operation');
    }
    return companyId;
  }

  private toActorContext(user?: AuthenticatedUser): {
    userId?: string;
    employeeId?: string;
    roleCode?: string;
    companyId?: string;
    sessionId?: string;
  } {
    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      userId: typeof user?.id === 'string' ? user.id : undefined,
      employeeId: user?.employee?.id,
      roleCode: role?.code ?? role?.name,
      companyId:
        (typeof user?.activeCompanyId === 'string' ? user.activeCompanyId : undefined) ??
        user?.employee?.companyId ??
        user?.companyId,
      sessionId: typeof user?.sessionId === 'string' ? user.sessionId : undefined,
    };
  }
}
