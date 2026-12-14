import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma';
import { shouldRunBackgroundJob } from '../../common/utils/background-jobs.util';
import {
  DEFAULT_APP_LOCALE,
  normalizeLocaleCode,
  resolveCompanyDefaultCurrency,
  resolveCompanyLocale,
} from '../../common/utils/locale.util';
import { STATUTORY_GRATUITY_CAP } from '../../common/utils/statutory-benefits.constants';
import { StatutoryRatesService } from './statutory-rates.service';
import {
  calendarDateFallsInPeriod,
  calendarDateKey,
  employmentWindow,
  payrollTaxInstallment,
  projectAnnualEarnings,
  remainingFullSalaryMonths,
} from './payroll-salary-period';
import {
  CreatePayrollRunDto,
  ProcessPayrollDto,
  InitiateFullAndFinalDto,
  UpdateFullAndFinalDto,
} from './dto';
import {
  PayrollStatus,
  FnFStatus,
  LoanStatus,
  RequestStatus,
  ReimbursementStatus,
  ReimbursementPayoutMode,
  AdvanceStatus,
  StatutoryFilingType,
  StatutoryFilingStatus,
  PayrollCycleType,
  DisbursementStatus,
  PfRequestStatus,
  PfRequestType,
  ClearanceStatus,
  ResignationStatus,
  PayrollProcessingJobStatus,
  Prisma,
  WebhookEventType,
} from '@prisma/client';
import PDFDocument from 'pdfkit';
import { EmailService } from '../email/email.service';
import { ResignationsService } from '../resignations/resignations.service';
import type { ResignationActor } from '../resignations/resignations.service';
import { ExitClearancesService } from '../exit-clearances/exit-clearances.service';
import { ExitDocumentsService } from '../exit-documents/exit-documents.service';
import type { ExitDocumentActorContext } from '../exit-documents/exit-documents.service';
import { ProcessResignationDto, SubmitResignationDto } from '../resignations/dto';
import { UpdateClearanceDto } from '../exit-clearances/dto';
import { WebhooksService } from '../webhooks/webhooks.service';

/**
 * Caller context for the payroll F&F offboarding wrappers, built by
 * `PayrollController.toFnfOffboardingAccess(req)` and passed through to the
 * owning offboarding services:
 *  - `actor`: resignation actor (identity, role, company) for `ResignationsService`.
 *  - `companyId`: fail-closed tenant scope for clearances and exit documents;
 *    `null` only for a platform super-admin.
 *  - `ctx`: signed-URL context (`userId`, `companyId`, `sessionId`) for exit documents.
 */
export type FnfOffboardingAccess = {
  actor: ResignationActor;
  companyId: string | null;
  ctx: ExitDocumentActorContext;
};

type SalaryComponentSnapshot = {
  componentId: string;
  monthlyAmount: Prisma.Decimal | number;
  component: {
    id: string;
    code: string;
    name: string;
    componentType: 'EARNING' | 'DEDUCTION' | 'REIMBURSEMENT';
  };
};

type PayrollComputationEntry = {
  employeeId: string;
  totalDays: number;
  presentDays: number;
  leaveDays: number;
  lopDays: number;
  grossEarnings: number;
  totalDeductions: number;
  netPay: number;
  pfEmployee: number;
  pfEmployer: number;
  esiEmployee: number;
  esiEmployer: number;
  lwfEmployee: number;
  professionalTax: number;
  tds: number;
  loanEMI: number;
  advanceRecovery: number;
  reimbursementPayout: number;
  variablePay: number;
  arrearsPay: number;
  overtimePay: number;
  items: Array<{
    componentId: string;
    componentType: 'EARNING' | 'DEDUCTION' | 'REIMBURSEMENT';
    componentName: string;
    amount: number;
  }>;
  reimbursementIds: string[];
  overtimeRequestIds: string[];
};

type PayrollComputationResult = {
  entries: PayrollComputationEntry[];
  totals: {
    totalGross: number;
    totalDeductions: number;
    totalNet: number;
    totalPF: number;
    totalESI: number;
    totalPT: number;
    totalTDS: number;
  };
};

type PayrollProcessingJobSnapshot = {
  id: string;
  status: PayrollProcessingJobStatus;
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt: Date;
  lastAttemptAt: Date | null;
  completedAt: Date | null;
  errorMessage: string | null;
  requestedById: string | null;
  createdAt: Date;
  updatedAt: Date;
};

import { PayrollStatutoryService } from './payroll-statutory.service';

export abstract class PayrollFullAndFinalService extends PayrollStatutoryService {
  /**
   * Round actual fractional years of service to the statutory completed-years count used by the
   * Payment of Gratuity Act, 1972: any trailing part-year of 6 months or more counts as a full
   * additional year, otherwise it is dropped (e.g. 5.6y → 6, 5.4y → 5, 10y → 10).
   */
  protected roundGratuityYearsOfService(actualYearsOfService: number): number {
    if (!Number.isFinite(actualYearsOfService) || actualYearsOfService <= 0) {
      return 0;
    }
    const completedYears = Math.floor(actualYearsOfService);
    const partYear = actualYearsOfService - completedYears;
    return partYear >= 0.5 ? completedYears + 1 : completedYears;
  }

  /**
   * Payroll F&F offboarding workspace for one employee. The resignation view comes first:
   * `ResignationsService.getFnfWorkspaceView` does the company-scope and view check (full,
   * owner or finance view; 403 for anyone else). The clearance summary and the exit
   * documents are then read in the caller's company, with stored files signed for the
   * caller's user and session. A NotFoundException (no resignation, or another company's
   * row) returns the null shape; a ForbiddenException propagates.
   */
  async getFnfOffboardingWorkspace(employeeId: string, access: FnfOffboardingAccess) {
    try {
      const { resignation, noticeCalculation } =
        await this.resignationsService.getFnfWorkspaceView(employeeId, access.actor);
      const [clearanceSummary, exitDocuments] = await Promise.all([
        this.exitClearancesService.getClearanceSummary(resignation.id, access.companyId),
        this.exitDocumentsService.findByResignation(
          resignation.id,
          access.companyId,
          access.ctx
        ),
      ]);

      return {
        employeeId,
        resignation,
        noticeCalculation,
        clearanceSummary,
        exitDocuments,
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        return {
          employeeId,
          resignation: null,
          noticeCalculation: null,
          clearanceSummary: null,
          exitDocuments: [],
        };
      }
      throw error;
    }
  }

  /**
   * Submit a resignation from the payroll F&F workspace on behalf of `actor`.
   * `ResignationsService.submit` then applies its own access rule: HR and
   * SUPER_ADMIN may submit for an employee of their company, a platform
   * super-admin for anyone, and every other role only for their own employee
   * record (403 otherwise). The controller has already rejected a caller with no
   * resolved company (403) and a target in another company (404).
   */
  async submitFnfResignation(
    employeeId: string,
    dto: Omit<SubmitResignationDto, 'employeeId'>,
    actor: ResignationActor
  ) {
    return this.resignationsService.submit(
      {
        ...dto,
        employeeId,
      },
      actor
    );
  }

  /**
   * Approve or reject a resignation from the payroll F&F workspace on behalf of `actor`.
   * The company-scope check runs first, so another company's resignation answers 404
   * before the manage check, and a tenant-bound caller with no resolved company gets 403,
   * both before any write. `ResignationsService.process` then applies its manage rule:
   * only HR and SUPER_ADMIN may process (403 for FINANCE_ADMIN), and the approval rules,
   * artifacts and the guarded 409 stay as on `POST /resignations/:id/process`.
   */
  async processFnfResignation(
    resignationId: string,
    dto: ProcessResignationDto,
    approvedById: string,
    actor: ResignationActor
  ) {
    await this.resignationsService.assertResignationInScope(resignationId, actor);
    return this.resignationsService.process(resignationId, dto, approvedById, actor);
  }

  /**
   * Update an exit clearance from the payroll F&F workspace on behalf of the caller.
   * `ExitClearancesService.updateStatus` checks, in order: the clearance exists in
   * `companyId` (404 for another company's clearance; `null` only for a platform
   * super-admin, unscoped), the caller's role may act on the clearance department
   * (HR and SUPER_ADMIN any department, FINANCE_ADMIN the FINANCE clearance only;
   * 403 otherwise), and the status transition (400). A move to CLEARED records
   * `clearedById` as the clearer.
   */
  async updateFnfClearance(
    clearanceId: string,
    dto: UpdateClearanceDto,
    clearedById: string,
    companyId: string | null,
    roleCode: string
  ) {
    return this.exitClearancesService.updateStatus(
      clearanceId,
      dto,
      clearedById,
      companyId,
      roleCode
    );
  }

  /**
   * Create the missing exit-document rows for a resignation from the payroll F&F
   * workspace. The signed-URL context is checked first (400 with no `userId`), then
   * `ExitDocumentsService` checks the resignation is in `access.companyId` (404 for
   * another company) before `createMany`. Stored files come back signed for the caller.
   */
  async initializeFnfExitDocuments(resignationId: string, access: FnfOffboardingAccess) {
    this.exitDocumentsService.assertActorContext(access.ctx);
    return this.exitDocumentsService.initializeDocumentsForResignation(
      resignationId,
      access.companyId,
      access.ctx
    );
  }

  /**
   * Mark an exit document as generated from the payroll F&F workspace. The signed-URL
   * context is checked first (400 with no `userId`), so a bad context fails before
   * `findOne`, the PDF upload and the row write. `ExitDocumentsService.markAsGenerated`
   * then answers 404 for another company's document and keeps its existing rules
   * (ACCEPTED resignation, internal storage path only).
   */
  async markFnfExitDocumentGenerated(
    id: string,
    fileUrl: string | undefined,
    fileName: string | undefined,
    access: FnfOffboardingAccess
  ) {
    this.exitDocumentsService.assertActorContext(access.ctx);
    return this.exitDocumentsService.markAsGenerated(
      id,
      fileUrl,
      fileName,
      access.companyId,
      access.ctx
    );
  }

  /**
   * Mark an exit document as delivered from the payroll F&F workspace. The signed-URL
   * context is checked first (400 with no `userId`), then
   * `ExitDocumentsService.markAsDelivered` answers 404 for another company's document
   * and 400 when no file is stored, before the row write.
   */
  async markFnfExitDocumentDelivered(
    id: string,
    deliveryMode: string | undefined,
    access: FnfOffboardingAccess
  ) {
    this.exitDocumentsService.assertActorContext(access.ctx);
    return this.exitDocumentsService.markAsDelivered(
      id,
      deliveryMode,
      access.companyId,
      access.ctx
    );
  }

  // ============================================
  // FULL & FINAL SETTLEMENT
  // ============================================

  async initiateFullAndFinal(dto: InitiateFullAndFinalDto) {
    // Use transaction to ensure consistent reads and atomic create
    return this.prisma.$transaction(async tx => {
      const employee = await tx.employee.findUnique({
        where: { id: dto.employeeId },
        include: {
          salaries: { where: { isCurrent: true } },
          leaveBalances: true,
          loans: { where: { status: { in: [LoanStatus.DISBURSED, LoanStatus.REPAYING] } } },
          reimbursements: {
            where: {
              status: ReimbursementStatus.APPROVED,
            },
            select: {
              amount: true,
              approvedAmount: true,
              payoutMode: true,
            },
          },
        },
      });

      if (!employee) {
        throw new NotFoundException('Employee not found');
      }

      // Check if F&F already exists
      const existing = await tx.fullAndFinal.findUnique({
        where: { employeeId: dto.employeeId },
      });

      if (existing) {
        throw new ConflictException('Full & Final already initiated for this employee');
      }

      const company = await tx.company.findUnique({
        where: { id: employee.companyId },
        select: { timezone: true },
      });
      const timeZone = company?.timezone || 'Asia/Kolkata';
      this.assertFnfLastWorkingDateMatchesEmployee(
        employee.lastWorkingDate,
        dto.lastWorkingDate,
        timeZone
      );
      const payrollWarnings = await this.exitMonthPayrollWarnings(
        tx as unknown as {
          payrollRun: {
            findMany: (args: {
              where: { companyId: string; status: { not: string } };
              select: Record<string, boolean>;
            }) => Promise<unknown[]>;
          };
        },
        employee.companyId,
        employee.lastWorkingDate as Date,
        timeZone
      );

      // Calculate leave encashment
      const currentSalary = employee.salaries[0];
      let leaveEncashmentAmount = 0;
      let leaveBalance = 0;

      if (currentSalary && employee.leaveBalances) {
        for (const balance of employee.leaveBalances) {
          leaveBalance += Number(balance.currentBalance);
        }
        const dailySalary = Number(currentSalary.monthlyGross) / 30;
        leaveEncashmentAmount = Math.round(leaveBalance * dailySalary * 100) / 100;
      }

      // Calculate notice period recovery
      const noticePeriodDays = dto.noticePeriodDays ?? 0;
      const noticePeriodServed = dto.noticePeriodServed ?? 0;
      const noticePeriodShortfall = Math.max(0, noticePeriodDays - noticePeriodServed);
      const noticeRecoveryAmount = currentSalary
        ? Math.round((Number(currentSalary.monthlyGross) / 30) * noticePeriodShortfall * 100) / 100
        : 0;

      // Calculate loan recovery
      const loanRecovery = (employee.loans ?? []).reduce(
        (sum: number, loan: { remainingAmount: unknown }) => sum + Number(loan.remainingAmount),
        0
      );

      // Recover any outstanding expense-advance balance at F&F. This is computed up front
      // (default was 0, leaving advances silently unrecovered) and is actually applied to
      // the ExpenseAdvance ledger when the F&F is paid (see markFullAndFinalAsPaid).
      const advanceRecovery = await this.getOutstandingAdvanceBalance(dto.employeeId);

      const reimbursementDue = (employee.reimbursements ?? [])
        .filter(claim => claim.payoutMode === ReimbursementPayoutMode.DIRECT)
        .reduce((sum, claim) => sum + Number(claim.approvedAmount ?? claim.amount), 0);

      const lastWorkingDate = new Date(dto.lastWorkingDate);
      const salaryQuote = await this.quoteExitMonthSalary({
        employee,
        companyId: employee.companyId,
        lastWorkingDate,
        timeZone,
        runs: await tx.payrollRun.findMany({
          where: { companyId: employee.companyId, status: { not: 'CANCELLED' } },
        }),
      });
      const salaryDue = salaryQuote.gross;
      const exitStatutoryDeductions = salaryQuote.statutoryDeductions;
      const exitTax = salaryQuote.tds;
      const proRataBonusPercent = Number(process.env.FNF_PRO_RATA_BONUS_PERCENT ?? 0);
      let bonusDue = 0;
      if (currentSalary && Number.isFinite(proRataBonusPercent) && proRataBonusPercent > 0) {
        const financialYearStartYear =
          lastWorkingDate.getMonth() >= 3
            ? lastWorkingDate.getFullYear()
            : lastWorkingDate.getFullYear() - 1;
        const financialYearStart = new Date(financialYearStartYear, 3, 1);
        const serviceDaysInYear = Math.max(
          0,
          this.calculateTotalDays(financialYearStart, lastWorkingDate)
        );
        const proRataFactor = Math.min(1, serviceDaysInYear / 365);
        bonusDue = this.roundCurrency(
          Number(currentSalary.monthlyGross) * 12 * (proRataBonusPercent / 100) * proRataFactor
        );
      }

      // Gratuity per the Payment of Gratuity Act, 1972: service is measured from the
      // date of joining to the LAST WORKING DATE (not "today"), and the completed-years
      // count rounds the trailing part-year UP only when ≥ 6 months were served
      // (e.g. 5y 7m → 6 years; 5y 5m → 5 years). Eligibility is ≥ 5 completed years.
      const actualYearsOfService = employee.dateOfJoining
        ? (lastWorkingDate.getTime() - new Date(employee.dateOfJoining).getTime()) /
          (365.25 * 24 * 60 * 60 * 1000)
        : 0;
      const gratuityYearsOfService = this.roundGratuityYearsOfService(actualYearsOfService);

      let gratuityAmount = 0;
      if (actualYearsOfService >= 5 && currentSalary) {
        const basicSalary = Number(currentSalary.monthlyGross) * 0.4;
        const uncappedGratuity =
          Math.round(((basicSalary * 15 * gratuityYearsOfService) / 26) * 100) / 100;
        // Cap at the Payment of Gratuity Act statutory ceiling (₹20,00,000).
        gratuityAmount = Math.min(uncappedGratuity, STATUTORY_GRATUITY_CAP);
      }

      // Calculate totals
      const grossAmount =
        leaveEncashmentAmount + gratuityAmount + salaryDue + bonusDue + reimbursementDue;
      const totalDeductions =
        noticeRecoveryAmount + loanRecovery + advanceRecovery + exitStatutoryDeductions + exitTax;
      const netPayable = grossAmount - totalDeductions;

      const created = await tx.fullAndFinal.create({
        data: {
          employeeId: dto.employeeId,
          lastWorkingDate: new Date(dto.lastWorkingDate),
          resignationDate: dto.resignationDate ? new Date(dto.resignationDate) : undefined,
          noticePeriodDays,
          noticePeriodServed,
          noticeRecoveryAmount,
          leaveBalance,
          leaveEncashmentAmount,
          gratuityAmount,
          salaryDue,
          bonusDue,
          reimbursementDue,
          loanRecovery,
          advanceRecovery,
          otherDeductions: exitStatutoryDeductions,
          tdsDeduction: exitTax,
          grossAmount,
          totalDeductions,
          netPayable,
          status: FnFStatus.INITIATED,
        },
      });
      return { ...created, payrollWarnings };
    });
  }

  private async quoteExitMonthSalary(input: {
    employee: {
      id: string;
      dateOfJoining?: Date | null;
      location?: { state?: string | null } | null;
      salaries?: Array<{
        monthlyGross: unknown;
        effectiveFrom?: Date | null;
        effectiveTo?: Date | null;
        approvalStatus?: string | null;
        isCurrent?: boolean | null;
        components?: unknown[];
      }>;
    };
    companyId: string;
    lastWorkingDate: Date;
    timeZone: string;
    runs: Array<{
      id: string;
      status: string;
      cycleType?: string | null;
      lockedAt?: Date | null;
      inputsFrozenAt?: Date | null;
      payPeriodStart: Date;
      payPeriodEnd: Date;
    }>;
  }) {
    const none = { gross: 0, statutoryDeductions: 0, tds: 0 };
    const covering = input.runs.filter(
      run =>
        (run.cycleType ?? 'MONTHLY') === 'MONTHLY' &&
        calendarDateFallsInPeriod(
          input.lastWorkingDate,
          run.payPeriodStart,
          run.payPeriodEnd,
          input.timeZone
        )
    );
    if (covering.length === 0) {
      return none;
    }
    const stillOpen = covering.some(
      run =>
        (run.status === 'DRAFT' || run.status === 'PROCESSING') &&
        run.lockedAt == null &&
        run.inputsFrozenAt == null
    );
    if (stillOpen) {
      return none;
    }
    const payslip = this.prisma.payslip?.findFirst
      ? await this.prisma.payslip.findFirst({
          where: {
            employeeId: input.employee.id,
            reversedAt: null,
            payrollRunId: { in: covering.map(run => run.id) },
          },
          select: { id: true },
        })
      : null;
    if (payslip) {
      return none;
    }

    const periodStart = covering[0].payPeriodStart;
    const periodEnd = covering[0].payPeriodEnd;
    const window = employmentWindow(
      periodStart,
      periodEnd,
      input.employee.dateOfJoining,
      input.lastWorkingDate,
      input.timeZone
    );
    if (!window) {
      return none;
    }
    const blended = this.blendedApprovedSalary(
      (input.employee.salaries ?? []) as never,
      window.start,
      window.end
    );
    if (!blended) {
      return none;
    }
    const gross = this.roundCurrency(
      Number(blended.monthlyGross) * (window.windowDays / window.periodDays)
    );
    let statutoryDeductions = 0;
    if (this.statutoryRatesService?.getPfRates) {
      const rates = await this.statutoryRatesService.getPfRates(input.companyId, periodStart);
      const basic = Math.min(gross * 0.4, Number(rates.wageCeiling));
      statutoryDeductions += this.roundCurrency(basic * Number(rates.employeeRate));
    }
    if (this.statutoryRatesService?.getEsiRates) {
      const rates = await this.statutoryRatesService.getEsiRates(input.companyId, periodStart);
      const ceiling = Number(rates.eligibilityCeiling ?? 0);
      if (ceiling > 0 && gross < ceiling) {
        statutoryDeductions += this.roundCurrency(gross * Number(rates.employeeRate));
      }
    }
    const professionalTax = await this.exitMonthProfessionalTax(
      gross,
      input.employee.location?.state ?? 'DEFAULT'
    );
    statutoryDeductions += professionalTax;
    const tds = await this.exitMonthTaxDeduction({
      employeeId: input.employee.id,
      companyId: input.companyId,
      periodStart,
      timeZone: input.timeZone,
      thisMonthEarnings: gross,
      fullMonthlyGross: Number(blended.monthlyGross),
    });
    return { gross, statutoryDeductions: this.roundCurrency(statutoryDeductions), tds };
  }

  /**
   * Same professional-tax lookup as a regular run, on the exit-month gross only.
   * A regular payslip already short-circuits the quote, so this month is not taxed twice.
   * A missing slab does not invent a deduction.
   */
  private async exitMonthProfessionalTax(gross: number, state: string) {
    if (!this.prisma.professionalTax?.findFirst) {
      return 0;
    }
    const resolved = await this.resolveProfessionalTax(gross, state);
    return resolved.slabMissing ? 0 : this.roundCurrency(resolved.tax);
  }

  /**
   * Same installment as a regular run for an exit in this month:
   * max(0, (annual tax − tax already deducted) / 1).
   * Already deducted is previous-employer TDS plus approved and paid payslips this year,
   * including off-cycle, counted once. Excess already deducted stays 0.
   */
  private async exitMonthTaxDeduction(input: {
    employeeId: string;
    companyId: string;
    periodStart: Date;
    timeZone: string;
    thisMonthEarnings: number;
    fullMonthlyGross: number;
  }) {
    if (!this.statutoryRatesService?.calculateMonthlyTDS && !this.statutoryRatesService?.calculateAnnualTDS) {
      return 0;
    }
    const periodKey = calendarDateKey(input.periodStart, input.timeZone);
    const runYear = Number(periodKey.slice(0, 4));
    const runMonth = Number(periodKey.slice(5, 7));
    const company = this.prisma.company?.findUnique
      ? await this.prisma.company.findUnique({
          where: { id: input.companyId },
          select: { fiscalYearStart: true },
        })
      : null;
    const fiscalStart = company?.fiscalYearStart;
    const fiscalYearStartMonth =
      fiscalStart != null && fiscalStart >= 1 && fiscalStart <= 12 ? fiscalStart : 4;
    const paid = await this.paidEarningsThisFinancialYear(
      [input.employeeId],
      input.companyId,
      input.periodStart,
      fiscalYearStartMonth
    );
    const paidSoFar = paid.get(input.employeeId) ?? { gross: 0, tds: 0 };
    const declaration = await this.verifiedTaxDeclaration(input.employeeId, runYear, runMonth);
    const previousEmployerIncome = Number(declaration?.prevEmployerIncome ?? 0);
    const previousEmployerTds = Number(declaration?.prevEmployerTDS ?? 0);
    const annualIncome =
      projectAnnualEarnings({
        paidThisYear: paidSoFar.gross,
        thisMonthEarnings: input.thisMonthEarnings,
        fullMonthlyGross: input.fullMonthlyGross,
        remainingFullMonths: remainingFullSalaryMonths({
          runYear,
          runMonth,
          fiscalYearStartMonth,
          exitYear: runYear,
          exitMonth: runMonth,
        }),
      }) + (Number.isFinite(previousEmployerIncome) ? previousEmployerIncome : 0);
    const declarationReduction = this.computeTaxDeclarationAnnualExemptions(declaration, annualIncome);
    const taxableAnnualIncome = Math.max(0, annualIncome - declarationReduction);
    const annualTax = this.statutoryRatesService.calculateAnnualTDS
      ? await this.statutoryRatesService.calculateAnnualTDS(
          taxableAnnualIncome,
          input.companyId,
          input.periodStart
        )
      : (await this.statutoryRatesService.calculateMonthlyTDS(
          taxableAnnualIncome,
          input.companyId,
          input.periodStart
        )) * 12;
    const alreadyDeducted =
      paidSoFar.tds + (Number.isFinite(previousEmployerTds) ? previousEmployerTds : 0);
    return payrollTaxInstallment(annualTax, alreadyDeducted, 1);
  }

  private async verifiedTaxDeclaration(employeeId: string, runYear: number, runMonth: number) {
    if (!this.prisma.taxDeclaration?.findMany) {
      return undefined;
    }
    const financialYear = this.resolveRunFinancialYear({ year: runYear, month: runMonth });
    const rows = await this.prisma.taxDeclaration.findMany({
      where: { employeeId, financialYear, status: 'VERIFIED' },
    });
    return Array.isArray(rows) ? rows[0] : undefined;
  }

  protected async payLeaversAfterCancelledRun(
    tx: {
      fullAndFinal: {
        findMany: (args: unknown) => Promise<
          Array<{
            id: string;
            employeeId: string;
            status?: string;
            lastWorkingDate: Date;
            salaryDue: unknown;
            otherDeductions?: unknown;
            tdsDeduction?: unknown;
            grossAmount: unknown;
            totalDeductions: unknown;
            approverComments?: string | null;
          }>
        >;
        update: (args: unknown) => Promise<unknown>;
      };
      employee: {
        findUnique: (args: unknown) => Promise<{
          id: string;
          companyId: string;
          dateOfJoining?: Date | null;
          salaries?: Array<{ monthlyGross: unknown }>;
        } | null>;
      };
      payrollRun: { findMany: (args: unknown) => Promise<unknown[]> };
      company?: { findUnique: (args: unknown) => Promise<{ timezone?: string | null } | null> };
    },
    run: { id: string; companyId: string; payPeriodStart: Date; payPeriodEnd: Date; cycleType?: string | null }
  ) {
    if ((run.cycleType ?? 'MONTHLY') !== 'MONTHLY' || !tx.fullAndFinal?.findMany) {
      return;
    }
    const company = tx.company?.findUnique
      ? await tx.company.findUnique({
          where: { id: run.companyId },
          select: { timezone: true },
        })
      : null;
    const timeZone = company?.timezone || 'Asia/Kolkata';
    const settlements = await tx.fullAndFinal.findMany({
      where: { salaryDue: 0 },
    });
    const openRuns = (await tx.payrollRun.findMany({
      where: { companyId: run.companyId, status: { not: 'CANCELLED' } },
    })) as Array<{
      id: string;
      status: string;
      cycleType?: string | null;
      lockedAt?: Date | null;
      inputsFrozenAt?: Date | null;
      payPeriodStart: Date;
      payPeriodEnd: Date;
    }>;
    for (const settlement of settlements) {
      if (
        !settlement.lastWorkingDate ||
        !calendarDateFallsInPeriod(
          settlement.lastWorkingDate,
          run.payPeriodStart,
          run.payPeriodEnd,
          timeZone
        )
      ) {
        continue;
      }
      const employee = await tx.employee.findUnique({
        where: { id: settlement.employeeId },
        include: { salaries: { where: { isCurrent: true } } },
      });
      if (!employee) {
        continue;
      }
      const quote = await this.quoteExitMonthSalary({
        employee: { ...employee, id: settlement.employeeId },
        companyId: run.companyId,
        lastWorkingDate: settlement.lastWorkingDate,
        timeZone,
        runs: [
          ...openRuns,
          {
            id: run.id,
            status: 'PAID',
            cycleType: 'MONTHLY',
            lockedAt: null,
            inputsFrozenAt: null,
            payPeriodStart: run.payPeriodStart,
            payPeriodEnd: run.payPeriodEnd,
          },
        ],
      });
      if (quote.gross <= 0) {
        continue;
      }
      const locked = this.exitSalaryLockedStatus(settlement.status);
      if (locked) {
        await tx.fullAndFinal.update({
          where: { id: settlement.id },
          data: {
            approverComments: this.flagUnpaidExitSalary(
              settlement.approverComments,
              settlement.status ?? locked,
              run.payPeriodStart,
              timeZone
            ),
          },
        });
        continue;
      }
      const grossAmount = Number(settlement.grossAmount) + quote.gross;
      const otherDeductions = this.roundCurrency(
        Number(settlement.otherDeductions ?? 0) + quote.statutoryDeductions
      );
      const tdsDeduction = this.roundCurrency(Number(settlement.tdsDeduction ?? 0) + quote.tds);
      const totalDeductions =
        Number(settlement.totalDeductions) + quote.statutoryDeductions + quote.tds;
      await tx.fullAndFinal.update({
        where: { id: settlement.id },
        data: {
          salaryDue: quote.gross,
          otherDeductions,
          tdsDeduction,
          grossAmount,
          totalDeductions,
          netPayable: grossAmount - totalDeductions,
        },
      });
    }
  }

  /** Paid settlements are never rewritten. Approved but unpaid amounts stay as approved. */
  private exitSalaryLockedStatus(status: string | undefined) {
    if (
      status === FnFStatus.PAID ||
      status === FnFStatus.COMPLETED ||
      status === FnFStatus.APPROVED ||
      status === FnFStatus.PENDING_APPROVAL
    ) {
      return status;
    }
    return null;
  }

  private flagUnpaidExitSalary(
    existing: string | null | undefined,
    status: string,
    periodStart: Date,
    timeZone: string
  ) {
    const month = calendarDateKey(periodStart, timeZone).slice(0, 7);
    const paid = status === FnFStatus.PAID || status === FnFStatus.COMPLETED;
    const message = paid
      ? `Exit-month salary for ${month} is unpaid. The draft payroll run was cancelled after this full and final was paid. Amounts were not changed. HR needs to follow up on the unpaid salary.`
      : `Exit-month salary for ${month} is unpaid. The draft payroll run was cancelled after this full and final was approved and before it was paid. Amounts were not changed. HR must reprocess the settlement before payment.`;
    if (existing && existing.includes(message)) {
      return existing;
    }
    return existing ? `${existing}\n${message}` : message;
  }

  private assertFnfLastWorkingDateMatchesEmployee(
    employeeLastWorkingDate: Date | null | undefined,
    settlementDate: string,
    timeZone: string
  ) {
    if (!employeeLastWorkingDate) {
      throw new BadRequestException(
        'Employee last working date is missing. Set Employee.lastWorkingDate before creating full and final settlement. The settlement date is not copied onto the employee.'
      );
    }
    const employeeKey = calendarDateKey(new Date(employeeLastWorkingDate), timeZone);
    const settlementKey = calendarDateKey(new Date(settlementDate), timeZone);
    if (employeeKey !== settlementKey) {
      throw new BadRequestException(
        `Full and final last working date ${settlementKey} does not match Employee.lastWorkingDate ${employeeKey}. Update the employee record first. Neither date is changed by this settlement.`
      );
    }
  }

  private async exitMonthPayrollWarnings(
    tx: {
      payrollRun: {
        findMany: (args: {
          where: { companyId: string; status: { not: string } };
          select: Record<string, boolean>;
        }) => Promise<unknown[]>;
      };
    },
    companyId: string,
    lastWorkingDate: Date,
    timeZone: string
  ) {
    const exitKey = calendarDateKey(lastWorkingDate, timeZone);
    const runs = (await tx.payrollRun.findMany({
      where: { companyId, status: { not: 'CANCELLED' } },
      select: {
        id: true,
        status: true,
        lockedAt: true,
        inputsFrozenAt: true,
        payPeriodStart: true,
        payPeriodEnd: true,
      },
    })) as Array<{
      id: string;
      status: string;
      lockedAt: Date | null;
      inputsFrozenAt: Date | null;
      payPeriodStart: Date;
      payPeriodEnd: Date;
    }>;
    const covering = runs.filter(run =>
      calendarDateFallsInPeriod(
        lastWorkingDate,
        run.payPeriodStart,
        run.payPeriodEnd,
        timeZone
      )
    );
    const warnings: string[] = [];
    const closed = covering.filter(
      run =>
        run.status === 'APPROVED' ||
        run.status === 'PAID' ||
        run.lockedAt != null ||
        run.inputsFrozenAt != null
    );
    if (closed.length > 0) {
      warnings.push(
        `Exit month ${exitKey} already has a payroll run that is approved, paid, or locked. That run was not changed, so this settlement does not pay salary for it.`
      );
    }
    const editable = covering.some(
      run =>
        (run.status === 'DRAFT' || run.status === 'PROCESSING') &&
        run.lockedAt == null &&
        run.inputsFrozenAt == null
    );
    if (!editable) {
      warnings.push(
        `No draft payroll run remains for exit month ${exitKey}. Create a draft run for that month so the employee is paid, or salary for the exit month stays unpaid.`
      );
    }
    return warnings;
  }

  async findFullAndFinalByEmployee(employeeId: string) {
    return this.prisma.fullAndFinal.findUnique({
      where: { employeeId },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            dateOfJoining: true,
          },
        },
      },
    });
  }

  async updateFullAndFinal(id: string, dto: UpdateFullAndFinalDto) {
    const fnf = await this.prisma.fullAndFinal.findUnique({ where: { id } });

    if (!fnf) {
      throw new NotFoundException('Full & Final record not found');
    }

    // Recalculate totals
    const leaveEncashment = dto.leaveEncashmentAmount ?? Number(fnf.leaveEncashmentAmount);
    const gratuity = dto.gratuityAmount ?? Number(fnf.gratuityAmount);
    const salary = dto.salaryDue ?? Number(fnf.salaryDue);
    const bonus = dto.bonusDue ?? Number(fnf.bonusDue);
    const reimbursementDue = dto.reimbursementDue ?? Number(fnf.reimbursementDue);

    const noticeRecovery = dto.noticeRecoveryAmount ?? Number(fnf.noticeRecoveryAmount);
    const loanRecovery = dto.loanRecovery ?? Number(fnf.loanRecovery);
    const advanceRecovery = dto.advanceRecovery ?? Number(fnf.advanceRecovery);
    const assetRecovery = dto.assetRecovery ?? Number(fnf.assetRecovery);
    const otherDeductions = dto.otherDeductions ?? Number(fnf.otherDeductions);
    const tdsDeduction = dto.tdsDeduction ?? Number(fnf.tdsDeduction);

    // Defence-in-depth: reject negative monetary inputs even if the DTO validation pipe is
    // bypassed. A negative deduction would otherwise reduce totalDeductions and inflate the
    // net payable; a negative gross component is equally invalid.
    const monetaryFields: Array<[string, number]> = [
      ['leaveEncashmentAmount', leaveEncashment],
      ['gratuityAmount', gratuity],
      ['salaryDue', salary],
      ['bonusDue', bonus],
      ['reimbursementDue', reimbursementDue],
      ['noticeRecoveryAmount', noticeRecovery],
      ['loanRecovery', loanRecovery],
      ['advanceRecovery', advanceRecovery],
      ['assetRecovery', assetRecovery],
      ['otherDeductions', otherDeductions],
      ['tdsDeduction', tdsDeduction],
    ];
    for (const [field, value] of monetaryFields) {
      if (!Number.isFinite(value) || value < 0) {
        throw new BadRequestException(`${field} must be a non-negative amount`);
      }
    }

    const grossAmount = leaveEncashment + gratuity + salary + bonus + reimbursementDue;
    const totalDeductions =
      noticeRecovery +
      loanRecovery +
      advanceRecovery +
      assetRecovery +
      otherDeductions +
      tdsDeduction;
    const netPayable = grossAmount - totalDeductions;

    return this.prisma.fullAndFinal.update({
      where: { id },
      data: {
        ...(dto.leaveBalance !== undefined && { leaveBalance: dto.leaveBalance }),
        ...(dto.leaveEncashmentAmount !== undefined && {
          leaveEncashmentAmount: dto.leaveEncashmentAmount,
        }),
        ...(dto.gratuityAmount !== undefined && { gratuityAmount: dto.gratuityAmount }),
        ...(dto.salaryDue !== undefined && { salaryDue: dto.salaryDue }),
        ...(dto.bonusDue !== undefined && { bonusDue: dto.bonusDue }),
        ...(dto.reimbursementDue !== undefined && { reimbursementDue: dto.reimbursementDue }),
        ...(dto.noticePeriodServed !== undefined && { noticePeriodServed: dto.noticePeriodServed }),
        ...(dto.noticeRecoveryAmount !== undefined && {
          noticeRecoveryAmount: dto.noticeRecoveryAmount,
        }),
        ...(dto.loanRecovery !== undefined && { loanRecovery: dto.loanRecovery }),
        ...(dto.advanceRecovery !== undefined && { advanceRecovery: dto.advanceRecovery }),
        ...(dto.assetRecovery !== undefined && { assetRecovery: dto.assetRecovery }),
        ...(dto.otherDeductions !== undefined && { otherDeductions: dto.otherDeductions }),
        ...(dto.tdsDeduction !== undefined && { tdsDeduction: dto.tdsDeduction }),
        ...(dto.approverComments !== undefined && { approverComments: dto.approverComments }),
        grossAmount,
        totalDeductions,
        netPayable,
      },
    });
  }

  async approveFullAndFinal(id: string, approverId: string, comments?: string) {
    const fnf = await this.prisma.fullAndFinal.findUnique({ where: { id } });

    if (!fnf) {
      throw new NotFoundException('Full & Final record not found');
    }

    // Only an initiated/pending F&F may be approved. Without this guard an already
    // PAID/COMPLETED settlement could be reset to APPROVED, re-enabling markFullAndFinalAsPaid
    // (which relies on the APPROVED -> PAID transition for idempotency) to run a second time,
    // re-applying loan/advance recovery and disbursing twice.
    if (fnf.status !== FnFStatus.INITIATED && fnf.status !== FnFStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Only an initiated Full & Final settlement can be approved');
    }

    return this.prisma.fullAndFinal.update({
      where: { id },
      data: {
        status: FnFStatus.APPROVED,
        approvedById: approverId,
        approvedAt: new Date(),
        approverComments: comments,
      },
    });
  }

  async markFullAndFinalAsPaid(id: string, payoutReference?: string) {
    // The whole transition (status APPROVED -> PAID + loan/advance reconciliation) is
    // atomic. The status guard makes this idempotent: only an APPROVED F&F can be paid,
    // and after this it is PAID, so the loan/advance ledger is never recovered twice.
    return this.prisma.$transaction(async tx => {
      const fnf = await tx.fullAndFinal.findUnique({ where: { id } });
      if (!fnf) {
        throw new NotFoundException('Full & Final record not found');
      }
      if (fnf.status !== FnFStatus.APPROVED) {
        throw new BadRequestException('Only approved Full & Final records can be paid');
      }

      // Reconcile the loan ledger: the F&F withheld loanRecovery from the dues, so the
      // employee's loans must be marked repaid/closed (they previously stayed open).
      await this.applyFnfLoanRecoveryInTransaction(tx, fnf.employeeId, Number(fnf.loanRecovery));

      // Recover outstanding expense-advance balances that were withheld at F&F.
      await this.applyFnfAdvanceRecoveryInTransaction(
        tx,
        fnf.employeeId,
        Number(fnf.advanceRecovery)
      );

      return tx.fullAndFinal.update({
        where: { id },
        data: {
          status: FnFStatus.PAID,
          paidAt: new Date(),
          payoutReference,
        },
      });
    });
  }

  /**
   * Apply the loanRecovery withheld at Full & Final onto the employee's active loans:
   * decrement remainingAmount, increment totalRepaid, and CLOSE a loan when fully repaid.
   * F&F has no payslip/payroll-run, so it cannot use PayrollLoanRecovery ledger rows;
   * idempotency comes from the F&F status guard (APPROVED -> PAID happens once). Rows are
   * locked FOR UPDATE so a concurrent regular-payroll loan EMI cannot double-decrement.
   */
  private async applyFnfLoanRecoveryInTransaction(
    tx: Prisma.TransactionClient,
    employeeId: string,
    requestedRecoveryAmount: number
  ) {
    let pendingRecovery = this.roundCurrency(requestedRecoveryAmount);
    if (pendingRecovery <= 0) {
      return;
    }

    const loans = await tx.$queryRaw<
      Array<{
        id: string;
        totalRepaid: Prisma.Decimal | number | string;
        remainingAmount: Prisma.Decimal | number | string;
      }>
    >(Prisma.sql`
      SELECT "id", "totalRepaid", "remainingAmount"
      FROM "loans"
      WHERE "employeeId" = ${employeeId}
        AND "status" IN ('DISBURSED', 'REPAYING')
        AND "remainingAmount" > 0
        AND "deletedAt" IS NULL
      ORDER BY "createdAt" ASC
      LIMIT 50
      FOR UPDATE
    `);

    for (const loan of loans) {
      if (pendingRecovery <= 0) {
        break;
      }

      const remaining = Number(loan.remainingAmount);
      const repayment = this.roundCurrency(Math.min(remaining, pendingRecovery));
      if (repayment <= 0) {
        continue;
      }

      const nextTotalRepaid = this.roundCurrency(Number(loan.totalRepaid) + repayment);
      const nextRemaining = this.roundCurrency(Math.max(0, remaining - repayment));
      const nextStatus = nextRemaining <= 0 ? LoanStatus.CLOSED : LoanStatus.REPAYING;

      await tx.loan.update({
        where: { id: loan.id },
        data: {
          totalRepaid: nextTotalRepaid,
          remainingAmount: nextRemaining,
          status: nextStatus,
        },
      });

      pendingRecovery = this.roundCurrency(pendingRecovery - repayment);
    }
  }

  /**
   * Apply the advanceRecovery withheld at Full & Final onto the employee's outstanding
   * expense advances (decrement balanceAmount, increment recoveredAmount, derive status).
   * Mirrors applyAdvanceRecoveryInTransaction without the PayrollAdvanceRecovery ledger
   * row (which requires a payslip). Idempotent via the F&F status guard.
   */
  private async applyFnfAdvanceRecoveryInTransaction(
    tx: Prisma.TransactionClient,
    employeeId: string,
    requestedRecoveryAmount: number
  ) {
    let pendingRecovery = this.roundCurrency(requestedRecoveryAmount);
    if (pendingRecovery <= 0) {
      return;
    }

    const advances = await tx.$queryRaw<
      Array<{
        id: string;
        settledAmount: Prisma.Decimal | number | string;
        recoveredAmount: Prisma.Decimal | number | string;
        balanceAmount: Prisma.Decimal | number | string;
      }>
    >(Prisma.sql`
      SELECT "id", "settledAmount", "recoveredAmount", "balanceAmount"
      FROM "expense_advances"
      WHERE "employeeId" = ${employeeId}
        AND "status" IN ('DISBURSED', 'PARTIALLY_SETTLED')
        AND "balanceAmount" > 0
      ORDER BY "createdAt" ASC
      LIMIT 200
      FOR UPDATE
    `);

    for (const advance of advances) {
      if (pendingRecovery <= 0) {
        break;
      }

      const balance = Number(advance.balanceAmount);
      const recovery = this.roundCurrency(Math.min(balance, pendingRecovery));
      if (recovery <= 0) {
        continue;
      }

      const nextRecoveredAmount = this.roundCurrency(Number(advance.recoveredAmount) + recovery);
      const nextBalanceAmount = this.roundCurrency(Math.max(0, balance - recovery));

      await tx.expenseAdvance.update({
        where: { id: advance.id },
        data: {
          recoveredAmount: nextRecoveredAmount,
          balanceAmount: nextBalanceAmount,
          status: this.deriveAdvanceStatus(
            Number(advance.settledAmount),
            nextRecoveredAmount,
            nextBalanceAmount
          ),
        },
      });

      pendingRecovery = this.roundCurrency(pendingRecovery - recovery);
    }
  }

  async completeFullAndFinal(id: string) {
    const fnf = await this.prisma.fullAndFinal.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });
    if (!fnf) {
      throw new NotFoundException('Full & Final record not found');
    }
    if (fnf.status !== FnFStatus.PAID) {
      throw new BadRequestException('Full & Final must be paid before completion');
    }

    const resignation = await this.prisma.resignation.findUnique({
      where: { employeeId: fnf.employeeId },
      include: { clearances: true, exitDocuments: true },
    });

    if (!resignation) {
      throw new BadRequestException('Resignation record not found for employee');
    }
    if (resignation.status !== ResignationStatus.ACCEPTED) {
      throw new BadRequestException('Resignation must be accepted before F&F completion');
    }

    const pendingClearances = resignation.clearances.filter(
      clearance =>
        clearance.status !== ClearanceStatus.CLEARED &&
        clearance.status !== ClearanceStatus.NOT_APPLICABLE
    );
    if (pendingClearances.length > 0) {
      throw new BadRequestException(
        'All department clearances must be completed before F&F completion'
      );
    }

    const requiredDocuments = [
      'EXPERIENCE_LETTER',
      'RELIEVING_LETTER',
      'NO_DUES_CERTIFICATE',
      'FORM_16',
    ] as const;

    await this.prisma.$transaction(async tx => {
      for (const documentType of requiredDocuments) {
        const exists = resignation.exitDocuments.some(doc => doc.documentType === documentType);
        if (exists) {
          continue;
        }
        await tx.exitDocument.create({
          data: {
            resignationId: resignation.id,
            documentType,
            isGenerated: true,
            generatedAt: new Date(),
          },
        });
      }

      await tx.fullAndFinal.update({
        where: { id },
        data: {
          status: FnFStatus.COMPLETED,
          completedAt: new Date(),
        },
      });
    });

    return this.prisma.fullAndFinal.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });
  }
}
