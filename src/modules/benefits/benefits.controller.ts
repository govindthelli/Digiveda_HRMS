import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveScopedCompanyId } from '../../common/utils/tenant-scope.util';
import {
  BenefitCategory,
  BenefitEnrollmentStatus,
  EsopExerciseStatus,
  FlexiDeclarationStatus,
  FlexiProofStatus,
  InsuranceClaimStatus,
  InsurancePolicyType,
  PerkEnrollmentStatus,
  PerkType,
  RetirementContributionType,
} from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { BenefitsService } from './benefits.service';
import {
  CreateBenefitEnrollmentDto,
  CreateBenefitPlanDto,
  CreateEsopExerciseRequestDto,
  CreateEsopGrantDto,
  CreateEsopVestingEventDto,
  CreateFlexiComponentDto,
  CreateFlexiDeclarationDto,
  CreateFlexiDeclarationWindowDto,
  CreateFlexiProofSubmissionDto,
  CreateInsuranceClaimDto,
  CreateInsuranceDependentDto,
  CreateInsuranceECardDto,
  CreateInsuranceNetworkHospitalDto,
  CreateInsurancePolicyDto,
  CreatePerkCatalogItemDto,
  CreatePerkEnrollmentDto,
  CreatePerkUsageDto,
  CreatePerkVendorDto,
  CreateRetirementBenefitProfileDto,
  CreateRetirementContributionDto,
  GenerateEsopVestingScheduleDto,
  GratuityProjectionInputDto,
  NpsEnrollmentDto,
  SuperannuationEnrollmentDto,
  UpdateBenefitEnrollmentStatusDto,
  UpdateBenefitPlanDto,
  UpdateEsopExerciseStatusDto,
  UpdateEsopGrantDto,
  UpdateFlexiComponentDto,
  UpdateFlexiDeclarationDto,
  UpdateFlexiDeclarationStatusDto,
  UpdateFlexiDeclarationWindowDto,
  UpdateFlexiProofStatusDto,
  UpdateInsuranceClaimStatusDto,
  UpdateInsurancePolicyDto,
  UpdatePerkCatalogItemDto,
  UpdatePerkEnrollmentStatusDto,
  UpdatePerkVendorDto,
  UpdateRetirementBenefitProfileDto,
  VpfEnrollmentDto,
} from './dto';

@ApiTags('Benefits')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('benefits')
export class BenefitsController {
  constructor(private readonly service: BenefitsService) {}

  // ===== Core Benefit Plans =====

  @Get('metadata')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Benefits metadata for Module 11 option sets' })
  getMetadata() {
    return this.service.getMetadata();
  }

  @Post('plans')
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Create benefit plan' })
  createPlan(@Body() dto: CreateBenefitPlanDto) {
    return this.service.createPlan(dto);
  }

  @Get('plans')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List benefit plans' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'category', required: false, enum: BenefitCategory })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'eligibleOnly', required: false })
  findPlans(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('category') category?: BenefitCategory,
    @Query('search') search?: string,
    @Query('isActive') isActive?: string,
    @Query('employeeId') employeeId?: string,
    @Query('eligibleOnly') eligibleOnly?: string
  ) {
    const eligibleOnlyParsed = this.parseBoolean(eligibleOnly);
    return this.service.findPlans({
      companyId,
      category,
      search,
      isActive: this.parseBoolean(isActive),
      ...(employeeId ? { employeeId } : {}),
      ...(eligibleOnlyParsed !== undefined ? { eligibleOnly: eligibleOnlyParsed } : {}),
    });
  }

  @Get('plans/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get benefit plan by ID' })
  findPlanById(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findPlanById(id);
  }

  @Patch('plans/:id')
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update benefit plan' })
  updatePlan(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBenefitPlanDto) {
    return this.service.updatePlan(id, dto);
  }

  @Post('enrollments')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create benefit enrollment' })
  createEnrollment(
    @Body() dto: CreateBenefitEnrollmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    dto.employeeId = this.resolveScopedEmployeeId(user, dto.employeeId) ?? dto.employeeId;
    return this.service.createEnrollment(dto);
  }

  @Get('enrollments')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List benefit enrollments' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'status', required: false, enum: BenefitEnrollmentStatus })
  @ApiQuery({ name: 'employeeId', required: false })
  findEnrollments(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('status') status?: BenefitEnrollmentStatus,
    @Query('employeeId') employeeId?: string
  ) {
    return this.service.findEnrollments({
      companyId,
      status,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
    });
  }

  @Patch('enrollments/:id/status')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update enrollment status' })
  updateEnrollmentStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBenefitEnrollmentStatusDto
  ) {
    return this.service.updateEnrollmentStatus(id, dto);
  }

  @Get('dashboard')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Benefits dashboard summary' })
  @ApiQuery({ name: 'companyId', required: true })
  getDashboard(@Query('companyId', ParseUUIDPipe) companyId: string) {
    return this.service.getDashboard(companyId);
  }

  // ===== 11.1 Insurance =====

  @Post('insurance/policies')
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Create insurance policy' })
  createInsurancePolicy(@Body() dto: CreateInsurancePolicyDto) {
    return this.service.createInsurancePolicy(dto);
  }

  @Get('insurance/policies')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List insurance policies' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'type', required: false, enum: InsurancePolicyType })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findInsurancePolicies(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('type') type?: InsurancePolicyType,
    @Query('search') search?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findInsurancePolicies({
      companyId,
      type,
      search,
      isActive: this.parseBoolean(isActive),
    });
  }

  @Get('insurance/policies/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get insurance policy details' })
  findInsurancePolicyById(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findInsurancePolicyById(id);
  }

  @Patch('insurance/policies/:id')
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Update insurance policy' })
  updateInsurancePolicy(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInsurancePolicyDto
  ) {
    return this.service.updateInsurancePolicy(id, dto);
  }

  @Post('insurance/dependents')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Add insurance dependent' })
  createInsuranceDependent(
    @Body() dto: CreateInsuranceDependentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    dto.employeeId = this.resolveScopedEmployeeId(user, dto.employeeId) ?? dto.employeeId;
    return this.service.createInsuranceDependent(dto);
  }

  @Get('insurance/dependents')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List insurance dependents' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'policyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findInsuranceDependents(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId?: string,
    @Query('policyId') policyId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findInsuranceDependents({
      companyId: this.scopedCompanyId(user, companyId),
      policyId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      isActive: this.parseBoolean(isActive),
    });
  }

  @Patch('insurance/dependents/:id/active')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Activate/deactivate insurance dependent' })
  updateInsuranceDependentActive(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('isActive') isActive: boolean,
    @CurrentUser() user: AuthenticatedUser
  ) {
    if (typeof isActive !== 'boolean') {
      throw new BadRequestException('isActive must be a boolean');
    }
    return this.service.updateInsuranceDependentActive(id, isActive, this.scopedCompanyId(user));
  }

  @Post('insurance/ecards')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create insurance e-card entry' })
  createInsuranceECard(@Body() dto: CreateInsuranceECardDto) {
    return this.service.createInsuranceECard(dto);
  }

  @Get('insurance/ecards')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List insurance e-cards' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'policyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'dependentId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findInsuranceECards(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId?: string,
    @Query('policyId') policyId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('dependentId') dependentId?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findInsuranceECards({
      companyId: this.scopedCompanyId(user, companyId),
      policyId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      dependentId,
      isActive: this.parseBoolean(isActive),
    });
  }

  @Get('insurance/ecards/:id/render')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Render insurance e-card as a downloadable PDF' })
  async renderInsuranceECard(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() user?: AuthenticatedUser
  ): Promise<StreamableFile> {
    // Resolve/render before touching headers so a rejection (e.g. cross-tenant 404)
    // is handled by Nest's exception layer as JSON. passthrough keeps interceptors
    // (e.g. AuditTrailInterceptor) and the exception filter active for this route.
    const pdf = await this.service.renderInsuranceECardPdf(id, this.scopedCompanyId(user));
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdf.length),
      'Content-Disposition': `inline; filename="ecard-${id}.pdf"`,
    });
    return new StreamableFile(pdf);
  }

  @Post('insurance/claims')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit insurance claim' })
  createInsuranceClaim(
    @Body() dto: CreateInsuranceClaimDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    dto.employeeId = this.resolveScopedEmployeeId(user, dto.employeeId) ?? dto.employeeId;
    return this.service.createInsuranceClaim(dto);
  }

  @Get('insurance/claims')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List insurance claims' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'policyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: InsuranceClaimStatus })
  findInsuranceClaims(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('policyId') policyId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: InsuranceClaimStatus
  ) {
    return this.service.findInsuranceClaims({
      companyId,
      policyId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      status,
    });
  }

  @Patch('insurance/claims/:id/status')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update insurance claim status' })
  updateInsuranceClaimStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInsuranceClaimStatusDto
  ) {
    return this.service.updateInsuranceClaimStatus(id, dto);
  }

  @Post('insurance/network-hospitals')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Add insurance network hospital' })
  createInsuranceNetworkHospital(@Body() dto: CreateInsuranceNetworkHospitalDto) {
    return this.service.createInsuranceNetworkHospital(dto);
  }

  @Get('insurance/network-hospitals')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Search insurance network hospitals' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'policyId', required: false })
  @ApiQuery({ name: 'city', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isCashless', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findInsuranceNetworkHospitals(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('policyId') policyId?: string,
    @Query('city') city?: string,
    @Query('search') search?: string,
    @Query('isCashless') isCashless?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findInsuranceNetworkHospitals({
      companyId,
      policyId,
      city,
      search,
      isCashless: this.parseBoolean(isCashless),
      isActive: this.parseBoolean(isActive),
    });
  }

  // ===== 11.2 Flexi-Pay =====

  @Post('flexi/components')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create flexi component' })
  createFlexiComponent(@Body() dto: CreateFlexiComponentDto) {
    return this.service.createFlexiComponent(dto);
  }

  @Get('flexi/components')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List flexi components' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findFlexiComponents(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('search') search?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findFlexiComponents({
      companyId,
      search,
      isActive: this.parseBoolean(isActive),
    });
  }

  @Patch('flexi/components/:id')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update flexi component' })
  updateFlexiComponent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFlexiComponentDto
  ) {
    return this.service.updateFlexiComponent(id, dto);
  }

  @Post('flexi/windows')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create flexi declaration window' })
  createFlexiDeclarationWindow(@Body() dto: CreateFlexiDeclarationWindowDto) {
    return this.service.createFlexiDeclarationWindow(dto);
  }

  @Get('flexi/windows')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List flexi declaration windows' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'fiscalYear', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'activeOnDate', required: false })
  findFlexiDeclarationWindows(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('fiscalYear') fiscalYear?: string,
    @Query('isActive') isActive?: string,
    @Query('activeOnDate') activeOnDate?: string
  ) {
    return this.service.findFlexiDeclarationWindows({
      companyId,
      fiscalYear,
      isActive: this.parseBoolean(isActive),
      activeOnDate: this.parseDate(activeOnDate),
    });
  }

  @Patch('flexi/windows/:id')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update flexi declaration window' })
  updateFlexiDeclarationWindow(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFlexiDeclarationWindowDto
  ) {
    return this.service.updateFlexiDeclarationWindow(id, dto);
  }

  @Post('flexi/declarations')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create flexi declaration' })
  createFlexiDeclaration(
    @Body() dto: CreateFlexiDeclarationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    dto.employeeId = this.resolveScopedEmployeeId(user, dto.employeeId) ?? dto.employeeId;
    return this.service.createFlexiDeclaration(dto);
  }

  @Patch('flexi/declarations/:id')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Amend a draft/rejected flexi declaration (component selection)' })
  updateFlexiDeclaration(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFlexiDeclarationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateFlexiDeclaration(id, dto, this.resolveSelfEmployeeId(user));
  }

  @Patch('flexi/declarations/:id/submit')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit a draft flexi declaration (DRAFT -> SUBMITTED)' })
  submitFlexiDeclaration(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.submitFlexiDeclaration(id, this.resolveSelfEmployeeId(user));
  }

  @Get('flexi/declarations')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List flexi declarations' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'windowId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: FlexiDeclarationStatus })
  findFlexiDeclarations(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('windowId') windowId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: FlexiDeclarationStatus
  ) {
    return this.service.findFlexiDeclarations({
      companyId,
      windowId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      status,
    });
  }

  @Patch('flexi/declarations/:id/status')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update flexi declaration status' })
  updateFlexiDeclarationStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFlexiDeclarationStatusDto
  ) {
    return this.service.updateFlexiDeclarationStatus(id, dto);
  }

  @Post('flexi/declarations/:id/proofs')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit flexi proof' })
  createFlexiProofSubmission(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateFlexiProofSubmissionDto
  ) {
    return this.service.createFlexiProofSubmission(id, dto);
  }

  @Get('flexi/proofs')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List flexi proof submissions' })
  @ApiQuery({ name: 'declarationId', required: false })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: FlexiProofStatus })
  findFlexiProofSubmissions(
    @CurrentUser() user: AuthenticatedUser,
    @Query('declarationId') declarationId?: string,
    @Query('companyId') companyId?: string,
    @Query('status') status?: FlexiProofStatus
  ) {
    return this.service.findFlexiProofSubmissions({
      declarationId,
      companyId: this.scopedCompanyId(user, companyId),
      status,
    });
  }

  @Patch('flexi/proofs/:id/status')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update flexi proof verification status' })
  updateFlexiProofStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFlexiProofStatusDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateFlexiProofStatus(id, dto, this.scopedCompanyId(user));
  }

  @Get('flexi/declarations/:id/tax-optimization')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get flexi tax optimization summary (read-only, no persistence)' })
  @ApiQuery({ name: 'taxRatePercent', required: false })
  getFlexiTaxOptimization(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('taxRatePercent') taxRatePercent?: string
  ) {
    // Read-only: compute the estimate without mutating the declaration so the GET stays
    // safe/idempotent. Use the POST variant to materialise the estimate.
    return this.service.getFlexiTaxOptimization(id, this.parseNumber(taxRatePercent));
  }

  @Post('flexi/declarations/:id/tax-optimization')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Compute and persist flexi tax optimization estimate' })
  @ApiQuery({ name: 'taxRatePercent', required: false })
  materializeFlexiTaxOptimization(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('taxRatePercent') taxRatePercent?: string
  ) {
    return this.service.getFlexiTaxOptimization(id, this.parseNumber(taxRatePercent), true);
  }

  // ===== 11.3 Perks & Discounts =====

  @Post('perks/vendors')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create perk vendor' })
  createPerkVendor(@Body() dto: CreatePerkVendorDto) {
    return this.service.createPerkVendor(dto);
  }

  @Get('perks/vendors')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List perk vendors' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findPerkVendors(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('search') search?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findPerkVendors({
      companyId,
      search,
      isActive: this.parseBoolean(isActive),
    });
  }

  @Patch('perks/vendors/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update perk vendor' })
  updatePerkVendor(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePerkVendorDto) {
    return this.service.updatePerkVendor(id, dto);
  }

  @Post('perks/catalog')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create perk catalog item' })
  createPerkCatalogItem(@Body() dto: CreatePerkCatalogItemDto) {
    return this.service.createPerkCatalogItem(dto);
  }

  @Get('perks/catalog')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List perk catalog items' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'type', required: false, enum: PerkType })
  @ApiQuery({ name: 'vendorId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findPerkCatalogItems(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('type') type?: PerkType,
    @Query('vendorId') vendorId?: string,
    @Query('search') search?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findPerkCatalogItems({
      companyId,
      type,
      vendorId,
      search,
      isActive: this.parseBoolean(isActive),
    });
  }

  @Patch('perks/catalog/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update perk catalog item' })
  updatePerkCatalogItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePerkCatalogItemDto
  ) {
    return this.service.updatePerkCatalogItem(id, dto);
  }

  @Post('perks/enrollments')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create perk enrollment' })
  createPerkEnrollment(
    @Body() dto: CreatePerkEnrollmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    dto.employeeId = this.resolveScopedEmployeeId(user, dto.employeeId) ?? dto.employeeId;
    return this.service.createPerkEnrollment(dto);
  }

  @Get('perks/enrollments')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List perk enrollments' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'perkId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: PerkEnrollmentStatus })
  findPerkEnrollments(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('perkId') perkId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: PerkEnrollmentStatus
  ) {
    return this.service.findPerkEnrollments({
      companyId,
      perkId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      status,
    });
  }

  @Patch('perks/enrollments/:id/status')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update perk enrollment status' })
  updatePerkEnrollmentStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePerkEnrollmentStatusDto
  ) {
    return this.service.updatePerkEnrollmentStatus(id, dto);
  }

  @Post('perks/usages')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Track perk usage' })
  createPerkUsage(@Body() dto: CreatePerkUsageDto, @CurrentUser() user: AuthenticatedUser) {
    dto.employeeId = this.resolveScopedEmployeeId(user, dto.employeeId) ?? dto.employeeId;
    return this.service.createPerkUsage(dto);
  }

  @Get('perks/usages')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List perk usage records' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'perkId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  findPerkUsages(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('perkId') perkId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string
  ) {
    return this.service.findPerkUsages({
      companyId,
      perkId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      fromDate: this.parseDate(fromDate),
      toDate: this.parseDate(toDate),
    });
  }

  @Get('perks/dashboard')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Perks dashboard summary' })
  @ApiQuery({ name: 'companyId', required: true })
  getPerksDashboard(@Query('companyId', ParseUUIDPipe) companyId: string) {
    return this.service.getPerksDashboard(companyId);
  }

  // ===== 11.4 ESOP =====

  @Post('esop/grants')
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Create ESOP grant' })
  createEsopGrant(@Body() dto: CreateEsopGrantDto) {
    return this.service.createEsopGrant(dto);
  }

  @Get('esop/grants')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List ESOP grants' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findEsopGrants(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('employeeId') employeeId?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findEsopGrants({
      companyId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      isActive: this.parseBoolean(isActive),
    });
  }

  @Get('esop/grants/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get ESOP grant details' })
  findEsopGrantById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.findEsopGrantById(id, this.resolveSelfEmployeeId(user));
  }

  @Patch('esop/grants/:id')
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Update ESOP grant' })
  updateEsopGrant(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEsopGrantDto) {
    return this.service.updateEsopGrant(id, dto);
  }

  @Post('esop/grants/:id/vesting-events')
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Add ESOP vesting event' })
  createEsopVestingEvent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateEsopVestingEventDto
  ) {
    return this.service.createEsopVestingEvent(id, dto);
  }

  @Post('esop/grants/:id/generate-vesting-schedule')
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({
    summary: 'Auto-generate the cliff + periodic vesting schedule from grant configuration',
  })
  generateEsopVestingSchedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GenerateEsopVestingScheduleDto
  ) {
    return this.service.generateEsopVestingSchedule(id, dto);
  }

  @Get('esop/grants/:id/vesting-events')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List ESOP vesting events for grant' })
  findEsopVestingEvents(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.findEsopVestingEvents(id, this.resolveSelfEmployeeId(user));
  }

  @Post('esop/exercise-requests')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create ESOP exercise request' })
  createEsopExerciseRequest(
    @Body() dto: CreateEsopExerciseRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    dto.employeeId = this.resolveScopedEmployeeId(user, dto.employeeId) ?? dto.employeeId;
    return this.service.createEsopExerciseRequest(dto);
  }

  @Get('esop/exercise-requests')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List ESOP exercise requests' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'grantId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: EsopExerciseStatus })
  findEsopExerciseRequests(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('grantId') grantId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: EsopExerciseStatus
  ) {
    return this.service.findEsopExerciseRequests({
      companyId,
      grantId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      status,
    });
  }

  @Patch('esop/exercise-requests/:id/status')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update ESOP exercise request status' })
  updateEsopExerciseStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEsopExerciseStatusDto
  ) {
    return this.service.updateEsopExerciseStatus(id, dto);
  }

  @Get('esop/grants/:id/statement')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get ESOP statement' })
  @ApiQuery({ name: 'fairMarketValue', required: false })
  getEsopStatement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('fairMarketValue') fairMarketValue?: string
  ) {
    return this.service.getEsopStatement(
      id,
      this.parseNumber(fairMarketValue),
      this.resolveSelfEmployeeId(user)
    );
  }

  @Get('esop/grants/:id/tax-implications')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get ESOP tax implications (perquisite + optional capital-gains leg)' })
  @ApiQuery({ name: 'fairMarketValue', required: true })
  @ApiQuery({ name: 'optionsToExercise', required: false })
  @ApiQuery({ name: 'salePrice', required: false })
  @ApiQuery({ name: 'exerciseDate', required: false })
  @ApiQuery({ name: 'saleDate', required: false })
  @ApiQuery({ name: 'longTermThresholdMonths', required: false })
  @ApiQuery({ name: 'capitalGainsTaxRatePercent', required: false })
  getEsopTaxImplications(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('fairMarketValue') fairMarketValue?: string,
    @Query('optionsToExercise') optionsToExercise?: string,
    @Query('salePrice') salePrice?: string,
    @Query('exerciseDate') exerciseDate?: string,
    @Query('saleDate') saleDate?: string,
    @Query('longTermThresholdMonths') longTermThresholdMonths?: string,
    @Query('capitalGainsTaxRatePercent') capitalGainsTaxRatePercent?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    const parsedFmv = this.parseNumber(fairMarketValue);
    if (parsedFmv === undefined) {
      throw new BadRequestException('fairMarketValue is required');
    }
    const parsedSalePrice = this.parseNumber(salePrice);
    const capitalGains =
      parsedSalePrice !== undefined ||
      exerciseDate !== undefined ||
      saleDate !== undefined ||
      capitalGainsTaxRatePercent !== undefined
        ? {
            salePrice: parsedSalePrice,
            exerciseDate,
            saleDate,
            longTermThresholdMonths: this.parseNumber(longTermThresholdMonths),
            capitalGainsTaxRatePercent: this.parseNumber(capitalGainsTaxRatePercent),
          }
        : undefined;
    return this.service.getEsopTaxImplications(
      id,
      parsedFmv,
      this.parseNumber(optionsToExercise),
      capitalGains,
      this.resolveSelfEmployeeId(user)
    );
  }

  // ===== 11.5 Retirement =====

  @Post('retirement/profiles')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create retirement benefit profile' })
  createRetirementBenefitProfile(@Body() dto: CreateRetirementBenefitProfileDto) {
    return this.service.createRetirementBenefitProfile(dto);
  }

  @Get('retirement/profiles')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List retirement benefit profiles' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  findRetirementBenefitProfiles(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('employeeId') employeeId?: string,
    @Query('isActive') isActive?: string
  ) {
    return this.service.findRetirementBenefitProfiles({
      companyId,
      employeeId: this.resolveScopedEmployeeId(user, employeeId),
      isActive: this.parseBoolean(isActive),
    });
  }

  @Get('retirement/profiles/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get retirement benefit profile by ID' })
  findRetirementBenefitProfileById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.findRetirementBenefitProfileById(id, this.resolveSelfEmployeeId(user));
  }

  @Patch('retirement/profiles/:id')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update retirement benefit profile' })
  updateRetirementBenefitProfile(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRetirementBenefitProfileDto
  ) {
    return this.service.updateRetirementBenefitProfile(id, dto);
  }

  @Post('retirement/profiles/:id/contributions')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Add retirement contribution record' })
  createRetirementContribution(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRetirementContributionDto
  ) {
    return this.service.createRetirementContribution(id, dto);
  }

  @Get('retirement/contributions')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List retirement contributions' })
  @ApiQuery({ name: 'profileId', required: false })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'type', required: false, enum: RetirementContributionType })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  findRetirementContributions(
    @CurrentUser() user: AuthenticatedUser,
    @Query('profileId') profileId?: string,
    @Query('companyId') companyId?: string,
    @Query('type') type?: RetirementContributionType,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string
  ) {
    return this.service.findRetirementContributions({
      profileId,
      companyId: this.scopedCompanyId(user, companyId),
      type,
      fromDate: this.parseDate(fromDate),
      toDate: this.parseDate(toDate),
    });
  }

  @Patch('retirement/profiles/:id/vpf')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update VPF enrollment' })
  updateVpfEnrollment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: VpfEnrollmentDto) {
    return this.service.updateVpfEnrollment(id, dto);
  }

  @Patch('retirement/profiles/:id/nps')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update NPS enrollment' })
  updateNpsEnrollment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: NpsEnrollmentDto) {
    return this.service.updateNpsEnrollment(id, dto);
  }

  @Patch('retirement/profiles/:id/superannuation')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update superannuation enrollment' })
  updateSuperannuationEnrollment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SuperannuationEnrollmentDto
  ) {
    return this.service.updateSuperannuationEnrollment(id, dto);
  }

  @Get('retirement/profiles/:id/pf-summary')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get PF summary' })
  getPfSummary(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getPfSummary(id, this.resolveSelfEmployeeId(user));
  }

  @Post('retirement/profiles/:id/gratuity-projection')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get gratuity projection' })
  getGratuityProjection(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GratuityProjectionInputDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getGratuityProjection(id, dto, this.resolveSelfEmployeeId(user));
  }

  /**
   * Admins (HR/Finance/Super) may act on any record; a plain employee may only act on their own,
   * so we return their linked employeeId for the service to enforce ownership.
   */
  private resolveSelfEmployeeId(user: AuthenticatedUser | undefined): string | undefined {
    const employeeId = user?.employee?.id;
    if (this.isBenefitsAdmin(user)) {
      return undefined;
    }
    if (!employeeId) {
      throw new BadRequestException('No employee profile is linked to the current user');
    }
    return employeeId;
  }

  /**
   * A caller may act on behalf of arbitrary employees only when their role is one of
   * the privileged HR/Finance/Super-admin roles. Everyone else (EMPLOYEE, MANAGER) is
   * a self-service caller restricted to their own employee record.
   */
  private isBenefitsAdmin(user: AuthenticatedUser | undefined): boolean {
    const roleCode = String(user?.role?.code || '')
      .trim()
      .toUpperCase();
    return ['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'].includes(roleCode);
  }

  /**
   * Reconcile a client-supplied employeeId (query filter or DTO field) against the
   * caller's own identity for object-level authorization. Admins may target/omit any
   * employeeId; a self-service caller is forced to their own employee record and a
   * mismatching client-supplied employeeId is rejected 403 — closing the BOLA where
   * omitting the param exposes the whole company or a colleague's id reads/writes
   * another employee's records.
   */
  private resolveScopedEmployeeId(
    user: AuthenticatedUser,
    requestedEmployeeId?: string
  ): string | undefined {
    if (this.isBenefitsAdmin(user)) {
      return requestedEmployeeId;
    }
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('No employee profile is linked to the current user');
    }
    if (requestedEmployeeId && requestedEmployeeId !== employeeId) {
      throw new ForbiddenException('You can only access your own benefit records');
    }
    return employeeId;
  }

  /**
   * Reconcile a caller-supplied companyId against the actor's own tenant for
   * relation-scoped benefit listings (insurance dependents/e-cards, flexi proofs,
   * retirement contributions). A tenant-bound user ALWAYS gets their own company —
   * omitting the param can never widen the query to all tenants, and an explicit
   * mismatching companyId is rejected 403. A super-admin may target any company, or
   * query globally (returns undefined) when none is supplied.
   */
  private scopedCompanyId(
    user: AuthenticatedUser | undefined,
    requestedCompanyId?: string
  ): string | undefined {
    return resolveScopedCompanyId(user, requestedCompanyId) ?? undefined;
  }

  private parseBoolean(value?: string): boolean | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === 'true') {
      return true;
    }
    if (value === 'false') {
      return false;
    }
    throw new BadRequestException(`Invalid boolean value: ${value}`);
  }

  private parseNumber(value?: string): number | undefined {
    if (value === undefined) {
      return undefined;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      throw new BadRequestException(`Invalid number value: ${value}`);
    }
    return parsed;
  }

  private parseDate(value?: string): Date | undefined {
    if (!value) {
      return undefined;
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Invalid date value: ${value}`);
    }
    return parsed;
  }
}
