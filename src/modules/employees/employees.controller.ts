import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  Res,
  ForbiddenException,
} from '@nestjs/common';
import { once } from 'node:events';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import type { Response } from 'express';
import { EmployeesService } from './employees.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { EmployeeFilterDto } from './dto/employee-filter.dto';
import {
  AnalyzeOrgChartScenarioDto,
  CreateEmployeeLifecycleEventDto,
  CreateOrgChartScenarioDto,
  CreateEmployeeProfileChangeRequestDto,
  EmployeeLifecycleEventFilterDto,
  OrgChartExportQueryDto,
  OrgChartQueryDto,
  OrgChartScenarioFilterDto,
  EmployeeProfileChangeRequestFilterDto,
  ReviewEmployeeLifecycleEventDto,
  ReviewEmployeeProfileChangeRequestDto,
  UpdateOrgChartScenarioDto,
  UpdateDirectoryPrivacyDto,
  UpsertEmployeeAddressDto,
  CreateEmployeeDocumentDto,
  UpdateEmployeeDocumentDto,
  CreateEmployeeBankAccountDto,
  UpdateEmployeeBankAccountDto,
  CreateEmployeeFamilyMemberDto,
  UpdateEmployeeFamilyMemberDto,
  CreateEmployeeEducationDto,
  UpdateEmployeeEducationDto,
  CreateEmployeeExperienceDto,
  UpdateEmployeeExperienceDto,
  RecordEmployeeVerificationDto,
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowAnyAuthenticated } from '../../common/decorators/allow-any-authenticated.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  resolveScopedCompanyId,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';

@ApiTags('Employees')
@ApiBearerAuth('JWT-auth')
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create a new employee' })
  @ApiResponse({ status: 201, description: 'Employee created successfully' })
  @ApiResponse({ status: 409, description: 'Employee code already exists' })
  create(@Body() createEmployeeDto: CreateEmployeeDto) {
    return this.employeesService.create(createEmployeeDto);
  }

  @Get()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get all employees (paginated with filters)' })
  @ApiResponse({ status: 200, description: 'List of employees' })
  findAll(@Query() filterDto: EmployeeFilterDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.employeesService.findAll(filterDto, {
      canViewContact: this.isPrivilegedRole(user as AuthenticatedUser),
    });
  }

  @Get('directory')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get employee directory' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'skills', required: false })
  @ApiResponse({ status: 200, description: 'Employee directory' })
  getDirectory(
    @Query('companyId') companyId: string,
    @Query('search') search?: string,
    @Query('skills') skills?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.getDirectory(
      this.resolveCompanyScope(user, companyId),
      search,
      skills
    );
  }

  @Get('org-chart')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get organization chart data' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'rootEmployeeId', required: false })
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'viewMode', required: false, enum: ['tree', 'matrix', 'list'] })
  @ApiQuery({ name: 'includeVacancies', required: false, type: Boolean })
  @ApiQuery({ name: 'includeDottedLines', required: false, type: Boolean })
  @ApiResponse({ status: 200, description: 'Organization chart data' })
  getOrgChart(@Query() query: OrgChartQueryDto) {
    return this.employeesService.getOrgChart(query.companyId, {
      rootEmployeeId: query.rootEmployeeId,
      departmentId: query.departmentId,
      locationId: query.locationId,
      viewMode: query.viewMode,
      includeVacancies: query.includeVacancies,
      includeDottedLines: query.includeDottedLines,
    });
  }

  @Get('org-chart/export')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Export organization chart as PDF or SVG' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'format', required: false, enum: ['PDF', 'SVG'] })
  @ApiResponse({ status: 200, description: 'Organization chart export file' })
  async exportOrgChart(
    @Query() query: OrgChartExportQueryDto,
    @Res() res: Response,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    // Reconcile the requested companyId against the actor's tenant so the export
    // cannot be widened beyond the caller's company even if DB RLS is bypassed.
    const companyId = resolveScopedCompanyId(user, query.companyId) ?? query.companyId;
    const result = await this.employeesService.exportOrgChart(companyId, {
      rootEmployeeId: query.rootEmployeeId,
      departmentId: query.departmentId,
      locationId: query.locationId,
      includeVacancies: query.includeVacancies,
      includeDottedLines: query.includeDottedLines,
      format: query.format,
      title: query.title,
    });

    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    return res.end(result.buffer);
  }

  @Post('org-chart/scenarios/analyze')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Analyze what-if org chart scenario without persisting' })
  analyzeOrgChartScenario(@Body() dto: AnalyzeOrgChartScenarioDto) {
    return this.employeesService.analyzeOrgChartScenario(dto);
  }

  @Post('org-chart/scenarios')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create and save org chart what-if scenario' })
  createOrgChartScenario(
    @Body() dto: CreateOrgChartScenarioDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.employeesService.createOrgChartScenario(
      dto,
      user?.employee?.id as string | undefined
    );
  }

  @Get('org-chart/scenarios')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'List org chart scenarios' })
  listOrgChartScenarios(@Query() filterDto: OrgChartScenarioFilterDto) {
    return this.employeesService.listOrgChartScenarios(filterDto);
  }

  @Get('org-chart/scenarios/:scenarioId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Get org chart scenario by ID' })
  getOrgChartScenario(@Param('scenarioId') scenarioId: string) {
    return this.employeesService.getOrgChartScenario(scenarioId);
  }

  @Patch('org-chart/scenarios/:scenarioId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update org chart scenario' })
  updateOrgChartScenario(
    @Param('scenarioId') scenarioId: string,
    @Body() dto: UpdateOrgChartScenarioDto
  ) {
    return this.employeesService.updateOrgChartScenario(scenarioId, dto);
  }

  @Delete('org-chart/scenarios/:scenarioId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Delete org chart scenario' })
  deleteOrgChartScenario(@Param('scenarioId') scenarioId: string) {
    return this.employeesService.deleteOrgChartScenario(scenarioId);
  }

  @Get('stats')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get headcount statistics' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiResponse({ status: 200, description: 'Headcount statistics' })
  getStats(@Query('companyId') companyId: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.employeesService.getHeadcountStats(this.resolveCompanyScope(user, companyId));
  }

  @Get('business-units')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'List active business units available for employee assignment' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'search', required: false })
  listBusinessUnits(
    @Query('companyId') companyId: string,
    @Query('search') search?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.listBusinessUnits(
      this.resolveCompanyScope(user, companyId),
      search
    );
  }

  @Get('cost-centers')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'List active cost centers available for employee assignment' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'search', required: false })
  listCostCenters(
    @Query('companyId') companyId: string,
    @Query('search') search?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.listCostCenters(this.resolveCompanyScope(user, companyId), search);
  }

  @Get('teams')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'List active teams available for employee assignment' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'search', required: false })
  listTeams(
    @Query('companyId') companyId: string,
    @Query('search') search?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.listTeams(this.resolveCompanyScope(user, companyId), search);
  }

  @Get('profit-centers')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'List active profit centers available for employee assignment' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'search', required: false })
  listProfitCenters(
    @Query('companyId') companyId: string,
    @Query('search') search?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.listProfitCenters(
      this.resolveCompanyScope(user, companyId),
      search
    );
  }

  @Get('directory/birthdays')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get birthday list for directory' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'limit', required: false })
  getBirthdays(
    @Query('companyId') companyId: string,
    @Query('month') month?: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.getBirthdays(
      this.resolveCompanyScope(user, companyId),
      month ? Number(month) : undefined,
      limit ? Number(limit) : undefined
    );
  }

  @Get('directory/work-anniversaries')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get work anniversary list for directory' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'limit', required: false })
  getWorkAnniversaries(
    @Query('companyId') companyId: string,
    @Query('month') month?: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.getWorkAnniversaries(
      this.resolveCompanyScope(user, companyId),
      month ? Number(month) : undefined,
      limit ? Number(limit) : undefined
    );
  }

  @Get('directory/new-joinees')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get new joinees list for directory' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'days', required: false })
  @ApiQuery({ name: 'limit', required: false })
  getNewJoinees(
    @Query('companyId') companyId: string,
    @Query('days') days?: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.getNewJoinees(
      this.resolveCompanyScope(user, companyId),
      days ? Number(days) : undefined,
      limit ? Number(limit) : undefined
    );
  }

  @Get('directory/whos-who')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: "Who's who lookup by code/email/mobile/name" })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'query', required: true })
  whoIsWhoLookup(
    @Query('companyId') companyId: string,
    @Query('query') query: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.employeesService.whoIsWhoLookup(this.resolveCompanyScope(user, companyId), query);
  }

  @Get('export')
  @ApiOperation({ summary: 'Export employees to CSV' })
  @ApiResponse({ status: 200, description: 'CSV file stream' })
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @UseGuards(RolesGuard)
  async exportEmployees(
    @Query() filterDto: EmployeeFilterDto,
    @Res() res: Response,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    // Reconcile the requested companyId against the actor's tenant so a missing
    // or mismatched companyId cannot widen the export beyond the caller's company
    // even if DB RLS is bypassed.
    const companyId = resolveScopedCompanyId(user, filterDto.companyId) ?? undefined;
    const date = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="employees-${date}.csv"`);
    res.flushHeaders();

    for await (const chunk of this.employeesService.streamCsvExport({ ...filterDto, companyId })) {
      if (!res.write(chunk)) {
        await once(res, 'drain');
      }
    }

    return res.end();
  }

  @Get('lifecycle-events')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'List employee lifecycle events' })
  listLifecycleEvents(
    @Query() filterDto: EmployeeLifecycleEventFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    // EmployeeLifecycleEvent is not covered by the Prisma tenant-isolation
    // middleware, so the actor's company scope must be forced here regardless of
    // any client-supplied companyId. null => true super-admin (no extra filter).
    const scopeCompanyId = resolveTenantScopeCompanyId(user);
    if (!this.isPrivilegedRole(user)) {
      const actorEmployeeId = user?.employee?.id;
      // A non-privileged actor with no linked employee profile would otherwise
      // drop the employeeId filter in the service (`...(employeeId && ...)`) and
      // receive every lifecycle event in the company. Reject instead of widening.
      if (!actorEmployeeId) {
        throw new ForbiddenException('Employee profile required');
      }
      return this.employeesService.listLifecycleEvents(
        {
          ...filterDto,
          employeeId: actorEmployeeId,
        },
        scopeCompanyId
      );
    }
    return this.employeesService.listLifecycleEvents(filterDto, scopeCompanyId);
  }

  @Patch('lifecycle-events/:eventId/review')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Approve or reject lifecycle event' })
  reviewLifecycleEvent(
    @Param('eventId') eventId: string,
    @Body() reviewDto: ReviewEmployeeLifecycleEventDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const approverId = user?.employee?.id;
    if (!approverId) {
      throw new ForbiddenException('Approver employee profile is required');
    }

    return this.employeesService.reviewLifecycleEvent(
      eventId,
      reviewDto,
      approverId,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Get('change-requests')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'List employee profile change requests' })
  listProfileChangeRequests(
    @Query() filterDto: EmployeeProfileChangeRequestFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    // EmployeeProfileChangeRequest is not covered by the Prisma tenant-isolation
    // middleware, so the actor's company scope must be forced here regardless of
    // any client-supplied companyId. null => true super-admin (no extra filter).
    const scopeCompanyId = resolveTenantScopeCompanyId(user);
    if (!this.isPrivilegedRole(user)) {
      const actorEmployeeId = user?.employee?.id;
      // A non-privileged actor with no linked employee profile would otherwise
      // drop the employeeId filter in the service (`...(employeeId && ...)`) and
      // receive every change request in the company. Reject instead of widening.
      if (!actorEmployeeId) {
        throw new ForbiddenException('Employee profile required');
      }
      return this.employeesService.listProfileChangeRequests(
        {
          ...filterDto,
          employeeId: actorEmployeeId,
        },
        scopeCompanyId
      );
    }
    return this.employeesService.listProfileChangeRequests(filterDto, scopeCompanyId);
  }

  @Patch('change-requests/:requestId/review')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Approve or reject profile change request' })
  reviewProfileChangeRequest(
    @Param('requestId') requestId: string,
    @Body() reviewDto: ReviewEmployeeProfileChangeRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const approverId = user?.employee?.id;
    if (!approverId) {
      throw new ForbiddenException('Approver employee profile is required');
    }
    return this.employeesService.reviewProfileChangeRequest(
      requestId,
      reviewDto,
      approverId,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Get(':id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get employee by ID' })
  @ApiResponse({ status: 200, description: 'Employee details' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  async findOne(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    // Same-company scope is enforced by tenant isolation, but sensitive PII
    // (bank/salary/statutory/documents/family/HR history) must only be visible
    // to the employee themselves or HR-privileged roles. Everyone else gets a
    // privacy-masked colleague profile.
    const isSelf = Boolean(user?.employee?.id && user.employee.id === id);
    const canViewSensitive = isSelf || this.isPrivilegedRole(user as AuthenticatedUser);

    if (!this.isGlobalPrivilegedRole(user as AuthenticatedUser)) {
      const companyId = user?.companyId || user?.employee?.companyId || undefined;
      if (companyId) {
        await this.employeesService.assertEmployeeCompanyScope(id, companyId);
      }
    }

    return this.employeesService.findOne(id, { canViewSensitive });
  }

  @Get(':id/reportees')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get reportees of an employee' })
  @ApiQuery({ name: 'direct', required: false, type: Boolean })
  @ApiResponse({ status: 200, description: 'List of reportees' })
  async getReportees(
    @Param('id') id: string,
    @Query('direct') direct: string = 'true',
    @CurrentUser() user?: AuthenticatedUser
  ) {
    // Same-company scope is enforced by tenant isolation, but reconcile at the
    // app layer too so a colleague cannot enumerate a cross-tenant manager's tree.
    if (!this.isGlobalPrivilegedRole(user as AuthenticatedUser)) {
      const companyId = user?.companyId || user?.employee?.companyId || undefined;
      if (companyId) {
        await this.employeesService.assertEmployeeCompanyScope(id, companyId);
      }
    }

    // HR-privileged roles (and the manager themselves) see the full reportee set;
    // everyone else only sees directory-visible reportees, mirroring getDirectory
    // so PRIVATE profiles are not exposed via this route.
    const isSelf = Boolean(user?.employee?.id && user.employee.id === id);
    const canViewPrivate = isSelf || this.isPrivilegedRole(user as AuthenticatedUser);

    return this.employeesService.getReportees(id, direct === 'true', { canViewPrivate });
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Update employee' })
  @ApiResponse({ status: 200, description: 'Employee updated successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  async update(
    @Param('id') id: string,
    @Body() updateEmployeeDto: UpdateEmployeeDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const isPrivileged = this.isPrivilegedRole(user);
    await this.ensureSelfOrPrivileged(user, id);

    if (isPrivileged) {
      return this.employeesService.update(id, updateEmployeeDto);
    }

    // Employees can only self-update profile-safe fields.
    const selfUpdatePayload: UpdateEmployeeDto = {
      firstName: updateEmployeeDto.firstName,
      middleName: updateEmployeeDto.middleName,
      lastName: updateEmployeeDto.lastName,
      dateOfBirth: updateEmployeeDto.dateOfBirth,
      gender: updateEmployeeDto.gender,
      bloodGroup: updateEmployeeDto.bloodGroup,
      personalEmail: updateEmployeeDto.personalEmail,
      secondaryEmail: updateEmployeeDto.secondaryEmail,
      mobilePersonal: updateEmployeeDto.mobilePersonal,
      mobileWork: updateEmployeeDto.mobileWork,
      nationality: updateEmployeeDto.nationality,
      citizenship: updateEmployeeDto.citizenship,
      visaStatus: updateEmployeeDto.visaStatus,
      visaExpiryDate: updateEmployeeDto.visaExpiryDate,
      maritalStatus: updateEmployeeDto.maritalStatus,
      profilePhoto: updateEmployeeDto.profilePhoto,
      bio: updateEmployeeDto.bio,
      socialProfiles: updateEmployeeDto.socialProfiles,
      languagesKnown: updateEmployeeDto.languagesKnown,
      emergencyContactName: updateEmployeeDto.emergencyContactName,
      emergencyContactNumber: updateEmployeeDto.emergencyContactNumber,
      emergencyContactRelation: updateEmployeeDto.emergencyContactRelation,
      workMode: updateEmployeeDto.workMode,
    };

    return this.employeesService.update(id, selfUpdatePayload);
  }

  @Patch(':id/privacy')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Update employee directory privacy controls' })
  async updateDirectoryPrivacy(
    @Param('id') id: string,
    @Body() privacyDto: UpdateDirectoryPrivacyDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.updateDirectoryPrivacy(id, privacyDto);
  }

  @Post(':id/lifecycle-events')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Create employee lifecycle event (promotion/transfer/etc.)' })
  async createLifecycleEvent(
    @Param('id') id: string,
    @Body() lifecycleDto: CreateEmployeeLifecycleEventDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    const requesterId = user?.employee?.id;
    return this.employeesService.createLifecycleEvent(id, lifecycleDto, requesterId);
  }

  @Post(':id/change-requests')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Submit employee profile change request for approval' })
  async createProfileChangeRequest(
    @Param('id') id: string,
    @Body() changeRequestDto: CreateEmployeeProfileChangeRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    const requesterId = user?.employee?.id;
    return this.employeesService.createProfileChangeRequest(id, changeRequestDto, requesterId);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Deactivate employee' })
  @ApiResponse({ status: 200, description: 'Employee deactivated successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  remove(@Param('id') id: string) {
    return this.employeesService.remove(id);
  }

  // Sub-entity endpoints
  @Post(':id/addresses')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Add or update employee address' })
  async addAddress(
    @Param('id') id: string,
    @Body() addressData: UpsertEmployeeAddressDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.upsertAddress(id, addressData);
  }

  @Patch(':id/addresses/:addressId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Update employee address' })
  async updateAddress(
    @Param('id') id: string,
    @Param('addressId') addressId: string,
    @Body() addressData: UpsertEmployeeAddressDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.upsertAddress(id, {
      ...addressData,
      addressId,
    });
  }

  @Get(':id/addresses/history')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Get employee address change history' })
  async getAddressHistory(
    @Param('id') id: string,
    @Query('type') type: 'CURRENT' | 'PERMANENT' | 'CORRESPONDENCE' | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.getAddressHistory(id, type);
  }

  @Delete(':id/addresses/:addressId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Delete employee address' })
  async removeAddress(
    @Param('id') id: string,
    @Param('addressId') addressId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.removeAddress(id, addressId);
  }

  @Post(':id/documents')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Add employee document' })
  async addDocument(
    @Param('id') id: string,
    @Body() documentData: CreateEmployeeDocumentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.addDocument(id, documentData);
  }

  @Patch(':id/documents/:documentId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Update employee document' })
  async updateDocument(
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Body() documentData: UpdateEmployeeDocumentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.updateDocument(id, documentId, documentData);
  }

  @Delete(':id/documents/:documentId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Delete employee document' })
  async removeDocument(
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.removeDocument(id, documentId);
  }

  @Post(':id/bank-accounts')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Add employee bank account' })
  async addBankAccount(
    @Param('id') id: string,
    @Body() bankData: CreateEmployeeBankAccountDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.addBankAccount(id, bankData);
  }

  @Patch(':id/bank-accounts/:accountId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Update employee bank account' })
  async updateBankAccount(
    @Param('id') id: string,
    @Param('accountId') accountId: string,
    @Body() bankData: UpdateEmployeeBankAccountDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.updateBankAccount(id, accountId, bankData);
  }

  @Delete(':id/bank-accounts/:accountId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Delete employee bank account' })
  async removeBankAccount(
    @Param('id') id: string,
    @Param('accountId') accountId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.removeBankAccount(id, accountId);
  }

  @Post(':id/family')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Add family member' })
  async addFamilyMember(
    @Param('id') id: string,
    @Body() familyData: CreateEmployeeFamilyMemberDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.addFamilyMember(id, familyData);
  }

  @Patch(':id/family/:familyMemberId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Update family member' })
  async updateFamilyMember(
    @Param('id') id: string,
    @Param('familyMemberId') familyMemberId: string,
    @Body() familyData: UpdateEmployeeFamilyMemberDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.updateFamilyMember(id, familyMemberId, familyData);
  }

  @Delete(':id/family/:familyMemberId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Delete family member' })
  async removeFamilyMember(
    @Param('id') id: string,
    @Param('familyMemberId') familyMemberId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.removeFamilyMember(id, familyMemberId);
  }

  @Post(':id/education')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Add education record' })
  async addEducation(
    @Param('id') id: string,
    @Body() educationData: CreateEmployeeEducationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.addEducation(id, educationData);
  }

  @Patch(':id/education/:educationId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Update education record' })
  async updateEducation(
    @Param('id') id: string,
    @Param('educationId') educationId: string,
    @Body() educationData: UpdateEmployeeEducationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.updateEducation(id, educationId, educationData);
  }

  @Delete(':id/education/:educationId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Delete education record' })
  async removeEducation(
    @Param('id') id: string,
    @Param('educationId') educationId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.removeEducation(id, educationId);
  }

  @Post(':id/experience')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Add work experience' })
  async addExperience(
    @Param('id') id: string,
    @Body() experienceData: CreateEmployeeExperienceDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.addExperience(id, experienceData);
  }

  @Patch(':id/experience/:experienceId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Update work experience' })
  async updateExperience(
    @Param('id') id: string,
    @Param('experienceId') experienceId: string,
    @Body() experienceData: UpdateEmployeeExperienceDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.updateExperience(id, experienceId, experienceData);
  }

  @Delete(':id/experience/:experienceId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Delete work experience' })
  async removeExperience(
    @Param('id') id: string,
    @Param('experienceId') experienceId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    return this.employeesService.removeExperience(id, experienceId);
  }

  @Post(':id/verifications')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Record profile verification event (face, PAN, UIDAI, bank, address)' })
  async addVerificationEvent(
    @Param('id') id: string,
    @Body() verificationData: RecordEmployeeVerificationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    await this.ensureSelfOrPrivileged(user, id);
    // Only HR-privileged actors may supply the identity-of-record reference image;
    // self-service callers are forced to verify against the stored profilePhoto.
    return this.employeesService.recordVerificationEvent(id, verificationData, {
      canManageIdentity: this.isPrivilegedRole(user),
    });
  }

  private isPrivilegedRole(user: AuthenticatedUser): boolean {
    const roleCode = user?.role?.code;
    return ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(String(roleCode || ''));
  }

  private isGlobalPrivilegedRole(user: AuthenticatedUser): boolean {
    const roleCode = String(user?.role?.code || '');
    return ['SUPER_ADMIN', 'ADMIN'].includes(roleCode);
  }

  private resolveCompanyScope(user: AuthenticatedUser | undefined, requestedCompanyId: string) {
    const actorCompanyId = user?.companyId || user?.employee?.companyId || undefined;

    if (this.isGlobalPrivilegedRole(user as AuthenticatedUser)) {
      return requestedCompanyId;
    }

    if (!actorCompanyId) {
      throw new ForbiddenException('Company context is required for this request');
    }

    if (requestedCompanyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company employee directory access is not allowed');
    }

    return actorCompanyId;
  }

  private async ensureSelfOrPrivileged(user: AuthenticatedUser, employeeId: string) {
    if (!this.isGlobalPrivilegedRole(user)) {
      const companyId = user?.companyId || user?.employee?.companyId || undefined;
      if (companyId) {
        await this.employeesService.assertEmployeeCompanyScope(employeeId, companyId);
      }
    }

    if (this.isPrivilegedRole(user)) {
      return;
    }

    const actorEmployeeId = user?.employee?.id;
    if (!actorEmployeeId || actorEmployeeId !== employeeId) {
      throw new ForbiddenException('You can only manage your own employee profile');
    }
  }
}
