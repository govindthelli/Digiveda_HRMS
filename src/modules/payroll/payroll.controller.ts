import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  Request,
  Res,
  StreamableFile,
  ParseUUIDPipe,
  ParseIntPipe,
  DefaultValuePipe,
  UseGuards,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { PayrollApprovalService } from './payroll-approval.service';
import { PayrollService } from './payroll.service';
import {
  CreatePayrollRunDto,
  ProcessPayrollDto,
  InitiateFullAndFinalDto,
  UpdateFullAndFinalDto,
  GenerateStatutoryFilingDto,
  MarkStatutoryFilingDto,
  GenerateBankFileDto,
  ReversePayrollDto,
  SavePayrollCorrectionsDto,
  ImportPaymentConfirmationsDto,
  EmailPayslipDto,
  UpsertPayslipTemplateDto,
  MarkPayslipDisbursementDto,
  MarkFullAndFinalPaidDto,
  ApproveFullAndFinalDto,
  UpsertStatutoryProfileDto,
  CreatePfRequestDto,
  UpdatePfRequestStatusDto,
  PayrollMakerCheckerDto,
  CancelPayrollDto,
  PayrollUnlockRequestDto,
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { ExactRoles } from '../../common/decorators/exact-roles.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PrismaService } from '../../common/prisma';
import { getEffectiveRoleCode } from '../../common/utils/access-control.util';
import {
  requireTenantScopeCompanyId,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';
import { StatutoryFilingType, PfRequestStatus, PfRequestType } from '@prisma/client';
import type { Response } from 'express';
import { SubmitResignationDto, ProcessResignationDto } from '../resignations/dto';
import { toResignationActor } from '../resignations/resignations.service';
import { UpdateClearanceDto } from '../exit-clearances/dto';
import { MarkGeneratedDto, MarkDeliveredDto } from '../exit-documents/dto';
import { toExitDocumentActorContext } from '../exit-documents/exit-documents.service';
import type { FnfOffboardingAccess } from './payroll-full-and-final.service';
import {
  PayrollActor,
  PayslipRecipientScope,
  isPayslipReleasedRunStatus,
} from './payroll-governance';

/** 403 message for a tenant-bound caller with no resolved company on the F&F offboarding routes. */
const FNF_OFFBOARDING_COMPANY_REQUIRED = 'Company context is required for F&F offboarding operations';

const PAYROLL_ADMIN_ROLES = ['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'];

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly payrollService: PayrollService,
    private readonly prisma: PrismaService,
    private readonly payrollApprovalService: PayrollApprovalService
  ) {}

  // ============================================
  // PAYROLL RUNS
  // ============================================

  @Get()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER')
  @RequirePermission('payroll.run.read')
  @ApiOperation({ summary: 'Legacy route: get payroll runs for a company' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'year', required: false, type: Number })
  findPayrollRunsLegacy(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('year', new DefaultValuePipe(0), ParseIntPipe) year?: number
  ) {
    return this.payrollService.findPayrollRuns(companyId, year || undefined);
  }

  @Post('runs')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_MANAGER')
  @RequirePermission('payroll.run.create')
  @ApiOperation({ summary: 'Create a new payroll run' })
  createPayrollRun(@Body() dto: CreatePayrollRunDto, @Request() req: AuthenticatedRequest) {
    return this.payrollService.createPayrollRun(dto, req.user.id);
  }

  // FINANCE_MANAGER is a read-only finance role that holds the `payroll:read`
  // grant, but was excluded from every payroll controller — so its payroll pages
  // rendered and then 403'd on each request. Read routes only; every mutating
  // payroll route stays restricted to SUPER_ADMIN/FINANCE_ADMIN/HR_ADMIN.
  @Get('runs')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER')
  @RequirePermission('payroll.run.read')
  @ApiOperation({ summary: 'Get all payroll runs for a company' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'year', required: false, type: Number })
  findPayrollRuns(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('year', new DefaultValuePipe(0), ParseIntPipe) year?: number
  ) {
    return this.payrollService.findPayrollRuns(companyId, year || undefined);
  }

  @Get('runs/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER')
  @RequirePermission('payroll.run.read')
  @ApiOperation({ summary: 'Get a payroll run by ID' })
  findPayrollRunById(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    return this.payrollService.findPayrollRunDetail(id, {
      roleCode: getEffectiveRoleCode(req.user?.role),
      companyId: resolveTenantScopeCompanyId(req.user),
    });
  }

  @Post('runs/:id/process')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_MANAGER')
  @RequirePermission('payroll.run.process')
  @ApiOperation({ summary: 'Process payroll - generate payslips' })
  processPayroll(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ProcessPayrollDto
  ) {
    return this.payrollService.queuePayrollProcessing(id, dto, req.user.id);
  }

  @Post('runs/:id/simulate')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.run.simulate')
  @ApiOperation({ summary: 'Simulate payroll without persisting payslips' })
  simulatePayroll(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ProcessPayrollDto) {
    return this.payrollService.simulatePayroll(id, dto);
  }

  @Get('runs/:id/exceptions')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER')
  @RequirePermission('payroll.run.read')
  @ApiOperation({ summary: 'Get payroll processing exceptions' })
  getPayrollExceptions(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.getPayrollExceptions(id);
  }

  @Post('runs/:id/bulk-corrections')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.run.correct')
  @ApiOperation({ summary: 'Save bulk payroll corrections for later processing' })
  saveBulkCorrections(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SavePayrollCorrectionsDto,
    @Request() req: AuthenticatedRequest
  ) {
    return this.payrollService.savePayrollCorrections(id, dto, req.user.id);
  }

  @Post('runs/:id/submit')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('HR_MANAGER')
  @RequirePermission('payroll.run.submit')
  @ApiOperation({ summary: 'HR manager submits a processed run for HR admin verification' })
  submitPayrollRun(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayrollMakerCheckerDto
  ) {
    return this.payrollApprovalService.submit(id, this.toFlowActor(req), dto?.overrideReason);
  }

  @Post('runs/:id/hr-verify')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('HR_ADMIN')
  @RequirePermission('payroll.run.verify')
  @ApiOperation({ summary: 'HR admin verifies a submitted payroll run' })
  verifyPayrollRun(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayrollMakerCheckerDto
  ) {
    return this.payrollApprovalService.verify(id, this.toFlowActor(req), dto?.overrideReason);
  }

  @Post('runs/:id/final-approve')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN')
  @RequirePermission('payroll.run.approve')
  @ApiOperation({ summary: 'Super admin final approval after HR verification' })
  finalApprovePayrollRun(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayrollMakerCheckerDto
  ) {
    return this.payrollApprovalService.finalApprove(id, this.toFlowActor(req), dto?.overrideReason);
  }

  @Post('runs/:id/hierarchy-reject')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.run.approve')
  @ApiOperation({ summary: 'Reject a run back to PROCESSED with a mandatory reason' })
  rejectPayrollHierarchy(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayrollUnlockRequestDto
  ) {
    return this.payrollApprovalService.reject(id, this.toFlowActor(req), dto.reason);
  }

  @Get('runs/:id/approval-timeline')
  @UseGuards(RolesGuard)
  @Roles('HR_MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'FINANCE_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.run.read')
  @ApiOperation({ summary: 'Append-only approval timeline for a payroll run' })
  payrollApprovalTimeline(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollApprovalService.timeline(id);
  }

  @Post('runs/:id/lock')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.run.lock')
  @ApiOperation({ summary: 'Lock a processed payroll run before approval' })
  lockPayroll(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    return this.payrollService.lockPayroll(id, req.user.id);
  }

  @Post('runs/:id/unlock-request')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.run.unlock')
  @ApiOperation({ summary: 'Request unlocking a locked processed run (needs a second approver)' })
  requestPayrollUnlock(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayrollUnlockRequestDto
  ) {
    return this.payrollService.requestPayrollUnlock(id, req.user.id, dto.reason);
  }

  @Post('runs/:id/unlock')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.run.unlock')
  @ApiOperation({ summary: 'Approve a pending unlock request (must be a different user)' })
  approvePayrollUnlock(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    return this.payrollService.approvePayrollUnlock(id, req.user.id);
  }

  @Post('runs/:id/unfreeze-verification')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN')
  @RequirePermission('payroll.run.unlock')
  @ApiOperation({
    summary:
      'Super admin unfreezes inputs after HR verification (logged to payroll approval timeline)',
  })
  unfreezeVerifiedPayrollRun(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayrollUnlockRequestDto
  ) {
    return this.payrollApprovalService.unlock(id, this.toFlowActor(req), dto.reason);
  }

  @Post('runs/:id/approve')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN')
  @RequirePermission('payroll.run.approve')
  @ApiOperation({ summary: 'Final approval. Allowed only after HR admin verification.' })
  approvePayroll(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayrollMakerCheckerDto
  ) {
    return this.payrollService.approvePayroll(id, this.toPayrollActor(req), dto?.overrideReason);
  }

  @Post('runs/:id/pay')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.run.pay')
  @ApiOperation({ summary: 'Mark an approved payroll run as paid' })
  markAsPaid(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayrollMakerCheckerDto
  ) {
    return this.payrollService.markAsPaid(id, this.toPayrollActor(req), dto?.overrideReason);
  }

  @Post('runs/:id/reverse')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN')
  @RequirePermission('payroll.run.reverse')
  @ApiOperation({
    summary:
      'Reverse payroll. An APPROVED run moves back to draft; a PAID run is cancelled and its payslips are kept as reversed history',
  })
  reversePayroll(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ReversePayrollDto
  ) {
    return this.payrollService.reversePayroll(
      id,
      req.user.id,
      dto.reason,
      getEffectiveRoleCode(req.user?.role)
    );
  }

  @Post('runs/:id/cancel')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.run.cancel')
  @ApiOperation({ summary: 'Cancel a payroll run' })
  cancelPayroll(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: CancelPayrollDto
  ) {
    return this.payrollService.cancelPayroll(
      id,
      req.user.id,
      dto?.reason,
      getEffectiveRoleCode(req.user?.role)
    );
  }

  // ============================================
  // STATUTORY COMPLIANCE
  // ============================================

  @Get('runs/:id/statutory-summary')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.statutory.read')
  @ApiOperation({ summary: 'Get statutory contribution summary for a payroll run' })
  getStatutorySummary(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.getStatutorySummary(id);
  }

  @Get('runs/:id/statutory-filings')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.statutory.read')
  @ApiOperation({ summary: 'List statutory filings generated for a payroll run' })
  listStatutoryFilings(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.listStatutoryFilings(id);
  }

  @Get('runs/:id/statutory-filings/:filingId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.statutory.read')
  @ApiOperation({ summary: 'Get statutory filing detail for a payroll run' })
  findStatutoryFilingById(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('filingId', ParseUUIDPipe) filingId: string
  ) {
    return this.payrollService.findStatutoryFilingById(id, filingId);
  }

  @Get('runs/:id/statutory-filings/:filingId/download')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.statutory.read')
  @ApiOperation({ summary: 'Download statutory filing artifact as JSON' })
  async downloadStatutoryFiling(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('filingId', ParseUUIDPipe) filingId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const result = await this.payrollService.downloadStatutoryFilingArtifact(id, filingId);
    res.set({
      'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.fileName}"`,
      'Content-Length': result.buffer.length.toString(),
    });
    return new StreamableFile(result.buffer);
  }

  @Post('runs/:id/statutory-filings')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Generate statutory filing artifact for a payroll run' })
  generateStatutoryFiling(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GenerateStatutoryFilingDto
  ) {
    return this.payrollService.generateStatutoryFiling(id, dto.filingType, {
      dueDate: dto.dueDate,
      referenceNumber: dto.referenceNumber,
      remarks: dto.remarks,
    });
  }

  @Post('runs/:id/statutory/pf-ecr')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Generate PF ECR filing data' })
  generatePfEcr(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.PF_ECR);
  }

  @Post('runs/:id/statutory/pf-challan')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Generate PF challan data' })
  generatePfChallan(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.PF_CHALLAN);
  }

  @Post('runs/:id/statutory/esi-challan')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Generate ESI challan data' })
  generateEsiChallan(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.ESI_CHALLAN);
  }

  @Post('runs/:id/statutory/pt-return')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Generate Professional Tax return data' })
  generatePtReturn(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.PT_RETURN);
  }

  @Post('runs/:id/statutory/lwf-return')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Generate Labour Welfare Fund return data' })
  generateLwfReturn(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.LWF_RETURN);
  }

  @Post('runs/:id/statutory/form-24q')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Generate Form 24Q quarterly TDS return data' })
  generateForm24Q(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.FORM24Q);
  }

  @Post('runs/:id/statutory-filings/:filingId/filed')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Mark generated statutory filing as filed' })
  markStatutoryFilingAsFiled(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('filingId', ParseUUIDPipe) filingId: string,
    @Body() dto: MarkStatutoryFilingDto
  ) {
    return this.payrollService.markStatutoryFilingAsFiled(id, filingId, {
      referenceNumber: dto.referenceNumber,
      remarks: dto.remarks,
    });
  }

  @Get('runs/:id/minimum-wage-check')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.statutory.read')
  @ApiOperation({ summary: 'Validate payroll against minimum wage floors by state' })
  @ApiQuery({
    name: 'floors',
    required: false,
    description:
      'JSON object of state wage floors. Example: {"Karnataka":15000,"Maharashtra":16500,"DEFAULT":14000}',
    type: String,
  })
  validateMinimumWage(@Param('id', ParseUUIDPipe) id: string, @Query('floors') floors?: string) {
    let floorByState: Record<string, number> | undefined;
    if (floors) {
      try {
        const parsed = JSON.parse(floors) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Invalid minimum wage map');
        }
        floorByState = Object.entries(parsed as Record<string, unknown>).reduce(
          (acc, [key, value]) => {
            const numeric = Number(value);
            if (Number.isFinite(numeric) && numeric >= 0) {
              acc[key] = numeric;
            }
            return acc;
          },
          {} as Record<string, number>
        );
      } catch {
        throw new BadRequestException('Invalid floors JSON');
      }
    }

    return this.payrollService.validateMinimumWages(id, floorByState);
  }

  @Get('employee/:employeeId/statutory-profile')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.statutory.read')
  @ApiOperation({ summary: 'Get employee statutory identifiers (UAN, ESI IP, PF)' })
  async getStatutoryProfile(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.payrollService.getEmployeeStatutoryProfile(employeeId);
  }

  @Put('employee/:employeeId/statutory-profile')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.statutory.manage')
  @ApiOperation({ summary: 'Create/update employee statutory identifiers (UAN, ESI IP, PF)' })
  async upsertStatutoryProfile(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Body() body: UpsertStatutoryProfileDto
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.payrollService.upsertEmployeeStatutoryProfile(employeeId, body);
  }

  @Post('employee/:employeeId/pf-requests')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.pf.request')
  @ApiOperation({ summary: 'Create PF Form request (Form 13/19/31)' })
  createPfRequest(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Body() body: CreatePfRequestDto
  ) {
    return this.assertAndCreatePfRequest(employeeId, req, body);
  }

  private async assertAndCreatePfRequest(
    employeeId: string,
    req: AuthenticatedRequest,
    body: CreatePfRequestDto
  ) {
    await this.assertPayslipAccess(req, employeeId);
    return this.payrollService.createPfRequest(employeeId, body);
  }

  @Get('pf-requests')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.pf.read')
  @ApiOperation({ summary: 'List PF form requests' })
  @ApiQuery({ name: 'employeeId', required: false, type: String })
  @ApiQuery({ name: 'requestType', required: false, enum: PfRequestType })
  @ApiQuery({ name: 'status', required: false, enum: PfRequestStatus })
  listPfRequests(
    @Request() req: AuthenticatedRequest,
    @Query('employeeId') employeeId?: string,
    @Query('requestType') requestType?: PfRequestType,
    @Query('status') status?: PfRequestStatus
  ) {
    return this.payrollService.listPfRequests(
      { employeeId, requestType, status },
      resolveTenantScopeCompanyId(req.user)
    );
  }

  @Post('pf-requests/:id/status')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.pf.manage')
  @ApiOperation({ summary: 'Update PF form request status' })
  updatePfRequestStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() body: UpdatePfRequestStatusDto
  ) {
    return this.payrollService.updatePfRequestStatus(
      id,
      body,
      resolveTenantScopeCompanyId(req.user)
    );
  }

  @Get('gratuity-liability-report')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN', 'FINANCE_MANAGER')
  @RequirePermission('payroll.run.read')
  @ApiOperation({ summary: 'Generate gratuity liability report for finance' })
  @ApiQuery({ name: 'companyId', required: true, type: String })
  getGratuityLiabilityReport(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Request() req: AuthenticatedRequest
  ) {
    this.assertCompanyScope(req, companyId);
    return this.payrollService.generateGratuityLiabilityReport(companyId);
  }

  // ============================================
  // PAYSLIPS
  // ============================================

  @Get('my-payslips')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.read')
  @ApiOperation({ summary: 'Get my payslips (APPROVED and PAID runs only)' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  async getMyPayslips(
    @Request() req: AuthenticatedRequest,
    @Query('year', new DefaultValuePipe(0), ParseIntPipe) year?: number
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.payrollService.findEmployeePayslips(employeeId, year || undefined, {
      releasedOnly: true,
    });
  }

  @Get('employee/:employeeId/payslips')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.read')
  @ApiOperation({ summary: 'Get payslips for an employee (HR)' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  async findEmployeePayslips(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('year', new DefaultValuePipe(0), ParseIntPipe) year?: number
  ) {
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.payrollService.findEmployeePayslips(employeeId, year || undefined);
  }

  @Get('payslips/:id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.read')
  @ApiOperation({ summary: 'Get a payslip by ID' })
  async findPayslipById(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId, payslip.payrollRun?.status);
    return payslip;
  }

  @Get('payslips/:id/summary')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.read')
  @ApiOperation({ summary: 'Get payslip YTD and tax summary' })
  async getPayslipSummary(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId, payslip.payrollRun?.status);
    return this.payrollService.getPayslipSummary(id);
  }

  @Get('payslips/:id/comparison')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.read')
  @ApiOperation({ summary: 'Compare payslip values with previous month' })
  async getPayslipComparison(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId, payslip.payrollRun?.status);
    return this.payrollService.getPayslipComparison(id);
  }

  @Get('payslips/:id/mobile-view')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.read')
  @ApiOperation({ summary: 'Get compact mobile-friendly payslip payload' })
  async getPayslipMobileView(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId, payslip.payrollRun?.status);
    return this.payrollService.getPayslipMobileView(id);
  }

  @Get('payslips/:id/download')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.read')
  @ApiOperation({ summary: 'Download payslip PDF' })
  async downloadPayslip(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Query('password') password: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId, payslip.payrollRun?.status);
    const result = await this.payrollService.generatePayslipPdf(id, password);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${result.fileName}"`,
      'Content-Length': result.buffer.length.toString(),
    });
    return new StreamableFile(result.buffer);
  }

  @Post('runs/:id/bank-file')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.bankfile.generate')
  @ApiOperation({ summary: 'Generate bank disbursement file for an APPROVED payroll run' })
  generateBankFile(@Param('id', ParseUUIDPipe) id: string, @Body() dto: GenerateBankFileDto) {
    return this.payrollService.generateBankDisbursementFile(id, dto);
  }

  @Post('runs/:id/payment-confirmations')
  @UseGuards(RolesGuard)
  @ExactRoles()
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.payment.manage')
  @ApiOperation({ summary: 'Import payment confirmations for a payroll run' })
  importPaymentConfirmations(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ImportPaymentConfirmationsDto
  ) {
    return this.payrollService.importPaymentConfirmations(id, dto.confirmations);
  }

  @Get('runs/:id/failed-payments')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @RequirePermission('payroll.run.read')
  @ApiOperation({ summary: 'List failed payment records for a payroll run' })
  listFailedPayments(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.listFailedDisbursements(id);
  }

  @Post('payslips/:id/disbursement')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.payment.manage')
  @ApiOperation({ summary: 'Mark payslip disbursement status (cash/cheque/success/failed)' })
  async markPayslipDisbursement(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: MarkPayslipDisbursementDto
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId);
    return this.payrollService.markPayslipDisbursement(id, dto);
  }

  @Post('payslips/:id/email')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.email')
  @ApiOperation({ summary: 'Email payslip PDF with optional template/language/password' })
  emailPayslip(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: EmailPayslipDto
  ) {
    return this.assertAndEmailPayslip(id, req, dto);
  }

  /**
   * Access is checked here (own payslip, or same company for payroll admins). The service
   * then refuses unreleased or reversed payslips and any address not on the employee's record.
   * The recipient scope is decided by the caller's role, never by the request body.
   */
  private async assertAndEmailPayslip(id: string, req: AuthenticatedRequest, dto: EmailPayslipDto) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId, payslip.payrollRun?.status);
    const recipientScope: PayslipRecipientScope = PAYROLL_ADMIN_ROLES.includes(
      this.getRoleCode(req)
    )
      ? 'ON_FILE'
      : 'WORK_EMAIL';
    return this.payrollService.sendPayslipByEmail(id, {
      to: dto.to,
      password: dto.password,
      templateCode: dto.templateCode,
      languageCode: dto.languageCode,
      recipientScope,
    });
  }

  @Get('payslip-templates')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.template.read')
  @ApiOperation({ summary: 'List payslip templates' })
  @ApiQuery({ name: 'companyId', required: false, type: String })
  @ApiQuery({ name: 'languageCode', required: false, type: String })
  listPayslipTemplates(
    @Query('companyId') companyId?: string,
    @Query('languageCode') languageCode?: string
  ) {
    return this.payrollService.listPayslipTemplates(companyId, languageCode);
  }

  @Post('payslip-templates')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.template.manage')
  @ApiOperation({ summary: 'Create or update payslip template' })
  upsertPayslipTemplate(@Body() dto: UpsertPayslipTemplateDto) {
    return this.payrollService.upsertPayslipTemplate(dto);
  }

  // ============================================
  // FULL & FINAL
  // ============================================

  @Post('fnf')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.create')
  @ApiOperation({ summary: 'Initiate Full & Final settlement' })
  async initiateFullAndFinal(
    @Body() dto: InitiateFullAndFinalDto,
    @Request() req: AuthenticatedRequest
  ) {
    await this.assertEmployeeInActorCompany(req, dto.employeeId);
    return this.payrollService.initiateFullAndFinal(dto);
  }

  @Get('fnf/employee/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.read')
  @ApiOperation({ summary: 'Get F&F details for an employee' })
  async findFullAndFinalByEmployee(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest
  ) {
    await this.assertPayslipAccess(req, employeeId);
    return this.payrollService.findFullAndFinalByEmployee(employeeId);
  }

  @Get('fnf/employee/:employeeId/offboarding')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.read')
  @ApiOperation({ summary: 'Get resignation, clearance, and exit-document readiness for F&F' })
  async getFnfOffboardingWorkspace(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest
  ) {
    await this.assertPayslipAccess(req, employeeId);
    return this.payrollService.getFnfOffboardingWorkspace(
      employeeId,
      this.toFnfOffboardingAccess(req)
    );
  }

  @Post('fnf/employee/:employeeId/resignation')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.manage')
  @ApiOperation({ summary: 'Submit resignation from the payroll F&F workspace' })
  async submitFnfResignation(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: SubmitResignationDto,
    @Request() req: AuthenticatedRequest
  ) {
    // Fail closed: a tenant-bound caller with no resolved company gets 403, even for an
    // own submission. Only a platform super-admin passes with no company.
    requireTenantScopeCompanyId(req.user, FNF_OFFBOARDING_COMPANY_REQUIRED);
    // Another company's employee gives 404 before the resignation access rule runs.
    await this.assertEmployeeInActorCompany(req, employeeId);
    return this.payrollService.submitFnfResignation(
      employeeId,
      {
        submissionDate: dto.submissionDate,
        reason: dto.reason,
        reasonCategory: dto.reasonCategory,
        noticePeriodDays: dto.noticePeriodDays,
        requestedLWD: dto.requestedLWD,
      },
      toResignationActor(req.user)
    );
  }

  @Post('fnf/resignation/:resignationId/process')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.manage')
  @ApiOperation({ summary: 'Approve or reject resignation from the payroll F&F workspace' })
  processFnfResignation(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @Body() dto: ProcessResignationDto,
    @Request() req: AuthenticatedRequest
  ) {
    // The service checks the company scope first (403 with no resolved company, 404 for
    // another company's resignation), then the manage rule (403 for FINANCE_ADMIN).
    return this.payrollService.processFnfResignation(
      resignationId,
      dto,
      req.user.id,
      toResignationActor(req.user)
    );
  }

  @Put('fnf/clearances/:id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.manage')
  @ApiOperation({ summary: 'Update exit clearance from the payroll F&F workspace' })
  updateFnfClearance(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClearanceDto,
    @Request() req: AuthenticatedRequest
  ) {
    // Fail closed: a tenant-bound caller with no resolved company gets 403. Only a
    // platform super-admin passes with no company (unscoped).
    const companyId = requireTenantScopeCompanyId(req.user, FNF_OFFBOARDING_COMPANY_REQUIRED);
    // The department rule uses the same effective role code RolesGuard just checked
    // (effectiveCode -> systemKey -> code). The JWT strategy already sets `role.code` to
    // the effective code, so this equals getRoleCode(req) for a signed-in user; it only
    // differs for a request user built without that normalization.
    const roleCode = getEffectiveRoleCode(req.user?.role);
    return this.payrollService.updateFnfClearance(id, dto, req.user.id, companyId, roleCode);
  }

  @Post('fnf/resignation/:resignationId/exit-documents/initialize')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.manage')
  @ApiOperation({ summary: 'Initialize exit documents from the payroll F&F workspace' })
  initializeFnfExitDocuments(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @Request() req: AuthenticatedRequest
  ) {
    // 403 with no resolved company, then 400 with no userId, then 404 for another
    // company's resignation, all before any write. No role check beyond @Roles (Q4).
    return this.payrollService.initializeFnfExitDocuments(
      resignationId,
      this.toFnfOffboardingAccess(req)
    );
  }

  @Patch('fnf/exit-documents/:id/generated')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.manage')
  @ApiOperation({ summary: 'Mark exit document as generated from the payroll F&F workspace' })
  markFnfExitDocumentGenerated(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkGeneratedDto,
    @Request() req: AuthenticatedRequest
  ) {
    // 403 with no resolved company, then 400 with no userId, then 404 for another
    // company's document, all before any upload or write. No role check beyond @Roles (Q4).
    return this.payrollService.markFnfExitDocumentGenerated(
      id,
      dto.fileUrl,
      dto.fileName,
      this.toFnfOffboardingAccess(req)
    );
  }

  @Patch('fnf/exit-documents/:id/delivered')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.manage')
  @ApiOperation({ summary: 'Mark exit document as delivered from the payroll F&F workspace' })
  markFnfExitDocumentDelivered(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkDeliveredDto,
    @Request() req: AuthenticatedRequest
  ) {
    // 403 with no resolved company, then 400 with no userId, then 404 for another
    // company's document, all before any write. No role check beyond @Roles (Q4).
    return this.payrollService.markFnfExitDocumentDelivered(
      id,
      dto.deliveryMode,
      this.toFnfOffboardingAccess(req)
    );
  }

  @Put('fnf/:id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.fnf.manage')
  @ApiOperation({ summary: 'Update F&F settlement details' })
  async updateFullAndFinal(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: UpdateFullAndFinalDto
  ) {
    await this.assertFnfAccess(req, id);
    return this.payrollService.updateFullAndFinal(id, dto);
  }

  @Post('fnf/:id/approve')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.fnf.approve')
  @ApiOperation({ summary: 'Approve F&F settlement' })
  async approveFullAndFinal(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() body: ApproveFullAndFinalDto
  ) {
    await this.assertFnfAccess(req, id);
    return this.payrollService.approveFullAndFinal(id, req.user.id, body.comments);
  }

  @Post('fnf/:id/pay')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @RequirePermission('payroll.fnf.approve')
  @ApiOperation({ summary: 'Mark F&F settlement payout as completed' })
  async payFullAndFinal(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() body: MarkFullAndFinalPaidDto
  ) {
    await this.assertFnfAccess(req, id);
    return this.payrollService.markFullAndFinalAsPaid(id, body.payoutReference);
  }

  @Post('fnf/:id/complete')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @RequirePermission('payroll.fnf.manage')
  @ApiOperation({ summary: 'Complete F&F after payout and clearances, and generate exit docs' })
  async completeFullAndFinal(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    await this.assertFnfAccess(req, id);
    return this.payrollService.completeFullAndFinal(id);
  }

  // ============================================
  // HELPER METHODS
  // ============================================

  private async getEmployeeIdFromUser(userId: string): Promise<string> {
    const employee = await this.prisma.employee.findFirst({
      where: { userId },
    });
    if (!employee) {
      throw new NotFoundException('Employee record not found for user');
    }
    return employee.id;
  }

  /**
   * Map the request user to the caller context the F&F offboarding wrappers pass to the
   * owning offboarding services: the resignation actor, the fail-closed tenant scope
   * (`null` only for a platform super-admin; 403 for a tenant-bound caller with no
   * resolved company) and the signed-URL context. Pure mapping: no Prisma, no query.
   */
  private toFnfOffboardingAccess(req: AuthenticatedRequest): FnfOffboardingAccess {
    return {
      actor: toResignationActor(req.user),
      companyId: requireTenantScopeCompanyId(req.user, FNF_OFFBOARDING_COMPANY_REQUIRED),
      ctx: toExitDocumentActorContext(req.user),
    };
  }

  private toFlowActor(req: AuthenticatedRequest) {
    return {
      userId: req.user.id,
      roleCode: this.getRoleCode(req),
      username: (req.user as { username?: string | null }).username || req.user.email,
    };
  }

  private toPayrollActor(req: AuthenticatedRequest): PayrollActor {
    return {
      userId: req.user.id,
      roleCode: this.getRoleCode(req),
      isSuperAdmin: Boolean((req.user as { isSuperAdmin?: boolean }).isSuperAdmin),
    };
  }

  private getRoleCode(req: AuthenticatedRequest) {
    const role = req.user?.role as { code?: string } | undefined;
    return String(role?.code || '')
      .trim()
      .toUpperCase();
  }

  /**
   * Admins see any payslip in their company. Everyone else sees only their own, and only
   * once the run is released (APPROVED or PAID); an unreleased one is reported as missing.
   */
  private async assertPayslipAccess(
    req: AuthenticatedRequest,
    employeeId: string,
    runStatus?: unknown
  ) {
    const roleCode = this.getRoleCode(req);
    if (PAYROLL_ADMIN_ROLES.includes(roleCode)) {
      // Payslip/EmployeeSalary/PfRequest are not auto tenant-scoped (no companyId column;
      // scoped only via employee.companyId). Bind elevated admins to their own tenant so
      // they cannot read/mutate another company's records by enumerating ids. A genuine
      // super-admin (null scope) is unrestricted.
      await this.assertEmployeeInActorCompany(req, employeeId);
      return;
    }
    const ownEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    if (employeeId !== ownEmployeeId) {
      throw new ForbiddenException('You do not have access to this payroll record');
    }
    if (runStatus !== undefined && !isPayslipReleasedRunStatus(runStatus)) {
      throw new NotFoundException('Payslip not found');
    }
  }

  /**
   * Assert a Full & Final settlement belongs to the actor's company. FullAndFinal has no
   * companyId column (it is not in MULTI_TENANT_MODELS) and is tenant-scoped only via its
   * employee relation, so by-id mutating routes must load the owning employee's company and
   * compare it to the actor's tenant. NotFound on a cross-tenant id avoids existence leakage;
   * a genuine super-admin (null scope) is unrestricted.
   */
  private async assertFnfAccess(req: AuthenticatedRequest, fnfId: string) {
    const fnf = await this.prisma.fullAndFinal.findUnique({
      where: { id: fnfId },
      select: { employee: { select: { companyId: true } } },
    });
    if (!fnf) {
      throw new NotFoundException('Full & Final record not found');
    }
    const actorCompanyId = resolveTenantScopeCompanyId(req.user);
    if (actorCompanyId !== null && fnf.employee?.companyId !== actorCompanyId) {
      throw new NotFoundException('Full & Final record not found');
    }
  }

  /**
   * Assert the target employee belongs to the actor's company for models that the Prisma
   * tenant middleware does not auto-scope. Returns immediately for a genuine super-admin
   * (resolveTenantScopeCompanyId === null). Uses NotFoundException on a cross-tenant id so
   * existence is not leaked.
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
      throw new NotFoundException('Employee record not found');
    }
  }

  /**
   * Reject a companyId report/query param that is outside the actor's tenant. A genuine
   * super-admin (resolveTenantScopeCompanyId === null) may target any company.
   */
  private assertCompanyScope(req: AuthenticatedRequest, companyId: string) {
    const actorCompanyId = resolveTenantScopeCompanyId(req.user);
    if (actorCompanyId !== null && companyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company payroll access is not allowed');
    }
  }
}
