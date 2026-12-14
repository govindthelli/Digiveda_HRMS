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
import { StatutoryRatesService } from './statutory-rates.service';
import {
  approvedSalariesForPeriod,
  arrearsForBackdatedRevision,
  blendSalaryForPeriod,
  calendarDateFallsInPeriod,
  calendarDateKey,
  employmentWindow,
  formatArrearsPeriodLabel,
  inactiveLastWorkingCoversPeriod,
  payrollEmployeeSalaryWhere,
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
  AttendanceStatus,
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
  DocumentType,
  BenefitCategory,
  BenefitEnrollmentStatus,
  FlexiDeclarationStatus,
  RetirementContributionType,
  EsopExerciseStatus,
  CalculationType,
  ComponentType,
  DeclarationStatus,
  Prisma,
  WebhookEventType,
  type TaxDeclaration,
} from '@prisma/client';
import PDFDocument from 'pdfkit';
import { EmailService } from '../email/email.service';
import { ResignationsService } from '../resignations/resignations.service';
import { ExitClearancesService } from '../exit-clearances/exit-clearances.service';
import { ExitDocumentsService } from '../exit-documents/exit-documents.service';
import { ProcessResignationDto, SubmitResignationDto } from '../resignations/dto';
import { UpdateClearanceDto } from '../exit-clearances/dto';
import { WebhooksService } from '../webhooks/webhooks.service';
import type { PayrollRunService } from './payroll-run.service';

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

type PayslipItemSnapshot = {
  componentId: string;
  componentType: 'EARNING' | 'DEDUCTION' | 'REIMBURSEMENT';
  componentName: string;
  amount: number;
  arrearsSettledKey?: string | null;
};

type BenefitPayrollComponentCode =
  | 'BENEFIT_INSURANCE_PREMIUM'
  | 'BENEFIT_FLEXI_TAX_EXEMPTION'
  | 'BENEFIT_RETIREMENT_PF'
  | 'BENEFIT_RETIREMENT_VPF'
  | 'BENEFIT_RETIREMENT_NPS'
  | 'BENEFIT_RETIREMENT_GRATUITY'
  | 'BENEFIT_RETIREMENT_EMPLOYER_CONTRIBUTION'
  | 'BENEFIT_RETIREMENT_SUPERANNUATION'
  | 'BENEFIT_ESOP_PERQUISITE_TAX';

type BenefitPayrollComponent = {
  id: string;
  code: BenefitPayrollComponentCode;
  name: string;
  componentType: 'EARNING' | 'DEDUCTION' | 'REIMBURSEMENT';
};

type BenefitPayrollContext = {
  components: Map<BenefitPayrollComponentCode, BenefitPayrollComponent>;
  insurancePremiumsByEmployeeId: Map<
    string,
    Array<{ policyId: string; policyName: string; amount: number }>
  >;
  flexiExemptionsByEmployeeId: Map<
    string,
    Array<{ declarationId: string; amount: number; annualizedAmount: number }>
  >;
  esopTaxesByEmployeeId: Map<
    string,
    Array<{ requestId: string; grantCode: string; amount: number }>
  >;
  retirementProfilesByEmployeeId: Map<
    string,
    Array<{
      id: string;
      vpfEnabled: boolean;
      vpfPercentage: Prisma.Decimal | number | null;
      npsEnabled: boolean;
      npsContributionEmployee: Prisma.Decimal | number | null;
      npsContributionEmployer: Prisma.Decimal | number | null;
      superannuationEnabled: boolean;
      superannuationContribution: Prisma.Decimal | number | null;
      contributions: Array<{
        id: string;
        type: RetirementContributionType;
        employeeContribution: Prisma.Decimal | number | null;
        employerContribution: Prisma.Decimal | number | null;
      }>;
    }>
  >;
};

type CountryTaxLine = {
  countryCode: string;
  taxType: string;
  ratePercentage: number;
  base: number;
  amount: number;
};

type PayrollTaxBreakdown = {
  regime: 'INDIA' | 'CUSTOM';
  lines: CountryTaxLine[];
};

type EntityTaxRegime = {
  regime: 'INDIA' | 'CUSTOM';
  configs: Array<{
    countryCode?: string;
    taxType?: string;
    ratePercentage?: number | string;
    threshold?: number | string;
    enabled?: boolean;
  }>;
};

// Verified TaxDeclaration fields needed to compute annual exemptions for payroll TDS.
type VerifiedTaxDeclaration = Pick<
  TaxDeclaration,
  | 'isNewRegime'
  | 'hraRentPaid'
  | 'hraMetroCity'
  | 'section80C_PPF'
  | 'section80C_ELSS'
  | 'section80C_LIC'
  | 'section80C_HomeLoan'
  | 'section80C_TuitionFee'
  | 'section80C_NSC'
  | 'section80C_Other'
  | 'section80D_Self'
  | 'section80D_Parents'
  | 'section80D_Preventive'
  | 'section80E_Education'
  | 'section80G_Donations'
  | 'section80TTA_Savings'
  | 'section80EE_HomeLoanInterest'
  | 'section80EEA_HomeLoanInterest'
  | 'otherDeductions'
  | 'homeLoanInterest'
  | 'section80CCD_NPS'
  | 'prevEmployerIncome'
  | 'prevEmployerTDS'
>;

type PayrollComputationEntry = {
  employeeId: string;
  calculatedLastWorkingDate: string | null;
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
  items: PayslipItemSnapshot[];
  reimbursementIds: string[];
  overtimeRequestIds: string[];
  flexiDeclarationIds: string[];
  esopRequestIds: string[];
  taxBreakdown: PayrollTaxBreakdown | null;
};

type PayrollComputationException = {
  employeeId: string;
  employeeCode: string;
  severity: 'HIGH' | 'MEDIUM';
  code: string;
  message: string;
};

type PayrollComputationResult = {
  entries: PayrollComputationEntry[];
  computationExceptions: PayrollComputationException[];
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

export abstract class PayrollSharedService {
  protected readonly logger = new Logger('PayrollService');
  protected readonly employeeFetchBatchSizeEnvName = 'PAYROLL_EMPLOYEE_FETCH_BATCH_SIZE';

  constructor(
    protected readonly prisma: PrismaService,
    protected readonly emailService: EmailService,
    protected readonly resignationsService: ResignationsService,
    protected readonly exitClearancesService: ExitClearancesService,
    protected readonly exitDocumentsService: ExitDocumentsService,
    protected readonly webhooksService: WebhooksService,
    protected readonly statutoryRatesService: StatutoryRatesService
  ) {}

  protected async computePayroll(
    run: Awaited<ReturnType<PayrollRunService['findPayrollRunById']>>,
    dto: ProcessPayrollDto
  ): Promise<PayrollComputationResult> {
    const periodCoarseStart = new Date(run.payPeriodStart);
    periodCoarseStart.setUTCDate(periodCoarseStart.getUTCDate() - 2);
    const employees = (await this.listEmployeesForPayroll({
      where: {
        companyId: run.companyId,
        ...(dto.employeeIds && { id: { in: dto.employeeIds } }),
        OR: [
          { isActive: true },
          { isActive: false, lastWorkingDate: { gte: periodCoarseStart } },
        ],
      },
      include: {
        salaries: {
          where: payrollEmployeeSalaryWhere,
          orderBy: { effectiveFrom: 'asc' },
          include: {
            components: {
              include: {
                component: {
                  select: {
                    id: true,
                    code: true,
                    name: true,
                    componentType: true,
                  },
                },
              },
            },
          },
        },
        location: true,
      },
    })) as Array<{
      id: string;
      employeeCode: string;
      isActive?: boolean;
      dateOfJoining?: Date | null;
      lastWorkingDate?: Date | null;
      salaries: Array<{
        monthlyGross: Prisma.Decimal | number;
        effectiveFrom?: Date | null;
        effectiveTo?: Date | null;
        approvalStatus?: string | null;
        isCurrent?: boolean | null;
        components: SalaryComponentSnapshot[];
      }>;
      location: { state: string | null } | null;
    }>;

    const companyCalendar = this.prisma.company?.findUnique
      ? await this.prisma.company.findUnique({
          where: { id: run.companyId },
          select: { timezone: true, fiscalYearStart: true },
        })
      : null;
    const timeZone = companyCalendar?.timezone || 'Asia/Kolkata';
    const fiscalYearStartMonth = companyCalendar?.fiscalYearStart || 4;
    const payableEmployees = employees.filter(employee => {
      if (employee.isActive !== false) {
        return true;
      }
      return (
        employee.lastWorkingDate != null &&
        inactiveLastWorkingCoversPeriod(employee.lastWorkingDate, run.payPeriodStart, timeZone)
      );
    });
    const totalDays = this.calculateTotalDays(run.payPeriodStart, run.payPeriodEnd);
    if (totalDays <= 0) {
      throw new BadRequestException('Invalid pay period: must have at least 1 day');
    }

    const settledByFnf = await this.employeesWithFnfSalaryDue(
      payableEmployees.map(employee => employee.id),
      run.payPeriodStart,
      run.payPeriodEnd,
      timeZone
    );
    const paidThisYearByEmployee = await this.paidEarningsThisFinancialYear(
      payableEmployees.map(employee => employee.id),
      run.companyId,
      run.payPeriodStart,
      fiscalYearStartMonth
    );

    // Off-cycle runs (bonus / arrears / advance-salary / F&F supplements) must NOT
    // pay the regular monthly salary again — they only disburse the supplemental
    // amounts (variable pay, arrears, etc.). Regular base earnings and the monthly
    // statutory items (PF/ESI/PT/LWF/loan/advance recovery) are therefore excluded;
    // only TDS applies to the supplemental gross, computed on the one-time amount
    // (not annualized ×12) to avoid over-withholding on a single payout.
    const isOffCycle = run.cycleType === PayrollCycleType.OFF_CYCLE;

    const benefitPayrollContext = await this.loadBenefitPayrollContext(
      run,
      employees.map(employee => employee.id),
      totalDays
    );

    const entries: PayrollComputationEntry[] = [];
    const computationExceptions: PayrollComputationException[] = [];
    const totals = {
      totalGross: 0,
      totalDeductions: 0,
      totalNet: 0,
      totalPF: 0,
      totalESI: 0,
      totalPT: 0,
      totalTDS: 0,
    };

    // Load statutory rates from DB (cached, with hardcoded fallbacks)
    const pfRates = await this.statutoryRatesService.getPfRates(run.companyId, run.payPeriodStart);
    const esiRates = await this.statutoryRatesService.getEsiRates(
      run.companyId,
      run.payPeriodStart
    );

    // Determine the entity's tax regime. CUSTOM (multi-country) entities replace
    // the Indian statutory items (PF/ESI/PT/TDS) with their own structured rules.
    const taxRegime = await this.loadEntityTaxRegime(run.companyId);
    const isCustomRegime = taxRegime.regime === 'CUSTOM';

    // For Indian regular runs, preload each employee's VERIFIED tax declaration for the run's
    // financial year so annualized TDS can be computed net of the standard deduction and declared
    // exemptions (80C/80D/HRA/home-loan), matching tax-declarations.calculateTaxLiability. Without
    // this, regular runs over-withhold for employees who have submitted declarations.
    const declarationsByEmployeeId =
      isCustomRegime || isOffCycle
        ? new Map<string, VerifiedTaxDeclaration>()
        : await this.loadVerifiedTaxDeclarations(
            this.resolveRunFinancialYear(run),
            employees.map(employee => employee.id)
          );

    for (const employee of payableEmployees) {
      const window = employmentWindow(
        run.payPeriodStart,
        run.payPeriodEnd,
        employee.dateOfJoining,
        employee.lastWorkingDate,
        timeZone
      );
      if (!window) {
        computationExceptions.push({
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          severity: 'MEDIUM',
          code: 'OUTSIDE_PAY_PERIOD',
          message: 'Joining date and last working day leave no payable days in this period',
        });
        continue;
      }

      const currentSalary = this.blendedApprovedSalary(
        employee.salaries,
        window.start,
        window.end
      );
      if (!currentSalary) {
        computationExceptions.push({
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          severity: 'HIGH',
          code: 'MISSING_SALARY',
          message: 'No approved salary covers this pay period',
        });
        continue;
      }

      try {
      const automaticArrears = await this.automaticBackdatedArrears(
        employee.id,
        employee.salaries,
        run
      );

      let presentDays = totalDays;
      let paidLeaveDays = 0;
      let unpaidLeaveDays = 0;
      let lopDays = 0;

      if (dto.includeLeaveData !== false) {
        const leaveSummary = await this.getLeaveSummary(
          employee.id,
          run.payPeriodStart,
          run.payPeriodEnd
        );
        paidLeaveDays = leaveSummary.paidLeaveDays;
        unpaidLeaveDays = leaveSummary.unpaidLeaveDays;
      }

      if (!isOffCycle) {
        if (dto.includeAttendance !== false) {
          const paidSummary = await this.getPaidDaysSummary(
            employee.id,
            run.companyId,
            run.payPeriodStart,
            run.payPeriodEnd,
            paidLeaveDays
          );
          presentDays = Math.min(totalDays, paidSummary.paidDays);
        }

        const lopResolution = await this.resolveEmployeeLopDays(
          employee.id,
          employee.employeeCode,
          run,
          dto,
          window.windowDays,
          dto.includeLeaveData !== false,
          { start: window.start, end: window.end }
        );
        lopDays = lopResolution.lopDays;
        if (lopResolution.warning) {
          computationExceptions.push({
            ...lopResolution.warning,
            employeeCode: lopResolution.warning.employeeCode ?? '',
          });
        }
      }

      const leaveDays = Math.min(totalDays, paidLeaveDays + unpaidLeaveDays);
      const salaryAlreadySettled = settledByFnf.has(employee.id);
      if (salaryAlreadySettled) {
        computationExceptions.push({
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          severity: 'HIGH',
          code: 'FNF_SALARY_ALREADY_SETTLED',
          message:
            'Full and final settlement already includes salary for this exit month. Regular salary was not paid again.',
        });
      }
      // Blend is already the monthly rate inside the payable window. Apply the window
      // once against the full period so a revision is not prorated a second time.
      // The ratio stays at full precision; only money amounts are rounded.
      const payableDays = Math.max(0, window.windowDays - lopDays);
      const payoutRatio = isOffCycle || salaryAlreadySettled ? 0 : payableDays / window.periodDays;

      const monthlyGross = Number(currentSalary.monthlyGross);
      const perDayGross = monthlyGross / window.periodDays;
      const baseGrossEarnings =
        isOffCycle || salaryAlreadySettled ? 0 : this.roundCurrency(monthlyGross * payoutRatio);

      const variablePay = this.readMapAmount(dto.variablePayByEmployeeId, employee.id);
      const manualArrearsPay = this.readMapAmount(dto.arrearsByEmployeeId, employee.id);
      const arrearsPay = this.roundCurrency(manualArrearsPay + automaticArrears.total);

      // Shift allowances & holiday/weekend/night-shift premiums (regular runs only).
      const shiftEarnings = isOffCycle
        ? { shiftAllowance: 0, premiumPay: 0, total: 0 }
        : await this.getShiftEarningsSummary(
            employee.id,
            run.companyId,
            run.payPeriodStart,
            run.payPeriodEnd,
            perDayGross,
            payoutRatio,
            dto.stackShiftPremiums === true
          );

      const overtimeSummary =
        dto.includeOvertime !== false
          ? await this.getOvertimeSummary(employee.id, run.payPeriodStart, run.payPeriodEnd)
          : { hours: 0, requestIds: [] as string[] };
      const importedOvertimeHours = this.readMapAmount(dto.overtimeHoursByEmployeeId, employee.id);
      const overtimeHours =
        importedOvertimeHours > 0 ? importedOvertimeHours : overtimeSummary.hours;
      const overtimeRateMultiplier = dto.overtimeRateMultiplier ?? 1.5;
      const hourlyRate = monthlyGross / Math.max(totalDays * 8, 1);
      const overtimePay = this.roundCurrency(overtimeHours * hourlyRate * overtimeRateMultiplier);

      let reimbursementPayout = this.readMapAmount(dto.reimbursementByEmployeeId, employee.id);
      let reimbursementIds: string[] = [];
      if (dto.includeApprovedReimbursements !== false) {
        const approved = await this.getApprovedReimbursements(
          employee.id,
          run.payPeriodStart,
          run.payPeriodEnd
        );
        reimbursementPayout = this.roundCurrency(reimbursementPayout + approved.totalAmount);
        reimbursementIds = approved.reimbursementIds;
      }

      const grossEarnings = this.roundCurrency(
        baseGrossEarnings +
          variablePay +
          arrearsPay +
          overtimePay +
          reimbursementPayout +
          shiftEarnings.total
      );

      let basicSalary = this.roundCurrency(monthlyGross * 0.4 * payoutRatio);
      if (currentSalary.components?.length) {
        const basicComponent = currentSalary.components.find(
          component => component.component?.code === 'BASIC'
        );
        if (basicComponent) {
          basicSalary = this.roundCurrency(Number(basicComponent.monthlyAmount) * payoutRatio);
        }
      }

      // Indian PF applies only under the India regime.
      const pfBase = isCustomRegime ? 0 : Math.min(basicSalary, pfRates.wageCeiling);
      const pfEmployee = this.roundCurrency(pfBase * pfRates.employeeRate);
      const pfEmployer = this.roundCurrency(pfBase * pfRates.employerRate);

      let esiEmployee = 0;
      let esiEmployer = 0;
      if (!isOffCycle && !isCustomRegime && grossEarnings < esiRates.eligibilityCeiling) {
        esiEmployee = this.roundCurrency(grossEarnings * esiRates.employeeRate);
        esiEmployer = this.roundCurrency(grossEarnings * esiRates.employerRate);
      }

      // Professional tax & LWF are Indian monthly statutory items, already levied
      // in the regular run; never on an off-cycle payout and never for a CUSTOM
      // (multi-country) regime, which carries its own tax rules.
      let professionalTax = 0;
      if (!isOffCycle && !isCustomRegime) {
        const ptResolution = await this.resolveProfessionalTax(
          grossEarnings,
          employee.location?.state ?? 'DEFAULT'
        );
        if (ptResolution.slabMissing) {
          computationExceptions.push({
            employeeId: employee.id,
            employeeCode: employee.employeeCode,
            severity: 'HIGH',
            code: 'PT_SLAB_MISSING',
            message: `Professional tax slab missing for state ${employee.location?.state ?? 'DEFAULT'}`,
          });
          continue;
        }
        professionalTax = ptResolution.tax;
      }
      const lwf =
        isOffCycle || isCustomRegime
          ? { employee: 0, employer: 0 }
          : this.calculateLwfContribution(grossEarnings, employee.location?.state ?? 'DEFAULT');

      let loanEMI = 0;
      if (!isOffCycle && dto.includeLoanEMI !== false) {
        loanEMI = await this.calculateLoanEMI(employee.id);
      }

      let advanceRecovery = 0;
      if (!isOffCycle && dto.includeAdvanceRecovery !== false) {
        const importedAdvanceRecovery = this.readMapAmount(
          dto.advanceRecoveryByEmployeeId,
          employee.id
        );
        const outstandingAdvance = await this.getOutstandingAdvanceBalance(employee.id);
        advanceRecovery = Math.min(importedAdvanceRecovery, outstandingAdvance);
      }

      const benefitAdjustments = this.buildEmployeeBenefitPayrollAdjustments(
        employee.id,
        benefitPayrollContext,
        basicSalary,
        payoutRatio
      );
      // Income tax / withholding. CUSTOM-regime entities use their structured
      // per-country tax rules; India entities use slab-based TDS (annualizing the
      // monthly gross, except for non-recurring off-cycle payouts).
      let tds: number;
      let taxBreakdown: PayrollTaxBreakdown | null = null;
      if (isCustomRegime) {
        const countryTax = this.computeCountryTax(grossEarnings, taxRegime.configs);
        tds = countryTax.employeeTotal;
        taxBreakdown = { regime: 'CUSTOM', lines: countryTax.lines };
      } else {
        const exitKey = employee.lastWorkingDate
          ? calendarDateKey(employee.lastWorkingDate, timeZone)
          : null;
        const paidSoFar = paidThisYearByEmployee.get(employee.id);
        const declaration = declarationsByEmployeeId.get(employee.id);
        const previousEmployerIncome = Number(declaration?.prevEmployerIncome ?? 0);
        const previousEmployerTds = Number(declaration?.prevEmployerTDS ?? 0);
        const annualIncome = isOffCycle
          ? grossEarnings
          : projectAnnualEarnings({
              paidThisYear: paidSoFar?.gross ?? 0,
              thisMonthEarnings: grossEarnings,
              fullMonthlyGross: monthlyGross,
              remainingFullMonths: remainingFullSalaryMonths({
                runYear: run.year,
                runMonth: run.month,
                fiscalYearStartMonth,
                exitYear: exitKey ? Number(exitKey.slice(0, 4)) : null,
                exitMonth: exitKey ? Number(exitKey.slice(5, 7)) : null,
              }),
            }) + (Number.isFinite(previousEmployerIncome) ? previousEmployerIncome : 0);
        // Standard deduction + verified-declaration exemptions (80C/80D/HRA/home-loan) reduce the
        // annualized taxable income on regular runs, mirroring tax-declarations.calculateTaxLiability
        // so the two TDS figures do not diverge. Off-cycle payouts keep their one-time amount.
        const declarationReduction = isOffCycle
          ? 0
          : this.computeTaxDeclarationAnnualExemptions(
              declarationsByEmployeeId.get(employee.id),
              annualIncome
            );
        const taxableAnnualIncome = Math.max(
          0,
          annualIncome - benefitAdjustments.taxableAnnualReduction - declarationReduction
        );
        if (isOffCycle) {
          tds = await this.statutoryRatesService.calculateMonthlyTDS(
            taxableAnnualIncome,
            run.companyId,
            run.payPeriodStart
          );
        } else {
          const annualTax = this.statutoryRatesService.calculateAnnualTDS
            ? await this.statutoryRatesService.calculateAnnualTDS(
                taxableAnnualIncome,
                run.companyId,
                run.payPeriodStart
              )
            : (await this.statutoryRatesService.calculateMonthlyTDS(
                taxableAnnualIncome,
                run.companyId,
                run.payPeriodStart
              )) * 12;
          const exitThisMonth =
            exitKey != null &&
            exitKey.slice(0, 7) === `${run.year}-${String(run.month).padStart(2, '0')}`;
          const remainingPayrollMonths = exitThisMonth
            ? 1
            : remainingFullSalaryMonths({
                runYear: run.year,
                runMonth: run.month,
                fiscalYearStartMonth,
              }) + 1;
          const alreadyDeducted =
            (paidSoFar?.tds ?? 0) +
            (Number.isFinite(previousEmployerTds) ? previousEmployerTds : 0);
          tds = payrollTaxInstallment(annualTax, alreadyDeducted, remainingPayrollMonths);
        }
      }
      const totalDeductions = this.roundCurrency(
        pfEmployee +
          esiEmployee +
          lwf.employee +
          professionalTax +
          loanEMI +
          tds +
          advanceRecovery +
          benefitAdjustments.employeeDeductions
      );
      const netPay = this.roundCurrency(grossEarnings - totalDeductions);

      const items = [
        ...this.buildPayslipItems(currentSalary.components, payoutRatio, {
          variablePay,
          arrearsPay: manualArrearsPay,
          overtimePay,
          reimbursementPayout,
          advanceRecovery,
          lwfDeduction: lwf.employee,
        }),
        ...benefitAdjustments.items,
      ];
      if (automaticArrears.lines.length) {
        const arrearTemplate =
          currentSalary.components.find(component => component.component?.code === 'ARREARS') ||
          currentSalary.components[0];
        if (arrearTemplate?.componentId) {
          for (const line of automaticArrears.lines) {
            items.push({
              componentId: arrearTemplate.componentId,
              componentType: 'EARNING',
              componentName: line.displayName,
              amount: line.amount,
              arrearsSettledKey: line.settledKey,
            });
          }
        }
      }

      entries.push({
        employeeId: employee.id,
        calculatedLastWorkingDate: employee.lastWorkingDate
          ? calendarDateKey(employee.lastWorkingDate, timeZone)
          : null,
        totalDays,
        presentDays,
        leaveDays,
        lopDays,
        grossEarnings,
        totalDeductions,
        netPay,
        pfEmployee,
        pfEmployer,
        esiEmployee,
        esiEmployer,
        lwfEmployee: lwf.employee,
        professionalTax,
        tds,
        loanEMI,
        advanceRecovery,
        reimbursementPayout,
        variablePay,
        arrearsPay,
        overtimePay,
        items,
        reimbursementIds,
        overtimeRequestIds: overtimeSummary.requestIds,
        flexiDeclarationIds: benefitAdjustments.flexiDeclarationIds,
        esopRequestIds: benefitAdjustments.esopRequestIds,
        taxBreakdown,
      });

      totals.totalGross = this.roundCurrency(totals.totalGross + grossEarnings);
      totals.totalDeductions = this.roundCurrency(totals.totalDeductions + totalDeductions);
      totals.totalNet = this.roundCurrency(totals.totalNet + netPay);
      totals.totalPF = this.roundCurrency(totals.totalPF + pfEmployee);
      totals.totalESI = this.roundCurrency(totals.totalESI + esiEmployee);
      totals.totalPT = this.roundCurrency(totals.totalPT + professionalTax);
      totals.totalTDS = this.roundCurrency(totals.totalTDS + tds);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Payroll computation failed for this employee';
        computationExceptions.push({
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          severity: 'HIGH',
          code: 'COMPUTATION_FAILED',
          message,
        });
      }
    }

    return { entries, computationExceptions, totals };
  }

  protected validateCyclePeriod(
    cycleType: PayrollCycleType,
    payPeriodStart: Date,
    payPeriodEnd: Date,
    customCycleDays?: number
  ) {
    const totalDays = this.calculateTotalDays(payPeriodStart, payPeriodEnd);
    if (totalDays <= 0) {
      throw new BadRequestException('Invalid pay period dates');
    }

    // Off-cycle runs (bonus/arrears/advance-salary/F&F) are not bound to a regular
    // cycle length — any valid (>0 day) period is acceptable. They pay only the
    // supplemental amounts, never the regular monthly salary (see computePayroll).
    if (cycleType === PayrollCycleType.OFF_CYCLE) {
      return;
    }

    if (cycleType === PayrollCycleType.MONTHLY && (totalDays < 27 || totalDays > 31)) {
      throw new BadRequestException('Monthly payroll cycle must be between 27 and 31 days');
    }
    if (cycleType === PayrollCycleType.BI_WEEKLY && (totalDays < 13 || totalDays > 15)) {
      throw new BadRequestException('Bi-weekly payroll cycle must be between 13 and 15 days');
    }
    if (cycleType === PayrollCycleType.WEEKLY && (totalDays < 6 || totalDays > 8)) {
      throw new BadRequestException('Weekly payroll cycle must be between 6 and 8 days');
    }
    if (cycleType === PayrollCycleType.CUSTOM) {
      if (!customCycleDays || customCycleDays <= 0) {
        throw new BadRequestException('customCycleDays is required for CUSTOM payroll cycle');
      }
      if (totalDays !== customCycleDays) {
        throw new BadRequestException(
          'Pay period length must match customCycleDays for CUSTOM cycle'
        );
      }
    }
  }

  protected sanitizeCorrectionsPayload(payload: {
    variablePayByEmployeeId?: Record<string, number>;
    arrearsByEmployeeId?: Record<string, number>;
    reimbursementByEmployeeId?: Record<string, number>;
    overtimeHoursByEmployeeId?: Record<string, number>;
    advanceRecoveryByEmployeeId?: Record<string, number>;
    leaveWithoutPayDaysByEmployeeId?: Record<string, number>;
  }) {
    const sanitizeMap = (value?: Record<string, number>) => {
      if (!value) {
        return undefined;
      }
      return Object.entries(value).reduce(
        (acc, [employeeId, raw]) => {
          const amount = Number(raw);
          if (Number.isFinite(amount)) {
            acc[employeeId] = amount;
          }
          return acc;
        },
        {} as Record<string, number>
      );
    };

    return {
      variablePayByEmployeeId: sanitizeMap(payload.variablePayByEmployeeId),
      arrearsByEmployeeId: sanitizeMap(payload.arrearsByEmployeeId),
      reimbursementByEmployeeId: sanitizeMap(payload.reimbursementByEmployeeId),
      overtimeHoursByEmployeeId: sanitizeMap(payload.overtimeHoursByEmployeeId),
      advanceRecoveryByEmployeeId: sanitizeMap(payload.advanceRecoveryByEmployeeId),
      leaveWithoutPayDaysByEmployeeId: sanitizeMap(payload.leaveWithoutPayDaysByEmployeeId),
    };
  }

  protected mergeProcessPayloads(
    persistedCorrections: Record<string, unknown> | null,
    dto?: ProcessPayrollDto
  ): ProcessPayrollDto {
    const stored = this.sanitizeCorrectionsPayload({
      variablePayByEmployeeId: persistedCorrections?.variablePayByEmployeeId as Record<
        string,
        number
      >,
      arrearsByEmployeeId: persistedCorrections?.arrearsByEmployeeId as Record<string, number>,
      reimbursementByEmployeeId: persistedCorrections?.reimbursementByEmployeeId as Record<
        string,
        number
      >,
      overtimeHoursByEmployeeId: persistedCorrections?.overtimeHoursByEmployeeId as Record<
        string,
        number
      >,
      advanceRecoveryByEmployeeId: persistedCorrections?.advanceRecoveryByEmployeeId as Record<
        string,
        number
      >,
      leaveWithoutPayDaysByEmployeeId:
        persistedCorrections?.leaveWithoutPayDaysByEmployeeId as Record<string, number>,
    });

    return {
      ...stored,
      ...dto,
      variablePayByEmployeeId: {
        ...(stored.variablePayByEmployeeId ?? {}),
        ...(dto?.variablePayByEmployeeId ?? {}),
      },
      arrearsByEmployeeId: {
        ...(stored.arrearsByEmployeeId ?? {}),
        ...(dto?.arrearsByEmployeeId ?? {}),
      },
      reimbursementByEmployeeId: {
        ...(stored.reimbursementByEmployeeId ?? {}),
        ...(dto?.reimbursementByEmployeeId ?? {}),
      },
      overtimeHoursByEmployeeId: {
        ...(stored.overtimeHoursByEmployeeId ?? {}),
        ...(dto?.overtimeHoursByEmployeeId ?? {}),
      },
      advanceRecoveryByEmployeeId: {
        ...(stored.advanceRecoveryByEmployeeId ?? {}),
        ...(dto?.advanceRecoveryByEmployeeId ?? {}),
      },
      leaveWithoutPayDaysByEmployeeId: {
        ...(stored.leaveWithoutPayDaysByEmployeeId ?? {}),
        ...(dto?.leaveWithoutPayDaysByEmployeeId ?? {}),
      },
    };
  }

  protected async resetPayrollRunArtifactsInTransaction(
    tx: Prisma.TransactionClient,
    payrollRunId: string,
    options: {
      nextStatus: PayrollStatus;
      appendNote?: string | null;
      exceptionSummary?: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
      processedById?: string | null;
    }
  ) {
    const currentRun = await tx.payrollRun.findUnique({
      where: { id: payrollRunId },
      select: { id: true, notes: true },
    });

    if (!currentRun) {
      throw new NotFoundException('Payroll run not found');
    }

    const payslips = await tx.payslip.findMany({
      where: { payrollRunId },
      select: { id: true },
    });
    const payslipIds = payslips.map(payslip => payslip.id);

    if (payslipIds.length > 0) {
      await tx.payslipItem.deleteMany({
        where: { payslipId: { in: payslipIds } },
      });
    }

    await this.revertRunSideEffectsInTransaction(tx, payrollRunId);

    await tx.payslip.deleteMany({
      where: { payrollRunId },
    });

    await tx.payrollStatutoryFiling.deleteMany({
      where: { payrollRunId },
    });

    return tx.payrollRun.update({
      where: { id: payrollRunId },
      data: {
        status: options.nextStatus,
        totalEmployees: 0,
        totalGross: 0,
        totalDeductions: 0,
        totalNet: 0,
        totalPF: 0,
        totalESI: 0,
        totalPT: 0,
        totalTDS: 0,
        processedAt: null,
        processedById: options.processedById ?? null,
        lockedAt: null,
        releasedAt: null,
        approvedAt: null,
        approvedById: null,
        paidById: null,
        unlockRequestedById: null,
        unlockRequestedAt: null,
        unlockReason: null,
        exceptionSummary: options.exceptionSummary ?? Prisma.JsonNull,
        notes: options.appendNote
          ? [currentRun.notes, options.appendNote].filter(Boolean).join('\n')
          : currentRun.notes,
      },
    });
  }

  /**
   * Undo everything a processed run wrote outside its own payslips. Must run before the
   * payslips are deleted: payroll_loan_recoveries cascade-delete with them.
   */
  protected async revertRunSideEffectsInTransaction(
    tx: Prisma.TransactionClient,
    payrollRunId: string
  ) {
    await this.revertAdvanceRecoveriesInTransaction(tx, payrollRunId);
    await this.revertLoanRecoveriesInTransaction(tx, payrollRunId);

    await tx.reimbursement.updateMany({
      where: {
        paidInPayrollId: payrollRunId,
      },
      data: {
        status: ReimbursementStatus.APPROVED,
        paidAt: null,
        paidInPayrollId: null,
      },
    });

    await tx.overtimeRequest.updateMany({
      where: {
        payoutReference: payrollRunId,
      },
      data: {
        payoutProcessed: false,
        payoutReference: null,
      },
    });
  }

  protected async revertLoanRecoveriesInTransaction(
    tx: Prisma.TransactionClient,
    payrollRunId: string
  ) {
    const recoveries = await tx.payrollLoanRecovery.findMany({
      where: { payrollRunId },
      select: { loanId: true, amount: true },
    });

    const amountByLoanId = new Map<string, number>();
    for (const recovery of recoveries) {
      amountByLoanId.set(
        recovery.loanId,
        (amountByLoanId.get(recovery.loanId) ?? 0) + Number(recovery.amount)
      );
    }

    for (const [loanId, amount] of amountByLoanId) {
      const loan = await tx.loan.findUnique({
        where: { id: loanId },
        select: { id: true, totalRepaid: true, remainingAmount: true, status: true },
      });
      if (!loan) {
        continue;
      }

      const nextTotalRepaid = this.roundCurrency(Math.max(0, Number(loan.totalRepaid) - amount));
      const nextRemaining = this.roundCurrency(Number(loan.remainingAmount) + amount);
      const repaymentStatuses: LoanStatus[] = [LoanStatus.REPAYING, LoanStatus.CLOSED];
      const nextStatus = !repaymentStatuses.includes(loan.status)
        ? loan.status
        : nextTotalRepaid <= 0
          ? LoanStatus.DISBURSED
          : nextRemaining > 0
            ? LoanStatus.REPAYING
            : LoanStatus.CLOSED;

      await tx.loan.update({
        where: { id: loan.id },
        data: {
          totalRepaid: nextTotalRepaid,
          remainingAmount: nextRemaining,
          status: nextStatus,
        },
      });
    }

    await tx.payrollLoanRecovery.deleteMany({
      where: { payrollRunId },
    });
  }

  protected async writePayrollAudit(
    client: Prisma.TransactionClient | PrismaService,
    entry: {
      companyId: string | null;
      userId?: string | null;
      action: string;
      entityId: string;
      entityType?: string;
      oldValue?: Record<string, unknown> | null;
      newValue?: Record<string, unknown> | null;
    }
  ) {
    await client.auditLog.create({
      data: {
        companyId: entry.companyId,
        userId: entry.userId?.trim() || null,
        action: entry.action,
        module: 'PAYROLL',
        entityId: entry.entityId,
        entityType: entry.entityType ?? 'PAYROLL_RUN',
        oldValue: (entry.oldValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        newValue: {
          ...(entry.newValue ?? {}),
          at: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
  }

  protected async writePayrollApprovalLog(
    client: Prisma.TransactionClient | PrismaService,
    entry: {
      companyId: string;
      payrollRunId: string;
      fromStatus: PayrollStatus;
      toStatus: PayrollStatus;
      actorId?: string | null;
      role: string;
      action: string;
      remarks?: string | null;
      isOverride?: boolean;
    }
  ) {
    const approvalLog = (client as Prisma.TransactionClient).payrollApprovalLog;
    if (!approvalLog?.create) {
      return;
    }
    await approvalLog.create({
      data: {
        companyId: entry.companyId,
        payrollRunId: entry.payrollRunId,
        fromStatus: entry.fromStatus,
        toStatus: entry.toStatus,
        actorId: entry.actorId?.trim() || null,
        role: entry.role,
        action: entry.action,
        remarks: entry.remarks?.trim() || null,
        isOverride: entry.isOverride ?? false,
      },
    });
  }

  protected async revertAdvanceRecoveriesInTransaction(
    tx: Prisma.TransactionClient,
    payrollRunId: string
  ) {
    const recoveries = await tx.payrollAdvanceRecovery.findMany({
      where: { payrollRunId },
      orderBy: { createdAt: 'desc' },
    });

    for (const recovery of recoveries) {
      const advance = await tx.expenseAdvance.findUnique({
        where: { id: recovery.expenseAdvanceId },
        select: {
          id: true,
          settledAmount: true,
          recoveredAmount: true,
          balanceAmount: true,
          balanceRecoveryReference: true,
          recoveredAt: true,
          settledAt: true,
        },
      });

      if (!advance) {
        continue;
      }

      const nextRecoveredAmount = this.roundCurrency(
        Math.max(0, Number(advance.recoveredAmount) - Number(recovery.amount))
      );
      const nextBalanceAmount = this.roundCurrency(
        Number(advance.balanceAmount) + Number(recovery.amount)
      );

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
          recoveredAt: nextRecoveredAmount > 0 ? advance.recoveredAt : null,
          balanceRecoveryReference:
            nextRecoveredAmount > 0 ? advance.balanceRecoveryReference : null,
          settledAt: nextBalanceAmount === 0 ? advance.settledAt : null,
        },
      });
    }

    await tx.payrollAdvanceRecovery.deleteMany({
      where: { payrollRunId },
    });
  }

  protected deriveAdvanceStatus(
    settledAmount: number,
    recoveredAmount: number,
    balanceAmount: number
  ): AdvanceStatus {
    if (balanceAmount <= 0) {
      return recoveredAmount > 0 ? AdvanceStatus.RECOVERED : AdvanceStatus.SETTLED;
    }

    if (recoveredAmount > 0 || settledAmount > 0) {
      return AdvanceStatus.PARTIALLY_SETTLED;
    }

    return AdvanceStatus.DISBURSED;
  }

  protected mergePayrollExceptionLists<
    T extends {
      employeeId: string;
      employeeCode: string;
      severity: 'HIGH' | 'MEDIUM';
      code: string;
      message: string;
    },
  >(primary: T[], ...additional: T[][]): T[] {
    const seen = new Set<string>();
    const merged: T[] = [];
    for (const list of [primary, ...additional]) {
      for (const item of list) {
        const key = `${item.employeeId}:${item.code}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        merged.push(item);
      }
    }
    return merged;
  }

  protected summarizePayrollExceptions(
    exceptions: Array<{ severity: 'HIGH' | 'MEDIUM'; code: string; employeeCode: string }>
  ) {
    const bySeverity = exceptions.reduce(
      (acc, exception) => {
        acc[exception.severity] += 1;
        return acc;
      },
      { HIGH: 0, MEDIUM: 0 }
    );
    const byCode = exceptions.reduce(
      (acc, exception) => {
        acc[exception.code] = (acc[exception.code] ?? 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    return {
      generatedAt: new Date().toISOString(),
      totalExceptions: exceptions.length,
      bySeverity,
      byCode,
      sampleEmployees: exceptions.slice(0, 20).map(item => item.employeeCode),
    };
  }

  protected async resolvePayslipTemplate(
    companyId: string,
    templateCode: string | undefined,
    languageCode: string
  ) {
    if (templateCode) {
      return this.prisma.payslipTemplate.findFirst({
        where: {
          code: templateCode,
          languageCode,
          isActive: true,
          OR: [{ companyId }, { companyId: null }],
        },
        orderBy: [{ companyId: 'desc' }],
      });
    }

    return this.prisma.payslipTemplate.findFirst({
      where: {
        languageCode,
        isActive: true,
        isDefault: true,
        OR: [{ companyId }, { companyId: null }],
      },
      orderBy: [{ companyId: 'desc' }],
    });
  }

  protected getPayslipLabels(languageCode: string, overrides?: Record<string, string> | null) {
    const englishLabels = {
      payslipTitle: 'Payslip',
      period: 'Period',
      employee: 'Employee',
      employeeCode: 'Employee Code',
      department: 'Department',
      designation: 'Designation',
      earningsAndDeductions: 'Earnings & Deductions',
      grossEarnings: 'Gross Earnings',
      totalDeductions: 'Total Deductions',
      netPay: 'Net Pay',
      pfEmployee: 'PF Employee',
      pfEmployer: 'PF Employer',
      esiEmployee: 'ESI Employee',
      esiEmployer: 'ESI Employer',
      professionalTax: 'Professional Tax',
      tds: 'TDS',
      workingDays: 'Working Days',
      totalDays: 'Total Days',
      presentDays: 'Present Days',
      leaveDays: 'Leave Days',
      lopDays: 'LOP Days',
      ytdSummary: 'YTD Summary',
      ytdGross: 'YTD Gross',
      ytdDeductions: 'YTD Deductions',
      ytdNet: 'YTD Net',
      ytdTds: 'YTD TDS',
      ytdPfEmployee: 'YTD PF Employee',
    };
    const hindiLabels = {
      payslipTitle: 'Vetan Parchi',
      period: 'Avadhi',
      employee: 'Karmachari',
      employeeCode: 'Karmachari Code',
      department: 'Vibhag',
      designation: 'Padnaam',
      earningsAndDeductions: 'Aay aur Katauti',
      grossEarnings: 'Kul Aay',
      totalDeductions: 'Kul Katauti',
      netPay: 'Shuddh Vetan',
      pfEmployee: 'PF Karmachari',
      pfEmployer: 'PF Niyokta',
      esiEmployee: 'ESI Karmachari',
      esiEmployer: 'ESI Niyokta',
      professionalTax: 'Professional Tax',
      tds: 'TDS',
      workingDays: 'Karya Din',
      totalDays: 'Kul Din',
      presentDays: 'Upasthit Din',
      leaveDays: 'Chhutti Din',
      lopDays: 'LOP Din',
      ytdSummary: 'YTD Saaransh',
      ytdGross: 'YTD Kul Aay',
      ytdDeductions: 'YTD Kul Katauti',
      ytdNet: 'YTD Shuddh Vetan',
      ytdTds: 'YTD TDS',
      ytdPfEmployee: 'YTD PF Karmachari',
    };
    const normalizedLanguageCode = normalizeLocaleCode(languageCode, DEFAULT_APP_LOCALE);
    const baseline = normalizedLanguageCode.startsWith('hi') ? hindiLabels : englishLabels;
    return {
      ...baseline,
      ...(overrides ?? {}),
    };
  }

  protected async getLeaveSummary(
    employeeId: string,
    start: Date,
    end: Date
  ): Promise<{ paidLeaveDays: number; unpaidLeaveDays: number }> {
    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId,
        status: 'APPROVED',
        fromDate: { lte: end },
        toDate: { gte: start },
      },
      take: 500, // Safety cap — a single employee cannot have >500 leaves in one period
      include: {
        leaveType: {
          select: { isPaid: true },
        },
      },
    });

    let paidLeaveDays = 0;
    let unpaidLeaveDays = 0;
    for (const leave of leaves) {
      const overlapStart = leave.fromDate > start ? leave.fromDate : start;
      const overlapEnd = leave.toDate < end ? leave.toDate : end;
      if (overlapStart > overlapEnd) {
        continue;
      }

      const requestCalendarDays = this.calculateTotalDays(leave.fromDate, leave.toDate);
      const overlapCalendarDays = this.calculateTotalDays(overlapStart, overlapEnd);
      const requestDays = Number(leave.totalDays);
      const effectiveDays =
        requestCalendarDays > 0
          ? this.roundCurrency((requestDays * overlapCalendarDays) / requestCalendarDays)
          : 0;

      if (leave.leaveType.isPaid) {
        paidLeaveDays = this.roundCurrency(paidLeaveDays + effectiveDays);
      } else {
        unpaidLeaveDays = this.roundCurrency(unpaidLeaveDays + effectiveDays);
      }
    }

    return { paidLeaveDays, unpaidLeaveDays };
  }

  protected async getOvertimeSummary(
    employeeId: string,
    start: Date,
    end: Date
  ): Promise<{ hours: number; requestIds: string[] }> {
    const overtimeRequests = await this.prisma.overtimeRequest.findMany({
      where: {
        employeeId,
        status: RequestStatus.APPROVED,
        payoutProcessed: false,
        date: { gte: start, lte: end },
      },
      take: 200, // Safety cap per employee per period
      select: {
        id: true,
        plannedHours: true,
        actualHours: true,
      },
    });

    const hours = overtimeRequests.reduce((sum, request) => {
      const effectiveHours = Number(request.actualHours ?? request.plannedHours ?? 0);
      return this.roundCurrency(sum + effectiveHours);
    }, 0);

    return {
      hours,
      requestIds: overtimeRequests.map(request => request.id),
    };
  }

  protected async getApprovedReimbursements(
    employeeId: string,
    start: Date,
    end: Date
  ): Promise<{ totalAmount: number; reimbursementIds: string[] }> {
    const reimbursements = await this.prisma.reimbursement.findMany({
      where: {
        employeeId,
        status: ReimbursementStatus.APPROVED,
        payoutMode: ReimbursementPayoutMode.PAYROLL,
        paidInPayrollId: null,
        expenseDate: { gte: start, lte: end },
      },
      take: 500, // Safety cap per employee per period
      select: {
        id: true,
        amount: true,
        approvedAmount: true,
      },
    });

    const totalAmount = reimbursements.reduce((sum, reimbursement) => {
      const amount = Number(reimbursement.approvedAmount ?? reimbursement.amount);
      return this.roundCurrency(sum + amount);
    }, 0);

    return {
      totalAmount,
      reimbursementIds: reimbursements.map(reimbursement => reimbursement.id),
    };
  }

  protected async getOutstandingAdvanceBalance(employeeId: string): Promise<number> {
    const advances = await this.prisma.expenseAdvance.findMany({
      where: {
        employeeId,
        status: { in: [AdvanceStatus.DISBURSED, AdvanceStatus.PARTIALLY_SETTLED] },
        balanceAmount: { gt: 0 },
      },
      take: 200, // Safety cap — single employee shouldn't have >200 outstanding advances
      select: {
        balanceAmount: true,
      },
    });

    return this.roundCurrency(
      advances.reduce((sum, advance) => sum + Number(advance.balanceAmount), 0)
    );
  }

  protected async applyAdvanceRecoveryInTransaction(
    tx: Prisma.TransactionClient,
    payrollRunId: string,
    payslipId: string,
    employeeId: string,
    requestedRecoveryAmount: number
  ) {
    if (requestedRecoveryAmount <= 0) {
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

    let pendingRecovery = this.roundCurrency(requestedRecoveryAmount);
    for (const advance of advances) {
      if (pendingRecovery <= 0) {
        break;
      }

      const balance = Number(advance.balanceAmount);
      const recovery = Math.min(balance, pendingRecovery);
      const nextRecoveredAmount = this.roundCurrency(Number(advance.recoveredAmount) + recovery);
      const nextBalanceAmount = this.roundCurrency(balance - recovery);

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

      await tx.payrollAdvanceRecovery.create({
        data: {
          payrollRunId,
          payslipId,
          expenseAdvanceId: advance.id,
          amount: recovery,
        },
      });

      pendingRecovery = this.roundCurrency(pendingRecovery - recovery);
    }
  }

  protected async loadBenefitPayrollContext(
    run: Awaited<ReturnType<PayrollRunService['findPayrollRunById']>>,
    employeeIds: string[],
    totalDays: number
  ): Promise<BenefitPayrollContext> {
    if (employeeIds.length === 0) {
      return {
        components: new Map(),
        insurancePremiumsByEmployeeId: new Map(),
        flexiExemptionsByEmployeeId: new Map(),
        esopTaxesByEmployeeId: new Map(),
        retirementProfilesByEmployeeId: new Map(),
      };
    }

    const [
      insurancePremiumsByEmployeeId,
      flexiExemptionsByEmployeeId,
      esopTaxesByEmployeeId,
      retirementProfilesByEmployeeId,
    ] = await Promise.all([
      this.loadInsurancePremiumsForPayroll(run, employeeIds, totalDays),
      this.loadFlexiExemptionsForPayroll(run, employeeIds),
      this.loadEsopPerquisiteTaxesForPayroll(run, employeeIds),
      this.loadRetirementProfilesForPayroll(run, employeeIds),
    ]);

    const hasBenefitAdjustments =
      insurancePremiumsByEmployeeId.size > 0 ||
      flexiExemptionsByEmployeeId.size > 0 ||
      esopTaxesByEmployeeId.size > 0 ||
      this.hasRetirementPayrollAdjustments(retirementProfilesByEmployeeId);
    const components = hasBenefitAdjustments
      ? await this.ensureBenefitPayrollComponents(run.companyId)
      : new Map<BenefitPayrollComponentCode, BenefitPayrollComponent>();

    return {
      components,
      insurancePremiumsByEmployeeId,
      flexiExemptionsByEmployeeId,
      esopTaxesByEmployeeId,
      retirementProfilesByEmployeeId,
    };
  }

  protected hasRetirementPayrollAdjustments(
    profilesByEmployeeId: BenefitPayrollContext['retirementProfilesByEmployeeId']
  ): boolean {
    for (const profiles of profilesByEmployeeId.values()) {
      for (const profile of profiles) {
        if (profile.contributions.length > 0) {
          return true;
        }
        if (profile.vpfEnabled && Number(profile.vpfPercentage ?? 0) > 0) {
          return true;
        }
        if (
          profile.npsEnabled &&
          (Number(profile.npsContributionEmployee ?? 0) > 0 ||
            Number(profile.npsContributionEmployer ?? 0) > 0)
        ) {
          return true;
        }
        if (profile.superannuationEnabled && Number(profile.superannuationContribution ?? 0) > 0) {
          return true;
        }
      }
    }
    return false;
  }

  protected async ensureBenefitPayrollComponents(
    companyId: string
  ): Promise<Map<BenefitPayrollComponentCode, BenefitPayrollComponent>> {
    const definitions: Array<{
      code: BenefitPayrollComponentCode;
      name: string;
      componentType: ComponentType;
      description: string;
      displayOrder: number;
      isTaxable?: boolean;
    }> = [
      {
        code: 'BENEFIT_INSURANCE_PREMIUM',
        name: 'Insurance Premium Deduction',
        componentType: ComponentType.DEDUCTION,
        description: 'System payroll component for Module 11 insurance premium deductions.',
        displayOrder: 8100,
        isTaxable: false,
      },
      {
        code: 'BENEFIT_FLEXI_TAX_EXEMPTION',
        name: 'Flexi Tax Exemption',
        componentType: ComponentType.REIMBURSEMENT,
        description: 'System payroll component for approved flexi-pay tax exemptions.',
        displayOrder: 8110,
        isTaxable: false,
      },
      {
        code: 'BENEFIT_RETIREMENT_PF',
        name: 'Retirement PF Contribution',
        componentType: ComponentType.DEDUCTION,
        description: 'System payroll component for Module 11 PF contribution ledger deductions.',
        displayOrder: 8120,
        isTaxable: false,
      },
      {
        code: 'BENEFIT_RETIREMENT_VPF',
        name: 'VPF Contribution',
        componentType: ComponentType.DEDUCTION,
        description: 'System payroll component for VPF deductions from retirement benefits.',
        displayOrder: 8130,
        isTaxable: false,
      },
      {
        code: 'BENEFIT_RETIREMENT_NPS',
        name: 'NPS Contribution',
        componentType: ComponentType.DEDUCTION,
        description: 'System payroll component for NPS deductions from retirement benefits.',
        displayOrder: 8140,
        isTaxable: false,
      },
      {
        code: 'BENEFIT_RETIREMENT_GRATUITY',
        name: 'Gratuity Contribution',
        componentType: ComponentType.DEDUCTION,
        description: 'System payroll component for gratuity contribution ledger deductions.',
        displayOrder: 8150,
        isTaxable: false,
      },
      {
        code: 'BENEFIT_RETIREMENT_EMPLOYER_CONTRIBUTION',
        name: 'Employer Retirement Contribution',
        componentType: ComponentType.EARNING,
        description: 'System payroll component for employer-paid retirement contributions.',
        displayOrder: 8155,
        isTaxable: false,
      },
      {
        code: 'BENEFIT_RETIREMENT_SUPERANNUATION',
        name: 'Superannuation Contribution',
        componentType: ComponentType.EARNING,
        description: 'System payroll component for employer superannuation contributions.',
        displayOrder: 8160,
        isTaxable: false,
      },
      {
        code: 'BENEFIT_ESOP_PERQUISITE_TAX',
        name: 'ESOP Perquisite Tax',
        componentType: ComponentType.DEDUCTION,
        description:
          'System payroll component for ESOP perquisite tax backed by executed exercise request data.',
        displayOrder: 8170,
        isTaxable: false,
      },
    ];

    const components = new Map<BenefitPayrollComponentCode, BenefitPayrollComponent>();
    for (const definition of definitions) {
      const component = await this.prisma.salaryComponent.upsert({
        where: {
          code_companyId: {
            code: definition.code,
            companyId,
          },
        },
        create: {
          companyId,
          code: definition.code,
          name: definition.name,
          description: definition.description,
          componentType: definition.componentType,
          calculationType: CalculationType.FIXED,
          isTaxable: definition.isTaxable ?? false,
          isStatutory: false,
          isPFApplicable: false,
          isESIApplicable: false,
          isPTApplicable: false,
          displayOrder: definition.displayOrder,
          showInPayslip: true,
          isActive: true,
        },
        update: {
          name: definition.name,
          description: definition.description,
          componentType: definition.componentType,
          calculationType: CalculationType.FIXED,
          isTaxable: definition.isTaxable ?? false,
          showInPayslip: true,
          isActive: true,
        },
        select: {
          id: true,
          code: true,
          name: true,
          componentType: true,
        },
      });

      components.set(definition.code, {
        id: component.id,
        code: definition.code,
        name: component.name,
        componentType: component.componentType,
      });
    }

    return components;
  }

  protected async loadInsurancePremiumsForPayroll(
    run: Awaited<ReturnType<PayrollRunService['findPayrollRunById']>>,
    employeeIds: string[],
    totalDays: number
  ): Promise<Map<string, Array<{ policyId: string; policyName: string; amount: number }>>> {
    const policies = await this.prisma.insurancePolicy.findMany({
      where: {
        companyId: run.companyId,
        isActive: true,
        premiumDeductionEnabled: true,
        premiumAmount: { gt: 0 },
        AND: [
          { OR: [{ policyStartDate: null }, { policyStartDate: { lte: run.payPeriodEnd } }] },
          { OR: [{ policyEndDate: null }, { policyEndDate: { gte: run.payPeriodStart } }] },
        ],
      },
      select: {
        id: true,
        name: true,
        code: true,
        premiumAmount: true,
        policyStartDate: true,
        policyEndDate: true,
        policyDetails: true,
      },
    });

    if (policies.length === 0) {
      return new Map();
    }

    const employeeIdSet = new Set(employeeIds);
    const policyById = new Map(policies.map(policy => [policy.id, policy]));
    const policyIdByCode = new Map(
      policies.map(policy => [policy.code.trim().toUpperCase(), policy.id])
    );
    const coveredPolicyIdsByEmployeeId = new Map<string, Set<string>>();
    const addCoveredPolicy = (employeeId: string, policyId: string) => {
      if (!employeeIdSet.has(employeeId) || !policyById.has(policyId)) {
        return;
      }
      const existing = coveredPolicyIdsByEmployeeId.get(employeeId) ?? new Set<string>();
      existing.add(policyId);
      coveredPolicyIdsByEmployeeId.set(employeeId, existing);
    };

    const policyIds = policies.map(policy => policy.id);
    const [dependents, ecards, enrollments] = await Promise.all([
      this.prisma.insuranceDependent.findMany({
        where: {
          employeeId: { in: employeeIds },
          policyId: { in: policyIds },
          isActive: true,
        },
        select: { employeeId: true, policyId: true },
      }),
      this.prisma.insuranceECard.findMany({
        where: {
          employeeId: { in: employeeIds },
          policyId: { in: policyIds },
          isActive: true,
          AND: [
            { OR: [{ validFrom: null }, { validFrom: { lte: run.payPeriodEnd } }] },
            { OR: [{ validTo: null }, { validTo: { gte: run.payPeriodStart } }] },
          ],
        },
        select: { employeeId: true, policyId: true },
      }),
      this.prisma.benefitEnrollment.findMany({
        where: {
          companyId: run.companyId,
          employeeId: { in: employeeIds },
          status: BenefitEnrollmentStatus.ENROLLED,
          AND: [
            { OR: [{ startDate: null }, { startDate: { lte: run.payPeriodEnd } }] },
            { OR: [{ endDate: null }, { endDate: { gte: run.payPeriodStart } }] },
          ],
          benefitPlan: {
            category: BenefitCategory.INSURANCE,
            isActive: true,
          },
        },
        select: {
          employeeId: true,
          meta: true,
          benefitPlan: {
            select: {
              terms: true,
            },
          },
        },
      }),
    ]);

    for (const dependent of dependents) {
      addCoveredPolicy(dependent.employeeId, dependent.policyId);
    }
    for (const ecard of ecards) {
      addCoveredPolicy(ecard.employeeId, ecard.policyId);
    }
    for (const enrollment of enrollments) {
      const references = [
        this.extractInsurancePolicyReference(enrollment.meta),
        this.extractInsurancePolicyReference(enrollment.benefitPlan?.terms),
      ];
      for (const reference of references) {
        for (const policyId of reference.policyIds) {
          addCoveredPolicy(enrollment.employeeId, policyId);
        }
        for (const policyCode of reference.policyCodes) {
          const policyId = policyIdByCode.get(policyCode);
          if (policyId) {
            addCoveredPolicy(enrollment.employeeId, policyId);
          }
        }
      }
    }

    const premiumsByEmployeeId = new Map<
      string,
      Array<{ policyId: string; policyName: string; amount: number }>
    >();
    for (const [employeeId, coveredPolicyIds] of coveredPolicyIdsByEmployeeId.entries()) {
      const premiums = Array.from(coveredPolicyIds)
        .map(policyId => {
          const policy = policyById.get(policyId);
          if (!policy) {
            return null;
          }
          const amount = this.calculateInsurancePremiumForRun(
            Number(policy.premiumAmount),
            policy.policyDetails,
            policy.policyStartDate,
            policy.policyEndDate,
            run.payPeriodStart,
            run.payPeriodEnd,
            totalDays
          );
          if (amount <= 0) {
            return null;
          }
          return { policyId: policy.id, policyName: policy.name, amount };
        })
        .filter((item): item is { policyId: string; policyName: string; amount: number } =>
          Boolean(item)
        );
      if (premiums.length > 0) {
        premiumsByEmployeeId.set(employeeId, premiums);
      }
    }

    return premiumsByEmployeeId;
  }

  protected async loadFlexiExemptionsForPayroll(
    run: Awaited<ReturnType<PayrollRunService['findPayrollRunById']>>,
    employeeIds: string[]
  ): Promise<
    Map<string, Array<{ declarationId: string; amount: number; annualizedAmount: number }>>
  > {
    const declarations = await this.prisma.flexiDeclaration.findMany({
      where: {
        companyId: run.companyId,
        employeeId: { in: employeeIds },
        status: FlexiDeclarationStatus.APPROVED,
        window: {
          is: {
            startDate: { lte: run.payPeriodEnd },
            endDate: { gte: run.payPeriodStart },
          },
        },
      },
      select: {
        id: true,
        employeeId: true,
        selectedComponents: true,
        window: {
          select: { startDate: true, endDate: true },
        },
        proofs: {
          select: {
            componentCode: true,
            status: true,
          },
        },
      },
    });

    if (declarations.length === 0) {
      return new Map();
    }

    const componentCodes = new Set<string>();
    for (const declaration of declarations) {
      for (const code of Object.keys(this.extractAmountMap(declaration.selectedComponents))) {
        componentCodes.add(code);
      }
    }

    const components = componentCodes.size
      ? await this.prisma.flexiComponent.findMany({
          where: {
            companyId: run.companyId,
            code: { in: Array.from(componentCodes) },
          },
          select: {
            code: true,
            annualLimit: true,
            monthlyLimit: true,
            taxExemptLimit: true,
            isProofRequired: true,
            isActive: true,
          },
        })
      : [];
    const componentByCode = new Map(
      components.map(component => [component.code.trim().toUpperCase(), component])
    );

    const exemptionsByEmployeeId = new Map<
      string,
      Array<{ declarationId: string; amount: number; annualizedAmount: number }>
    >();
    for (const declaration of declarations) {
      const amount = this.calculateFlexiExemptionForRun(
        declaration.selectedComponents,
        declaration.proofs,
        componentByCode,
        declaration.window.startDate,
        declaration.window.endDate,
        run.payPeriodStart,
        run.payPeriodEnd
      );
      if (amount <= 0) {
        continue;
      }
      const existing = exemptionsByEmployeeId.get(declaration.employeeId) ?? [];
      existing.push({
        declarationId: declaration.id,
        amount,
        annualizedAmount: this.roundCurrency(amount * 12),
      });
      exemptionsByEmployeeId.set(declaration.employeeId, existing);
    }

    return exemptionsByEmployeeId;
  }

  protected async loadEsopPerquisiteTaxesForPayroll(
    run: Awaited<ReturnType<PayrollRunService['findPayrollRunById']>>,
    employeeIds: string[]
  ): Promise<BenefitPayrollContext['esopTaxesByEmployeeId']> {
    const requests = await this.prisma.esopExerciseRequest.findMany({
      where: {
        companyId: run.companyId,
        employeeId: { in: employeeIds },
        status: EsopExerciseStatus.EXECUTED,
        OR: [
          { approvedAt: { gte: run.payPeriodStart, lte: run.payPeriodEnd } },
          { requestDate: { gte: run.payPeriodStart, lte: run.payPeriodEnd } },
          { updatedAt: { gte: run.payPeriodStart, lte: run.payPeriodEnd } },
        ],
      },
      select: {
        id: true,
        employeeId: true,
        optionsToExercise: true,
        exercisePrice: true,
        metadata: true,
        grant: {
          select: {
            grantCode: true,
            strikePrice: true,
            taxRate: true,
            metadata: true,
          },
        },
      },
    });

    const taxesByEmployeeId: BenefitPayrollContext['esopTaxesByEmployeeId'] = new Map();
    for (const request of requests) {
      // Idempotency: never re-deduct an exercise request's perquisite tax once it has been
      // applied in any payroll run. The matching window (approvedAt/requestDate/updatedAt within
      // the pay period) would otherwise re-pick the same request in a later/overlapping run.
      if (this.getEsopTaxedRunIds(request.metadata).length > 0) {
        continue;
      }
      const amount = this.calculateEsopPerquisiteTaxForPayroll(request);
      if (amount <= 0) {
        continue;
      }
      const existing = taxesByEmployeeId.get(request.employeeId) ?? [];
      existing.push({
        requestId: request.id,
        grantCode: request.grant.grantCode,
        amount,
      });
      taxesByEmployeeId.set(request.employeeId, existing);
    }

    return taxesByEmployeeId;
  }

  /**
   * Read the list of payroll-run ids in which an ESOP exercise request's perquisite tax has
   * already been deducted, persisted under `metadata.payrollPerquisiteTaxRuns`. Tolerant of a
   * missing/malformed metadata blob (returns an empty list).
   */
  protected getEsopTaxedRunIds(metadata: Prisma.JsonValue | null | undefined): string[] {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      return [];
    }
    const raw = (metadata as Record<string, unknown>).payrollPerquisiteTaxRuns;
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw.filter((value): value is string => typeof value === 'string');
  }

  /**
   * Mark the given ESOP exercise requests as perquisite-taxed in this payroll run, within the
   * payslip-persisting transaction. The run id is appended to `metadata.payrollPerquisiteTaxRuns`
   * only when absent, so resuming/re-running a batch is a no-op (idempotent per (run, request)).
   */
  protected async markEsopPerquisiteTaxedInTransaction(
    tx: Prisma.TransactionClient,
    payrollRunId: string,
    esopRequestIds: string[]
  ) {
    for (const requestId of esopRequestIds) {
      const request = await tx.esopExerciseRequest.findUnique({
        where: { id: requestId },
        select: { metadata: true },
      });
      if (!request) {
        continue;
      }
      const taxedRunIds = this.getEsopTaxedRunIds(request.metadata);
      if (taxedRunIds.includes(payrollRunId)) {
        continue;
      }
      const baseMetadata =
        request.metadata && typeof request.metadata === 'object' && !Array.isArray(request.metadata)
          ? (request.metadata as Record<string, unknown>)
          : {};
      await tx.esopExerciseRequest.update({
        where: { id: requestId },
        data: {
          metadata: {
            ...baseMetadata,
            payrollPerquisiteTaxRuns: [...taxedRunIds, payrollRunId],
          } as Prisma.InputJsonValue,
        },
      });
    }
  }

  protected async loadRetirementProfilesForPayroll(
    run: Awaited<ReturnType<PayrollRunService['findPayrollRunById']>>,
    employeeIds: string[]
  ): Promise<BenefitPayrollContext['retirementProfilesByEmployeeId']> {
    const profiles = await this.prisma.retirementBenefitProfile.findMany({
      where: {
        companyId: run.companyId,
        employeeId: { in: employeeIds },
        isActive: true,
      },
      select: {
        id: true,
        employeeId: true,
        vpfEnabled: true,
        vpfPercentage: true,
        npsEnabled: true,
        npsContributionEmployee: true,
        npsContributionEmployer: true,
        superannuationEnabled: true,
        superannuationContribution: true,
        contributions: {
          where: {
            contributionDate: { gte: run.payPeriodStart, lte: run.payPeriodEnd },
          },
          select: {
            id: true,
            type: true,
            employeeContribution: true,
            employerContribution: true,
          },
        },
      },
    });

    const profilesByEmployeeId: BenefitPayrollContext['retirementProfilesByEmployeeId'] = new Map();
    for (const profile of profiles) {
      const existing = profilesByEmployeeId.get(profile.employeeId) ?? [];
      existing.push(profile);
      profilesByEmployeeId.set(profile.employeeId, existing);
    }

    return profilesByEmployeeId;
  }

  protected buildEmployeeBenefitPayrollAdjustments(
    employeeId: string,
    context: BenefitPayrollContext,
    basicSalary: number,
    payoutRatio: number
  ): {
    employeeDeductions: number;
    taxableAnnualReduction: number;
    items: PayslipItemSnapshot[];
    flexiDeclarationIds: string[];
    esopRequestIds: string[];
  } {
    const items: PayslipItemSnapshot[] = [];
    const flexiDeclarationIds: string[] = [];
    const esopRequestIds: string[] = [];
    let employeeDeductions = 0;
    let taxableAnnualReduction = 0;

    const appendItem = (
      componentCode: BenefitPayrollComponentCode,
      componentName: string,
      amount: number,
      affectsEmployeeDeductions: boolean
    ) => {
      const roundedAmount = this.roundCurrency(amount);
      if (roundedAmount <= 0) {
        return;
      }
      const component = context.components.get(componentCode);
      if (!component) {
        return;
      }
      items.push({
        componentId: component.id,
        componentType: component.componentType,
        componentName,
        amount: roundedAmount,
      });
      if (affectsEmployeeDeductions) {
        employeeDeductions = this.roundCurrency(employeeDeductions + roundedAmount);
      }
    };

    for (const premium of context.insurancePremiumsByEmployeeId.get(employeeId) ?? []) {
      appendItem(
        'BENEFIT_INSURANCE_PREMIUM',
        `Insurance Premium - ${premium.policyName}`,
        premium.amount,
        true
      );
    }

    for (const exemption of context.flexiExemptionsByEmployeeId.get(employeeId) ?? []) {
      appendItem('BENEFIT_FLEXI_TAX_EXEMPTION', 'Flexi Tax Exemption', exemption.amount, false);
      taxableAnnualReduction = this.roundCurrency(
        taxableAnnualReduction + exemption.annualizedAmount
      );
      flexiDeclarationIds.push(exemption.declarationId);
    }

    for (const esopTax of context.esopTaxesByEmployeeId.get(employeeId) ?? []) {
      appendItem(
        'BENEFIT_ESOP_PERQUISITE_TAX',
        `ESOP Perquisite Tax - ${esopTax.grantCode}`,
        esopTax.amount,
        true
      );
      // Track the source exercise request so the persist transaction can mark it taxed for this
      // run, making the perquisite-tax deduction idempotent across re-runs / overlapping periods.
      esopRequestIds.push(esopTax.requestId);
    }

    for (const profile of context.retirementProfilesByEmployeeId.get(employeeId) ?? []) {
      const contributionTypesInLedger = new Set<RetirementContributionType>();
      for (const contribution of profile.contributions) {
        contributionTypesInLedger.add(contribution.type);
        const employeeContribution = this.roundCurrency(
          Number(contribution.employeeContribution ?? 0)
        );
        const employerContribution = this.roundCurrency(
          Number(contribution.employerContribution ?? 0)
        );
        if (employeeContribution > 0) {
          appendItem(
            this.getRetirementBenefitComponentCode(contribution.type),
            `${this.formatRetirementContributionType(contribution.type)} Contribution`,
            employeeContribution,
            true
          );
        }
        if (employerContribution > 0) {
          appendItem(
            'BENEFIT_RETIREMENT_EMPLOYER_CONTRIBUTION',
            `Employer ${this.formatRetirementContributionType(contribution.type)} Contribution`,
            employerContribution,
            false
          );
        }
      }

      if (
        profile.vpfEnabled &&
        !contributionTypesInLedger.has(RetirementContributionType.VPF) &&
        Number(profile.vpfPercentage ?? 0) > 0
      ) {
        const vpfAmount = this.roundCurrency(basicSalary * (Number(profile.vpfPercentage) / 100));
        appendItem('BENEFIT_RETIREMENT_VPF', 'VPF Contribution', vpfAmount, true);
      }

      if (profile.npsEnabled && !contributionTypesInLedger.has(RetirementContributionType.NPS)) {
        const employeeNps = this.roundCurrency(
          Number(profile.npsContributionEmployee ?? 0) * payoutRatio
        );
        const employerNps = this.roundCurrency(
          Number(profile.npsContributionEmployer ?? 0) * payoutRatio
        );
        appendItem('BENEFIT_RETIREMENT_NPS', 'NPS Contribution', employeeNps, true);
        appendItem(
          'BENEFIT_RETIREMENT_EMPLOYER_CONTRIBUTION',
          'Employer NPS Contribution',
          employerNps,
          false
        );
      }

      if (
        profile.superannuationEnabled &&
        !contributionTypesInLedger.has(RetirementContributionType.SUPERANNUATION)
      ) {
        const employerSuperannuation = this.roundCurrency(
          Number(profile.superannuationContribution ?? 0) * payoutRatio
        );
        appendItem(
          'BENEFIT_RETIREMENT_SUPERANNUATION',
          'Employer Superannuation Contribution',
          employerSuperannuation,
          false
        );
      }
    }

    return {
      employeeDeductions,
      taxableAnnualReduction,
      items,
      flexiDeclarationIds,
      esopRequestIds,
    };
  }

  protected buildPayslipItems(
    components: SalaryComponentSnapshot[] | undefined,
    payoutRatio: number,
    adjustments: {
      variablePay: number;
      arrearsPay: number;
      overtimePay: number;
      reimbursementPayout: number;
      advanceRecovery: number;
      lwfDeduction: number;
    }
  ): PayslipItemSnapshot[] {
    const items: PayslipItemSnapshot[] = [];

    for (const component of components ?? []) {
      items.push({
        componentId: component.componentId,
        componentType: component.component.componentType,
        componentName: component.component.name,
        amount: this.roundCurrency(Number(component.monthlyAmount) * payoutRatio),
      });
    }

    const appendAdjustmentItem = (
      codes: string[],
      amount: number,
      fallbackType: 'EARNING' | 'DEDUCTION' | 'REIMBURSEMENT',
      fallbackName: string
    ) => {
      if (amount <= 0 || !components?.length) {
        return;
      }
      const matchingComponent = components.find(component =>
        codes.includes(component.component.code.toUpperCase())
      );
      if (!matchingComponent) {
        return;
      }
      items.push({
        componentId: matchingComponent.componentId,
        componentType: matchingComponent.component.componentType ?? fallbackType,
        componentName: matchingComponent.component.name || fallbackName,
        amount: this.roundCurrency(amount),
      });
    };

    appendAdjustmentItem(
      ['VARIABLE_PAY', 'VARIABLE'],
      adjustments.variablePay,
      'EARNING',
      'Variable Pay'
    );
    appendAdjustmentItem(['ARREARS'], adjustments.arrearsPay, 'EARNING', 'Arrears');
    appendAdjustmentItem(
      ['OVERTIME', 'OVERTIME_PAY'],
      adjustments.overtimePay,
      'EARNING',
      'Overtime'
    );
    appendAdjustmentItem(
      ['REIMBURSEMENT', 'REIMBURSE'],
      adjustments.reimbursementPayout,
      'REIMBURSEMENT',
      'Reimbursement'
    );
    appendAdjustmentItem(
      ['ADVANCE_RECOVERY', 'ADVANCE_DEDUCTION'],
      adjustments.advanceRecovery,
      'DEDUCTION',
      'Advance Recovery'
    );
    appendAdjustmentItem(
      ['LWF', 'LABOUR_WELFARE_FUND'],
      adjustments.lwfDeduction,
      'DEDUCTION',
      'Labour Welfare Fund'
    );

    return items.filter(item => item.amount !== 0);
  }

  protected calculateEsopPerquisiteTaxForPayroll(request: {
    optionsToExercise: number;
    exercisePrice: Prisma.Decimal | number;
    metadata: unknown;
    grant: {
      strikePrice: Prisma.Decimal | number;
      taxRate: Prisma.Decimal | number | null;
      metadata: unknown;
    };
  }): number {
    const optionsToExercise = Number(request.optionsToExercise);
    if (!Number.isFinite(optionsToExercise) || optionsToExercise <= 0) {
      return 0;
    }

    const requestMetadata = this.asRecord(request.metadata);
    const grantMetadata = this.asRecord(request.grant.metadata);
    const explicitTax = this.readPositiveNumber(
      requestMetadata,
      'perquisiteTax',
      'estimatedTax',
      'taxAmount',
      'payrollTaxAmount',
      'taxDeductionAmount',
      'tdsAmount'
    );
    if (explicitTax > 0) {
      return this.roundCurrency(explicitTax);
    }

    const explicitPerquisite = this.readPositiveNumber(
      requestMetadata,
      'taxablePerquisite',
      'taxablePerquisiteValue',
      'perquisiteValue',
      'perquisiteAmount'
    );
    const fairMarketValue =
      this.readPositiveNumber(requestMetadata, 'fairMarketValue', 'fmv') ||
      this.readPositiveNumber(grantMetadata, 'fairMarketValue', 'fmv', 'latestFairMarketValue');
    const exercisePrice = Math.max(
      Number(request.exercisePrice) || Number(request.grant.strikePrice) || 0,
      0
    );
    const taxRatePercent =
      this.readPositiveNumber(
        requestMetadata,
        'taxRatePercent',
        'perquisiteTaxRatePercent',
        'taxRate'
      ) || Math.max(Number(request.grant.taxRate ?? 0), 0);

    if (taxRatePercent <= 0) {
      return 0;
    }

    const computedPerquisite =
      fairMarketValue > 0 ? Math.max(fairMarketValue - exercisePrice, 0) * optionsToExercise : 0;
    const taxablePerquisite = explicitPerquisite > 0 ? explicitPerquisite : computedPerquisite;
    if (taxablePerquisite <= 0) {
      return 0;
    }

    return this.roundCurrency((taxablePerquisite * taxRatePercent) / 100);
  }

  protected extractInsurancePolicyReference(value: unknown): {
    policyIds: string[];
    policyCodes: string[];
  } {
    const record = this.asRecord(value);
    return {
      policyIds: this.readStringList(
        record,
        'policyId',
        'insurancePolicyId',
        'policyIds',
        'insurancePolicyIds'
      ),
      policyCodes: this.readStringList(
        record,
        'policyCode',
        'insurancePolicyCode',
        'policyCodes',
        'insurancePolicyCodes'
      ).map(code => code.trim().toUpperCase()),
    };
  }

  protected calculateInsurancePremiumForRun(
    premiumAmount: number,
    policyDetails: unknown,
    policyStartDate: Date | null,
    policyEndDate: Date | null,
    payPeriodStart: Date,
    payPeriodEnd: Date,
    totalDays: number
  ): number {
    if (!Number.isFinite(premiumAmount) || premiumAmount <= 0 || totalDays <= 0) {
      return 0;
    }

    const details = this.asRecord(policyDetails);
    const cadence = (
      this.readString(
        details,
        'premiumFrequency',
        'premiumCadence',
        'deductionFrequency',
        'billingFrequency'
      ) ?? ''
    )
      .trim()
      .toUpperCase();

    let periodAmount = premiumAmount;
    if (['ANNUAL', 'YEARLY', 'YEAR'].includes(cadence)) {
      periodAmount = premiumAmount / 12;
    } else if (['SEMI_ANNUAL', 'SEMIANNUAL', 'HALF_YEARLY', 'HALF_YEAR'].includes(cadence)) {
      periodAmount = premiumAmount / 6;
    } else if (['QUARTERLY', 'QUARTER'].includes(cadence)) {
      periodAmount = premiumAmount / 3;
    }

    const activeDays = this.calculateOverlapDays(
      payPeriodStart,
      payPeriodEnd,
      policyStartDate ?? payPeriodStart,
      policyEndDate ?? payPeriodEnd
    );

    return this.roundCurrency(periodAmount * (activeDays / totalDays));
  }

  protected calculateFlexiExemptionForRun(
    selectedComponents: unknown,
    proofs: Array<{ componentCode: string; status: unknown }>,
    componentByCode: Map<
      string,
      {
        annualLimit: Prisma.Decimal | number | null;
        monthlyLimit: Prisma.Decimal | number | null;
        taxExemptLimit: Prisma.Decimal | number | null;
        isProofRequired: boolean;
        isActive: boolean;
      }
    >,
    windowStartDate: Date,
    windowEndDate: Date,
    payPeriodStart: Date,
    payPeriodEnd: Date
  ): number {
    const selectedAmounts = this.extractAmountMap(selectedComponents);
    const overlapDays = this.calculateOverlapDays(
      payPeriodStart,
      payPeriodEnd,
      windowStartDate,
      windowEndDate
    );
    const windowDays = this.calculateTotalDays(windowStartDate, windowEndDate);
    if (overlapDays <= 0 || windowDays <= 0) {
      return 0;
    }

    const verifiedProofCodes = new Set(
      proofs
        .filter(proof => String(proof.status).toUpperCase() === 'VERIFIED')
        .map(proof => proof.componentCode.trim().toUpperCase())
    );

    let totalExemption = 0;
    for (const [code, declaredAmount] of Object.entries(selectedAmounts)) {
      const component = componentByCode.get(code);
      if (!component || !component.isActive) {
        continue;
      }
      if (component.isProofRequired && !verifiedProofCodes.has(code)) {
        continue;
      }

      const annualLimit = Math.max(
        Number(component.taxExemptLimit ?? component.annualLimit ?? 0),
        0
      );
      const annualExemptAmount =
        annualLimit > 0 ? Math.min(declaredAmount, annualLimit) : declaredAmount;
      const periodExemption = annualExemptAmount * (overlapDays / windowDays);
      const monthlyLimit = Number(component.monthlyLimit ?? 0);
      const cappedPeriodExemption =
        monthlyLimit > 0
          ? Math.min(
              periodExemption,
              this.calculateMonthlyLimitForPeriod(
                monthlyLimit,
                payPeriodStart,
                payPeriodEnd,
                windowStartDate,
                windowEndDate
              )
            )
          : periodExemption;

      totalExemption = this.roundCurrency(totalExemption + cappedPeriodExemption);
    }

    return totalExemption;
  }

  protected calculateMonthlyLimitForPeriod(
    monthlyLimit: number,
    payPeriodStart: Date,
    payPeriodEnd: Date,
    windowStartDate: Date,
    windowEndDate: Date
  ): number {
    if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) {
      return 0;
    }

    const activeStart = this.maxDate(payPeriodStart, windowStartDate);
    const activeEnd = this.minDate(payPeriodEnd, windowEndDate);
    if (activeStart > activeEnd) {
      return 0;
    }

    let cap = 0;
    let cursor = new Date(activeStart.getFullYear(), activeStart.getMonth(), 1);
    while (cursor <= activeEnd) {
      const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
      const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
      const monthOverlapDays = this.calculateOverlapDays(
        activeStart,
        activeEnd,
        monthStart,
        monthEnd
      );
      if (monthOverlapDays > 0) {
        cap += monthlyLimit * (monthOverlapDays / this.calculateTotalDays(monthStart, monthEnd));
      }
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }

    return this.roundCurrency(cap);
  }

  protected getRetirementBenefitComponentCode(
    type: RetirementContributionType
  ): BenefitPayrollComponentCode {
    switch (type) {
      case RetirementContributionType.PF:
        return 'BENEFIT_RETIREMENT_PF';
      case RetirementContributionType.VPF:
        return 'BENEFIT_RETIREMENT_VPF';
      case RetirementContributionType.NPS:
        return 'BENEFIT_RETIREMENT_NPS';
      case RetirementContributionType.GRATUITY:
        return 'BENEFIT_RETIREMENT_GRATUITY';
      case RetirementContributionType.SUPERANNUATION:
        return 'BENEFIT_RETIREMENT_SUPERANNUATION';
      default:
        return 'BENEFIT_RETIREMENT_NPS';
    }
  }

  protected formatRetirementContributionType(type: RetirementContributionType): string {
    return type
      .split('_')
      .map(part => part.charAt(0) + part.slice(1).toLowerCase())
      .join(' ');
  }

  protected extractAmountMap(value: unknown): Record<string, number> {
    const record = this.asRecord(value);
    return Object.entries(record).reduce<Record<string, number>>((acc, [key, raw]) => {
      const code = key.trim().toUpperCase();
      if (!code) {
        return acc;
      }
      const amount = this.extractNumericAmount(raw);
      if (amount > 0) {
        acc[code] = amount;
      }
      return acc;
    }, {});
  }

  protected extractNumericAmount(value: unknown): number {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : 0;
    }
    if (typeof value === 'string') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (value && typeof value === 'object') {
      const amount = (value as Record<string, unknown>).amount;
      return this.extractNumericAmount(amount);
    }
    return 0;
  }

  protected readPositiveNumber(record: Record<string, unknown>, ...keys: string[]): number {
    for (const key of keys) {
      const amount = this.extractNumericAmount(record[key]);
      if (amount > 0) {
        return amount;
      }
    }
    return 0;
  }

  protected asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, unknown>;
  }

  protected readString(record: Record<string, unknown>, ...keys: string[]): string | null {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) {
        return value;
      }
    }
    return null;
  }

  protected readStringList(record: Record<string, unknown>, ...keys: string[]): string[] {
    const values: string[] = [];
    for (const key of keys) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) {
        values.push(value.trim());
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === 'string' && item.trim()) {
            values.push(item.trim());
          }
        }
      }
    }
    return Array.from(new Set(values));
  }

  protected calculateOverlapDays(
    firstStart: Date,
    firstEnd: Date,
    secondStart: Date,
    secondEnd: Date
  ): number {
    const start = this.maxDate(firstStart, secondStart);
    const end = this.minDate(firstEnd, secondEnd);
    if (start > end) {
      return 0;
    }
    return this.calculateTotalDays(start, end);
  }

  protected maxDate(first: Date, second: Date): Date {
    return first > second ? first : second;
  }

  protected minDate(first: Date, second: Date): Date {
    return first < second ? first : second;
  }

  protected readMapAmount(map: Record<string, number> | undefined, employeeId: string): number {
    if (!map) {
      return 0;
    }
    const raw = map[employeeId];
    if (raw === undefined || raw === null) {
      return 0;
    }
    const amount = Number(raw);
    if (!Number.isFinite(amount)) {
      return 0;
    }
    return this.roundCurrency(amount);
  }

  protected hasExplicitLopOverride(
    map: Record<string, number> | undefined,
    employeeId: string
  ): boolean {
    return Boolean(map && Object.prototype.hasOwnProperty.call(map, employeeId));
  }

  /**
   * LOP precedence: manual map (0 is explicit) → payroll_lop_inputs for the run month →
   * ABSENT attendance rows + approved unpaid leave. Never infer LOP from calendar gaps.
   */
  protected async resolveEmployeeLopDays(
    employeeId: string,
    employeeCode: string | null | undefined,
    run: { companyId: string; year: number; month: number; payPeriodStart: Date; payPeriodEnd: Date },
    dto: ProcessPayrollDto,
    totalDays: number,
    includeLeaveData: boolean,
    window?: { start: Date; end: Date }
  ): Promise<{
    lopDays: number;
    warning?: {
      employeeId: string;
      employeeCode?: string;
      severity: 'HIGH' | 'MEDIUM';
      code: string;
      message: string;
    };
  }> {
    if (this.hasExplicitLopOverride(dto.leaveWithoutPayDaysByEmployeeId, employeeId)) {
      return {
        lopDays: Math.min(
          totalDays,
          Math.max(0, this.readMapAmount(dto.leaveWithoutPayDaysByEmployeeId, employeeId))
        ),
      };
    }

    const storedLop = await this.sumPayrollLopInputs(
      employeeId,
      run.companyId,
      run.year,
      run.month
    );
    if (storedLop !== null) {
      return { lopDays: Math.min(totalDays, Math.max(0, storedLop)) };
    }

    const attendanceStart = window?.start ?? run.payPeriodStart;
    const attendanceEnd = window?.end ?? run.payPeriodEnd;
    const absentDays = await this.countAbsentAttendanceDays(
      employeeId,
      attendanceStart,
      attendanceEnd
    );
    let unpaidLeaveDays = 0;
    if (includeLeaveData) {
      const leaveSummary = await this.getLeaveSummary(employeeId, attendanceStart, attendanceEnd);
      unpaidLeaveDays = leaveSummary.unpaidLeaveDays;
    }

    const lopDays = Math.min(totalDays, Math.max(0, absentDays + unpaidLeaveDays));
    const hasAttendance = await this.hasAttendanceRows(employeeId, attendanceStart, attendanceEnd);
    const hasLopInputRow = await this.hasPayrollLopInputRow(
      employeeId,
      run.companyId,
      run.year,
      run.month
    );

    if (!hasAttendance && !hasLopInputRow && absentDays === 0 && unpaidLeaveDays === 0) {
      return {
        lopDays,
        warning: {
          employeeId,
          employeeCode: employeeCode ?? '',
          severity: 'MEDIUM',
          code: 'NO_ATTENDANCE_DATA',
          message: 'No attendance records or LOP inputs for this pay period',
        },
      };
    }

    return { lopDays };
  }

  protected async sumPayrollLopInputs(
    employeeId: string,
    companyId: string,
    year: number,
    month: number
  ): Promise<number | null> {
    const rows = await this.prisma.payrollLopInput.findMany({
      where: { employeeId, companyId, year, month },
      select: { lopDays: true },
    });
    if (rows.length === 0) {
      return null;
    }
    return rows.reduce((sum, row) => sum + Number(row.lopDays), 0);
  }

  protected async hasPayrollLopInputRow(
    employeeId: string,
    companyId: string,
    year: number,
    month: number
  ): Promise<boolean> {
    const row = await this.prisma.payrollLopInput.findFirst({
      where: { employeeId, companyId, year, month },
      select: { id: true },
    });
    return Boolean(row);
  }

  protected async countAbsentAttendanceDays(
    employeeId: string,
    start: Date,
    end: Date
  ): Promise<number> {
    return this.prisma.attendance.count({
      where: {
        employeeId,
        date: { gte: start, lte: end },
        status: AttendanceStatus.ABSENT,
      },
    });
  }

  protected async hasAttendanceRows(employeeId: string, start: Date, end: Date): Promise<boolean> {
    const row = await this.prisma.attendance.findFirst({
      where: {
        employeeId,
        date: { gte: start, lte: end },
      },
      select: { id: true },
    });
    return Boolean(row);
  }

  protected csvSafe(value: string): string {
    if (!value) {
      return '';
    }
    const escaped = value.replace(/"/g, '""');
    return /[",\n]/.test(escaped) ? `"${escaped}"` : escaped;
  }

  /**
   * Rounding contract for all payroll money math.
   *
   * Rounds a currency amount to 2 decimal places (paise) using round-half-away-from-zero
   * (a.k.a. "round half up" for positive amounts, the convention used for Indian payroll/
   * statutory totals). The naive `Math.round(amount * 100) / 100` is retained as the base,
   * but binary floating-point representation error can make a value that is mathematically
   * exactly `*.xx5` land just below the half-way point (e.g. `1.005 * 100` evaluates to
   * `100.49999999999999`, which `Math.round` floors to `100` -> `1.00` instead of `1.01`).
   * Scaling the half-way nudge by `Number.EPSILON` corrects this class of off-by-a-paisa
   * errors without affecting values that are not on a rounding boundary.
   *
   * Non-finite inputs (NaN/Infinity) collapse to 0 so a single bad component cannot poison
   * accumulated gross/deduction/net totals. `-0` is normalised to `0`.
   */
  protected roundCurrency(amount: number): number {
    if (!Number.isFinite(amount)) {
      return 0;
    }
    const scaled = amount * 100;
    const rounded = Math.round(scaled + Math.sign(scaled) * Number.EPSILON * Math.abs(scaled));
    // `+ 0` normalises -0 to 0.
    return rounded / 100 + 0;
  }

  protected calculateLwfContribution(
    monthlyGross: number,
    state: string
  ): { employee: number; employer: number } {
    const rule = this.getLwfRule(state);
    if (!rule) {
      return { employee: 0, employer: 0 };
    }

    if (rule.threshold !== null && monthlyGross > rule.threshold) {
      return { employee: 0, employer: 0 };
    }

    return {
      employee: this.roundCurrency(rule.employeeContribution),
      employer: this.roundCurrency(rule.employerContribution),
    };
  }

  protected getLwfRule(state: string): {
    threshold: number | null;
    employeeContribution: number;
    employerContribution: number;
  } | null {
    const normalize = (
      candidate: unknown
    ): {
      threshold: number | null;
      employeeContribution: number;
      employerContribution: number;
    } | null => {
      if (!candidate || typeof candidate !== 'object') {
        return null;
      }

      const input = candidate as Record<string, unknown>;
      const employeeContribution = Number(input.employeeContribution);
      const employerRaw =
        input.employerContribution !== undefined
          ? input.employerContribution
          : input.employeeContribution;
      const employerContribution = Number(employerRaw);
      const thresholdRaw = input.threshold;
      const threshold =
        thresholdRaw === undefined || thresholdRaw === null ? null : Number(thresholdRaw);

      if (!Number.isFinite(employeeContribution) || !Number.isFinite(employerContribution)) {
        return null;
      }
      if (threshold !== null && !Number.isFinite(threshold)) {
        return null;
      }

      return {
        threshold,
        employeeContribution,
        employerContribution,
      };
    };

    const jsonRules = process.env.LWF_RULES_JSON;
    if (jsonRules) {
      try {
        const parsed = JSON.parse(jsonRules) as Record<string, unknown>;
        const stateRule = normalize(parsed[state]);
        if (stateRule) {
          return stateRule;
        }
        const defaultRule = normalize(parsed.DEFAULT);
        if (defaultRule) {
          return defaultRule;
        }
      } catch {
        throw new BadRequestException('LWF_RULES_JSON contains invalid JSON');
      }
    }

    const fallbackEmployeeContribution = Number(process.env.LWF_EMPLOYEE_CONTRIBUTION);
    const fallbackEmployerContribution = Number(
      process.env.LWF_EMPLOYER_CONTRIBUTION ?? process.env.LWF_EMPLOYEE_CONTRIBUTION
    );
    const fallbackThreshold = process.env.LWF_THRESHOLD;
    const parsedThreshold = fallbackThreshold === undefined ? null : Number(fallbackThreshold);

    if (
      Number.isFinite(fallbackEmployeeContribution) &&
      Number.isFinite(fallbackEmployerContribution) &&
      (parsedThreshold === null || Number.isFinite(parsedThreshold))
    ) {
      return {
        threshold: parsedThreshold,
        employeeContribution: fallbackEmployeeContribution,
        employerContribution: fallbackEmployerContribution,
      };
    }

    return null;
  }

  protected async findProfessionalTaxSlab(monthlyGross: number, state: string) {
    return this.prisma.professionalTax.findFirst({
      where: {
        state,
        isActive: true,
        salaryFrom: { lte: monthlyGross },
        salaryTo: { gte: monthlyGross },
        effectiveFrom: { lte: new Date() },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
      },
      orderBy: {
        effectiveFrom: 'desc',
      },
    });
  }

  protected async resolveProfessionalTax(
    monthlyGross: number,
    state: string
  ): Promise<{ tax: number; slabMissing: boolean }> {
    if (monthlyGross <= 0) {
      return { tax: 0, slabMissing: false };
    }

    const ptSlab = await this.findProfessionalTaxSlab(monthlyGross, state);
    if (!ptSlab) {
      return { tax: 0, slabMissing: true };
    }

    return { tax: Number(ptSlab.monthlyTax), slabMissing: false };
  }

  protected async calculateProfessionalTax(monthlyGross: number, state: string): Promise<number> {
    const resolved = await this.resolveProfessionalTax(monthlyGross, state);
    if (resolved.slabMissing) {
      throw new BadRequestException(
        `Professional tax slab is not configured for state ${state} and salary ${monthlyGross}`
      );
    }
    return resolved.tax;
  }

  protected blendedApprovedSalary(
    salaries: Array<{
      monthlyGross: Prisma.Decimal | number;
      effectiveFrom?: Date | null;
      effectiveTo?: Date | null;
      approvalStatus?: string | null;
      isCurrent?: boolean | null;
      components: SalaryComponentSnapshot[];
    }>,
    periodStart: Date,
    periodEnd: Date
  ): { monthlyGross: number; components: SalaryComponentSnapshot[] } | null {
    const blended = blendSalaryForPeriod(salaries, periodStart, periodEnd);
    if (!blended) {
      return null;
    }
    const templates = new Map<string, SalaryComponentSnapshot>();
    for (const salary of approvedSalariesForPeriod(salaries, periodStart, periodEnd)) {
      for (const component of salary.components ?? []) {
        const code = component.component?.code;
        if (code && !templates.has(code)) {
          templates.set(code, component);
        }
      }
    }
    const components: SalaryComponentSnapshot[] = [];
    for (const blendedComponent of blended.components) {
      const code = blendedComponent.component?.code;
      if (!code) {
        continue;
      }
      const template = templates.get(code);
      if (!template) {
        continue;
      }
      components.push({
        ...template,
        monthlyAmount: Number(blendedComponent.monthlyAmount),
      });
    }
    if (!components.length) {
      const covering = approvedSalariesForPeriod(salaries, periodStart, periodEnd);
      const latest = covering[covering.length - 1];
      return {
        monthlyGross: blended.monthlyGross,
        components: latest?.components ?? [],
      };
    }
    return { monthlyGross: blended.monthlyGross, components };
  }

  protected async automaticBackdatedArrears(
    employeeId: string,
    salaries: Array<{
      monthlyGross: Prisma.Decimal | number;
      effectiveFrom?: Date | null;
      approvalStatus?: string | null;
    }>,
    run: { id: string }
  ) {
    const approved = salaries.filter(
      salary => !salary.approvalStatus || salary.approvalStatus === 'APPROVED'
    );
    if (approved.length < 2 || !this.prisma.payslip?.findMany) {
      return { total: 0, lines: [] as Array<{ displayName: string; settledKey: string; amount: number }> };
    }
    const revised = approved[approved.length - 1];
    const previous = approved[approved.length - 2];
    if (!revised.effectiveFrom) {
      return { total: 0, lines: [] as Array<{ displayName: string; settledKey: string; amount: number }> };
    }
    const paid = await this.prisma.payslip.findMany({
      where: {
        employeeId,
        deletedAt: null,
        payrollRunId: { not: run.id },
        payrollRun: { status: { in: [PayrollStatus.APPROVED, PayrollStatus.PAID] } },
      },
      select: {
        payrollRun: { select: { year: true, month: true, payPeriodStart: true, payPeriodEnd: true } },
      },
    });
    type SettledArrearsItemRow = { arrearsSettledKey?: string | null; componentName: string };
    const settled = this.prisma.payslipItem?.findMany
      ? await (this.prisma.payslipItem.findMany as (args: unknown) => Promise<SettledArrearsItemRow[]>)({
          where: {
            payslip: { employeeId, deletedAt: null },
            OR: [
              { arrearsSettledKey: { not: null } },
              { componentName: { startsWith: 'Arrears ' } },
            ],
          },
          select: { arrearsSettledKey: true, componentName: true },
        })
      : [];
    const result = arrearsForBackdatedRevision({
      previousMonthly: Number(previous.monthlyGross),
      revisedMonthly: Number(revised.monthlyGross),
      effectiveFrom: revised.effectiveFrom,
      paidPeriods: paid
        .filter(row => row.payrollRun)
        .map(row => ({
          key: `${row.payrollRun.year}-${String(row.payrollRun.month).padStart(2, '0')}`,
          start: row.payrollRun.payPeriodStart,
          end: row.payrollRun.payPeriodEnd,
        })),
      settledKeys: settled.flatMap(item => {
        if (item.arrearsSettledKey) {
          return [String(item.arrearsSettledKey)];
        }
        const legacy = String(item.componentName)
          .replace(/^Arrears\s+/i, '')
          .split(',')
          .map(key => key.trim())
          .filter(Boolean);
        return legacy.filter(key => key.includes(':'));
      }),
    });
    const lines = result.lines.map(line => {
      const periodKey = line.key.split(':')[0];
      return {
        displayName: formatArrearsPeriodLabel(periodKey),
        settledKey: line.key,
        amount: line.amount,
      };
    });
    return {
      total: result.total,
      lines,
    };
  }

  private async employeesWithFnfSalaryDue(
    employeeIds: string[],
    periodStart: Date,
    periodEnd: Date,
    timeZone: string
  ) {
    const settled = new Set<string>();
    if (employeeIds.length === 0 || !this.prisma.fullAndFinal?.findMany) {
      return settled;
    }
    const rows = (await this.prisma.fullAndFinal.findMany({
      where: { employeeId: { in: employeeIds }, salaryDue: { gt: 0 } },
      select: { employeeId: true, lastWorkingDate: true, salaryDue: true },
    })) ?? [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (
        Number(row.salaryDue) > 0 &&
        row.lastWorkingDate &&
        calendarDateFallsInPeriod(row.lastWorkingDate, periodStart, periodEnd, timeZone)
      ) {
        settled.add(row.employeeId);
      }
    }
    return settled;
  }

  protected async paidEarningsThisFinancialYear(
    employeeIds: string[],
    companyId: string,
    periodStart: Date,
    fiscalYearStartMonth: number
  ) {
    const totals = new Map<string, { gross: number; tds: number }>();
    if (employeeIds.length === 0 || !this.prisma.payslip?.findMany) {
      return totals;
    }
    const year = periodStart.getUTCFullYear();
    const month = periodStart.getUTCMonth() + 1;
    const fiscalStart = fiscalYearStartMonth >= 1 && fiscalYearStartMonth <= 12 ? fiscalYearStartMonth : 4;
    const fyYear = month >= fiscalStart ? year : year - 1;
    const fyStart = new Date(Date.UTC(fyYear, fiscalStart - 1, 1));
    const rows = (await this.prisma.payslip.findMany({
      where: {
        employeeId: { in: employeeIds },
        reversedAt: null,
        payrollRun: {
          companyId,
          status: { in: ['APPROVED', 'PAID'] },
          payPeriodStart: { gte: fyStart },
          payPeriodEnd: { lt: periodStart },
        },
      },
      select: { employeeId: true, grossEarnings: true, tds: true, payrollRunId: true },
    })) ?? [];
    const seen = new Set<string>();
    for (const row of Array.isArray(rows) ? rows : []) {
      const once = `${row.payrollRunId}:${row.employeeId}`;
      if (seen.has(once)) {
        continue;
      }
      seen.add(once);
      const current = totals.get(row.employeeId) ?? { gross: 0, tds: 0 };
      current.gross += Number(row.grossEarnings);
      current.tds += Number(row.tds);
      totals.set(row.employeeId, current);
    }
    return totals;
  }

  protected calculateTotalDays(start: Date, end: Date): number {
    const diffTime = Math.abs(end.getTime() - start.getTime());
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
  }

  protected async getAttendanceSummary(
    employeeId: string,
    start: Date,
    end: Date
  ): Promise<{ presentDays: number }> {
    const summary = await this.getPaidDaysSummary(employeeId, '', start, end, 0);
    return { presentDays: summary.paidDays };
  }

  /**
   * Paid-day weights for payslip presentation and earnings proration context.
   * Does not infer LOP from missing rows.
   */
  protected async getPaidDaysSummary(
    employeeId: string,
    companyId: string,
    start: Date,
    end: Date,
    paidLeaveDaysFromSummary: number
  ): Promise<{ paidDays: number }> {
    const records = await this.prisma.attendance.findMany({
      where: {
        employeeId,
        date: { gte: start, lte: end },
      },
      select: { status: true, date: true },
    });

    let paidFromAttendance = 0;
    for (const record of records) {
      paidFromAttendance += this.paidDayWeightForAttendanceStatus(record.status);
    }

    const onDutyDays =
      companyId.trim().length > 0
        ? await this.countApprovedOnDutyDays(employeeId, start, end)
        : 0;

    const holidayDays =
      companyId.trim().length > 0
        ? await this.countCompanyHolidayPaidDays(companyId, start, end, records)
        : 0;

    const paidDays = this.roundCurrency(
      paidFromAttendance + paidLeaveDaysFromSummary + onDutyDays + holidayDays
    );

    return { paidDays };
  }

  protected paidDayWeightForAttendanceStatus(status: AttendanceStatus): number {
    switch (status) {
      case AttendanceStatus.PRESENT:
      case AttendanceStatus.WFH:
      case AttendanceStatus.CLIENT_VISIT:
      case AttendanceStatus.ON_DUTY:
      case AttendanceStatus.HOLIDAY:
      case AttendanceStatus.WEEKEND:
        return 1;
      case AttendanceStatus.HALF_DAY:
        return 0.5;
      default:
        return 0;
    }
  }

  protected async countApprovedOnDutyDays(
    employeeId: string,
    start: Date,
    end: Date
  ): Promise<number> {
    const requests = await this.prisma.onDutyRequest.findMany({
      where: {
        employeeId,
        status: RequestStatus.APPROVED,
        fromDate: { lte: end },
        toDate: { gte: start },
      },
      select: { fromDate: true, toDate: true },
    });

    let days = 0;
    for (const request of requests) {
      const overlapStart = request.fromDate > start ? request.fromDate : start;
      const overlapEnd = request.toDate < end ? request.toDate : end;
      if (overlapStart <= overlapEnd) {
        days += this.calculateTotalDays(overlapStart, overlapEnd);
      }
    }
    return days;
  }

  /** Public holidays on the company calendar count as paid when the employee has no attendance row that day. */
  protected async countCompanyHolidayPaidDays(
    companyId: string,
    start: Date,
    end: Date,
    attendanceRecords: Array<{ status: AttendanceStatus; date?: Date }>
  ): Promise<number> {
    const holidays = await this.prisma.holiday.findMany({
      where: {
        companyId,
        date: { gte: start, lte: end },
        isActive: true,
      },
      select: { date: true },
    });
    if (holidays.length === 0) {
      return 0;
    }

    const attendedDateKeys = new Set(
      attendanceRecords
        .filter((record): record is { status: AttendanceStatus; date: Date } => Boolean(record.date))
        .map(record => this.toDateKey(record.date))
    );

    return holidays.filter(holiday => !attendedDateKeys.has(this.toDateKey(holiday.date))).length;
  }

  private toDateKey(date: Date): string {
    return new Date(date).toISOString().slice(0, 10);
  }

  /**
   * Resolve an entity's payroll tax regime. An entity is treated as CUSTOM
   * (multi-country) when it has one or more enabled structured country tax rules
   * configured (Company.settings.countryTaxConfigs); otherwise it defaults to the
   * Indian statutory regime (PF/ESI/PT/TDS) — so India payroll is unchanged.
   */
  protected async loadEntityTaxRegime(companyId: string): Promise<EntityTaxRegime> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { settings: true },
    });
    const settings =
      company?.settings && typeof company.settings === 'object' && !Array.isArray(company.settings)
        ? (company.settings as Record<string, unknown>)
        : {};
    const rawConfigs = Array.isArray(settings.countryTaxConfigs)
      ? (settings.countryTaxConfigs as EntityTaxRegime['configs'])
      : [];
    const configs = rawConfigs.filter(config => config && config.enabled !== false);
    return { regime: configs.length > 0 ? 'CUSTOM' : 'INDIA', configs };
  }

  /**
   * Indian financial year label (e.g. "2025-26") for a payroll run. The FY starts in April, so a
   * January–March run belongs to the FY that began the previous April. month is 1-12.
   */
  protected resolveRunFinancialYear(run: { year: number; month: number }): string {
    const startYear = run.month >= 4 ? run.year : run.year - 1;
    return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  }

  /**
   * Preload VERIFIED tax declarations for the given employees and financial year, keyed by
   * employeeId. Only verified declarations affect withholding (an unverified/submitted declaration
   * is not trusted for TDS), matching tax-declarations verification gating.
   */
  protected async loadVerifiedTaxDeclarations(
    financialYear: string,
    employeeIds: string[]
  ): Promise<Map<string, VerifiedTaxDeclaration>> {
    if (employeeIds.length === 0) {
      return new Map();
    }
    const declarations = await this.prisma.taxDeclaration.findMany({
      where: {
        employeeId: { in: employeeIds },
        financialYear,
        status: DeclarationStatus.VERIFIED,
      },
      select: {
        employeeId: true,
        isNewRegime: true,
        hraRentPaid: true,
        hraMetroCity: true,
        section80C_PPF: true,
        section80C_ELSS: true,
        section80C_LIC: true,
        section80C_HomeLoan: true,
        section80C_TuitionFee: true,
        section80C_NSC: true,
        section80C_Other: true,
        section80D_Self: true,
        section80D_Parents: true,
        section80D_Preventive: true,
        section80E_Education: true,
        section80G_Donations: true,
        section80TTA_Savings: true,
        section80EE_HomeLoanInterest: true,
        section80EEA_HomeLoanInterest: true,
        otherDeductions: true,
        homeLoanInterest: true,
        section80CCD_NPS: true,
        prevEmployerIncome: true,
        prevEmployerTDS: true,
      },
    });
    return new Map(declarations.map(declaration => [declaration.employeeId, declaration]));
  }

  /**
   * Total annual exemptions to subtract from annualized taxable income for TDS, mirroring
   * tax-declarations.calculateTaxLiability: the standard deduction always applies; the old regime
   * additionally allows the employee's declared 80C/80D/HRA/home-loan exemptions. The new regime
   * (or no declaration) gets only the standard deduction. Caps follow the Income Tax Act.
   */
  protected computeTaxDeclarationAnnualExemptions(
    declaration: VerifiedTaxDeclaration | undefined,
    annualGross: number
  ): number {
    const numeric = (value: unknown) => {
      const parsed = Number(value ?? 0);
      return Number.isFinite(parsed) ? parsed : 0;
    };

    const isNewRegime = declaration?.isNewRegime ?? false;
    const stdDeductionEnv = Number(
      process.env[
        isNewRegime ? 'TAX_STANDARD_DEDUCTION_NEW_REGIME' : 'TAX_STANDARD_DEDUCTION_OLD_REGIME'
      ]
    );
    const standardDeduction =
      Number.isFinite(stdDeductionEnv) && stdDeductionEnv >= 0
        ? stdDeductionEnv
        : isNewRegime
          ? 75000
          : 50000;

    // New regime (or no declaration) grants only the standard deduction.
    if (isNewRegime || !declaration) {
      return standardDeduction;
    }

    let exemptions = standardDeduction;

    // HRA exemption (Section 10(13A)), bounded by the computable statutory limits. Only applies
    // when rent is actually declared. Basic is approximated as a percentage of annual gross.
    const annualRentPaid = numeric(declaration.hraRentPaid);
    if (annualRentPaid > 0) {
      const basicPercentEnv = Number(process.env.TAX_BASIC_PERCENT_OF_GROSS);
      const basicPercent =
        Number.isFinite(basicPercentEnv) && basicPercentEnv > 0 && basicPercentEnv <= 1
          ? basicPercentEnv
          : 0.4;
      const annualBasic = annualGross * basicPercent;
      const rentOverTenPercentBasic = annualRentPaid - 0.1 * annualBasic;
      const metroFactor = declaration.hraMetroCity ? 0.5 : 0.4;
      const percentOfBasic = metroFactor * annualBasic;
      exemptions += Math.max(0, Math.min(rentOverTenPercentBasic, percentOfBasic));
    }

    // 80C (max 1.5L)
    exemptions += Math.min(
      150000,
      numeric(declaration.section80C_PPF) +
        numeric(declaration.section80C_ELSS) +
        numeric(declaration.section80C_LIC) +
        numeric(declaration.section80C_HomeLoan) +
        numeric(declaration.section80C_TuitionFee) +
        numeric(declaration.section80C_NSC) +
        numeric(declaration.section80C_Other)
    );

    // 80D (max 75000 for self + parents)
    exemptions += Math.min(
      75000,
      Math.min(25000, numeric(declaration.section80D_Self)) +
        Math.min(50000, numeric(declaration.section80D_Parents)) +
        Math.min(5000, numeric(declaration.section80D_Preventive))
    );

    // Home loan interest (Section 24)
    exemptions += Math.min(200000, numeric(declaration.homeLoanInterest));

    // Other sections
    exemptions += numeric(declaration.section80E_Education);
    exemptions += numeric(declaration.section80G_Donations);
    exemptions += Math.min(10000, numeric(declaration.section80TTA_Savings));
    exemptions += Math.min(50000, numeric(declaration.section80CCD_NPS));
    exemptions += Math.min(50000, numeric(declaration.section80EE_HomeLoanInterest));
    exemptions += Math.min(150000, numeric(declaration.section80EEA_HomeLoanInterest));
    exemptions += numeric(declaration.otherDeductions);

    return exemptions;
  }

  /**
   * Compute employee-side country tax for a CUSTOM-regime entity from its
   * structured tax rules. Each rule applies its rate to the gross above the
   * rule's (annualized) threshold. Returns the total plus a per-rule breakdown
   * persisted on the payslip for transparency.
   */
  protected computeCountryTax(
    grossEarnings: number,
    configs: EntityTaxRegime['configs']
  ): { employeeTotal: number; lines: CountryTaxLine[] } {
    const lines: CountryTaxLine[] = [];
    let employeeTotal = 0;

    for (const rule of configs) {
      const rate = Number(rule.ratePercentage ?? 0);
      if (!Number.isFinite(rate) || rate <= 0) {
        continue;
      }
      const annualThreshold = Number(rule.threshold ?? 0);
      const monthlyThreshold =
        Number.isFinite(annualThreshold) && annualThreshold > 0 ? annualThreshold / 12 : 0;
      const base = Math.max(0, grossEarnings - monthlyThreshold);
      const amount = this.roundCurrency(base * (rate / 100));
      if (amount <= 0) {
        continue;
      }
      employeeTotal += amount;
      lines.push({
        countryCode: String(rule.countryCode ?? '').toUpperCase(),
        taxType: String(rule.taxType ?? 'TAX'),
        ratePercentage: rate,
        base: this.roundCurrency(base),
        amount,
      });
    }

    return { employeeTotal: this.roundCurrency(employeeTotal), lines };
  }

  /**
   * Compute shift-based earnings for the pay period from the employee's active
   * shift assignment (M3.6 "Shift Allowances"):
   *  - fixed monthly shift + night-shift allowances (prorated by payout ratio), and
   *  - premium pay for days actually worked on holidays / weekends / night shifts,
   *    using the shift's holiday/weekend/differential multipliers.
   * Returns zeros when the employee has no active shift or no premiums are configured.
   */
  protected async getShiftEarningsSummary(
    employeeId: string,
    companyId: string,
    start: Date,
    end: Date,
    perDayGross: number,
    payoutRatio: number,
    stackPremiums = false
  ): Promise<{ shiftAllowance: number; premiumPay: number; total: number }> {
    const empty = { shiftAllowance: 0, premiumPay: 0, total: 0 };

    const assignment = await this.prisma.employeeShift.findFirst({
      where: {
        employeeId,
        isActive: true,
        effectiveFrom: { lte: end },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }],
      },
      orderBy: { effectiveFrom: 'desc' },
      include: { shift: true },
    });

    const shift = assignment?.shift;
    if (!shift) {
      return empty;
    }

    const shiftAllowance = this.roundCurrency(
      (Number(shift.shiftAllowance ?? 0) + Number(shift.nightShiftAllowance ?? 0)) *
        Math.max(0, payoutRatio)
    );

    const weekendMultiplier = Number(shift.weekendPremiumMultiplier ?? 1) || 1;
    const holidayMultiplier = Number(shift.holidayPremiumMultiplier ?? 1) || 1;
    const differentialMultiplier = shift.isNightShift
      ? Number(shift.shiftDifferentialMultiplier ?? 1) || 1
      : 1;

    let premiumPay = 0;
    if (weekendMultiplier > 1 || holidayMultiplier > 1 || differentialMultiplier > 1) {
      const [workedDays, holidays] = await Promise.all([
        this.prisma.attendance.findMany({
          where: {
            employeeId,
            date: { gte: start, lte: end },
            status: {
              in: [AttendanceStatus.PRESENT, AttendanceStatus.WFH, AttendanceStatus.CLIENT_VISIT],
            },
          },
          select: { date: true },
        }),
        this.prisma.holiday.findMany({
          where: { companyId, isActive: true, date: { gte: start, lte: end } },
          select: { date: true },
        }),
      ]);

      const holidayKeys = new Set(holidays.map(holiday => this.toDateKey(holiday.date)));
      for (const record of workedDays) {
        const day = new Date(record.date).getUTCDay();
        const isHoliday = holidayKeys.has(this.toDateKey(record.date));
        const isWeekend = day === 0 || day === 6;
        const applicable = [
          isHoliday ? holidayMultiplier : 1,
          isWeekend ? weekendMultiplier : 1,
          differentialMultiplier,
        ];
        // stackPremiums: sum every applicable premium on the day (e.g. a night
        // shift worked on a public holiday earns both). Otherwise pay only the
        // single highest applicable premium.
        const dayPremiumFactor = stackPremiums
          ? applicable.reduce((sum, multiplier) => sum + Math.max(0, multiplier - 1), 0)
          : Math.max(...applicable) - 1;
        if (dayPremiumFactor > 0) {
          premiumPay += perDayGross * dayPremiumFactor;
        }
      }
      premiumPay = this.roundCurrency(premiumPay);
    }

    return {
      shiftAllowance,
      premiumPay,
      total: this.roundCurrency(shiftAllowance + premiumPay),
    };
  }

  protected async calculateLoanEMI(employeeId: string): Promise<number> {
    const activeLoans = await this.prisma.loan.findMany({
      where: {
        employeeId,
        status: { in: [LoanStatus.DISBURSED, LoanStatus.REPAYING] },
        deletedAt: null,
      },
      take: 50, // Safety cap — single employee should not have >50 active loans
    });

    // Cap each loan's EMI at its remaining balance so the final installment never
    // over-deducts and the loan closes to exactly zero.
    return this.roundCurrency(
      (activeLoans ?? []).reduce(
        (sum, loan) => sum + Math.min(Number(loan.emiAmount), Number(loan.remainingAmount)),
        0
      )
    );
  }

  /**
   * Apply the loan EMI deducted from this payslip back onto the employee's active loan ledger:
   * decrement remainingAmount, increment totalRepaid, and CLOSE the loan when fully repaid.
   * Idempotent per (payrollRun, loan) so a resumed/re-run batch never double-repays. Mirrors
   * applyAdvanceRecoveryInTransaction. Keeps F&F loanRecovery correct (it reads remainingAmount).
   */
  protected async applyLoanRepaymentInTransaction(
    tx: Prisma.TransactionClient,
    payrollRunId: string,
    payslipId: string,
    employeeId: string,
    requestedEmiAmount: number
  ) {
    if (requestedEmiAmount <= 0) {
      return;
    }

    const loans = await tx.$queryRaw<
      Array<{
        id: string;
        emiAmount: Prisma.Decimal | number | string;
        totalRepaid: Prisma.Decimal | number | string;
        remainingAmount: Prisma.Decimal | number | string;
      }>
    >(Prisma.sql`
      SELECT "id", "emiAmount", "totalRepaid", "remainingAmount"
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
      // Idempotency: never repay the same loan twice for one payroll run.
      const existing = await tx.payrollLoanRecovery.findFirst({
        where: { payrollRunId, loanId: loan.id },
        select: { id: true },
      });
      if (existing) {
        continue;
      }

      const remaining = Number(loan.remainingAmount);
      const repayment = this.roundCurrency(Math.min(Number(loan.emiAmount), remaining));
      if (repayment <= 0) {
        continue;
      }

      const nextTotalRepaid = this.roundCurrency(Number(loan.totalRepaid) + repayment);
      const nextRemaining = this.roundCurrency(remaining - repayment);
      const nextStatus = nextRemaining <= 0 ? LoanStatus.CLOSED : LoanStatus.REPAYING;

      await tx.loan.update({
        where: { id: loan.id },
        data: {
          totalRepaid: nextTotalRepaid,
          remainingAmount: nextRemaining,
          status: nextStatus,
        },
      });

      await tx.payrollLoanRecovery.create({
        data: {
          payrollRunId,
          payslipId,
          loanId: loan.id,
          amount: repayment,
        },
      });
    }
  }

  /**
   * @deprecated Use StatutoryRatesService.calculateMonthlyTDS() which reads rates from the DB.
   * Kept only as a synchronous fallback for contexts that cannot be made async.
   */
  protected calculateMonthlyTDS(annualIncome: number): number {
    // Hardcoded fallback — should not be called in normal flow.
    // New Tax Regime slabs (FY 2024-25)
    let tax = 0;

    if (annualIncome <= 300000) {
      tax = 0;
    } else if (annualIncome <= 700000) {
      tax = (annualIncome - 300000) * 0.05;
    } else if (annualIncome <= 1000000) {
      tax = 20000 + (annualIncome - 700000) * 0.1;
    } else if (annualIncome <= 1200000) {
      tax = 50000 + (annualIncome - 1000000) * 0.15;
    } else if (annualIncome <= 1500000) {
      tax = 80000 + (annualIncome - 1200000) * 0.2;
    } else {
      tax = 140000 + (annualIncome - 1500000) * 0.3;
    }

    tax = tax * 1.04;
    return Math.round(tax / 12);
  }

  protected computeStatutoryDueDate(
    month: number,
    year: number,
    filingType: StatutoryFilingType
  ): Date {
    const base = new Date(year, month - 1, 1);
    const dueDate = new Date(base);

    switch (filingType) {
      case StatutoryFilingType.PF_ECR:
      case StatutoryFilingType.PF_CHALLAN:
      case StatutoryFilingType.ESI_CHALLAN:
      case StatutoryFilingType.PT_CHALLAN:
        dueDate.setMonth(dueDate.getMonth() + 1, 15);
        break;
      case StatutoryFilingType.ESI_HALF_YEARLY_RETURN:
        dueDate.setMonth(dueDate.getMonth() + 6, 11);
        break;
      case StatutoryFilingType.PT_RETURN:
      case StatutoryFilingType.LWF_RETURN:
        dueDate.setMonth(dueDate.getMonth() + 1, 20);
        break;
      case StatutoryFilingType.FORM24Q:
        dueDate.setMonth(dueDate.getMonth() + 2, 31);
        break;
      case StatutoryFilingType.FORM16:
      default:
        dueDate.setMonth(dueDate.getMonth() + 4, 31);
        break;
    }

    return dueDate;
  }

  protected async buildStatutoryPayload(
    run: Awaited<ReturnType<PayrollRunService['findPayrollRunById']>>,
    filingType: StatutoryFilingType
  ): Promise<Record<string, unknown>> {
    if (filingType === StatutoryFilingType.PF_ECR) {
      const pfRates = await this.statutoryRatesService.getPfRates(
        run.companyId,
        new Date(run.year, run.month - 1, 1)
      );
      return {
        month: run.month,
        year: run.year,
        records: run.payslips.map(payslip => ({
          employeeCode: payslip.employee.employeeCode,
          employeeName: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
          grossWages: Number(payslip.grossEarnings),
          epfWages: Math.min(
            Number(payslip.grossEarnings),
            Number(payslip.pfEmployee) > 0
              ? Math.round(Number(payslip.pfEmployee) / pfRates.employeeRate)
              : pfRates.wageCeiling
          ),
          employeePf: Number(payslip.pfEmployee),
          employerPf: Number(payslip.pfEmployer),
        })),
      };
    }

    if (filingType === StatutoryFilingType.PF_CHALLAN) {
      const pfRates = await this.statutoryRatesService.getPfRates(
        run.companyId,
        new Date(run.year, run.month - 1, 1)
      );
      const employeePf = run.payslips.reduce((sum, payslip) => sum + Number(payslip.pfEmployee), 0);
      const employerPf = run.payslips.reduce((sum, payslip) => sum + Number(payslip.pfEmployer), 0);
      const pfWageBase = run.payslips.reduce(
        (sum, payslip) => sum + Math.min(Number(payslip.grossEarnings), pfRates.wageCeiling),
        0
      );
      const edliRate = Number(process.env.PF_EDLI_RATE ?? 0.005);
      const adminChargeRate = Number(process.env.PF_ADMIN_CHARGE_RATE ?? 0.005);
      const edliContribution = this.roundCurrency(pfWageBase * edliRate);
      const adminCharges = this.roundCurrency(pfWageBase * adminChargeRate);
      return {
        month: run.month,
        year: run.year,
        employeeContribution: employeePf,
        employerContribution: employerPf,
        edliContribution,
        adminCharges,
        totalPayable: employeePf + employerPf + edliContribution + adminCharges,
      };
    }

    if (filingType === StatutoryFilingType.ESI_CHALLAN) {
      const records = run.payslips
        .filter(payslip => Number(payslip.esiEmployee) > 0 || Number(payslip.esiEmployer) > 0)
        .map(payslip => ({
          employeeCode: payslip.employee.employeeCode,
          employeeName: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
          employeeEsi: Number(payslip.esiEmployee),
          employerEsi: Number(payslip.esiEmployer),
        }));
      return {
        month: run.month,
        year: run.year,
        records,
      };
    }

    if (filingType === StatutoryFilingType.ESI_HALF_YEARLY_RETURN) {
      const halfYear = run.month <= 9 ? 'APR-SEP' : 'OCT-MAR';
      const records = run.payslips
        .filter(payslip => Number(payslip.esiEmployee) > 0 || Number(payslip.esiEmployer) > 0)
        .map(payslip => ({
          employeeCode: payslip.employee.employeeCode,
          employeeName: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
          grossEarnings: Number(payslip.grossEarnings),
          employeeEsi: Number(payslip.esiEmployee),
          employerEsi: Number(payslip.esiEmployer),
        }));

      return {
        month: run.month,
        year: run.year,
        halfYear,
        records,
        totalContribution: records.reduce((sum, row) => sum + row.employeeEsi + row.employerEsi, 0),
      };
    }

    if (filingType === StatutoryFilingType.PT_RETURN) {
      const stateBuckets = run.payslips.reduce<
        Record<string, { employees: number; totalPt: number }>
      >((acc, payslip) => {
        const state = payslip.employee.location?.state || 'UNSPECIFIED';
        if (!acc[state]) {
          acc[state] = { employees: 0, totalPt: 0 };
        }
        acc[state].employees += 1;
        acc[state].totalPt += Number(payslip.professionalTax);
        return acc;
      }, {});
      return {
        month: run.month,
        year: run.year,
        states: Object.entries(stateBuckets).map(([state, bucket]) => ({
          state,
          employees: bucket.employees,
          totalPt: Math.round(bucket.totalPt * 100) / 100,
        })),
      };
    }

    if (filingType === StatutoryFilingType.PT_CHALLAN) {
      const totalPt = run.payslips.reduce(
        (sum, payslip) => sum + Number(payslip.professionalTax),
        0
      );
      return {
        month: run.month,
        year: run.year,
        totalPt: Math.round(totalPt * 100) / 100,
      };
    }

    if (filingType === StatutoryFilingType.LWF_RETURN) {
      const records = run.payslips.map(payslip => {
        const state = payslip.employee.location?.state || 'DEFAULT';
        const contribution = this.calculateLwfContribution(Number(payslip.grossEarnings), state);
        return {
          employeeCode: payslip.employee.employeeCode,
          employeeName: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
          state,
          grossEarnings: Number(payslip.grossEarnings),
          employeeContribution: contribution.employee,
          employerContribution: contribution.employer,
        };
      });
      const employeeContribution = records.reduce((sum, row) => sum + row.employeeContribution, 0);
      const employerContribution = records.reduce((sum, row) => sum + row.employerContribution, 0);

      if (employeeContribution === 0 && employerContribution === 0) {
        throw new BadRequestException(
          'No LWF contribution generated. Configure LWF rules or verify eligible payroll records.'
        );
      }

      return {
        month: run.month,
        year: run.year,
        records,
        employeeContribution,
        employerContribution,
        totalPayable: employeeContribution + employerContribution,
      };
    }

    if (filingType === StatutoryFilingType.FORM24Q) {
      return this.buildForm24QPayload(run);
    }

    return {
      month: run.month,
      year: run.year,
      totalEmployees: run.payslips.length,
      note: `Generic payload generated for ${filingType}`,
    };
  }

  protected async buildForm24QPayload(
    run: Awaited<ReturnType<PayrollRunService['findPayrollRunById']>>
  ): Promise<Record<string, unknown>> {
    // Form 24Q: quarterly TDS return for salary (Section 192).
    // Q1: Apr-Jun, Q2: Jul-Sep, Q3: Oct-Dec, Q4: Jan-Mar.
    // The run's month determines which quarter is being filed for; we aggregate
    // all payslips across that quarter for the company so the payload represents
    // the full quarter regardless of which monthly run triggered generation.
    const quarter = this.resolveTdsQuarter(run.month);
    const fiscalYearStartCalendarYear = run.month >= 4 ? run.year : run.year - 1;
    const { startDate, endDate } = this.resolveTdsQuarterDateRange(
      quarter,
      fiscalYearStartCalendarYear
    );

    const company = await this.prisma.company.findUnique({
      where: { id: run.companyId },
      select: {
        name: true,
        legalName: true,
        registeredAddress: true,
        tan: true,
        pan: true,
      },
    });

    const quarterPayslips = await this.prisma.payslip.findMany({
      where: {
        payrollRun: {
          companyId: run.companyId,
          payPeriodStart: { gte: startDate, lte: endDate },
        },
      },
      include: {
        payrollRun: {
          select: { id: true, month: true, year: true, payDate: true },
        },
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            documents: {
              where: {
                documentType: DocumentType.PAN_CARD,
                documentNumber: { not: null },
              },
              select: { documentNumber: true, isVerified: true },
              orderBy: { isVerified: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    const employeeTotals = new Map<
      string,
      {
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        pan: string | null;
        panVerified: boolean;
        amountPaid: number;
        tdsDeducted: number;
        monthlyBreakup: Array<{
          month: number;
          year: number;
          amountPaid: number;
          tdsDeducted: number;
          payDate: string;
        }>;
      }
    >();

    for (const payslip of quarterPayslips) {
      const key = payslip.employeeId;
      const panDoc = payslip.employee.documents[0];
      const bucket = employeeTotals.get(key) ?? {
        employeeId: payslip.employeeId,
        employeeCode: payslip.employee.employeeCode,
        employeeName:
          `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim() || 'Unknown',
        pan: panDoc?.documentNumber ?? null,
        panVerified: panDoc?.isVerified ?? false,
        amountPaid: 0,
        tdsDeducted: 0,
        monthlyBreakup: [],
      };

      const amountPaid = this.roundCurrency(Number(payslip.grossEarnings));
      const tdsDeducted = this.roundCurrency(Number(payslip.tds));
      bucket.amountPaid = this.roundCurrency(bucket.amountPaid + amountPaid);
      bucket.tdsDeducted = this.roundCurrency(bucket.tdsDeducted + tdsDeducted);
      bucket.monthlyBreakup.push({
        month: payslip.payrollRun.month,
        year: payslip.payrollRun.year,
        amountPaid,
        tdsDeducted,
        payDate: payslip.payrollRun.payDate.toISOString().slice(0, 10),
      });

      employeeTotals.set(key, bucket);
    }

    const deductees = Array.from(employeeTotals.values()).map(row => ({
      ...row,
      sectionCode: '192',
      panMissing: !row.pan,
    }));

    const totalAmountPaid = this.roundCurrency(
      deductees.reduce((sum, row) => sum + row.amountPaid, 0)
    );
    const totalTdsDeducted = this.roundCurrency(
      deductees.reduce((sum, row) => sum + row.tdsDeducted, 0)
    );

    const fiscalYearLabel = `${fiscalYearStartCalendarYear}-${String(
      (fiscalYearStartCalendarYear + 1) % 100
    ).padStart(2, '0')}`;

    const payload: Record<string, unknown> = {
      formType: 'FORM_24Q',
      financialYear: fiscalYearLabel,
      quarter,
      quarterPeriod: {
        from: startDate.toISOString().slice(0, 10),
        to: endDate.toISOString().slice(0, 10),
      },
      triggeringPayrollRun: {
        id: run.id,
        month: run.month,
        year: run.year,
      },
      deductor: {
        name: company?.legalName || company?.name || null,
        address: company?.registeredAddress ?? null,
        tan: company?.tan ?? null,
        pan: company?.pan ?? null,
        tanMissing: !company?.tan,
        panMissing: !company?.pan,
      },
      annexureI: {
        sectionCode: '192',
        deducteeCount: deductees.length,
        totalAmountPaid,
        totalTdsDeducted,
        deductees,
      },
    };

    // Annexure II is required only for Q4 — annual salary computation per employee.
    if (quarter === 'Q4') {
      const annualPayslips = await this.prisma.payslip.findMany({
        where: {
          payrollRun: {
            companyId: run.companyId,
            payPeriodStart: {
              gte: new Date(fiscalYearStartCalendarYear, 3, 1),
              lte: endDate,
            },
          },
        },
        select: {
          employeeId: true,
          grossEarnings: true,
          totalDeductions: true,
          netPay: true,
          tds: true,
          professionalTax: true,
          pfEmployee: true,
        },
      });

      const annualByEmployee = new Map<
        string,
        {
          employeeId: string;
          grossSalary: number;
          professionalTax: number;
          pfEmployee: number;
          totalDeductions: number;
          netPay: number;
          tdsDeducted: number;
        }
      >();

      for (const payslip of annualPayslips) {
        const bucket = annualByEmployee.get(payslip.employeeId) ?? {
          employeeId: payslip.employeeId,
          grossSalary: 0,
          professionalTax: 0,
          pfEmployee: 0,
          totalDeductions: 0,
          netPay: 0,
          tdsDeducted: 0,
        };
        bucket.grossSalary = this.roundCurrency(bucket.grossSalary + Number(payslip.grossEarnings));
        bucket.professionalTax = this.roundCurrency(
          bucket.professionalTax + Number(payslip.professionalTax)
        );
        bucket.pfEmployee = this.roundCurrency(bucket.pfEmployee + Number(payslip.pfEmployee));
        bucket.totalDeductions = this.roundCurrency(
          bucket.totalDeductions + Number(payslip.totalDeductions)
        );
        bucket.netPay = this.roundCurrency(bucket.netPay + Number(payslip.netPay));
        bucket.tdsDeducted = this.roundCurrency(bucket.tdsDeducted + Number(payslip.tds));
        annualByEmployee.set(payslip.employeeId, bucket);
      }

      payload.annexureII = {
        records: deductees.map(deductee => {
          const annual = annualByEmployee.get(deductee.employeeId);
          return {
            employeeId: deductee.employeeId,
            employeeCode: deductee.employeeCode,
            employeeName: deductee.employeeName,
            pan: deductee.pan,
            panMissing: deductee.panMissing,
            grossSalary: annual?.grossSalary ?? 0,
            professionalTax: annual?.professionalTax ?? 0,
            pfEmployee: annual?.pfEmployee ?? 0,
            totalDeductions: annual?.totalDeductions ?? 0,
            netPay: annual?.netPay ?? 0,
            tdsDeductedYtd: annual?.tdsDeducted ?? 0,
          };
        }),
      };
    }

    return payload;
  }

  protected resolveTdsQuarter(month: number): 'Q1' | 'Q2' | 'Q3' | 'Q4' {
    if (month >= 4 && month <= 6) return 'Q1';
    if (month >= 7 && month <= 9) return 'Q2';
    if (month >= 10 && month <= 12) return 'Q3';
    return 'Q4';
  }

  protected resolveTdsQuarterDateRange(
    quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4',
    fiscalYearStartCalendarYear: number
  ): { startDate: Date; endDate: Date } {
    switch (quarter) {
      case 'Q1':
        return {
          startDate: new Date(fiscalYearStartCalendarYear, 3, 1),
          endDate: new Date(fiscalYearStartCalendarYear, 5, 30),
        };
      case 'Q2':
        return {
          startDate: new Date(fiscalYearStartCalendarYear, 6, 1),
          endDate: new Date(fiscalYearStartCalendarYear, 8, 30),
        };
      case 'Q3':
        return {
          startDate: new Date(fiscalYearStartCalendarYear, 9, 1),
          endDate: new Date(fiscalYearStartCalendarYear, 11, 31),
        };
      case 'Q4':
        return {
          startDate: new Date(fiscalYearStartCalendarYear + 1, 0, 1),
          endDate: new Date(fiscalYearStartCalendarYear + 1, 2, 31),
        };
    }
  }

  protected calculateFilingAmount(
    filingType: StatutoryFilingType,
    payload: Record<string, unknown>
  ): number {
    const getNumber = (value: unknown) => (typeof value === 'number' ? value : 0);

    if (filingType === StatutoryFilingType.PF_ECR) {
      const records = Array.isArray(payload.records) ? payload.records : [];
      return records.reduce((sum, row) => {
        const rec = row as Record<string, unknown>;
        return sum + getNumber(rec.employeePf) + getNumber(rec.employerPf);
      }, 0);
    }
    if (filingType === StatutoryFilingType.PF_CHALLAN) {
      return getNumber(payload.totalPayable) || 0;
    }
    if (filingType === StatutoryFilingType.ESI_CHALLAN) {
      const records = Array.isArray(payload.records) ? payload.records : [];
      return records.reduce((sum, row) => {
        const rec = row as Record<string, unknown>;
        return sum + getNumber(rec.employeeEsi) + getNumber(rec.employerEsi);
      }, 0);
    }
    if (filingType === StatutoryFilingType.ESI_HALF_YEARLY_RETURN) {
      return getNumber(payload.totalContribution);
    }
    if (filingType === StatutoryFilingType.PT_CHALLAN) {
      return getNumber(payload.totalPt);
    }
    if (filingType === StatutoryFilingType.PT_RETURN) {
      const states = Array.isArray(payload.states) ? payload.states : [];
      return states.reduce((sum, row) => {
        const rec = row as Record<string, unknown>;
        return sum + getNumber(rec.totalPt);
      }, 0);
    }
    if (filingType === StatutoryFilingType.LWF_RETURN) {
      return getNumber(payload.totalPayable);
    }
    if (filingType === StatutoryFilingType.FORM24Q) {
      const annexureI = payload.annexureI as Record<string, unknown> | undefined;
      return getNumber(annexureI?.totalTdsDeducted);
    }
    return 0;
  }

  protected resolvePositiveIntegerEnv(name: string, fallback: number) {
    const parsed = Number(process.env[name] ?? fallback);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  protected async listEmployeesForPayroll<T extends { id: string }>(
    args: Omit<Prisma.EmployeeFindManyArgs, 'cursor' | 'skip' | 'take' | 'orderBy'>
  ): Promise<T[]> {
    const batchSize = this.resolvePositiveIntegerEnv(this.employeeFetchBatchSizeEnvName, 500);
    const rows: T[] = [];
    let cursorId: string | undefined;

    for (;;) {
      const batch = (await this.prisma.employee.findMany({
        ...args,
        ...(cursorId
          ? {
              cursor: { id: cursorId },
              skip: 1,
            }
          : {}),
        orderBy: { id: 'asc' },
        take: batchSize,
      })) as unknown as T[];

      if (batch.length === 0) {
        break;
      }

      rows.push(...batch);

      if (batch.length < batchSize) {
        break;
      }

      cursorId = batch[batch.length - 1]?.id;
    }

    return rows;
  }

  protected async getPayslipYearToDateTotals(employeeId: string, year: number, month: number) {
    const ytd = await this.prisma.payslip.findMany({
      where: {
        employeeId,
        year,
        month: { lte: month },
      },
      take: 12, // Maximum 12 months in a year
      select: {
        grossEarnings: true,
        totalDeductions: true,
        netPay: true,
        tds: true,
        pfEmployee: true,
        professionalTax: true,
        esiEmployee: true,
      },
    });

    return ytd.reduce(
      (acc, row) => {
        acc.gross += Number(row.grossEarnings);
        acc.deductions += Number(row.totalDeductions);
        acc.net += Number(row.netPay);
        acc.tds += Number(row.tds);
        acc.pf += Number(row.pfEmployee);
        acc.professionalTax += Number(row.professionalTax);
        acc.esiEmployee += Number(row.esiEmployee);
        return acc;
      },
      {
        gross: 0,
        deductions: 0,
        net: 0,
        tds: 0,
        pf: 0,
        professionalTax: 0,
        esiEmployee: 0,
      }
    );
  }
}
