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
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PrismaService } from '../../common/prisma';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { StatutoryFilingType, PfRequestStatus, PfRequestType } from '@prisma/client';
import type { Response } from 'express';
import { SubmitResignationDto, ProcessResignationDto } from '../resignations/dto';
import { UpdateClearanceDto } from '../exit-clearances/dto';
import { MarkGeneratedDto, MarkDeliveredDto } from '../exit-documents/dto';

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly payrollService: PayrollService,
    private readonly prisma: PrismaService
  ) {}

  // ============================================
  // PAYROLL RUNS
  // ============================================

  @Get()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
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
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Create a new payroll run' })
  createPayrollRun(@Body() dto: CreatePayrollRunDto) {
    return this.payrollService.createPayrollRun(dto);
  }

  // FINANCE_MANAGER is a read-only finance role that holds the `payroll:read`
  // grant, but was excluded from every payroll controller — so its payroll pages
  // rendered and then 403'd on each request. Read routes only; every mutating
  // payroll route stays restricted to SUPER_ADMIN/FINANCE_ADMIN/HR_ADMIN.
  @Get('runs')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN', 'FINANCE_MANAGER')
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
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get a payroll run by ID' })
  findPayrollRunById(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.findPayrollRunById(id);
  }

  @Post('runs/:id/process')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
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
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Simulate payroll without persisting payslips' })
  simulatePayroll(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ProcessPayrollDto) {
    return this.payrollService.simulatePayroll(id, dto);
  }

  @Get('runs/:id/exceptions')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get payroll processing exceptions' })
  getPayrollExceptions(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.getPayrollExceptions(id);
  }

  @Post('runs/:id/bulk-corrections')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Save bulk payroll corrections for later processing' })
  saveBulkCorrections(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SavePayrollCorrectionsDto
  ) {
    return this.payrollService.savePayrollCorrections(id, dto);
  }

  @Post('runs/:id/lock')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Lock a processed payroll run before approval' })
  lockPayroll(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.lockPayroll(id);
  }

  @Post('runs/:id/approve')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Approve a processed payroll' })
  approvePayroll(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    return this.payrollService.approvePayroll(id, req.user.id);
  }

  @Post('runs/:id/pay')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Mark payroll as paid' })
  markAsPaid(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.markAsPaid(id);
  }

  @Post('runs/:id/reverse')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Reverse payroll and move run back to draft' })
  reversePayroll(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ReversePayrollDto
  ) {
    return this.payrollService.reversePayroll(id, req.user.id, dto.reason);
  }

  @Post('runs/:id/cancel')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Cancel a payroll run' })
  cancelPayroll(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.cancelPayroll(id);
  }

  // ============================================
  // STATUTORY COMPLIANCE
  // ============================================

  @Get('runs/:id/statutory-summary')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get statutory contribution summary for a payroll run' })
  getStatutorySummary(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.getStatutorySummary(id);
  }

  @Get('runs/:id/statutory-filings')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'List statutory filings generated for a payroll run' })
  listStatutoryFilings(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.listStatutoryFilings(id);
  }

  @Get('runs/:id/statutory-filings/:filingId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get statutory filing detail for a payroll run' })
  findStatutoryFilingById(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('filingId', ParseUUIDPipe) filingId: string
  ) {
    return this.payrollService.findStatutoryFilingById(id, filingId);
  }

  @Get('runs/:id/statutory-filings/:filingId/download')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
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
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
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
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Generate PF ECR filing data' })
  generatePfEcr(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.PF_ECR);
  }

  @Post('runs/:id/statutory/pf-challan')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Generate PF challan data' })
  generatePfChallan(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.PF_CHALLAN);
  }

  @Post('runs/:id/statutory/esi-challan')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Generate ESI challan data' })
  generateEsiChallan(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.ESI_CHALLAN);
  }

  @Post('runs/:id/statutory/pt-return')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Generate Professional Tax return data' })
  generatePtReturn(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.PT_RETURN);
  }

  @Post('runs/:id/statutory/lwf-return')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Generate Labour Welfare Fund return data' })
  generateLwfReturn(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.LWF_RETURN);
  }

  @Post('runs/:id/statutory/form-24q')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Generate Form 24Q quarterly TDS return data' })
  generateForm24Q(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.generateStatutoryFiling(id, StatutoryFilingType.FORM24Q);
  }

  @Post('runs/:id/statutory-filings/:filingId/filed')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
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
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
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
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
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
  @ApiOperation({ summary: 'Get my payslips' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  async getMyPayslips(
    @Request() req: AuthenticatedRequest,
    @Query('year', new DefaultValuePipe(0), ParseIntPipe) year?: number
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.payrollService.findEmployeePayslips(employeeId, year || undefined);
  }

  @Get('employee/:employeeId/payslips')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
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
  @ApiOperation({ summary: 'Get a payslip by ID' })
  async findPayslipById(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId);
    return payslip;
  }

  @Get('payslips/:id/summary')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get payslip YTD and tax summary' })
  async getPayslipSummary(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId);
    return this.payrollService.getPayslipSummary(id);
  }

  @Get('payslips/:id/comparison')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Compare payslip values with previous month' })
  async getPayslipComparison(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId);
    return this.payrollService.getPayslipComparison(id);
  }

  @Get('payslips/:id/mobile-view')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get compact mobile-friendly payslip payload' })
  async getPayslipMobileView(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId);
    return this.payrollService.getPayslipMobileView(id);
  }

  @Get('payslips/:id/download')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Download payslip PDF' })
  async downloadPayslip(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Query('password') password: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId);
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
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Generate bank disbursement file for a payroll run' })
  generateBankFile(@Param('id', ParseUUIDPipe) id: string, @Body() dto: GenerateBankFileDto) {
    return this.payrollService.generateBankDisbursementFile(id, dto);
  }

  @Post('runs/:id/payment-confirmations')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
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
  @ApiOperation({ summary: 'List failed payment records for a payroll run' })
  listFailedPayments(@Param('id', ParseUUIDPipe) id: string) {
    return this.payrollService.listFailedDisbursements(id);
  }

  @Post('payslips/:id/disbursement')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN')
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
  @ApiOperation({ summary: 'Email payslip PDF with optional template/language/password' })
  emailPayslip(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: EmailPayslipDto
  ) {
    return this.assertAndEmailPayslip(id, req, dto);
  }

  private async assertAndEmailPayslip(id: string, req: AuthenticatedRequest, dto: EmailPayslipDto) {
    const payslip = await this.payrollService.findPayslipById(id);
    await this.assertPayslipAccess(req, payslip.employeeId);
    return this.payrollService.sendPayslipByEmail(id, dto);
  }

  @Get('payslip-templates')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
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
  @ApiOperation({ summary: 'Get resignation, clearance, and exit-document readiness for F&F' })
  async getFnfOffboardingWorkspace(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest
  ) {
    await this.assertPayslipAccess(req, employeeId);
    return this.payrollService.getFnfOffboardingWorkspace(employeeId);
  }

  @Post('fnf/employee/:employeeId/resignation')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit resignation from the payroll F&F workspace' })
  submitFnfResignation(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: SubmitResignationDto
  ) {
    return this.payrollService.submitFnfResignation(employeeId, {
      submissionDate: dto.submissionDate,
      reason: dto.reason,
      reasonCategory: dto.reasonCategory,
      noticePeriodDays: dto.noticePeriodDays,
      requestedLWD: dto.requestedLWD,
    });
  }

  @Post('fnf/resignation/:resignationId/process')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve or reject resignation from the payroll F&F workspace' })
  processFnfResignation(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @Body() dto: ProcessResignationDto,
    @Request() req: AuthenticatedRequest
  ) {
    return this.payrollService.processFnfResignation(resignationId, dto, req.user.id);
  }

  @Put('fnf/clearances/:id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update exit clearance from the payroll F&F workspace' })
  updateFnfClearance(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClearanceDto,
    @Request() req: AuthenticatedRequest
  ) {
    return this.payrollService.updateFnfClearance(id, dto, req.user.id);
  }

  @Post('fnf/resignation/:resignationId/exit-documents/initialize')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Initialize exit documents from the payroll F&F workspace' })
  initializeFnfExitDocuments(@Param('resignationId', ParseUUIDPipe) resignationId: string) {
    return this.payrollService.initializeFnfExitDocuments(resignationId);
  }

  @Patch('fnf/exit-documents/:id/generated')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark exit document as generated from the payroll F&F workspace' })
  markFnfExitDocumentGenerated(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkGeneratedDto
  ) {
    return this.payrollService.markFnfExitDocumentGenerated(id, dto.fileUrl, dto.fileName);
  }

  @Patch('fnf/exit-documents/:id/delivered')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark exit document as delivered from the payroll F&F workspace' })
  markFnfExitDocumentDelivered(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkDeliveredDto
  ) {
    return this.payrollService.markFnfExitDocumentDelivered(id, dto.deliveryMode);
  }

  @Put('fnf/:id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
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

  private getRoleCode(req: AuthenticatedRequest) {
    const role = req.user?.role as { code?: string } | undefined;
    return String(role?.code || '')
      .trim()
      .toUpperCase();
  }

  private async assertPayslipAccess(req: AuthenticatedRequest, employeeId: string) {
    const roleCode = this.getRoleCode(req);
    if (['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'].includes(roleCode)) {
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
