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
  FlexiDeclarationStatus,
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

const SALARY_COMPONENT_DETAIL_ROLES = new Set([
  'HR_MANAGER',
  'HR_ADMIN',
  'FINANCE_ADMIN',
  'SUPER_ADMIN',
]);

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
  taxBreakdown?: {
    regime: 'INDIA' | 'CUSTOM';
    lines: Array<{
      countryCode: string;
      taxType: string;
      ratePercentage: number;
      base: number;
      amount: number;
    }>;
  } | null;
};

type PayrollComputationResult = {
  entries: PayrollComputationEntry[];
  computationExceptions: Array<{
    employeeId: string;
    employeeCode: string;
    severity: 'HIGH' | 'MEDIUM';
    code: string;
    message: string;
  }>;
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

import { PayrollSharedService } from './payroll-shared.service';
import { hasPayrollSalaryForPeriod } from './payroll-salary-period';
import {
  PayrollActor,
  UNKNOWN_PAYROLL_ACTOR,
  assertCanFinalApprove,
  assertCanMarkPaid,
  assertPayReleaseReadiness,
  countHighPayrollExceptions,
  assertInputsUnfrozen,
  canOverrideMakerChecker,
  toPayrollActor,
} from './payroll-governance';

export abstract class PayrollRunService extends PayrollSharedService {
  /**
   * Maker-checker: the actor may not perform `step` on a run they already acted on as
   * `previousUserId`. Only a super admin may override, and only with a non-blank reason.
   * A missing `previousUserId` (runs from before it was recorded) is unknown and could be
   * the actor, so it needs the same override.
   */
  private resolveMakerChecker(
    actor: PayrollActor,
    previousUserId: string | null | undefined,
    step: string,
    overrideReason?: string
  ): { makerCheckerOverride: boolean; reason: string | null } {
    const reason = overrideReason?.trim() || null;
    if (!previousUserId) {
      if (!canOverrideMakerChecker(actor)) {
        throw new ForbiddenException(
          `No user is recorded for the earlier step of this payroll run, so a super admin must ${step.split(' and ')[1]} it, with a reason.`
        );
      }
      if (!reason) {
        throw new BadRequestException(
          'A reason is required because no user is recorded for the earlier step of this payroll run'
        );
      }
      return { makerCheckerOverride: true, reason };
    }
    if (!actor.userId || previousUserId !== actor.userId) {
      return { makerCheckerOverride: false, reason };
    }
    if (!canOverrideMakerChecker(actor)) {
      throw new ForbiddenException(
        `The same user cannot ${step} this payroll run. Another authorised user must do it.`
      );
    }
    if (!reason) {
      throw new BadRequestException(
        `A reason is required to override maker-checker and ${step} this payroll run yourself`
      );
    }
    return { makerCheckerOverride: true, reason };
  }

  async createPayrollRun(dto: CreatePayrollRunDto, actorId?: string) {
    const payPeriodStart = new Date(dto.payPeriodStart);
    const payPeriodEnd = new Date(dto.payPeriodEnd);
    const cycleType = dto.cycleType ?? PayrollCycleType.MONTHLY;

    this.validateCyclePeriod(cycleType, payPeriodStart, payPeriodEnd, dto.customCycleDays);

    // Check duplicate by cycle and period range
    const existing = await this.prisma.payrollRun.findFirst({
      where: {
        companyId: dto.companyId,
        cycleType,
        payPeriodStart,
        payPeriodEnd,
        status: { not: PayrollStatus.CANCELLED },
      },
    });

    if (existing) {
      throw new ConflictException(
        `Payroll already exists for ${cycleType} cycle (${dto.payPeriodStart} to ${dto.payPeriodEnd})`
      );
    }

    if (cycleType === PayrollCycleType.OFF_CYCLE && !dto.offCycleType) {
      throw new BadRequestException('offCycleType is required for OFF_CYCLE payroll');
    }

    return this.prisma.$transaction(async tx => {
      const created = await tx.payrollRun.create({
        data: {
          companyId: dto.companyId,
          month: dto.month,
          year: dto.year,
          cycleType,
          customCycleDays: dto.customCycleDays,
          offCycleType: dto.offCycleType,
          payPeriodStart,
          payPeriodEnd,
          payDate: new Date(dto.payDate),
          notes: dto.notes,
          status: PayrollStatus.DRAFT,
        },
      });

      await this.writePayrollAudit(tx, {
        companyId: dto.companyId,
        userId: actorId,
        action: 'PAYROLL_RUN_CREATED',
        entityId: created.id,
        newValue: {
          status: PayrollStatus.DRAFT,
          cycleType,
          month: dto.month,
          year: dto.year,
          payPeriodStart: dto.payPeriodStart,
          payPeriodEnd: dto.payPeriodEnd,
          payDate: dto.payDate,
          offCycleType: dto.offCycleType ?? null,
        },
      });

      return created;
    });
  }

  async findPayrollRuns(companyId: string, year?: number) {
    const runs = await this.prisma.payrollRun.findMany({
      where: {
        companyId,
        ...(year && { year }),
      },
      include: {
        _count: { select: { payslips: true } },
        processingJobs: {
          select: {
            id: true,
            status: true,
            attemptCount: true,
            maxAttempts: true,
            nextAttemptAt: true,
            lastAttemptAt: true,
            completedAt: true,
            errorMessage: true,
            requestedById: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });

    return runs.map(run => this.withLatestProcessingJob(run));
  }

  async findPayrollRunById(id: string) {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id },
      include: {
        payslips: {
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
                location: {
                  select: { state: true },
                },
              },
            },
          },
        },
        statutoryFilings: {
          orderBy: { createdAt: 'desc' },
        },
        processingJobs: {
          select: {
            id: true,
            status: true,
            attemptCount: true,
            maxAttempts: true,
            nextAttemptAt: true,
            lastAttemptAt: true,
            completedAt: true,
            errorMessage: true,
            requestedById: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }

    return this.withLatestProcessingJob(run);
  }

  /**
   * GET /payroll/runs/:id. Adds payslip component lines for payroll roles that
   * review or prepare a run. FINANCE_MANAGER keeps the existing payslip totals
   * and does not receive component amounts. A company-bound caller cannot read
   * another company's run.
   */
  async findPayrollRunDetail(
    id: string,
    viewer: { roleCode?: string | null; companyId?: string | null }
  ) {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id },
      include: {
        payslips: {
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
              },
            },
            items: {
              select: {
                componentName: true,
                componentType: true,
                amount: true,
                arrearsSettledKey: true,
              },
            },
          },
        },
        statutoryFilings: {
          orderBy: { createdAt: 'desc' },
        },
        processingJobs: {
          select: {
            id: true,
            status: true,
            attemptCount: true,
            maxAttempts: true,
            nextAttemptAt: true,
            lastAttemptAt: true,
            completedAt: true,
            errorMessage: true,
            requestedById: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }

    const actorCompanyId = typeof viewer.companyId === 'string' ? viewer.companyId : null;
    if (actorCompanyId && run.companyId !== actorCompanyId) {
      throw new NotFoundException('Payroll run not found');
    }

    const role = String(viewer.roleCode || '')
      .trim()
      .toUpperCase();
    const withItems = SALARY_COMPONENT_DETAIL_ROLES.has(role);
    const visibleRun = withItems
      ? run
      : {
          ...run,
          payslips: run.payslips.map(payslip => {
            const { items: _items, ...summary } = payslip;
            return summary;
          }),
        };

    return this.withLatestProcessingJob(visibleRun);
  }

  async savePayrollCorrections(
    payrollRunId: string,
    payload: {
      variablePayByEmployeeId?: Record<string, number>;
      arrearsByEmployeeId?: Record<string, number>;
      reimbursementByEmployeeId?: Record<string, number>;
      overtimeHoursByEmployeeId?: Record<string, number>;
      advanceRecoveryByEmployeeId?: Record<string, number>;
      leaveWithoutPayDaysByEmployeeId?: Record<string, number>;
      note?: string;
    },
    actorId?: string
  ) {
    const run = await this.findPayrollRunById(payrollRunId);
    if (run.status === PayrollStatus.APPROVED || run.status === PayrollStatus.PAID) {
      throw new BadRequestException('Corrections cannot be changed after payroll approval');
    }

    const corrections = this.sanitizeCorrectionsPayload(payload);
    const note = payload.note ? `Correction note: ${payload.note}` : null;

    return this.prisma.$transaction(async tx => {
      const updated = await tx.payrollRun.update({
        where: { id: payrollRunId },
        data: {
          manualCorrections: corrections as Prisma.InputJsonValue,
          notes: [run.notes, note].filter(Boolean).join('\n'),
        },
      });

      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: actorId,
        action: 'PAYROLL_CORRECTIONS_SAVED',
        entityId: run.id,
        oldValue: { manualCorrections: (run.manualCorrections as unknown) ?? null },
        newValue: {
          manualCorrections: corrections as unknown,
          reason: payload.note?.trim() || null,
        },
      });

      return updated;
    });
  }

  async getPayrollExceptions(payrollRunId: string, dto?: ProcessPayrollDto) {
    const run = await this.findPayrollRunById(payrollRunId);
    const mergedDto = this.mergeProcessPayloads(
      run.manualCorrections as Record<string, unknown> | null,
      dto
    );

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId: run.companyId,
        isActive: true,
        ...(mergedDto.employeeIds && { id: { in: mergedDto.employeeIds } }),
      },
      include: {
        salaries: {
          where: { approvalStatus: 'APPROVED' },
          orderBy: { effectiveFrom: 'asc' },
        },
        bankAccounts: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        },
        location: true,
      },
    });

    const exceptions: Array<{
      employeeId: string;
      employeeCode: string;
      severity: 'HIGH' | 'MEDIUM';
      code: string;
      message: string;
    }> = [];

    for (const employee of employees) {
      const salaryRows = employee.salaries ?? [];
      if (!hasPayrollSalaryForPeriod(salaryRows, run.payPeriodStart, run.payPeriodEnd)) {
        exceptions.push({
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          severity: 'HIGH',
          code: 'MISSING_SALARY',
          message: 'No approved salary covers this pay period',
        });
        continue;
      }
      const salary =
        salaryRows.find(row => row.isCurrent) ??
        salaryRows[salaryRows.length - 1] ?? { monthlyGross: 0 };

      if ((employee.bankAccounts?.length ?? 0) === 0) {
        exceptions.push({
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          severity: 'HIGH',
          code: 'MISSING_BANK_ACCOUNT',
          message: 'No active bank account found for disbursement',
        });
      }

      const employeeState = employee.location?.state ?? 'DEFAULT';

      const ptPreview = await this.resolveProfessionalTax(
        Number(salary.monthlyGross),
        employeeState
      );
      if (ptPreview.slabMissing) {
        exceptions.push({
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          severity: 'HIGH',
          code: 'PT_SLAB_MISSING',
          message: `Professional tax slab missing for state ${employeeState}`,
        });
      }

      const importedAdvanceRecovery = this.readMapAmount(
        mergedDto.advanceRecoveryByEmployeeId,
        employee.id
      );
      const estimatedDeductions =
        (await this.calculateLoanEMI(employee.id)) + importedAdvanceRecovery;
      const estimatedNet = Number(salary.monthlyGross) - estimatedDeductions;
      if (estimatedNet < 0) {
        exceptions.push({
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          severity: 'MEDIUM',
          code: 'NEGATIVE_ESTIMATED_NET',
          message: 'Estimated net pay is negative after deductions',
        });
      }
    }

    return exceptions;
  }

  async queuePayrollProcessing(
    payrollRunId: string,
    dto: ProcessPayrollDto,
    requestedById?: string
  ) {
    const run = await this.findPayrollRunById(payrollRunId);
    const activeJob = await this.prisma.payrollProcessingJob.findFirst({
      where: {
        payrollRunId,
        status: {
          in: [PayrollProcessingJobStatus.PENDING, PayrollProcessingJobStatus.PROCESSING],
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (run.status === PayrollStatus.PROCESSING && activeJob) {
      return this.buildQueuedPayrollProcessingResponse(payrollRunId, activeJob, true);
    }

    if (run.status !== PayrollStatus.DRAFT && run.status !== PayrollStatus.PROCESSING) {
      throw new BadRequestException(
        'Only draft payrolls can be queued for processing or resumed after a stale processing state'
      );
    }

    if (run.lockedAt) {
      throw new BadRequestException('Locked payroll cannot be reprocessed');
    }

    const mergedDto = this.mergeProcessPayloads(
      run.manualCorrections as Record<string, unknown> | null,
      dto
    );
    const maxAttempts = this.resolvePositiveIntegerEnv('PAYROLL_PROCESSING_MAX_ATTEMPTS', 3);
    const queuedAt = new Date();

    const job = await this.prisma.$transaction(async tx => {
      if (run.status === PayrollStatus.DRAFT) {
        const updated = await tx.payrollRun.updateMany({
          where: {
            id: payrollRunId,
            status: PayrollStatus.DRAFT,
            lockedAt: null,
          },
          data: {
            status: PayrollStatus.PROCESSING,
            processedAt: null,
            processedById: null,
            approvedAt: null,
            approvedById: null,
            releasedAt: null,
            exceptionSummary: Prisma.JsonNull,
          },
        });

        if (updated.count === 0) {
          throw new ConflictException(
            'Payroll processing state changed before queueing. Refresh and try again.'
          );
        }
      }

      return tx.payrollProcessingJob.create({
        data: {
          payrollRunId,
          payload: mergedDto as Prisma.InputJsonValue,
          status: PayrollProcessingJobStatus.PENDING,
          maxAttempts,
          nextAttemptAt: queuedAt,
          requestedById: requestedById?.trim() || null,
        },
      });
    });

    return this.buildQueuedPayrollProcessingResponse(payrollRunId, job, false);
  }

  @Cron(CronExpression.EVERY_10_SECONDS)
  async processPendingPayrollJobs() {
    if (!shouldRunBackgroundJob(this.logger, 'processPendingPayrollJobs')) {
      return;
    }

    const now = new Date();
    const workerId = `payroll-worker-${randomUUID()}`;
    const batchSize = this.resolvePositiveIntegerEnv('PAYROLL_PROCESSING_JOB_BATCH_SIZE', 2);
    const staleThresholdMs = this.resolvePositiveIntegerEnv(
      'PAYROLL_PROCESSING_STALE_LOCK_MS',
      15 * 60 * 1000
    );

    await this.requeueStalePayrollJobs(now, staleThresholdMs);

    const candidates = await this.prisma.payrollProcessingJob.findMany({
      where: {
        status: PayrollProcessingJobStatus.PENDING,
        nextAttemptAt: { lte: now },
      },
      select: { id: true },
      orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
      take: batchSize,
    });

    for (const candidate of candidates) {
      const claimed = await this.prisma.payrollProcessingJob.updateMany({
        where: {
          id: candidate.id,
          status: PayrollProcessingJobStatus.PENDING,
          nextAttemptAt: { lte: now },
          lockedAt: null,
        },
        data: {
          status: PayrollProcessingJobStatus.PROCESSING,
          lockedAt: now,
          lockedBy: workerId,
          lastAttemptAt: now,
          attemptCount: { increment: 1 },
        },
      });

      if (claimed.count === 0) {
        continue;
      }

      await this.processQueuedPayrollJob(candidate.id);
    }
  }

  async processPayroll(
    payrollRunId: string,
    dto: ProcessPayrollDto,
    options?: { processedById?: string; allowQueuedProcessing?: boolean }
  ) {
    const run = await this.findPayrollRunById(payrollRunId);
    assertInputsUnfrozen(run);

    if (
      run.status !== PayrollStatus.DRAFT &&
      !(options?.allowQueuedProcessing && run.status === PayrollStatus.PROCESSING)
    ) {
      throw new BadRequestException('Only draft payrolls can be processed');
    }

    if (run.lockedAt) {
      throw new BadRequestException('Locked payroll cannot be reprocessed');
    }

    if (options?.allowQueuedProcessing) {
      await this.prisma.$transaction(async tx => {
        await this.resetPayrollRunArtifactsInTransaction(tx, payrollRunId, {
          nextStatus: PayrollStatus.PROCESSING,
          appendNote: null,
          exceptionSummary: Prisma.JsonNull,
          processedById: null,
        });
      });
    }

    const mergedDto = this.mergeProcessPayloads(
      run.manualCorrections as Record<string, unknown> | null,
      dto
    );
    const preExceptions = await this.getPayrollExceptions(payrollRunId, mergedDto);
    const computation = await this.computePayroll(run, mergedDto);
    const exceptions = this.mergePayrollExceptionLists(
      preExceptions,
      computation.computationExceptions
    );

    // Process payroll in batches to avoid long-running transactions.
    // Each batch runs in its own transaction with a generous timeout.
    const batchSize = this.resolvePositiveIntegerEnv('PAYROLL_BATCH_SIZE', 50);
    const transactionTimeoutMs = this.resolvePositiveIntegerEnv('PAYROLL_TX_TIMEOUT_MS', 300000);
    const allEntries = computation.entries;
    let processedCount = 0;

    for (let batchStart = 0; batchStart < allEntries.length; batchStart += batchSize) {
      const batch = allEntries.slice(batchStart, batchStart + batchSize);

      await this.prisma.$transaction(
        async tx => {
          for (const entry of batch) {
            const payslip = await tx.payslip.create({
              data: {
                payrollRunId: run.id,
                employeeId: entry.employeeId,
                month: run.month,
                year: run.year,
                totalDays: entry.totalDays,
                presentDays: entry.presentDays,
                leaveDays: entry.leaveDays,
                lopDays: entry.lopDays,
                grossEarnings: entry.grossEarnings,
                totalDeductions: entry.totalDeductions,
                netPay: entry.netPay,
                pfEmployee: entry.pfEmployee,
                pfEmployer: entry.pfEmployer,
                esiEmployee: entry.esiEmployee,
                esiEmployer: entry.esiEmployer,
                professionalTax: entry.professionalTax,
                tds: entry.tds,
                taxBreakdown: {
                  ...(entry.taxBreakdown ?? { regime: 'INDIA', lines: [] }),
                  employmentLastWorkingDate: entry.calculatedLastWorkingDate,
                } as Prisma.InputJsonValue,
              },
            });

            if (entry.items.length > 0) {
              await tx.payslipItem.createMany({
                data: entry.items.map(item => ({
                  payslipId: payslip.id,
                  componentId: item.componentId,
                  componentType: item.componentType,
                  componentName: item.componentName,
                  amount: item.amount,
                  arrearsSettledKey: item.arrearsSettledKey ?? null,
                })),
              });
            }

            if (entry.reimbursementIds.length > 0) {
              await tx.reimbursement.updateMany({
                where: {
                  id: { in: entry.reimbursementIds },
                  status: ReimbursementStatus.APPROVED,
                  paidInPayrollId: null,
                },
                data: {
                  status: ReimbursementStatus.PAID,
                  paidAt: new Date(),
                  paidInPayrollId: run.id,
                },
              });
            }

            if (entry.overtimeRequestIds.length > 0) {
              await tx.overtimeRequest.updateMany({
                where: {
                  id: { in: entry.overtimeRequestIds },
                  payoutProcessed: false,
                },
                data: {
                  payoutProcessed: true,
                  payoutReference: run.id,
                },
              });
            }

            if (entry.advanceRecovery > 0) {
              await this.applyAdvanceRecoveryInTransaction(
                tx,
                run.id,
                payslip.id,
                entry.employeeId,
                entry.advanceRecovery
              );
            }

            if (entry.loanEMI > 0) {
              await this.applyLoanRepaymentInTransaction(
                tx,
                run.id,
                payslip.id,
                entry.employeeId,
                entry.loanEMI
              );
            }

            if (entry.flexiDeclarationIds.length > 0) {
              await tx.flexiDeclaration.updateMany({
                where: {
                  id: { in: entry.flexiDeclarationIds },
                  status: FlexiDeclarationStatus.APPROVED,
                },
                data: {
                  payrollSyncedAt: new Date(),
                },
              });
            }

            if (entry.esopRequestIds.length > 0) {
              await this.markEsopPerquisiteTaxedInTransaction(tx, run.id, entry.esopRequestIds);
            }
          }

          processedCount += batch.length;

          this.logger.log(
            `Payroll batch processed: ${processedCount}/${allEntries.length} employees for run ${payrollRunId}`
          );
        },
        {
          timeout: transactionTimeoutMs,
        }
      );
    }

    // Final update outside of batch transactions
    const processedById = options?.processedById?.trim() || null;
    await this.prisma.$transaction(async tx => {
      await tx.payrollRun.update({
        where: { id: payrollRunId },
        data: {
          status: PayrollStatus.PROCESSED,
          totalEmployees: allEntries.length,
          totalGross: computation.totals.totalGross,
          totalDeductions: computation.totals.totalDeductions,
          totalNet: computation.totals.totalNet,
          totalPF: computation.totals.totalPF,
          totalESI: computation.totals.totalESI,
          totalPT: computation.totals.totalPT,
          totalTDS: computation.totals.totalTDS,
          processedAt: new Date(),
          processedById,
          exceptionSummary: this.summarizePayrollExceptions(exceptions),
        },
      });

      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: processedById,
        action: 'PAYROLL_PROCESSED',
        entityId: run.id,
        oldValue: { status: run.status },
        newValue: {
          status: PayrollStatus.PROCESSED,
          totalEmployees: allEntries.length,
          totalGross: computation.totals.totalGross,
          totalDeductions: computation.totals.totalDeductions,
          totalNet: computation.totals.totalNet,
          exceptionCount: exceptions.length,
        },
      });
    });

    const processed = {
      payrollRunId,
      processedCount: allEntries.length,
      totalGross: computation.totals.totalGross,
      totalNet: computation.totals.totalNet,
    };

    await this.emitPayrollWebhook(WebhookEventType.PAYROLL_PROCESSED, {
      payrollRunId,
      companyId: run.companyId,
      month: run.month,
      year: run.year,
      processedCount: processed.processedCount,
      totalGross: processed.totalGross,
      totalNet: processed.totalNet,
    });
    await this.emitPayrollWebhook(WebhookEventType.PAYSLIP_GENERATED, {
      payrollRunId,
      companyId: run.companyId,
      month: run.month,
      year: run.year,
      payslipCount: processed.processedCount,
    });

    return processed;
  }

  private async processQueuedPayrollJob(jobId: string) {
    const job = await this.prisma.payrollProcessingJob.findUnique({
      where: { id: jobId },
    });

    if (!job || job.status !== PayrollProcessingJobStatus.PROCESSING) {
      return;
    }

    try {
      await this.processPayroll(job.payrollRunId, job.payload as ProcessPayrollDto, {
        processedById: job.requestedById ?? undefined,
        allowQueuedProcessing: true,
      });

      await this.prisma.payrollProcessingJob.update({
        where: { id: job.id },
        data: {
          status: PayrollProcessingJobStatus.COMPLETED,
          lockedAt: null,
          lockedBy: null,
          completedAt: new Date(),
          errorMessage: null,
        },
      });
    } catch (error) {
      await this.handleQueuedPayrollFailure(job, error);
    }
  }

  private async requeueStalePayrollJobs(now: Date, staleThresholdMs: number) {
    const staleBefore = new Date(now.getTime() - staleThresholdMs);
    const staleJobs = await this.prisma.payrollProcessingJob.findMany({
      where: {
        status: PayrollProcessingJobStatus.PROCESSING,
        lockedAt: { lt: staleBefore },
      },
      include: {
        payrollRun: {
          select: { status: true },
        },
      },
    });

    for (const job of staleJobs) {
      if (job.payrollRun.status === PayrollStatus.PROCESSED) {
        await this.prisma.payrollProcessingJob.updateMany({
          where: {
            id: job.id,
            status: PayrollProcessingJobStatus.PROCESSING,
          },
          data: {
            status: PayrollProcessingJobStatus.COMPLETED,
            lockedAt: null,
            lockedBy: null,
            completedAt: now,
            errorMessage: null,
          },
        });
        continue;
      }

      if (job.payrollRun.status !== PayrollStatus.PROCESSING) {
        await this.prisma.payrollProcessingJob.updateMany({
          where: {
            id: job.id,
            status: PayrollProcessingJobStatus.PROCESSING,
          },
          data: {
            status: PayrollProcessingJobStatus.FAILED,
            lockedAt: null,
            lockedBy: null,
            completedAt: now,
            errorMessage:
              job.errorMessage ||
              'Recovered stale payroll processing job after run left PROCESSING state',
          },
        });
        continue;
      }

      const requeued = await this.prisma.payrollProcessingJob.updateMany({
        where: {
          id: job.id,
          status: PayrollProcessingJobStatus.PROCESSING,
          lockedAt: { lt: staleBefore },
        },
        data: {
          status: PayrollProcessingJobStatus.PENDING,
          lockedAt: null,
          lockedBy: null,
          nextAttemptAt: now,
        },
      });

      if (requeued.count > 0) {
        this.logger.warn(`Re-queued stale payroll processing job ${job.id}`);
      }
    }
  }

  private async handleQueuedPayrollFailure(
    job: {
      id: string;
      payrollRunId: string;
      attemptCount: number;
      maxAttempts: number;
      nextAttemptAt: Date;
      errorMessage: string | null;
    },
    error: unknown
  ) {
    const message = error instanceof Error ? error.message : String(error);
    const isTerminalError =
      error instanceof BadRequestException ||
      error instanceof NotFoundException ||
      error instanceof ConflictException;
    const shouldRetry = !isTerminalError && job.attemptCount < job.maxAttempts;
    const nextAttemptAt = shouldRetry
      ? new Date(Date.now() + Math.pow(2, Math.max(0, job.attemptCount - 1)) * 60_000)
      : job.nextAttemptAt;

    await this.prisma.$transaction(async tx => {
      await this.resetPayrollRunArtifactsInTransaction(tx, job.payrollRunId, {
        nextStatus: shouldRetry ? PayrollStatus.PROCESSING : PayrollStatus.DRAFT,
        appendNote: shouldRetry ? null : `Processing failed: ${message}`,
        exceptionSummary: shouldRetry
          ? Prisma.JsonNull
          : (this.buildPayrollFailureSummary(
              message,
              job.attemptCount,
              job.maxAttempts
            ) as Prisma.InputJsonValue),
        processedById: null,
      });

      await tx.payrollProcessingJob.update({
        where: { id: job.id },
        data: {
          status: shouldRetry
            ? PayrollProcessingJobStatus.PENDING
            : PayrollProcessingJobStatus.FAILED,
          lockedAt: null,
          lockedBy: null,
          nextAttemptAt,
          completedAt: shouldRetry ? null : new Date(),
          errorMessage: message,
        },
      });
    });

    this.logger.error(
      `Payroll processing job ${job.id} failed: ${message}${shouldRetry ? ' (scheduled for retry)' : ''}`
    );
  }

  async simulatePayroll(payrollRunId: string, dto: ProcessPayrollDto) {
    const run = await this.findPayrollRunById(payrollRunId);

    if (run.status === PayrollStatus.CANCELLED) {
      throw new BadRequestException('Cancelled payroll runs cannot be simulated');
    }

    const mergedDto = this.mergeProcessPayloads(
      run.manualCorrections as Record<string, unknown> | null,
      dto
    );
    const preExceptions = await this.getPayrollExceptions(payrollRunId, mergedDto);
    const computation = await this.computePayroll(run, mergedDto);
    const exceptions = this.mergePayrollExceptionLists(
      preExceptions,
      computation.computationExceptions
    );

    return {
      payrollRunId,
      simulatedCount: computation.entries.length,
      totals: computation.totals,
      exceptions,
      entries: computation.entries.map(entry => ({
        employeeId: entry.employeeId,
        totalDays: entry.totalDays,
        presentDays: entry.presentDays,
        leaveDays: entry.leaveDays,
        lopDays: entry.lopDays,
        grossEarnings: entry.grossEarnings,
        totalDeductions: entry.totalDeductions,
        netPay: entry.netPay,
        pfEmployee: entry.pfEmployee,
        esiEmployee: entry.esiEmployee,
        lwfEmployee: entry.lwfEmployee,
        professionalTax: entry.professionalTax,
        tds: entry.tds,
        variablePay: entry.variablePay,
        arrearsPay: entry.arrearsPay,
        overtimePay: entry.overtimePay,
        reimbursementPayout: entry.reimbursementPayout,
        advanceRecovery: entry.advanceRecovery,
      })),
    };
  }

  async lockPayroll(id: string, actorId?: string) {
    const run = await this.findPayrollRunById(id);

    if (run.status !== PayrollStatus.PROCESSED) {
      throw new BadRequestException('Only processed payrolls can be locked');
    }
    if (run.lockedAt) {
      throw new BadRequestException('Payroll is already locked');
    }

    const lockedAt = new Date();
    return this.prisma.$transaction(async tx => {
      const updated = await tx.payrollRun.update({
        where: { id },
        data: { lockedAt },
      });

      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: actorId,
        action: 'PAYROLL_LOCKED',
        entityId: run.id,
        oldValue: { status: run.status, lockedAt: null },
        newValue: { status: run.status, lockedAt: lockedAt.toISOString() },
      });

      return updated;
    });
  }

  async requestPayrollUnlock(id: string, requestedById: string, reason: string) {
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
      throw new BadRequestException('A reason is required to unlock a payroll run');
    }

    const run = await this.findPayrollRunById(id);
    if (run.inputsFrozenAt || run.status === PayrollStatus.HR_ADMIN_APPROVED) {
      throw new BadRequestException(
        'Payroll inputs are frozen after HR verification. A super admin must unfreeze the run using the unfreeze-verification endpoint with a reason.'
      );
    }
    if (run.status !== PayrollStatus.PROCESSED || !run.lockedAt) {
      throw new BadRequestException('Only a locked, processed payroll run can be unlocked');
    }
    if (run.unlockRequestedById) {
      throw new BadRequestException('An unlock request is already waiting for a second approver');
    }

    const requestedAt = new Date();
    return this.prisma.$transaction(async tx => {
      const updated = await tx.payrollRun.update({
        where: { id },
        data: {
          unlockRequestedById: requestedById,
          unlockRequestedAt: requestedAt,
          unlockReason: trimmedReason,
        },
      });

      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: requestedById,
        action: 'PAYROLL_UNLOCK_REQUESTED',
        entityId: run.id,
        oldValue: { lockedAt: run.lockedAt?.toISOString() ?? null },
        newValue: { reason: trimmedReason, requestedAt: requestedAt.toISOString() },
      });

      return updated;
    });
  }

  async approvePayrollUnlock(id: string, approverId: string) {
    const run = await this.findPayrollRunById(id);
    if (run.inputsFrozenAt || run.status === PayrollStatus.HR_ADMIN_APPROVED) {
      throw new BadRequestException(
        'Payroll inputs are frozen after HR verification. A super admin must unfreeze the run using the unfreeze-verification endpoint with a reason.'
      );
    }
    if (run.status !== PayrollStatus.PROCESSED || !run.lockedAt) {
      throw new BadRequestException('Only a locked, processed payroll run can be unlocked');
    }
    if (!run.unlockRequestedById) {
      throw new BadRequestException('No unlock request is waiting for approval');
    }
    if (run.unlockRequestedById === approverId) {
      throw new ForbiddenException(
        'A second user must approve the unlock. You requested it yourself.'
      );
    }

    return this.prisma.$transaction(async tx => {
      const updated = await tx.payrollRun.update({
        where: { id },
        data: {
          lockedAt: null,
          unlockRequestedById: null,
          unlockRequestedAt: null,
          unlockReason: null,
        },
      });

      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: approverId,
        action: 'PAYROLL_UNLOCKED',
        entityId: run.id,
        oldValue: { status: run.status, lockedAt: run.lockedAt?.toISOString() ?? null },
        newValue: {
          status: run.status,
          lockedAt: null,
          reason: run.unlockReason,
          requestedById: run.unlockRequestedById,
          requestedAt: run.unlockRequestedAt?.toISOString() ?? null,
        },
      });

      return updated;
    });
  }

  async approvePayroll(id: string, actorInput: PayrollActor | string, overrideReason?: string) {
    const actor = toPayrollActor(actorInput);
    const run = await this.findPayrollRunById(id);
    assertCanFinalApprove(actor, run.status);

    if (run.submittedById && run.submittedById === actor.userId) {
      throw new ForbiddenException('The user who submitted the run cannot give final approval');
    }

    const check = this.resolveMakerChecker(
      actor,
      run.hrApprovedById,
      'verify and approve',
      overrideReason
    );
    const approvedAt = new Date();

    return this.prisma.$transaction(async tx => {
      const updatedRun = await tx.payrollRun.update({
        where: { id },
        data: {
          status: PayrollStatus.APPROVED,
          approvedAt,
          approvedById: actor.userId,
        },
      });

      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: actor.userId,
        action: 'PAYROLL_APPROVED',
        entityId: run.id,
        oldValue: { status: run.status, processedById: run.processedById ?? UNKNOWN_PAYROLL_ACTOR },
        newValue: {
          status: PayrollStatus.APPROVED,
          approvedAt: approvedAt.toISOString(),
          makerCheckerOverride: check.makerCheckerOverride,
          reason: check.reason,
        },
      });

      return updatedRun;
    });
  }

  async markAsPaid(id: string, actorInput?: PayrollActor | string, overrideReason?: string) {
    const actor = toPayrollActor(actorInput);
    const run = await this.findPayrollRunById(id);
    assertCanMarkPaid(actor, run.status);

    const check = this.resolveMakerChecker(actor, run.approvedById, 'approve and pay', overrideReason);
    const releaseCheck = assertPayReleaseReadiness(run, actor, overrideReason);
    const releasedAt = new Date();

    return this.prisma.$transaction(async tx => {
      const updated = await tx.payrollRun.update({
        where: { id },
        data: {
          status: PayrollStatus.PAID,
          releasedAt,
          paidById: actor.userId || null,
        },
      });

      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: actor.userId,
        action: 'PAYROLL_PAID',
        entityId: run.id,
        oldValue: { status: run.status, approvedById: run.approvedById ?? UNKNOWN_PAYROLL_ACTOR },
        newValue: {
          status: PayrollStatus.PAID,
          releasedAt: releasedAt.toISOString(),
          makerCheckerOverride: check.makerCheckerOverride || releaseCheck.makerCheckerOverride,
          reason: releaseCheck.reason ?? check.reason,
          unresolvedHighExceptions: countHighPayrollExceptions(run.exceptionSummary),
        },
      });

      return updated;
    });
  }

  private async emitPayrollWebhook(eventType: WebhookEventType, payload: Record<string, unknown>) {
    const companyId = typeof payload.companyId === 'string' ? payload.companyId : null;
    if (!companyId) {
      return;
    }

    try {
      await this.webhooksService.emitEvent(companyId, eventType, payload);
    } catch (error) {
      this.logger.warn(
        `Payroll webhook emission failed for ${eventType}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  private buildQueuedPayrollProcessingResponse(
    payrollRunId: string,
    job: {
      id: string;
      status: PayrollProcessingJobStatus;
      maxAttempts: number;
      nextAttemptAt: Date;
      createdAt?: Date;
      updatedAt?: Date;
    },
    alreadyQueued: boolean
  ) {
    return {
      payrollRunId,
      jobId: job.id,
      status: 'QUEUED' as const,
      alreadyQueued,
      queuedAt: job.createdAt ?? job.updatedAt ?? new Date(),
      nextAttemptAt: job.nextAttemptAt,
      maxAttempts: job.maxAttempts,
    };
  }

  private withLatestProcessingJob<
    T extends Record<string, unknown> & { processingJobs?: PayrollProcessingJobSnapshot[] },
  >(run: T): T & { latestProcessingJob: PayrollProcessingJobSnapshot | null } {
    const [latestProcessingJob] = run.processingJobs ?? [];
    return {
      ...run,
      latestProcessingJob: latestProcessingJob ?? null,
    };
  }

  private buildPayrollFailureSummary(message: string, attemptCount: number, maxAttempts: number) {
    return {
      generatedAt: new Date().toISOString(),
      processingFailed: true,
      errorMessage: message,
      attemptCount,
      maxAttempts,
    };
  }

  async cancelPayroll(
    id: string,
    actorId?: string,
    reason?: string,
    actorRole: string = 'FINANCE_ADMIN'
  ) {
    const run = await this.findPayrollRunById(id);

    if (run.status === PayrollStatus.PAID) {
      throw new BadRequestException('Paid payrolls cannot be cancelled');
    }

    const privilegedCancelStatuses: PayrollStatus[] = [
      PayrollStatus.SUBMITTED,
      PayrollStatus.HR_ADMIN_APPROVED,
      PayrollStatus.APPROVED,
    ];
    const financeAllowedStatuses: PayrollStatus[] = [PayrollStatus.DRAFT, PayrollStatus.PROCESSED];
    const normalizedRole = String(actorRole || '')
      .trim()
      .toUpperCase();
    if (privilegedCancelStatuses.includes(run.status)) {
      if (normalizedRole !== 'SUPER_ADMIN') {
        throw new ForbiddenException(
          'Only SUPER_ADMIN can cancel a payroll run after it has been submitted for approval'
        );
      }
    } else if (!financeAllowedStatuses.includes(run.status) && normalizedRole !== 'SUPER_ADMIN') {
      throw new ForbiddenException('You cannot cancel a payroll run in its current status');
    } else if (
      normalizedRole === 'FINANCE_ADMIN' &&
      !financeAllowedStatuses.includes(run.status)
    ) {
      throw new ForbiddenException('Finance may cancel only draft or processed payroll runs');
    }

    const trimmedReason = reason?.trim() || null;
    if (privilegedCancelStatuses.includes(run.status) && !trimmedReason) {
      throw new BadRequestException(
        'A reason is required to cancel a payroll run after submission'
      );
    }
    if (run.status === PayrollStatus.APPROVED && !trimmedReason) {
      throw new BadRequestException('A reason is required to cancel an approved payroll run');
    }
    const hasRunSideEffects =
      run.status === PayrollStatus.PROCESSED || run.status === PayrollStatus.APPROVED;

    return this.prisma.$transaction(async tx => {
      let payslipsVoided = 0;
      if (hasRunSideEffects) {
        // Same as a PAID reversal: undo loans and other ledgers, keep payslips as void history.
        await this.revertRunSideEffectsInTransaction(tx, run.id);
        const voided = await tx.payslip.updateMany({
          where: { payrollRunId: run.id },
          data: {
            reversedAt: new Date(),
            reversedById: actorId ?? null,
            reversalReason: trimmedReason,
          },
        });
        payslipsVoided = voided.count;
      }

      const updated = await tx.payrollRun.update({
        where: { id },
        data: { status: PayrollStatus.CANCELLED },
      });

      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: actorId,
        action: 'PAYROLL_CANCELLED',
        entityId: run.id,
        oldValue: { status: run.status },
        newValue: {
          status: PayrollStatus.CANCELLED,
          reason: trimmedReason,
          sideEffectsReverted: hasRunSideEffects,
          payslipsVoided,
        },
      });

      const settleExitSalary = this as unknown as {
        payLeaversAfterCancelledRun?: (client: unknown, cancelledRun: unknown) => Promise<void>;
      };
      if (settleExitSalary.payLeaversAfterCancelledRun) {
        await settleExitSalary.payLeaversAfterCancelledRun(tx, run);
      }

      if (privilegedCancelStatuses.includes(run.status)) {
        await this.writePayrollApprovalLog(tx, {
          companyId: run.companyId,
          payrollRunId: run.id,
          fromStatus: run.status,
          toStatus: PayrollStatus.CANCELLED,
          actorId,
          role: actorRole,
          action: 'CANCEL',
          remarks: trimmedReason,
        });
      }

      return updated;
    });
  }

  async reversePayroll(
    id: string,
    reversedById: string,
    reason?: string,
    actorRole: string = 'FINANCE_ADMIN'
  ) {
    const run = await this.findPayrollRunById(id);

    const normalizedRole = String(actorRole || '')
      .trim()
      .toUpperCase();
    if (normalizedRole !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Only SUPER_ADMIN can reverse an approved or paid payroll run');
    }

    if (run.status !== PayrollStatus.PAID && run.status !== PayrollStatus.APPROVED) {
      throw new BadRequestException('Only approved or paid payrolls can be reversed');
    }

    const trimmedReason = reason?.trim() || null;
    if (!trimmedReason) {
      throw new BadRequestException('A reason is required to reverse an approved or paid payroll run');
    }
    const appendNote = `Reversed by ${reversedById}${trimmedReason ? `: ${trimmedReason}` : ''}`;

    return this.prisma.$transaction(async tx => {
      await tx.payrollProcessingJob.updateMany({
        where: {
          payrollRunId: run.id,
          status: {
            in: [PayrollProcessingJobStatus.PENDING, PayrollProcessingJobStatus.PROCESSING],
          },
        },
        data: {
          status: PayrollProcessingJobStatus.FAILED,
          lockedAt: null,
          lockedBy: null,
          completedAt: new Date(),
          errorMessage: 'Payroll reversed manually before queued processing completed',
        },
      });

      if (run.status === PayrollStatus.PAID) {
        // Money has left the bank: keep the payslips as history, undo the ledgers, and close
        // the run. Re-payment goes through a new (off-cycle) run.
        await this.revertRunSideEffectsInTransaction(tx, run.id);
        await tx.payslip.updateMany({
          where: { payrollRunId: run.id },
          data: {
            reversedAt: new Date(),
            reversedById,
            reversalReason: trimmedReason,
          },
        });
        const cancelled = await tx.payrollRun.update({
          where: { id: run.id },
          data: {
            status: PayrollStatus.CANCELLED,
            notes: [run.notes, appendNote].filter(Boolean).join('\n'),
          },
        });
        await this.writePayrollAudit(tx, {
          companyId: run.companyId,
          userId: reversedById,
          action: 'PAYROLL_REVERSED',
          entityId: run.id,
          oldValue: { status: run.status, totalNet: Number(run.totalNet ?? 0) },
          newValue: {
            status: PayrollStatus.CANCELLED,
            reason: trimmedReason,
            payslipsKept: run.payslips?.length ?? 0,
          },
        });
        await this.writePayrollApprovalLog(tx, {
          companyId: run.companyId,
          payrollRunId: run.id,
          fromStatus: run.status,
          toStatus: PayrollStatus.CANCELLED,
          actorId: reversedById,
          role: actorRole,
          action: 'REVERSE',
          remarks: trimmedReason,
        });
        return cancelled;
      }

      const reset = await this.resetPayrollRunArtifactsInTransaction(tx, run.id, {
        nextStatus: PayrollStatus.DRAFT,
        appendNote,
        exceptionSummary: Prisma.JsonNull,
        processedById: null,
      });
      await this.writePayrollAudit(tx, {
        companyId: run.companyId,
        userId: reversedById,
        action: 'PAYROLL_REVERSED',
        entityId: run.id,
        oldValue: { status: run.status, totalNet: Number(run.totalNet ?? 0) },
        newValue: {
          status: PayrollStatus.DRAFT,
          reason: trimmedReason,
          payslipsDeleted: run.payslips?.length ?? 0,
        },
      });
      await this.writePayrollApprovalLog(tx, {
        companyId: run.companyId,
        payrollRunId: run.id,
        fromStatus: run.status,
        toStatus: PayrollStatus.DRAFT,
        actorId: reversedById,
        role: actorRole,
        action: 'REVERSE',
        remarks: trimmedReason,
      });
      return reset;
    });
  }

  // ============================================
  // PAYSLIPS
  // ============================================
}
