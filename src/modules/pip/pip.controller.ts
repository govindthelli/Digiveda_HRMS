import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { PipService } from './pip.service';
import {
  AddCheckInDto,
  CompletePIPMidReviewDto,
  CreatePIPDto,
  CreatePIPMidReviewDto,
  EscalatePIPDto,
  ExtendPIPDto,
  UpdatePIPEscalationDto,
  UpdatePIPOutcomeDto,
} from './dto';
import { PIPStatus } from '@prisma/client';
import { CurrentUser, RequirePermission } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@ApiTags('PIP')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('pip')
export class PipController {
  constructor(private readonly pipService: PipService) {}

  private resolveEmployeeActorId(user: AuthenticatedUser | null, explicitEmployeeId?: string) {
    const resolved = (user?.employee?.id as string | undefined) || explicitEmployeeId;
    if (!resolved) {
      throw new BadRequestException('employeeId is required');
    }
    return resolved;
  }

  @Post()
  @RequirePermission('performance.pip.assign')
  @ApiOperation({ summary: 'Create a new Performance Improvement Plan' })
  @ApiResponse({ status: 201, description: 'PIP created successfully' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  create(
    @Body() dto: CreatePIPDto,
    @Body('managerId') managerId: string,
    @Body('hrPartnerId') hrPartnerId: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedManagerId = this.resolveEmployeeActorId(user, dto.managerId || managerId);
    const resolvedHrPartnerId = dto.hrPartnerId || hrPartnerId || null;
    return this.pipService.create(
      resolvedManagerId,
      resolvedHrPartnerId,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get()
  @RequirePermission('performance.pip.read')
  @ApiOperation({ summary: 'Get all PIPs with optional filters' })
  @ApiResponse({ status: 200, description: 'PIPs retrieved successfully' })
  findAll(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @Query('employeeId') employeeId?: string,
    @Query('managerId') managerId?: string,
    @Query('status') status?: PIPStatus
  ) {
    return this.pipService.findAll({
      skip: skip ? parseInt(skip) : undefined,
      take: take ? parseInt(take) : undefined,
      employeeId,
      managerId,
      status,
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
      actor: user,
    });
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get PIP dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard stats retrieved successfully' })
  getDashboard(@CurrentUser() user: AuthenticatedUser | null) {
    return this.pipService.getDashboardStats(resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get('active')
  @ApiOperation({ summary: 'Get all active PIPs' })
  @ApiResponse({ status: 200, description: 'Active PIPs retrieved successfully' })
  getActive(@CurrentUser() user: AuthenticatedUser | null) {
    return this.pipService.getActivePIPs(resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a PIP by ID' })
  @ApiResponse({ status: 200, description: 'PIP retrieved successfully' })
  @ApiResponse({ status: 404, description: 'PIP not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.pipService.findOne(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Post(':id/check-in')
  @ApiOperation({ summary: 'Add a check-in to a PIP' })
  @ApiResponse({ status: 201, description: 'Check-in added successfully' })
  @ApiResponse({ status: 404, description: 'PIP not found' })
  addCheckIn(
    @Param('id') id: string,
    @Body() dto: AddCheckInDto,
    @Body('conductedById') conductedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedConductedById = this.resolveEmployeeActorId(user, conductedById);
    return this.pipService.addCheckIn(
      id,
      resolvedConductedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post(':id/mid-reviews')
  @ApiOperation({ summary: 'Schedule a distinct mid-PIP review gate' })
  @ApiResponse({ status: 201, description: 'Mid-PIP review scheduled successfully' })
  createMidReview(
    @Param('id') id: string,
    @Body() dto: CreatePIPMidReviewDto,
    @Body('conductedById') conductedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedConductedById = this.resolveEmployeeActorId(user, conductedById);
    return this.pipService.createMidReview(
      id,
      resolvedConductedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('mid-reviews/:midReviewId')
  @ApiOperation({ summary: 'Complete or escalate a distinct mid-PIP review gate' })
  @ApiResponse({ status: 200, description: 'Mid-PIP review updated successfully' })
  completeMidReview(
    @Param('midReviewId') midReviewId: string,
    @Body() dto: CompletePIPMidReviewDto,
    @Body('conductedById') conductedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedConductedById = this.resolveEmployeeActorId(user, conductedById);
    return this.pipService.completeMidReview(
      midReviewId,
      resolvedConductedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post(':id/escalations')
  @ApiOperation({ summary: 'Escalate a PIP to HR and notify the HR owner' })
  @ApiResponse({ status: 201, description: 'PIP escalation created successfully' })
  escalateToHr(
    @Param('id') id: string,
    @Body() dto: EscalatePIPDto,
    @Body('escalatedById') escalatedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedEscalatedById = this.resolveEmployeeActorId(user, escalatedById);
    return this.pipService.escalateToHr(
      id,
      resolvedEscalatedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('escalations/:escalationId')
  @ApiOperation({ summary: 'Acknowledge or resolve a PIP HR escalation' })
  @ApiResponse({ status: 200, description: 'PIP escalation updated successfully' })
  updateEscalation(
    @Param('escalationId') escalationId: string,
    @Body() dto: UpdatePIPEscalationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.pipService.updateEscalation(
      escalationId,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch(':id/outcome')
  @ApiOperation({ summary: 'Update PIP outcome' })
  @ApiResponse({ status: 200, description: 'PIP outcome updated successfully' })
  @ApiResponse({ status: 404, description: 'PIP not found' })
  updateOutcome(
    @Param('id') id: string,
    @Body() dto: UpdatePIPOutcomeDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.pipService.updateOutcome(id, dto, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch(':id/extend')
  @ApiOperation({ summary: 'Extend a PIP duration' })
  @ApiResponse({ status: 200, description: 'PIP extended successfully' })
  @ApiResponse({ status: 404, description: 'PIP not found' })
  extend(
    @Param('id') id: string,
    @Body() dto: ExtendPIPDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.pipService.extend(id, dto, resolveTenantScopeCompanyId(user ?? undefined));
  }
}
