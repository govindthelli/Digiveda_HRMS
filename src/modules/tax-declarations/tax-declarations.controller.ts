import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  Request,
  ParseUUIDPipe,
  UseGuards,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { TaxDeclarationsService } from './tax-declarations.service';
import {
  CreateTaxDeclarationDto,
  UpdateTaxDeclarationDto,
  SubmitProofDto,
  VerifyProofDto,
} from './dto';
import { PrismaService } from '../../common/prisma';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@ApiTags('Tax Declarations')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller(['tax', 'tax-declarations'])
export class TaxDeclarationsController {
  constructor(
    private readonly service: TaxDeclarationsService,
    private readonly prisma: PrismaService
  ) {}

  @Post('declarations')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a new tax declaration' })
  async create(@Body() dto: CreateTaxDeclarationDto, @Request() req: AuthenticatedRequest) {
    await this.assertDeclarationAccess(req, dto.employeeId);
    return this.service.create(dto);
  }

  @Get()
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Legacy route: get declarations (my or specific employee)' })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async findAllLegacy(
    @Request() req: AuthenticatedRequest,
    @Query('employeeId') employeeId?: string,
    @Query('financialYear') financialYear?: string
  ) {
    const ownEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    const targetEmployeeId = employeeId ?? ownEmployeeId;
    await this.assertSelfScopedEmployeeAccess(req, targetEmployeeId, ownEmployeeId);
    return this.service.findByEmployee(targetEmployeeId, financialYear);
  }

  @Get('my-declarations')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my tax declarations' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async getMyDeclarations(
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.findByEmployee(employeeId, financialYear);
  }

  @Get('my-current')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my current year declaration' })
  async getMyCurrentDeclaration(@Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.findCurrentDeclaration(employeeId);
  }

  @Get('my-tax-liability')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Calculate my tax liability' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async getMyTaxLiability(
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.calculateTaxLiability(employeeId, financialYear);
  }

  @Get('my-tax-alert')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my tax shortfall/excess alert' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async getMyTaxAlert(
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.getTaxShortfallAlert(employeeId, financialYear);
  }

  @Get('my-year-end-reconciliation')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my year-end tax reconciliation summary' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async getMyYearEndReconciliation(
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.getYearEndTaxReconciliation(employeeId, financialYear);
  }

  @Get('my-regime-comparison')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Compare old vs new tax regime for me' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async getMyRegimeComparison(
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.compareRegimes(employeeId, financialYear);
  }

  @Get('employee/:employeeId/declarations')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get tax declarations for an employee (HR)' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async findByEmployee(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.service.findByEmployee(employeeId, financialYear);
  }

  @Get('employee/:employeeId/tax-liability')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Calculate tax liability for an employee (HR)' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async calculateTaxLiability(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.service.calculateTaxLiability(employeeId, financialYear);
  }

  @Get('employee/:employeeId/tax-alert')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get tax shortfall/excess alert for an employee (HR)' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async getTaxAlert(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.service.getTaxShortfallAlert(employeeId, financialYear);
  }

  @Get('employee/:employeeId/year-end-reconciliation')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get year-end tax reconciliation for an employee (HR)' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async getYearEndReconciliation(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.service.getYearEndTaxReconciliation(employeeId, financialYear);
  }

  @Get('employee/:employeeId/regime-comparison')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Compare old vs new tax regime for an employee (HR)' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async compareRegimes(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.service.compareRegimes(employeeId, financialYear);
  }

  @Get('declarations/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get a tax declaration by ID' })
  async findById(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const declaration = await this.service.findById(id);
    await this.assertDeclarationAccess(req, declaration.employeeId);
    return declaration;
  }

  @Put('declarations/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a tax declaration' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: UpdateTaxDeclarationDto
  ) {
    const declaration = await this.service.findById(id);
    await this.assertDeclarationAccess(req, declaration.employeeId);
    return this.service.update(id, dto);
  }

  @Post('declarations/:id/submit')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit declaration for verification' })
  async submit(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const declaration = await this.service.findById(id);
    await this.assertDeclarationAccess(req, declaration.employeeId);
    return this.service.submit(id);
  }

  @Post('declarations/:id/verify')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Verify a submitted declaration (HR)' })
  async verify(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() body: { approved: boolean; comments?: string }
  ) {
    const declaration = await this.service.findById(id);
    await this.assertDeclarationAccess(req, declaration.employeeId);
    // verify() stores verifiedById, which is an Employee FK (not a User id). Resolve the
    // actor's employee id first (matches every other handler here) — passing req.user.id
    // caused a P2003 FK violation -> 500 and the SUBMITTED->VERIFIED transition never saved.
    const verifierEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.verify(id, verifierEmployeeId, body.approved, body.comments);
  }

  @Post('declarations/:id/proofs')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit tax proof document' })
  submitProof(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: SubmitProofDto
  ) {
    return this.assertAndSubmitProof(id, req, dto);
  }

  private async assertAndSubmitProof(id: string, req: AuthenticatedRequest, dto: SubmitProofDto) {
    const declaration = await this.service.findById(id);
    await this.assertDeclarationAccess(req, declaration.employeeId);
    return this.service.submitProof(id, {
      ...dto,
      submittedById: req.user.id,
    });
  }

  @Get('declarations/:id/proofs')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List tax proof documents for a declaration' })
  async listProofs(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const declaration = await this.service.findById(id);
    await this.assertDeclarationAccess(req, declaration.employeeId);
    return this.service.listProofs(id);
  }

  @Post('declarations/:id/proofs/:proofId/verify')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve or reject a submitted tax proof' })
  async verifyProof(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('proofId') proofId: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: VerifyProofDto
  ) {
    const declaration = await this.service.findById(id);
    await this.assertDeclarationAccess(req, declaration.employeeId);
    return this.service.verifyProof(id, proofId, req.user.id, dto.approved, dto.comments);
  }

  @Get('declarations/:id/form12bb')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Generate Form 12BB data for a declaration' })
  async generateForm12BB(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const declaration = await this.service.findById(id);
    await this.assertDeclarationAccess(req, declaration.employeeId);
    return this.service.generateForm12BB(id);
  }

  @Get('employee/:employeeId/form16')
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Generate Form 16 data for an employee' })
  @ApiQuery({ name: 'financialYear', required: false, type: String })
  async generateForm16(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('financialYear') financialYear?: string
  ) {
    await this.assertDeclarationAccess(req, employeeId);
    return this.service.generateForm16(employeeId, financialYear);
  }

  @Get('audit-report')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Generate tax audit report for a company' })
  @ApiQuery({ name: 'companyId', required: true, type: String })
  @ApiQuery({ name: 'financialYear', required: true, type: String })
  generateTaxAuditReport(
    @Request() req: AuthenticatedRequest,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('financialYear') financialYear: string
  ) {
    this.assertCompanyScope(req, companyId);
    return this.service.generateTaxAuditReport(companyId, financialYear);
  }

  private async getEmployeeIdFromUser(userId: string): Promise<string> {
    const employee = await this.prisma.employee.findFirst({ where: { userId } });
    if (!employee) throw new NotFoundException('Employee not found');
    return employee.id;
  }

  private getRoleCode(req: AuthenticatedRequest) {
    const role = req.user?.role as { code?: string } | undefined;
    return String(role?.code || '')
      .trim()
      .toUpperCase();
  }

  private isElevatedRole(req: AuthenticatedRequest) {
    return ['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'].includes(this.getRoleCode(req));
  }

  private async assertSelfScopedEmployeeAccess(
    req: AuthenticatedRequest,
    targetEmployeeId: string,
    ownEmployeeId: string
  ) {
    if (this.isElevatedRole(req)) {
      // Elevated admins may read other employees, but only within their own tenant.
      await this.assertEmployeeInActorCompany(req, targetEmployeeId);
      return;
    }
    if (targetEmployeeId === ownEmployeeId) {
      return;
    }
    throw new ForbiddenException('You do not have access to this employee tax record');
  }

  private async assertDeclarationAccess(req: AuthenticatedRequest, employeeId: string) {
    if (this.isElevatedRole(req)) {
      // TaxDeclaration has no companyId column (scoped via employee.companyId), so the
      // Prisma tenant middleware does not auto-filter by-id reads. Bind elevated admins to
      // their own tenant to prevent cross-company PAN/investment disclosure.
      await this.assertEmployeeInActorCompany(req, employeeId);
      return;
    }
    const ownEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    if (employeeId !== ownEmployeeId) {
      throw new ForbiddenException('You do not have access to this tax declaration');
    }
  }

  /**
   * Assert the target employee belongs to the actor's company. Returns immediately for a
   * genuine super-admin (resolveTenantScopeCompanyId === null). NotFoundException is used
   * on a cross-tenant id so existence is not leaked.
   */
  private async assertEmployeeInActorCompany(req: AuthenticatedRequest, employeeId: string) {
    const actorCompanyId = resolveTenantScopeCompanyId(req.user);
    if (actorCompanyId === null) {
      return;
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { companyId: true },
    });
    if (!employee || employee.companyId !== actorCompanyId) {
      throw new NotFoundException('Tax declaration not found');
    }
  }

  /**
   * Reject a companyId report param outside the actor's tenant; a genuine super-admin
   * (null scope) may target any company.
   */
  private assertCompanyScope(req: AuthenticatedRequest, companyId: string) {
    const actorCompanyId = resolveTenantScopeCompanyId(req.user);
    if (actorCompanyId !== null && companyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company tax access is not allowed');
    }
  }
}
