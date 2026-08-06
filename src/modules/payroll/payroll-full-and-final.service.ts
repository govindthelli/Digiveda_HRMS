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
import { ExitClearancesService } from '../exit-clearances/exit-clearances.service';
import { ExitDocumentsService } from '../exit-documents/exit-documents.service';
import { ProcessResignationDto, SubmitResignationDto } from '../resignations/dto';
import { UpdateClearanceDto } from '../exit-clearances/dto';
import { WebhooksService } from '../webhooks/webhooks.service';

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

  async getFnfOffboardingWorkspace(employeeId: string) {
    try {
      const resignation = await this.resignationsService.findByEmployee(employeeId);
      const [noticeCalculation, clearanceSummary, exitDocuments] = await Promise.all([
        this.resignationsService.getNoticeCalculation(resignation.id),
        this.exitClearancesService.getClearanceSummary(resignation.id),
        this.exitDocumentsService.findByResignation(resignation.id),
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

  async submitFnfResignation(employeeId: string, dto: Omit<SubmitResignationDto, 'employeeId'>) {
    return this.resignationsService.submit({
      ...dto,
      employeeId,
    });
  }

  async processFnfResignation(
    resignationId: string,
    dto: ProcessResignationDto,
    approvedById: string
  ) {
    return this.resignationsService.process(resignationId, dto, approvedById);
  }

  async updateFnfClearance(clearanceId: string, dto: UpdateClearanceDto, clearedById: string) {
    return this.exitClearancesService.updateStatus(clearanceId, dto, clearedById);
  }

  async initializeFnfExitDocuments(resignationId: string) {
    return this.exitDocumentsService.initializeDocumentsForResignation(resignationId);
  }

  async markFnfExitDocumentGenerated(id: string, fileUrl?: string, fileName?: string) {
    return this.exitDocumentsService.markAsGenerated(id, fileUrl, fileName);
  }

  async markFnfExitDocumentDelivered(id: string, deliveryMode?: string) {
    return this.exitDocumentsService.markAsDelivered(id, deliveryMode);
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
      const servedDaysInMonth = Math.min(30, Math.max(0, lastWorkingDate.getDate()));
      const salaryDue = currentSalary
        ? Math.round((Number(currentSalary.monthlyGross) / 30) * servedDaysInMonth * 100) / 100
        : 0;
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
      const totalDeductions = noticeRecoveryAmount + loanRecovery + advanceRecovery;
      const netPayable = grossAmount - totalDeductions;

      return tx.fullAndFinal.create({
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
          grossAmount,
          totalDeductions,
          netPayable,
          status: FnFStatus.INITIATED,
        },
      });
    });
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
