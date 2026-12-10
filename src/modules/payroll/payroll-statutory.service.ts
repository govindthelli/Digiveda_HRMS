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

import { PayrollPayslipService } from './payroll-payslip.service';

export abstract class PayrollStatutoryService extends PayrollPayslipService {
  async getStatutorySummary(payrollRunId: string) {
    const run = await this.findPayrollRunById(payrollRunId);

    const totals = run.payslips.reduce(
      (acc, payslip) => {
        acc.pfEmployee += Number(payslip.pfEmployee);
        acc.pfEmployer += Number(payslip.pfEmployer);
        acc.esiEmployee += Number(payslip.esiEmployee);
        acc.esiEmployer += Number(payslip.esiEmployer);
        acc.professionalTax += Number(payslip.professionalTax);
        acc.tds += Number(payslip.tds);
        return acc;
      },
      {
        pfEmployee: 0,
        pfEmployer: 0,
        esiEmployee: 0,
        esiEmployer: 0,
        professionalTax: 0,
        tds: 0,
      }
    );

    const filingsByType = run.statutoryFilings.reduce(
      (acc, filing) => {
        const key = filing.filingType;
        if (!acc[key]) {
          acc[key] = { total: 0, filed: 0, failed: 0 };
        }
        acc[key].total += 1;
        if (filing.filingStatus === StatutoryFilingStatus.FILED) {
          acc[key].filed += 1;
        }
        if (filing.filingStatus === StatutoryFilingStatus.FAILED) {
          acc[key].failed += 1;
        }
        return acc;
      },
      {} as Record<
        string,
        {
          total: number;
          filed: number;
          failed: number;
        }
      >
    );

    return {
      payrollRunId: run.id,
      period: {
        month: run.month,
        year: run.year,
      },
      totals: {
        ...totals,
        pfPayable: Math.round((totals.pfEmployee + totals.pfEmployer) * 100) / 100,
        esiPayable: Math.round((totals.esiEmployee + totals.esiEmployer) * 100) / 100,
      },
      filingsByType,
      filingCount: run.statutoryFilings.length,
    };
  }

  async listStatutoryFilings(payrollRunId: string) {
    await this.findPayrollRunById(payrollRunId);
    return this.prisma.payrollStatutoryFiling.findMany({
      where: { payrollRunId },
      orderBy: [{ filingYear: 'desc' }, { filingMonth: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async findStatutoryFilingById(payrollRunId: string, filingId: string) {
    await this.findPayrollRunById(payrollRunId);
    const filing = await this.prisma.payrollStatutoryFiling.findFirst({
      where: {
        id: filingId,
        payrollRunId,
      },
    });

    if (!filing) {
      throw new NotFoundException('Statutory filing not found for payroll run');
    }

    return filing;
  }

  async downloadStatutoryFilingArtifact(payrollRunId: string, filingId: string) {
    const filing = await this.findStatutoryFilingById(payrollRunId, filingId);
    const artifact = {
      filingId: filing.id,
      filingType: filing.filingType,
      filingStatus: filing.filingStatus,
      filingMonth: filing.filingMonth,
      filingYear: filing.filingYear,
      dueDate: filing.dueDate,
      amount: filing.amount ? Number(filing.amount) : null,
      referenceNumber: filing.referenceNumber,
      generatedAt: filing.generatedAt,
      filedAt: filing.filedAt,
      remarks: filing.remarks,
      payload: filing.payload ?? {},
    };

    return {
      fileName: `statutory-${filing.filingType.toLowerCase()}-${String(filing.filingMonth).padStart(
        2,
        '0'
      )}-${filing.filingYear}.json`,
      contentType: 'application/json',
      buffer: Buffer.from(JSON.stringify(artifact, null, 2), 'utf-8'),
    };
  }

  async generateStatutoryFiling(
    payrollRunId: string,
    filingType: StatutoryFilingType,
    options?: {
      dueDate?: string;
      referenceNumber?: string;
      remarks?: string;
    }
  ) {
    const run = await this.findPayrollRunById(payrollRunId);

    if (run.status !== PayrollStatus.APPROVED && run.status !== PayrollStatus.PAID) {
      throw new ForbiddenException('Statutory files are available only after the payroll run is approved');
    }

    if (run.payslips.length === 0) {
      throw new BadRequestException('Cannot generate filing for payroll run without payslips');
    }

    const payload = await this.buildStatutoryPayload(run, filingType);
    const amount = this.calculateFilingAmount(filingType, payload);

    return this.prisma.payrollStatutoryFiling.create({
      data: {
        payrollRunId,
        filingType,
        filingStatus: StatutoryFilingStatus.GENERATED,
        filingMonth: run.month,
        filingYear: run.year,
        dueDate: options?.dueDate
          ? new Date(options.dueDate)
          : this.computeStatutoryDueDate(run.month, run.year, filingType),
        amount,
        generatedAt: new Date(),
        referenceNumber: options?.referenceNumber,
        remarks: options?.remarks,
        payload: payload as Prisma.InputJsonValue,
      },
    });
  }

  async markStatutoryFilingAsFiled(
    payrollRunId: string,
    filingId: string,
    options?: {
      referenceNumber?: string;
      remarks?: string;
    }
  ) {
    await this.findPayrollRunById(payrollRunId);
    const filing = await this.prisma.payrollStatutoryFiling.findFirst({
      where: {
        id: filingId,
        payrollRunId,
      },
    });

    if (!filing) {
      throw new NotFoundException('Statutory filing not found for payroll run');
    }

    return this.prisma.payrollStatutoryFiling.update({
      where: { id: filingId },
      data: {
        filingStatus: StatutoryFilingStatus.FILED,
        filedAt: new Date(),
        referenceNumber: options?.referenceNumber ?? filing.referenceNumber,
        remarks: options?.remarks ?? filing.remarks,
      },
    });
  }

  async validateMinimumWages(payrollRunId: string, floorByState?: Record<string, number>) {
    const run = await this.findPayrollRunById(payrollRunId);
    let effectiveFloorByState = floorByState ?? {};
    if (Object.keys(effectiveFloorByState).length === 0) {
      const configuredFloors = process.env.MINIMUM_WAGE_FLOORS_JSON;
      if (configuredFloors) {
        try {
          const parsed = JSON.parse(configuredFloors) as Record<string, number>;
          effectiveFloorByState = Object.entries(parsed).reduce(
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
          throw new BadRequestException('MINIMUM_WAGE_FLOORS_JSON contains invalid JSON');
        }
      }
    }

    if (Object.keys(effectiveFloorByState).length === 0) {
      throw new BadRequestException(
        'Minimum wage floors are required. Provide floorByState or configure MINIMUM_WAGE_FLOORS_JSON.'
      );
    }

    const checks = run.payslips.map(payslip => {
      const state = payslip.employee.location?.state || 'DEFAULT';
      const floor = effectiveFloorByState[state] ?? effectiveFloorByState.DEFAULT;
      if (floor === undefined) {
        throw new BadRequestException(
          `Minimum wage floor missing for state ${state}; include a state key or DEFAULT`
        );
      }
      const gross = Number(payslip.grossEarnings);
      const compliant = gross >= floor;

      return {
        employeeId: payslip.employeeId,
        employeeCode: payslip.employee.employeeCode,
        employeeName: `${payslip.employee.firstName} ${payslip.employee.lastName}`.trim(),
        state,
        monthlyGross: gross,
        minimumWageFloor: floor,
        compliant,
        shortfall: compliant ? 0 : Math.round((floor - gross) * 100) / 100,
      };
    });

    const nonCompliant = checks.filter(check => !check.compliant);
    return {
      payrollRunId,
      totalChecked: checks.length,
      nonCompliantCount: nonCompliant.length,
      compliantCount: checks.length - nonCompliant.length,
      compliant: nonCompliant.length === 0,
      checks,
      nonCompliant,
    };
  }

  async upsertEmployeeStatutoryProfile(
    employeeId: string,
    payload: {
      pfNumber?: string;
      uanNumber?: string;
      esiIpNumber?: string;
      ptRegistrationNumber?: string;
      lwfRegistrationNumber?: string;
      pfRegisteredAt?: string;
      esiRegisteredAt?: string;
      remarks?: string;
    }
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const existing = await this.prisma.employeeStatutoryProfile.findUnique({
      where: { employeeId },
    });

    if (existing) {
      return this.prisma.employeeStatutoryProfile.update({
        where: { employeeId },
        data: {
          ...(payload.pfNumber !== undefined && { pfNumber: payload.pfNumber }),
          ...(payload.uanNumber !== undefined && { uanNumber: payload.uanNumber }),
          ...(payload.esiIpNumber !== undefined && { esiIpNumber: payload.esiIpNumber }),
          ...(payload.ptRegistrationNumber !== undefined && {
            ptRegistrationNumber: payload.ptRegistrationNumber,
          }),
          ...(payload.lwfRegistrationNumber !== undefined && {
            lwfRegistrationNumber: payload.lwfRegistrationNumber,
          }),
          ...(payload.pfRegisteredAt !== undefined && {
            pfRegisteredAt: payload.pfRegisteredAt ? new Date(payload.pfRegisteredAt) : null,
          }),
          ...(payload.esiRegisteredAt !== undefined && {
            esiRegisteredAt: payload.esiRegisteredAt ? new Date(payload.esiRegisteredAt) : null,
          }),
          ...(payload.remarks !== undefined && { remarks: payload.remarks }),
        },
      });
    }

    return this.prisma.employeeStatutoryProfile.create({
      data: {
        employeeId,
        pfNumber: payload.pfNumber,
        uanNumber: payload.uanNumber,
        esiIpNumber: payload.esiIpNumber,
        ptRegistrationNumber: payload.ptRegistrationNumber,
        lwfRegistrationNumber: payload.lwfRegistrationNumber,
        pfRegisteredAt: payload.pfRegisteredAt ? new Date(payload.pfRegisteredAt) : undefined,
        esiRegisteredAt: payload.esiRegisteredAt ? new Date(payload.esiRegisteredAt) : undefined,
        remarks: payload.remarks,
      },
    });
  }

  async getEmployeeStatutoryProfile(employeeId: string) {
    const profile = await this.prisma.employeeStatutoryProfile.findUnique({
      where: { employeeId },
    });
    if (!profile) {
      throw new NotFoundException('Statutory profile not found for employee');
    }
    return profile;
  }

  async createPfRequest(
    employeeId: string,
    payload: {
      requestType: PfRequestType;
      formData?: Record<string, unknown>;
      comments?: string;
    }
  ) {
    await this.getEmployeeStatutoryProfile(employeeId);
    return this.prisma.pfRequest.create({
      data: {
        employeeId,
        requestType: payload.requestType,
        formData: payload.formData as Prisma.InputJsonValue | undefined,
        comments: payload.comments,
        status: PfRequestStatus.SUBMITTED,
      },
    });
  }

  async listPfRequests(
    filters?: {
      employeeId?: string;
      requestType?: PfRequestType;
      status?: PfRequestStatus;
    },
    scopeCompanyId?: string | null
  ) {
    return this.prisma.pfRequest.findMany({
      where: {
        ...(filters?.employeeId && { employeeId: filters.employeeId }),
        ...(filters?.requestType && { requestType: filters.requestType }),
        ...(filters?.status && { status: filters.status }),
        // PfRequest has no companyId column; scope via the employee relation so an
        // elevated admin only sees their own tenant. null scope (super-admin) => no filter.
        ...(scopeCompanyId ? { employee: { companyId: scopeCompanyId } } : {}),
      },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async updatePfRequestStatus(
    requestId: string,
    payload: {
      status: PfRequestStatus;
      referenceNumber?: string;
      comments?: string;
    },
    scopeCompanyId?: string | null
  ) {
    const request = await this.prisma.pfRequest.findUnique({
      where: { id: requestId },
      include: { employee: { select: { companyId: true } } },
    });
    if (!request) {
      throw new NotFoundException('PF request not found');
    }
    // Cross-tenant guard: a non-super-admin admin cannot mutate another company's request.
    if (scopeCompanyId && request.employee?.companyId !== scopeCompanyId) {
      throw new NotFoundException('PF request not found');
    }

    return this.prisma.pfRequest.update({
      where: { id: requestId },
      data: {
        status: payload.status,
        referenceNumber: payload.referenceNumber,
        comments: payload.comments,
        processedAt:
          payload.status === PfRequestStatus.PROCESSED ||
          payload.status === PfRequestStatus.APPROVED ||
          payload.status === PfRequestStatus.REJECTED
            ? new Date()
            : null,
      },
    });
  }

  async generateGratuityLiabilityReport(companyId: string) {
    const employees = await this.listEmployeesForPayroll<{
      id: string;
      employeeCode: string;
      firstName: string;
      lastName: string;
      dateOfJoining: Date | null;
      salaries: Array<{ monthlyGross: Prisma.Decimal | number }>;
    }>({
      where: {
        companyId,
        isActive: true,
      },
      include: {
        salaries: {
          where: { isCurrent: true },
          take: 1,
          select: { monthlyGross: true },
        },
      },
    });

    const reportRows = employees.map(employee => {
      const monthlyGross = Number(employee.salaries[0]?.monthlyGross ?? 0);
      const yearsOfService = employee.dateOfJoining
        ? (new Date().getTime() - new Date(employee.dateOfJoining).getTime()) /
          (365.25 * 24 * 60 * 60 * 1000)
        : 0;
      const eligible = yearsOfService >= 5;
      const basicSalary = monthlyGross * 0.4;
      const gratuity = eligible
        ? Math.min(
            Math.round(((basicSalary * 15 * yearsOfService) / 26) * 100) / 100,
            STATUTORY_GRATUITY_CAP
          )
        : 0;
      return {
        employeeId: employee.id,
        employeeCode: employee.employeeCode,
        employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
        yearsOfService: Math.round(yearsOfService * 100) / 100,
        eligible,
        monthlyGross: Math.round(monthlyGross * 100) / 100,
        gratuityLiability: gratuity,
      };
    });

    const totalLiability = reportRows.reduce((sum, row) => sum + row.gratuityLiability, 0);

    return {
      companyId,
      generatedAt: new Date().toISOString(),
      totalEmployees: reportRows.length,
      eligibleEmployees: reportRows.filter(row => row.eligible).length,
      totalLiability: Math.round(totalLiability * 100) / 100,
      rows: reportRows,
    };
  }
}
