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
  ParseIntPipe,
  DefaultValuePipe,
  NotFoundException,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { LoansService } from './loans.service';
import {
  CreateLoanDto,
  UpdateLoanDto,
  ApproveLoanDto,
  RecordRepaymentDto,
  PrepayLoanDto,
} from './dto';
import { LoanStatus } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PrismaService } from '../../common/prisma';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@ApiTags('Loans')
@ApiBearerAuth()
@Controller('loans')
export class LoansController {
  constructor(
    private readonly service: LoansService,
    private readonly prisma: PrismaService
  ) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Apply for a loan' })
  async create(@Body() dto: CreateLoanDto, @Request() req: AuthenticatedRequest) {
    await this.assertEmployeeActionAccess(req, dto.employeeId);
    return this.service.create(dto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Legacy route: list loans (employee or company scope)' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: LoanStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async findAll(
    @Request() req: AuthenticatedRequest,
    @Query('companyId') companyId?: string,
    @Query('status') status?: LoanStatus,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number
  ) {
    if (companyId) {
      if (!this.isCompanyScopedViewer(req)) {
        throw new ForbiddenException('Company loan access is restricted');
      }
      this.assertCompanyScope(req, companyId);
      return this.service.findByCompany(companyId, status, page, limit);
    }
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.findByEmployee(employeeId, status);
  }

  @Get('my')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my loans' })
  @ApiQuery({ name: 'status', required: false, enum: LoanStatus })
  async getMyLoans(@Request() req: AuthenticatedRequest, @Query('status') status?: LoanStatus) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.findByEmployee(employeeId, status);
  }

  @Get('my/stats')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my loan statistics' })
  async getMyStats(@Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.getEmployeeStats(employeeId);
  }

  @Get('my/eligibility')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my loan eligibility summary' })
  @ApiQuery({ name: 'amount', required: false, type: Number })
  async getMyEligibility(@Request() req: AuthenticatedRequest, @Query('amount') amount?: string) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    const requestedAmount = amount ? Number(amount) : undefined;
    return this.service.checkEligibility(employeeId, requestedAmount);
  }

  @Post(':id/cancel')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Cancel my loan request' })
  async cancelMyLoan(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.cancel(id, employeeId);
  }

  @Get('pending-approvals')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get pending loan approvals for my reportees' })
  async getPendingApprovals(@Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.findPendingApprovals(employeeId);
  }

  @Post(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve or reject a loan' })
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ApproveLoanDto
  ) {
    const loan = await this.service.findById(id);
    await this.assertLoanAccess(req, loan, true);
    return this.service.approve(id, req.user.id, dto);
  }

  @Post(':id/disburse')
  @UseGuards(RolesGuard)
  @Roles('FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark loan as disbursed' })
  async disburse(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const loan = await this.service.findById(id);
    await this.assertLoanAccess(req, loan, true);
    return this.service.disburse(id);
  }

  @Post(':id/start-repayment')
  @UseGuards(RolesGuard)
  @Roles('FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Start repayment schedule for disbursed loan' })
  async startRepayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const loan = await this.service.findById(id);
    await this.assertLoanAccess(req, loan, true);
    return this.service.startRepayment(id);
  }

  @Post(':id/repayment')
  @UseGuards(RolesGuard)
  @Roles('FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Record a loan repayment' })
  async recordRepayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: RecordRepaymentDto
  ) {
    const loan = await this.service.findById(id);
    await this.assertLoanAccess(req, loan, true);
    return this.service.recordRepayment(id, dto);
  }

  @Post(':id/prepay')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Record loan prepayment' })
  async prepay(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PrepayLoanDto
  ) {
    const loan = await this.service.findById(id);
    await this.assertLoanAccess(req, loan, false);
    return this.service.prepay(id, dto.amount);
  }

  @Get('company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all loans for a company (HR)' })
  @ApiQuery({ name: 'status', required: false, enum: LoanStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getByCompany(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Request() req: AuthenticatedRequest,
    @Query('status') status?: LoanStatus,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number
  ) {
    this.assertCompanyScope(req, companyId);
    return this.service.findByCompany(companyId, status, page, limit);
  }

  @Get('company/:companyId/report')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get company-level loan report' })
  getCompanyReport(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Request() req: AuthenticatedRequest
  ) {
    this.assertCompanyScope(req, companyId);
    return this.service.getCompanyLoanReport(companyId);
  }

  @Get('employee/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get loans for an employee (HR)' })
  async getByEmployee(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('status') status?: LoanStatus
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.service.findByEmployee(employeeId, status);
  }

  @Get('employee/:employeeId/eligibility')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get loan eligibility for an employee' })
  @ApiQuery({ name: 'amount', required: false, type: Number })
  async getEmployeeEligibility(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('amount') amount?: string
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    const requestedAmount = amount ? Number(amount) : undefined;
    return this.service.checkEligibility(employeeId, requestedAmount);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get a loan by ID' })
  async findById(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const loan = await this.service.findById(id);
    await this.assertLoanAccess(req, loan, true);
    return loan;
  }

  @Put(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a loan request' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: UpdateLoanDto
  ) {
    const loan = await this.service.findById(id);
    await this.assertLoanAccess(req, loan, false);
    return this.service.update(id, dto);
  }

  private async getEmployeeIdFromUser(userId: string): Promise<string> {
    const employee = await this.prisma.employee.findFirst({ where: { userId } });
    if (!employee) throw new NotFoundException('Employee record not found for user');
    return employee.id;
  }

  private getRoleCode(req: AuthenticatedRequest) {
    const role = req.user?.role as { code?: string } | undefined;
    return String(role?.code || '')
      .trim()
      .toUpperCase();
  }

  private isCompanyScopedViewer(req: AuthenticatedRequest) {
    return ['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'].includes(this.getRoleCode(req));
  }

  /**
   * Loan has no companyId column and is scoped only via employee.companyId, so the
   * Prisma tenant middleware does not auto-filter company/:companyId queries. Reject a
   * companyId path/query param that does not belong to the actor's tenant. A genuine
   * super-admin (resolveTenantScopeCompanyId === null) may target any company.
   */
  private assertCompanyScope(req: AuthenticatedRequest, companyId: string) {
    const actorCompanyId = resolveTenantScopeCompanyId(req.user);
    if (actorCompanyId !== null && companyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company loan access is not allowed');
    }
  }

  /**
   * Assert the target employee belongs to the actor's company. Loan has no companyId column
   * (scoped only via employee.companyId), so by-employee reads are not auto tenant-filtered.
   * A genuine super-admin (resolveTenantScopeCompanyId === null) may target any company.
   * NotFoundException is used on a cross-tenant id so existence is not leaked.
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
      throw new NotFoundException('Loan not found');
    }
  }

  private async assertEmployeeActionAccess(req: AuthenticatedRequest, employeeId: string) {
    if (this.isCompanyScopedViewer(req)) {
      // Loan has no companyId column (scoped only via employee.companyId), so the Prisma
      // tenant middleware does not auto-filter writes. A company-scoped admin
      // (HR_ADMIN/FINANCE_ADMIN) may only create/act on records for employees in their own
      // tenant; a genuine super-admin (resolveTenantScopeCompanyId === null) is unrestricted.
      await this.assertEmployeeInActorCompany(req, employeeId);
      return;
    }
    const ownEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    if (employeeId !== ownEmployeeId) {
      throw new ForbiddenException('You can only act on your own loan record');
    }
  }

  private async assertLoanAccess(
    req: AuthenticatedRequest,
    loan: {
      employeeId?: string;
      employee?: { reportingManagerId?: string | null; companyId?: string | null };
    },
    allowManagerReportee: boolean
  ) {
    const roleCode = this.getRoleCode(req);
    if (['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'].includes(roleCode)) {
      // Genuine super-admin (null scope) may act cross-tenant; everyone else is bound to
      // their own company. Compare against the loan's employee.companyId.
      const actorCompanyId = resolveTenantScopeCompanyId(req.user);
      const loanCompanyId = String(loan.employee?.companyId || '').trim();
      if (actorCompanyId !== null && loanCompanyId && actorCompanyId !== loanCompanyId) {
        throw new ForbiddenException('Cross-company loan access is not allowed');
      }
      return;
    }

    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    if (loan.employeeId === employeeId) {
      return;
    }

    if (
      allowManagerReportee &&
      roleCode === 'MANAGER' &&
      loan.employee?.reportingManagerId === employeeId
    ) {
      return;
    }

    throw new ForbiddenException('You do not have access to this loan record');
  }
}
