import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  NotFoundException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ResignationsService } from './resignations.service';
import {
  SubmitResignationDto,
  UpdateResignationDto,
  ProcessResignationDto,
  UpsertKnowledgeTransferPlanDto,
  CreateHandoverTaskDto,
  UpdateHandoverTaskDto,
  SubmitExitSurveyDto,
} from './dto';
import { ResignationStatus } from '@prisma/client';
import { CurrentUser } from '../../common/decorators';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

type AuthenticatedUser = {
  id?: string;
  isSuperAdmin?: boolean;
  companyId?: string;
  activeCompanyId?: string;
  role?: { code?: string };
  employee?: {
    id?: string;
    companyId?: string;
    activeCompanyId?: string;
  };
};

@ApiTags('Resignations')
@ApiBearerAuth()
// Controller-level role gate so read/management handlers are never reachable by an
// arbitrary authenticated user just because they lack a @Roles decorator (the global
// RolesGuard returns true when no roles are required). EMPLOYEE is included for the
// self-service actions (submit/withdraw/own-record reads); the per-action
// owner-vs-manage logic in the service remains the second authorization layer. The
// @Post submit handler overrides these with its own guards/roles/permissions. Only
// RolesGuard is applied at the class level (matching the sibling offboarding
// controllers); attaching PermissionsGuard here would infer per-method permissions
// (e.g. resignations:read) that the self-service EMPLOYEE role does not hold.
@UseGuards(RolesGuard)
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('resignations')
export class ResignationsController {
  constructor(private readonly resignationsService: ResignationsService) {}

  /**
   * Build the actor context used for service-layer authorization and tenant
   * scoping. Resignation models have no companyId column and are not covered by
   * the tenant-isolation middleware, so this context is the only thing keeping
   * the data scoped to the caller's company and restricting management actions
   * to HR/super-admin (or the resigning employee for self-service actions).
   */
  private toActor(user: AuthenticatedUser) {
    return {
      userId: user?.id,
      employeeId: user?.employee?.id,
      roleCode: user?.role?.code,
      companyId: user?.employee?.companyId ?? user?.companyId,
      activeCompanyId:
        user?.activeCompanyId ?? user?.employee?.activeCompanyId ?? user?.employee?.companyId,
      isSuperAdmin: user?.isSuperAdmin,
    };
  }

  @Post()
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('EMPLOYEE', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @Permissions('resignations:create')
  @ApiOperation({ summary: 'Submit a resignation' })
  submit(@Body() dto: SubmitResignationDto, @CurrentUser() user: AuthenticatedUser) {
    return this.resignationsService.submit(dto, this.toActor(user));
  }

  @Get()
  @ApiOperation({ summary: 'Get all resignations' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('status') status?: ResignationStatus,
    @Query('search') search?: string
  ) {
    return this.resignationsService.findAll(
      {
        skip: skip ? Number(skip) : undefined,
        take: take ? Number(take) : undefined,
        status,
        search,
      },
      this.toActor(user)
    );
  }

  @Get('dashboard/stats')
  @ApiOperation({ summary: 'Get resignation dashboard statistics' })
  getDashboardStats(@CurrentUser() user: AuthenticatedUser) {
    return this.resignationsService.getDashboardStats(this.toActor(user));
  }

  @Get('employee/:employeeId')
  @ApiOperation({ summary: 'Get resignation by employee ID' })
  async findByEmployee(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    try {
      return await this.resignationsService.findByEmployee(employeeId, this.toActor(user));
    } catch (error) {
      if (error instanceof NotFoundException) {
        return null;
      }
      throw error;
    }
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get resignation by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.resignationsService.findOne(id, this.toActor(user));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update resignation details' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateResignationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.resignationsService.update(id, dto, this.toActor(user));
  }

  @Post(':id/process')
  @ApiOperation({ summary: 'Process (approve/reject) a resignation' })
  process(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProcessResignationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.resignationsService.process(id, dto, user?.id ?? '', this.toActor(user));
  }

  @Patch(':id/withdraw')
  @ApiOperation({ summary: 'Withdraw a resignation' })
  withdraw(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.resignationsService.withdraw(id, this.toActor(user));
  }

  @Get(':id/notice-calculation')
  @ApiOperation({ summary: 'Get notice period calculation and shortfall/buyout details' })
  getNoticeCalculation(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.resignationsService.getNoticeCalculation(id, this.toActor(user));
  }

  @Put(':id/knowledge-transfer')
  @ApiOperation({ summary: 'Create or update knowledge transfer plan' })
  upsertKnowledgeTransferPlan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertKnowledgeTransferPlanDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.resignationsService.upsertKnowledgeTransferPlan(id, dto, this.toActor(user));
  }

  @Get(':id/knowledge-transfer')
  @ApiOperation({ summary: 'Get knowledge transfer plan' })
  getKnowledgeTransferPlan(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.resignationsService.getKnowledgeTransferPlan(id, this.toActor(user));
  }

  @Post(':id/handover-tasks')
  @ApiOperation({ summary: 'Add handover checklist task' })
  addHandoverTask(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateHandoverTaskDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.resignationsService.addHandoverTask(id, dto, this.toActor(user));
  }

  @Get(':id/handover-tasks')
  @ApiOperation({ summary: 'Get handover checklist tasks' })
  getHandoverTasks(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.resignationsService.getHandoverTasks(id, this.toActor(user));
  }

  @Put(':id/handover-tasks/:taskId')
  @ApiOperation({ summary: 'Update handover checklist task' })
  updateHandoverTask(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: UpdateHandoverTaskDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.resignationsService.updateHandoverTask(id, taskId, dto, this.toActor(user));
  }

  @Post(':id/exit-survey')
  @ApiOperation({ summary: 'Submit or update exit survey' })
  submitExitSurvey(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitExitSurveyDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.resignationsService.submitExitSurvey(id, dto, this.toActor(user));
  }

  @Get(':id/exit-survey')
  @ApiOperation({ summary: 'Get exit survey' })
  getExitSurvey(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.resignationsService.getExitSurvey(id, this.toActor(user));
  }
}
