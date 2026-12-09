import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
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

import { PayrollRunService } from './payroll-run.service';
import {
  PAYSLIP_RELEASED_RUN_STATUSES,
  PayslipRecipientScope,
  canGenerateBankFile,
  isPayslipReleasedRunStatus,
} from './payroll-governance';

export abstract class PayrollPayslipService extends PayrollRunService {
  async findEmployeePayslips(
    employeeId: string,
    year?: number,
    options?: { releasedOnly?: boolean }
  ) {
    return this.prisma.payslip.findMany({
      where: {
        employeeId,
        ...(year && { year }),
        ...(options?.releasedOnly && {
          payrollRun: { status: { in: [...PAYSLIP_RELEASED_RUN_STATUSES] } },
        }),
      },
      include: {
        payrollRun: { select: { payDate: true } },
        items: {
          include: {
            component: { select: { name: true, code: true, componentType: true } },
          },
        },
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
  }

  async findPayslipById(id: string) {
    const payslip = await this.prisma.payslip.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            companyId: true,
            company: { select: { language: true } },
            workEmail: true,
            personalEmail: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
        payrollRun: true,
        items: {
          include: {
            component: true,
          },
          orderBy: { component: { displayOrder: 'asc' } },
        },
      },
    });

    if (!payslip) {
      throw new NotFoundException('Payslip not found');
    }

    return payslip;
  }

  async getPayslipSummary(id: string) {
    const payslip = await this.findPayslipById(id);
    const ytdTotals = await this.getPayslipYearToDateTotals(
      payslip.employeeId,
      payslip.year,
      payslip.month
    );
    const itemBreakdown = payslip.items.reduce(
      (acc, item) => {
        const amount = Number(item.amount);
        if (item.componentType === 'EARNING') {
          acc.earnings += amount;
        } else if (item.componentType === 'DEDUCTION') {
          acc.deductions += amount;
        } else if (item.componentType === 'REIMBURSEMENT') {
          acc.reimbursements += amount;
        }
        return acc;
      },
      { earnings: 0, deductions: 0, reimbursements: 0 }
    );
    const elapsedMonths = Math.max(1, payslip.month);

    return {
      payslipId: payslip.id,
      period: {
        month: payslip.month,
        year: payslip.year,
        label: `${String(payslip.month).padStart(2, '0')}-${payslip.year}`,
      },
      employee: {
        name: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
        code: payslip.employee.employeeCode,
        department: payslip.employee.department?.name ?? null,
        designation: payslip.employee.designation?.name ?? null,
      },
      currentMonth: {
        grossEarnings: Number(payslip.grossEarnings),
        totalDeductions: Number(payslip.totalDeductions),
        netPay: Number(payslip.netPay),
        pfEmployee: Number(payslip.pfEmployee),
        pfEmployer: Number(payslip.pfEmployer),
        esiEmployee: Number(payslip.esiEmployee),
        esiEmployer: Number(payslip.esiEmployer),
        professionalTax: Number(payslip.professionalTax),
        tds: Number(payslip.tds),
      },
      ytd: {
        grossEarnings: ytdTotals.gross,
        totalDeductions: ytdTotals.deductions,
        netPay: ytdTotals.net,
        pfEmployee: ytdTotals.pf,
        esiEmployee: ytdTotals.esiEmployee,
        professionalTax: ytdTotals.professionalTax,
        tds: ytdTotals.tds,
      },
      taxSummary: {
        currentMonth: {
          tds: Number(payslip.tds),
          professionalTax: Number(payslip.professionalTax),
          pfEmployee: Number(payslip.pfEmployee),
          esiEmployee: Number(payslip.esiEmployee),
        },
        yearToDate: {
          tds: ytdTotals.tds,
          professionalTax: ytdTotals.professionalTax,
          pfEmployee: ytdTotals.pf,
          esiEmployee: ytdTotals.esiEmployee,
        },
        projectedAnnualTds: this.roundCurrency((ytdTotals.tds / elapsedMonths) * 12),
        effectiveTaxRate:
          Number(payslip.grossEarnings) > 0
            ? this.roundCurrency((Number(payslip.tds) / Number(payslip.grossEarnings)) * 100)
            : 0,
      },
      itemBreakdown: {
        earnings: this.roundCurrency(itemBreakdown.earnings),
        deductions: this.roundCurrency(itemBreakdown.deductions),
        reimbursements: this.roundCurrency(itemBreakdown.reimbursements),
      },
    };
  }

  async getPayslipComparison(id: string) {
    const payslip = await this.findPayslipById(id);

    const previous = await this.prisma.payslip.findFirst({
      where: {
        employeeId: payslip.employeeId,
        OR: [{ year: payslip.year, month: { lt: payslip.month } }, { year: { lt: payslip.year } }],
      },
      select: {
        id: true,
        year: true,
        month: true,
        grossEarnings: true,
        totalDeductions: true,
        netPay: true,
        pfEmployee: true,
        esiEmployee: true,
        professionalTax: true,
        tds: true,
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });

    if (!previous) {
      return {
        payslipId: payslip.id,
        current: {
          year: payslip.year,
          month: payslip.month,
          grossEarnings: Number(payslip.grossEarnings),
          totalDeductions: Number(payslip.totalDeductions),
          netPay: Number(payslip.netPay),
          pfEmployee: Number(payslip.pfEmployee),
          esiEmployee: Number(payslip.esiEmployee),
          professionalTax: Number(payslip.professionalTax),
          tds: Number(payslip.tds),
        },
        previous: null,
        delta: null,
      };
    }

    const current = {
      year: payslip.year,
      month: payslip.month,
      grossEarnings: Number(payslip.grossEarnings),
      totalDeductions: Number(payslip.totalDeductions),
      netPay: Number(payslip.netPay),
      pfEmployee: Number(payslip.pfEmployee),
      esiEmployee: Number(payslip.esiEmployee),
      professionalTax: Number(payslip.professionalTax),
      tds: Number(payslip.tds),
    };

    return {
      payslipId: payslip.id,
      current,
      previous: {
        id: previous.id,
        year: previous.year,
        month: previous.month,
        grossEarnings: Number(previous.grossEarnings),
        totalDeductions: Number(previous.totalDeductions),
        netPay: Number(previous.netPay),
        pfEmployee: Number(previous.pfEmployee),
        esiEmployee: Number(previous.esiEmployee),
        professionalTax: Number(previous.professionalTax),
        tds: Number(previous.tds),
      },
      delta: {
        grossEarnings: this.roundCurrency(current.grossEarnings - Number(previous.grossEarnings)),
        totalDeductions: this.roundCurrency(
          current.totalDeductions - Number(previous.totalDeductions)
        ),
        netPay: this.roundCurrency(current.netPay - Number(previous.netPay)),
        pfEmployee: this.roundCurrency(current.pfEmployee - Number(previous.pfEmployee)),
        esiEmployee: this.roundCurrency(current.esiEmployee - Number(previous.esiEmployee)),
        professionalTax: this.roundCurrency(
          current.professionalTax - Number(previous.professionalTax)
        ),
        tds: this.roundCurrency(current.tds - Number(previous.tds)),
      },
    };
  }

  async getPayslipMobileView(id: string) {
    const payslip = await this.findPayslipById(id);

    return {
      payslipId: payslip.id,
      employee: {
        name: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
        code: payslip.employee.employeeCode,
      },
      period: {
        month: payslip.month,
        year: payslip.year,
        label: `${String(payslip.month).padStart(2, '0')}-${payslip.year}`,
      },
      summary: {
        grossEarnings: Number(payslip.grossEarnings),
        totalDeductions: Number(payslip.totalDeductions),
        netPay: Number(payslip.netPay),
      },
      statutory: {
        pfEmployee: Number(payslip.pfEmployee),
        esiEmployee: Number(payslip.esiEmployee),
        professionalTax: Number(payslip.professionalTax),
        tds: Number(payslip.tds),
      },
      days: {
        totalDays: payslip.totalDays,
        presentDays: Number(payslip.presentDays),
        leaveDays: Number(payslip.leaveDays),
        lopDays: Number(payslip.lopDays),
      },
      disbursement: {
        status: payslip.disbursementStatus,
        method: payslip.disbursementMethod,
        reference: payslip.disbursementReference,
      },
    };
  }

  async generatePayslipPdf(
    id: string,
    options?: string | { password?: string; templateCode?: string; languageCode?: string }
  ): Promise<{ fileName: string; buffer: Buffer; templateCode?: string; languageCode: string }> {
    const password = typeof options === 'string' ? options : options?.password;
    const payslip = await this.findPayslipById(id);
    const employeeName = `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim();
    const monthLabel = `${String(payslip.month).padStart(2, '0')}-${payslip.year}`;
    const languageCode = normalizeLocaleCode(
      (typeof options === 'string' ? undefined : options?.languageCode) ??
        payslip.languageCode ??
        payslip.employee.company?.language,
      DEFAULT_APP_LOCALE
    );

    const template = await this.resolvePayslipTemplate(
      payslip.employee.companyId,
      typeof options === 'string' ? undefined : options?.templateCode,
      languageCode
    );
    const labels = this.getPayslipLabels(
      languageCode,
      template?.labels as Record<string, string> | null
    );

    const ytdTotals = await this.getPayslipYearToDateTotals(
      payslip.employeeId,
      payslip.year,
      payslip.month
    );

    const doc = new PDFDocument({
      margin: 36,
      size: 'A4',
      ...(password ? { userPassword: password } : {}),
      ...(process.env.PAYSLIP_PDF_OWNER_PASSWORD
        ? { ownerPassword: process.env.PAYSLIP_PDF_OWNER_PASSWORD }
        : {}),
    });

    const chunks: Buffer[] = [];
    const bufferPromise = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    doc.fontSize(18).text(labels.payslipTitle, { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(11).text(`${labels.period}: ${monthLabel}`);
    doc.text(`${labels.employee}: ${employeeName}`);
    doc.text(`${labels.employeeCode}: ${payslip.employee.employeeCode}`);
    doc.text(`${labels.department}: ${payslip.employee.department?.name ?? '-'}`);
    doc.text(`${labels.designation}: ${payslip.employee.designation?.name ?? '-'}`);
    doc.moveDown();

    doc.fontSize(12).text(labels.earningsAndDeductions, { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(10).text(`${labels.grossEarnings}: ${Number(payslip.grossEarnings).toFixed(2)}`);
    doc.text(`${labels.totalDeductions}: ${Number(payslip.totalDeductions).toFixed(2)}`);
    doc.text(`${labels.netPay}: ${Number(payslip.netPay).toFixed(2)}`);
    doc.text(`${labels.pfEmployee}: ${Number(payslip.pfEmployee).toFixed(2)}`);
    doc.text(`${labels.pfEmployer}: ${Number(payslip.pfEmployer).toFixed(2)}`);
    doc.text(`${labels.esiEmployee}: ${Number(payslip.esiEmployee).toFixed(2)}`);
    doc.text(`${labels.esiEmployer}: ${Number(payslip.esiEmployer).toFixed(2)}`);
    doc.text(`${labels.professionalTax}: ${Number(payslip.professionalTax).toFixed(2)}`);
    doc.text(`${labels.tds}: ${Number(payslip.tds).toFixed(2)}`);
    doc.moveDown();

    doc.fontSize(12).text(labels.workingDays, { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(10).text(`${labels.totalDays}: ${payslip.totalDays}`);
    doc.text(`${labels.presentDays}: ${Number(payslip.presentDays).toFixed(1)}`);
    doc.text(`${labels.leaveDays}: ${Number(payslip.leaveDays).toFixed(1)}`);
    doc.text(`${labels.lopDays}: ${Number(payslip.lopDays).toFixed(1)}`);
    doc.moveDown();

    doc.fontSize(12).text(labels.ytdSummary, { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(10).text(`${labels.ytdGross}: ${ytdTotals.gross.toFixed(2)}`);
    doc.text(`${labels.ytdDeductions}: ${ytdTotals.deductions.toFixed(2)}`);
    doc.text(`${labels.ytdNet}: ${ytdTotals.net.toFixed(2)}`);
    doc.text(`${labels.ytdTds}: ${ytdTotals.tds.toFixed(2)}`);
    doc.text(`${labels.ytdPfEmployee}: ${ytdTotals.pf.toFixed(2)}`);

    doc.end();
    const buffer = await bufferPromise;

    await this.prisma.payslip.update({
      where: { id },
      data: {
        templateCode: template?.code,
        languageCode,
      },
    });

    return {
      fileName: `Payslip_${payslip.employee.employeeCode}_${monthLabel}.pdf`,
      buffer,
      templateCode: template?.code,
      languageCode,
    };
  }

  async generateBankDisbursementFile(
    payrollRunId: string,
    options?: {
      mode?: 'NEFT' | 'RTGS' | 'IMPS' | 'INTERNATIONAL';
      splitByEmployeeId?: Record<string, Array<{ accountId: string; amount: number }>>;
    }
  ) {
    const run = await this.findPayrollRunById(payrollRunId);

    if (!canGenerateBankFile(run.status)) {
      throw new ForbiddenException(
        `Bank file can only be generated for an APPROVED payroll run (current status: ${run.status})`
      );
    }

    if (run.payslips.length === 0) {
      throw new BadRequestException('Cannot generate bank file for payroll run without payslips');
    }

    const mode = options?.mode ?? 'NEFT';
    const disbursementCurrency = await resolveCompanyDefaultCurrency(this.prisma, run.companyId);
    if (!disbursementCurrency) {
      throw new BadRequestException(
        'Company default currency is not configured for payroll disbursement'
      );
    }
    const employeeIds = run.payslips.map(payslip => payslip.employeeId);
    const accounts = await this.prisma.employeeBankAccount.findMany({
      where: {
        employeeId: { in: employeeIds },
      },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });

    const accountById = new Map(accounts.map(account => [account.id, account]));
    const primaryByEmployeeId = new Map<string, (typeof accounts)[number]>();
    for (const account of accounts) {
      if (!primaryByEmployeeId.has(account.employeeId)) {
        primaryByEmployeeId.set(account.employeeId, account);
      }
    }

    const rows: Array<{
      employeeCode: string;
      employeeName: string;
      bankName: string;
      accountNumber: string;
      ifscCode: string;
      swiftCode: string;
      amount: number;
      currency: string;
      paymentMode: string;
    }> = [];

    for (const payslip of run.payslips) {
      const split = options?.splitByEmployeeId?.[payslip.employeeId];
      if (split && split.length > 0) {
        let splitTotal = 0;
        for (const instruction of split) {
          const account = accountById.get(instruction.accountId);
          if (!account || account.employeeId !== payslip.employeeId) {
            throw new BadRequestException(
              `Invalid split instruction for employee ${payslip.employee.employeeCode}`
            );
          }
          const amount = Number(instruction.amount);
          if (!Number.isFinite(amount) || amount < 0) {
            throw new BadRequestException(
              `Split amount must be a non-negative number for employee ${payslip.employee.employeeCode}`
            );
          }
          splitTotal += amount;
          rows.push({
            employeeCode: payslip.employee.employeeCode,
            employeeName: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
            bankName: account.bankName,
            accountNumber: account.accountNumber,
            ifscCode: account.ifscCode,
            swiftCode: account.swiftCode ?? '',
            amount,
            currency: disbursementCurrency,
            paymentMode: mode,
          });
        }
        // The split must disburse exactly the payslip net pay (within rounding tolerance), so a
        // caller cannot emit a bank file paying more or less than what the employee is owed.
        const netPay = Number(payslip.netPay);
        if (Math.abs(splitTotal - netPay) > 0.01) {
          throw new BadRequestException(
            `Split instructions for employee ${payslip.employee.employeeCode} must total net pay ` +
              `(${netPay.toFixed(2)}); received ${splitTotal.toFixed(2)}`
          );
        }
        continue;
      }

      const account = primaryByEmployeeId.get(payslip.employeeId);
      if (!account) {
        throw new BadRequestException(
          `No bank account found for employee ${payslip.employee.employeeCode}`
        );
      }
      rows.push({
        employeeCode: payslip.employee.employeeCode,
        employeeName: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
        bankName: account.bankName,
        accountNumber: account.accountNumber,
        ifscCode: account.ifscCode,
        swiftCode: account.swiftCode ?? '',
        amount: Number(payslip.netPay),
        currency: disbursementCurrency,
        paymentMode: mode,
      });
    }

    const totalAmount = rows.reduce((sum, row) => sum + row.amount, 0);
    const header =
      'employeeCode,employeeName,bankName,accountNumber,ifscCode,swiftCode,amount,currency,paymentMode';
    const csvRows = rows.map(row =>
      [
        row.employeeCode,
        this.csvSafe(row.employeeName),
        this.csvSafe(row.bankName),
        this.csvSafe(row.accountNumber),
        this.csvSafe(row.ifscCode),
        this.csvSafe(row.swiftCode),
        row.amount.toFixed(2),
        row.currency,
        row.paymentMode,
      ].join(',')
    );
    const content = [header, ...csvRows].join('\n');
    const fileName = `bank-disbursement-${run.year}-${String(run.month).padStart(2, '0')}-${mode.toLowerCase()}.csv`;

    await this.prisma.payslip.updateMany({
      where: { payrollRunId },
      data: {
        disbursementMethod: mode,
        disbursementStatus: DisbursementStatus.PENDING,
        disbursementFailureReason: null,
      },
    });

    await this.prisma.payrollRun.update({
      where: { id: payrollRunId },
      data: { bankFileGeneratedAt: new Date() },
    });

    return {
      payrollRunId: run.id,
      mode,
      recordCount: rows.length,
      totalAmount: Math.round(totalAmount * 100) / 100,
      fileName,
      mimeType: 'text/csv',
      content,
      contentBase64: Buffer.from(content, 'utf8').toString('base64'),
    };
  }

  async importPaymentConfirmations(
    payrollRunId: string,
    confirmations: Array<{
      employeeCode: string;
      status: DisbursementStatus;
      reference?: string;
      method?: string;
      failureReason?: string;
    }>
  ) {
    const run = await this.findPayrollRunById(payrollRunId);
    if (run.status !== PayrollStatus.APPROVED && run.status !== PayrollStatus.PAID) {
      throw new BadRequestException(
        'Payment confirmations can be imported for approved/paid payroll runs only'
      );
    }

    if (!confirmations.length) {
      throw new BadRequestException('At least one payment confirmation row is required');
    }

    const payslipByEmployeeCode = new Map(
      run.payslips.map(payslip => [payslip.employee.employeeCode, payslip])
    );

    const results: Array<{ employeeCode: string; updated: boolean; reason?: string }> = [];
    await this.prisma.$transaction(async tx => {
      for (const row of confirmations) {
        const payslip = payslipByEmployeeCode.get(row.employeeCode);
        if (!payslip) {
          results.push({
            employeeCode: row.employeeCode,
            updated: false,
            reason: 'Employee code is not part of this payroll run',
          });
          continue;
        }

        await tx.payslip.update({
          where: { id: payslip.id },
          data: {
            disbursementStatus: row.status,
            disbursementMethod: row.method,
            disbursementReference: row.reference,
            disbursementFailureReason:
              row.status === DisbursementStatus.FAILED ? row.failureReason : null,
            paymentConfirmedAt: new Date(),
          },
        });
        results.push({ employeeCode: row.employeeCode, updated: true });
      }

      await tx.payrollRun.update({
        where: { id: payrollRunId },
        data: { paymentConfirmationImportedAt: new Date() },
      });
    });

    const failed = results.filter(row => !row.updated);
    return {
      payrollRunId,
      imported: results.length - failed.length,
      failedCount: failed.length,
      results,
    };
  }

  async listFailedDisbursements(payrollRunId: string) {
    await this.findPayrollRunById(payrollRunId);
    return this.prisma.payslip.findMany({
      where: {
        payrollRunId,
        disbursementStatus: DisbursementStatus.FAILED,
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: { employee: { employeeCode: 'asc' } },
    });
  }

  async markPayslipDisbursement(
    payslipId: string,
    payload: {
      status: DisbursementStatus;
      method?: string;
      reference?: string;
      failureReason?: string;
    }
  ) {
    await this.findPayslipById(payslipId);
    return this.prisma.payslip.update({
      where: { id: payslipId },
      data: {
        disbursementStatus: payload.status,
        disbursementMethod: payload.method,
        disbursementReference: payload.reference,
        disbursementFailureReason:
          payload.status === DisbursementStatus.FAILED ? payload.failureReason : null,
        paymentConfirmedAt: new Date(),
      },
    });
  }

  /**
   * Email a released payslip to the employee it belongs to.
   * - The run must be APPROVED or PAID, and the payslip not reversed, for every caller.
   * - `to` must be one of the employee's addresses on file. WORK_EMAIL (the default, used for
   *   self-service) allows only the HR-maintained work email, because employees can edit their
   *   personal email themselves without verification. ON_FILE (payroll admins) also allows the
   *   personal email.
   */
  async sendPayslipByEmail(
    payslipId: string,
    options?: {
      to?: string;
      password?: string;
      templateCode?: string;
      languageCode?: string;
      recipientScope?: PayslipRecipientScope;
    }
  ) {
    const payslip = await this.findPayslipById(payslipId);
    if (!isPayslipReleasedRunStatus(payslip.payrollRun?.status)) {
      throw new BadRequestException(
        'A payslip can be emailed only after its payroll run is approved or paid'
      );
    }
    if (payslip.reversedAt) {
      throw new BadRequestException('A reversed payslip cannot be emailed');
    }
    const recipient = this.resolvePayslipRecipient(
      payslip.employee,
      options?.to,
      options?.recipientScope ?? 'WORK_EMAIL'
    );

    const pdf = await this.generatePayslipPdf(payslipId, {
      password: options?.password,
      templateCode: options?.templateCode,
      languageCode: options?.languageCode,
    });
    const monthLabel = `${String(payslip.month).padStart(2, '0')}-${payslip.year}`;

    const result = await this.emailService.sendEmail({
      to: recipient,
      subject: `Payslip ${monthLabel}`,
      text: `Please find attached your payslip for ${monthLabel}.`,
      attachments: [
        {
          filename: pdf.fileName,
          content: pdf.buffer,
          contentType: 'application/pdf',
        },
      ],
    });

    if (!result.success) {
      throw new BadRequestException(result.error || 'Failed to send payslip email');
    }

    await this.prisma.payslip.update({
      where: { id: payslipId },
      data: { emailDeliveredAt: new Date() },
    });

    return {
      payslipId,
      to: recipient,
      messageId: result.messageId,
      sentAt: result.timestamp,
    };
  }

  private resolvePayslipRecipient(
    employee: { workEmail?: string | null; personalEmail?: string | null },
    requested: string | undefined,
    scope: PayslipRecipientScope
  ): string {
    const allowed = [employee.workEmail, ...(scope === 'ON_FILE' ? [employee.personalEmail] : [])]
      .map(address => String(address || '').trim())
      .filter(Boolean);
    const requestedAddress = String(requested || '').trim();

    if (requestedAddress) {
      const match = allowed.find(
        address => address.toLowerCase() === requestedAddress.toLowerCase()
      );
      if (!match) {
        throw new BadRequestException(
          scope === 'ON_FILE'
            ? "Recipient must be the employee's work or personal email on file"
            : 'Payslips can be emailed only to your work email on file'
        );
      }
      return match;
    }

    if (!allowed[0]) {
      throw new BadRequestException(
        scope === 'ON_FILE'
          ? 'Recipient email not found for employee'
          : 'No work email is on file. Ask HR to update it, or download the payslip.'
      );
    }
    return allowed[0];
  }

  async listPayslipTemplates(companyId?: string, languageCode?: string) {
    return this.prisma.payslipTemplate.findMany({
      where: {
        ...(companyId !== undefined && { companyId }),
        ...(languageCode && { languageCode }),
        isActive: true,
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async upsertPayslipTemplate(payload: {
    companyId?: string;
    code: string;
    name: string;
    languageCode?: string;
    labels?: Record<string, string>;
    layout?: Record<string, unknown>;
    isDefault?: boolean;
  }) {
    const languageCode = await resolveCompanyLocale(this.prisma, {
      requestedLocale: payload.languageCode,
      companyId: payload.companyId,
    });
    const existing = await this.prisma.payslipTemplate.findFirst({
      where: {
        companyId: payload.companyId ?? null,
        code: payload.code,
        languageCode,
      },
    });

    return this.prisma.$transaction(async tx => {
      if (payload.isDefault) {
        await tx.payslipTemplate.updateMany({
          where: {
            companyId: payload.companyId ?? null,
            languageCode,
            isDefault: true,
          },
          data: { isDefault: false },
        });
      }

      if (existing) {
        return tx.payslipTemplate.update({
          where: { id: existing.id },
          data: {
            name: payload.name,
            labels: payload.labels as Prisma.InputJsonValue | undefined,
            layout: payload.layout as Prisma.InputJsonValue | undefined,
            isDefault: payload.isDefault ?? existing.isDefault,
            isActive: true,
          },
        });
      }

      return tx.payslipTemplate.create({
        data: {
          companyId: payload.companyId,
          code: payload.code,
          name: payload.name,
          languageCode,
          labels: payload.labels as Prisma.InputJsonValue | undefined,
          layout: payload.layout as Prisma.InputJsonValue | undefined,
          isDefault: payload.isDefault ?? false,
        },
      });
    });
  }

  // ============================================
  // STATUTORY COMPLIANCE FILINGS
  // ============================================
}
