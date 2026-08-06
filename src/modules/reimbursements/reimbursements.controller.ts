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
  UseGuards,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { ReimbursementsService } from './reimbursements.service';
import { CreateReimbursementDto, UpdateReimbursementDto, ApproveReimbursementDto } from './dto';
import { ReimbursementStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@ApiTags('Reimbursements')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('reimbursements')
export class ReimbursementsController {
  constructor(
    private readonly service: ReimbursementsService,
    private readonly prisma: PrismaService
  ) {}

  @Post()
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit an expense claim' })
  async create(@Body() dto: CreateReimbursementDto, @Request() req: AuthenticatedRequest) {
    await this.assertEmployeeActionAccess(req, dto.employeeId);
    return this.service.create(dto);
  }

  @Get()
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Legacy route: list reimbursements (employee or company scope)' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: ReimbursementStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async findAll(
    @Request() req: AuthenticatedRequest,
    @Query('companyId') companyId?: string,
    @Query('status') status?: ReimbursementStatus,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number
  ) {
    if (companyId) {
      if (!this.isCompanyScopedViewer(req)) {
        throw new ForbiddenException('Company reimbursement access is restricted');
      }
      this.assertCompanyScope(req, companyId);
      return this.service.findByCompany(companyId, status, page, limit);
    }
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.findByEmployee(employeeId, status);
  }

  @Get('my')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my expense claims' })
  @ApiQuery({ name: 'status', required: false, enum: ReimbursementStatus })
  async getMyClaims(
    @Request() req: AuthenticatedRequest,
    @Query('status') status?: ReimbursementStatus
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.findByEmployee(employeeId, status);
  }

  @Get('my/stats')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my reimbursement statistics' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  async getMyStats(
    @Request() req: AuthenticatedRequest,
    @Query('year', new DefaultValuePipe(0), ParseIntPipe) year?: number
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.getEmployeeStats(employeeId, year || undefined);
  }

  @Post(':id/cancel')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Cancel my expense claim' })
  async cancelMyClaim(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.cancel(id, employeeId);
  }

  @Get('pending-approvals')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get pending claims for my reportees' })
  async getPendingApprovals(@Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.service.findPendingApprovals(employeeId);
  }

  @Post(':id/approve')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve or reject an expense claim' })
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ApproveReimbursementDto
  ) {
    const claim = await this.service.findById(id);
    await this.assertClaimAccess(req, claim, true);
    return this.service.approve(id, req.user.id, dto);
  }

  @Post(':id/submit')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit a draft expense claim' })
  async submit(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const claim = await this.service.findById(id);
    await this.assertClaimAccess(req, claim, false);
    return this.service.submit(id);
  }

  @Post(':id/send-for-approval')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Move submitted claim to pending approval' })
  async sendForApproval(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const claim = await this.service.findById(id);
    await this.assertClaimAccess(req, claim, false);
    return this.service.sendForApproval(id);
  }

  @Post(':id/mark-paid')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark claim as paid (Finance)' })
  async markAsPaid(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() body: { payrollRunId?: string; directPaymentReference?: string }
  ) {
    const claim = await this.service.findById(id);
    await this.assertClaimAccess(req, claim, false);
    return this.service.markAsPaid(id, {
      payrollId: body.payrollRunId,
      directPaymentReference: body.directPaymentReference,
    });
  }

  @Get('company/:companyId')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all claims for a company (HR/Finance)' })
  @ApiQuery({ name: 'status', required: false, enum: ReimbursementStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getByCompany(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Request() req: AuthenticatedRequest,
    @Query('status') status?: ReimbursementStatus,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number
  ) {
    this.assertCompanyScope(req, companyId);
    return this.service.findByCompany(companyId, status, page, limit);
  }

  @Get('employee/:employeeId')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get claims for an employee (HR)' })
  async getByEmployee(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('status') status?: ReimbursementStatus
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.service.findByEmployee(employeeId, status);
  }

  @Get(':id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get a claim by ID' })
  async findById(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const claim = await this.service.findById(id);
    await this.assertClaimAccess(req, claim, true);
    return claim;
  }

  @Put(':id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update an expense claim' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: UpdateReimbursementDto
  ) {
    const claim = await this.service.findById(id);
    await this.assertClaimAccess(req, claim, false);
    return this.service.update(id, dto);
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

  private isCompanyScopedViewer(req: AuthenticatedRequest) {
    return ['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'].includes(this.getRoleCode(req));
  }

  /**
   * Reimbursement has no companyId column (scoped only via employee.companyId), so the
   * Prisma tenant middleware does not auto-filter company/:companyId queries. Reject a
   * companyId param outside the actor's tenant; a genuine super-admin (null scope) may
   * target any company.
   */
  private assertCompanyScope(req: AuthenticatedRequest, companyId: string) {
    const actorCompanyId = resolveTenantScopeCompanyId(req.user);
    if (actorCompanyId !== null && companyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company reimbursement access is not allowed');
    }
  }

  /**
   * Assert the target employee belongs to the actor's company. Reimbursement has no companyId
   * column (scoped only via employee.companyId), so by-employee reads are not auto
   * tenant-filtered. A genuine super-admin (resolveTenantScopeCompanyId === null) may target any
   * company. NotFoundException is used on a cross-tenant id so existence is not leaked.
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
      throw new NotFoundException('Reimbursement not found');
    }
  }

  private async assertEmployeeActionAccess(req: AuthenticatedRequest, employeeId: string) {
    if (this.isCompanyScopedViewer(req)) {
      // Reimbursement has no companyId column (scoped only via employee.companyId), so the
      // Prisma tenant middleware does not auto-filter writes. A company-scoped admin
      // (HR_ADMIN/FINANCE_ADMIN) may only create/act on records for employees in their own
      // tenant; a genuine super-admin (resolveTenantScopeCompanyId === null) is unrestricted.
      await this.assertEmployeeInActorCompany(req, employeeId);
      return;
    }
    const ownEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    if (employeeId !== ownEmployeeId) {
      throw new ForbiddenException('You can only act on your own reimbursement record');
    }
  }

  private async assertClaimAccess(
    req: AuthenticatedRequest,
    claim: {
      employeeId?: string;
      employee?: { reportingManagerId?: string | null; companyId?: string | null };
    },
    allowManagerReportee: boolean
  ) {
    const roleCode = this.getRoleCode(req);
    if (['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'].includes(roleCode)) {
      // Reimbursement is not auto tenant-scoped (no companyId column). Bind elevated
      // admins to their own tenant; a genuine super-admin (null scope) is unrestricted.
      const actorCompanyId = resolveTenantScopeCompanyId(req.user);
      const claimCompanyId = String(claim.employee?.companyId || '').trim();
      if (actorCompanyId !== null && claimCompanyId && actorCompanyId !== claimCompanyId) {
        throw new ForbiddenException('Cross-company reimbursement access is not allowed');
      }
      return;
    }

    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    if (claim.employeeId === employeeId) {
      return;
    }

    if (
      allowManagerReportee &&
      roleCode === 'MANAGER' &&
      claim.employee?.reportingManagerId === employeeId
    ) {
      return;
    }

    throw new ForbiddenException('You do not have access to this reimbursement claim');
  }
}
