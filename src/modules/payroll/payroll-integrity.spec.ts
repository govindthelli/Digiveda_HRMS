import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PayrollStatus } from '@prisma/client';
import { PayrollService } from './payroll.service';
import { PAYSLIP_RELEASED_RUN_STATUSES } from './payroll-governance';

type LoanRow = {
  id: string;
  employeeId: string;
  emiAmount: number;
  totalRepaid: number;
  remainingAmount: number;
  status: string;
};

const STARTING_LOAN: LoanRow = {
  id: 'loan-1',
  employeeId: 'emp-1',
  emiAmount: 1000,
  totalRepaid: 2000,
  remainingAmount: 8000,
  status: 'REPAYING',
};

function buildHarness() {
  const store = {
    run: {
      id: 'run-1',
      companyId: 'company-1',
      month: 3,
      year: 2026,
      status: PayrollStatus.DRAFT as PayrollStatus,
      lockedAt: null as Date | null,
      notes: null as string | null,
      manualCorrections: null as unknown,
      processedById: null as string | null,
      approvedById: null as string | null,
      unlockRequestedById: null as string | null,
      unlockRequestedAt: null as Date | null,
      unlockReason: null as string | null,
      hrApprovedById: null as string | null,
      submittedById: null as string | null,
      inputsFrozenAt: null as Date | null,
      payPeriodStart: new Date('2026-03-01'),
      payPeriodEnd: new Date('2026-03-31'),
    },
    loans: new Map<string, LoanRow>([['loan-1', { ...STARTING_LOAN }]]),
    recoveries: [] as Array<Record<string, any>>,
    payslips: [] as Array<Record<string, any>>,
    audits: [] as Array<Record<string, any>>,
    approvalLogs: [] as Array<Record<string, any>>,
  };
  let seq = 0;

  const matchesPayslip = (payslip: Record<string, any>, where: Record<string, any>) =>
    payslip.payrollRunId === where.payrollRunId &&
    (where.id?.in ? where.id.in.includes(payslip.id) : true);

  const tx: any = {
    payslip: {
      create: jest.fn(async ({ data }: any) => {
        const payslip = { id: `payslip-${++seq}`, reversedAt: null, ...data };
        store.payslips.push(payslip);
        return payslip;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.payslips.filter(p => matchesPayslip(p, where)).map(p => ({ id: p.id }))
      ),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const rows = store.payslips.filter(p => matchesPayslip(p, where));
        rows.forEach(row => Object.assign(row, data));
        return { count: rows.length };
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const removed = store.payslips.filter(p => matchesPayslip(p, where)).map(p => p.id);
        store.payslips = store.payslips.filter(p => !removed.includes(p.id));
        // payroll_loan_recoveries.payslipId is ON DELETE CASCADE.
        store.recoveries = store.recoveries.filter(r => !removed.includes(r.payslipId));
        return { count: removed.length };
      }),
    },
    payslipItem: {
      createMany: jest.fn(async () => ({ count: 0 })),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    reimbursement: { updateMany: jest.fn(async () => ({ count: 0 })) },
    overtimeRequest: { updateMany: jest.fn(async () => ({ count: 0 })) },
    flexiDeclaration: { updateMany: jest.fn(async () => ({ count: 0 })) },
    payrollAdvanceRecovery: {
      findMany: jest.fn(async () => []),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    payrollLoanRecovery: {
      findFirst: jest.fn(
        async ({ where }: any) =>
          store.recoveries.find(
            r => r.payrollRunId === where.payrollRunId && r.loanId === where.loanId
          ) ?? null
      ),
      findMany: jest.fn(async ({ where }: any) =>
        store.recoveries.filter(r => r.payrollRunId === where.payrollRunId)
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `recovery-${++seq}`, createdAt: new Date(), ...data };
        store.recoveries.push(row);
        return row;
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = store.recoveries.length;
        store.recoveries = store.recoveries.filter(r => r.payrollRunId !== where.payrollRunId);
        return { count: before - store.recoveries.length };
      }),
    },
    loan: {
      findUnique: jest.fn(async ({ where }: any) => {
        const loan = store.loans.get(where.id);
        return loan ? { ...loan } : null;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const loan = store.loans.get(where.id)!;
        Object.assign(loan, {
          ...data,
          totalRepaid: Number(data.totalRepaid ?? loan.totalRepaid),
          remainingAmount: Number(data.remainingAmount ?? loan.remainingAmount),
        });
        return { ...loan };
      }),
    },
    $queryRaw: jest.fn(async () =>
      [...store.loans.values()]
        .filter(l => ['DISBURSED', 'REPAYING'].includes(l.status) && l.remainingAmount > 0)
        .map(l => ({ ...l }))
    ),
    payrollStatutoryFiling: { deleteMany: jest.fn(async () => ({ count: 0 })) },
    payrollProcessingJob: {
      updateMany: jest.fn(async () => ({ count: 0 })),
      update: jest.fn(async () => ({})),
    },
    payrollRun: {
      create: jest.fn(async ({ data }: any) => ({ id: 'run-new', ...data })),
      findUnique: jest.fn(async () => ({ id: store.run.id, notes: store.run.notes })),
      update: jest.fn(async ({ data }: any) => Object.assign(store.run, data)),
    },
    auditLog: {
      create: jest.fn(async ({ data }: any) => {
        store.audits.push(data);
        return data;
      }),
    },
    payrollApprovalLog: {
      create: jest.fn(async ({ data }: any) => {
        store.approvalLogs.push(data);
        return data;
      }),
    },
  };

  const prisma: any = {
    payrollRun: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async ({ data }: any) => ({ id: 'run-new', ...data })),
      findUnique: jest.fn(async () => ({
        ...store.run,
        payslips: store.payslips
          .filter(p => p.payrollRunId === store.run.id)
          .map(p => ({ ...p, employee: { employeeCode: 'E1', firstName: 'A', lastName: 'B' } })),
        statutoryFilings: [],
        processingJobs: [],
      })),
      update: tx.payrollRun.update,
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    payslip: { findMany: jest.fn(async () => []) },
    auditLog: tx.auditLog,
    $transaction: jest.fn(async (cb: any) => cb(tx)),
  };

  const service = new PayrollService(
    prisma,
    undefined as any,
    undefined as any,
    undefined as any,
    undefined as any,
    { emitEvent: jest.fn().mockResolvedValue({ success: true }) } as any,
    { calculateMonthlyTDS: jest.fn().mockResolvedValue(0) } as any
  );

  jest.spyOn(service as any, 'getPayrollExceptions').mockResolvedValue([]);
  jest.spyOn(service as any, 'computePayroll').mockImplementation(async () => ({
    entries: [
      {
        employeeId: 'emp-1',
        totalDays: 31,
        presentDays: 31,
        leaveDays: 0,
        lopDays: 0,
        grossEarnings: 50000,
        totalDeductions: 1000,
        netPay: 49000,
        pfEmployee: 0,
        pfEmployer: 0,
        esiEmployee: 0,
        esiEmployer: 0,
        lwfEmployee: 0,
        professionalTax: 0,
        tds: 0,
        loanEMI: 1000,
        advanceRecovery: 0,
        reimbursementPayout: 0,
        variablePay: 0,
        arrearsPay: 0,
        overtimePay: 0,
        items: [],
        reimbursementIds: [],
        overtimeRequestIds: [],
        flexiDeclarationIds: [],
        esopRequestIds: [],
        taxBreakdown: null,
      },
    ],
    totals: {
      totalGross: 50000,
      totalDeductions: 1000,
      totalNet: 49000,
      totalPF: 0,
      totalESI: 0,
      totalPT: 0,
      totalTDS: 0,
    },
    computationExceptions: [],
  }));

  const loan = () => store.loans.get('loan-1')!;
  const auditActions = () => store.audits.map(a => a.action);

  return { service, store, tx, prisma, loan, auditActions };
}

const financeActor = (userId: string) => ({ userId, roleCode: 'FINANCE_ADMIN' });
const hrAdmin = (userId: string) => ({ userId, roleCode: 'HR_ADMIN' });
const superAdmin = (userId: string) => ({ userId, roleCode: 'SUPER_ADMIN' });

describe('Payroll integrity fixes', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('payslip visibility', () => {
    it('releases payslips to employees only for APPROVED and PAID runs', () => {
      expect([...PAYSLIP_RELEASED_RUN_STATUSES].sort()).toEqual(
        [PayrollStatus.APPROVED, PayrollStatus.PAID].sort()
      );
    });

    it('filters my-payslips by released run status', async () => {
      const { service, prisma } = buildHarness();

      await service.findEmployeePayslips('emp-1', 2026, { releasedOnly: true });

      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            employeeId: 'emp-1',
            year: 2026,
            payrollRun: { status: { in: [PayrollStatus.APPROVED, PayrollStatus.PAID] } },
          }),
        })
      );
    });

    it('does not filter by run status for HR and finance views', async () => {
      const { service, prisma } = buildHarness();

      await service.findEmployeePayslips('emp-1', 2026);

      const where = prisma.payslip.findMany.mock.calls[0][0].where;
      expect(where.payrollRun).toBeUndefined();
    });
  });

  describe('bank file', () => {
    it.each([PayrollStatus.DRAFT, PayrollStatus.PROCESSED, PayrollStatus.PAID])(
      'refuses a %s run with a clear error',
      async status => {
        const { service, store } = buildHarness();
        store.run.status = status;
        store.payslips.push({ id: 'ps-1', payrollRunId: 'run-1', employeeId: 'emp-1', netPay: 1 });

        await expect(service.generateBankDisbursementFile('run-1')).rejects.toThrow(
          new BadRequestException(
            `Bank file can only be generated for an APPROVED payroll run (current status: ${status})`
          )
        );
      }
    );
  });

  describe('loan integrity', () => {
    it('process, reverse, reprocess leaves the same loan balance as one clean process', async () => {
      const clean = buildHarness();
      await clean.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });
      const cleanLoan = { ...clean.loan() };
      expect(cleanLoan).toMatchObject({ remainingAmount: 7000, totalRepaid: 3000 });

      const h = buildHarness();
      await h.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });
      h.store.run.status = PayrollStatus.APPROVED;
      h.store.run.lockedAt = new Date();

      await h.service.reversePayroll('run-1', 'u-checker', 'wrong LOP', 'SUPER_ADMIN');
      expect(h.loan()).toMatchObject({ remainingAmount: 8000, totalRepaid: 2000 });
      expect(h.store.recoveries).toHaveLength(0);

      await h.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });

      expect(h.loan()).toEqual(cleanLoan);
      expect(h.store.recoveries).toHaveLength(1);
    });

    it('restores a loan that the run had closed back to its previous status', async () => {
      const h = buildHarness();
      h.store.loans.set('loan-1', {
        ...STARTING_LOAN,
        remainingAmount: 1000,
        totalRepaid: 9000,
      });
      await h.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });
      expect(h.loan()).toMatchObject({ remainingAmount: 0, status: 'CLOSED' });

      h.store.run.status = PayrollStatus.APPROVED;
      await h.service.reversePayroll('run-1', 'u-checker', 'redo', 'SUPER_ADMIN');

      expect(h.loan()).toMatchObject({
        remainingAmount: 1000,
        totalRepaid: 9000,
        status: 'REPAYING',
      });
    });

    it('a failed queued attempt restores loans before the retry recovers them once', async () => {
      const h = buildHarness();
      await h.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });
      h.store.run.status = PayrollStatus.PROCESSING;

      await (h.service as any).handleQueuedPayrollFailure(
        {
          id: 'job-1',
          payrollRunId: 'run-1',
          attemptCount: 1,
          maxAttempts: 3,
          nextAttemptAt: new Date(),
          errorMessage: null,
        },
        new Error('batch 2 timed out')
      );
      expect(h.loan()).toMatchObject({ remainingAmount: 8000, totalRepaid: 2000 });

      await h.service.processPayroll('run-1', {} as any, {
        processedById: 'u-maker',
        allowQueuedProcessing: true,
      });
      expect(h.loan()).toMatchObject({ remainingAmount: 7000, totalRepaid: 3000 });
      expect(h.store.recoveries).toHaveLength(1);
    });

    it('reversing a PAID run keeps the paid payslips, marks them reversed and restores loans', async () => {
      const h = buildHarness();
      await h.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });
      h.store.run.status = PayrollStatus.PAID;

      await h.service.reversePayroll('run-1', 'u-checker', 'bank returned the batch', 'SUPER_ADMIN');

      expect(h.store.payslips).toHaveLength(1);
      expect(h.store.payslips[0]).toMatchObject({
        reversedById: 'u-checker',
        reversalReason: 'bank returned the batch',
      });
      expect(h.store.payslips[0].reversedAt).toBeInstanceOf(Date);
      expect(h.store.run.status).toBe(PayrollStatus.CANCELLED);
      expect(h.loan()).toMatchObject({ remainingAmount: 8000, totalRepaid: 2000 });
      expect(h.tx.payslip.deleteMany).not.toHaveBeenCalled();
    });

    it.each([PayrollStatus.PROCESSED, PayrollStatus.APPROVED])(
      'process, cancel a %s run, process a new run leaves the same loan balance as one clean process',
      async cancelledStatus => {
        const clean = buildHarness();
        await clean.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });
        const cleanLoan = { ...clean.loan() };

        const h = buildHarness();
        await h.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });
        h.store.run.status = cancelledStatus;
        h.store.run.lockedAt = new Date();

        const cancelRole = cancelledStatus === PayrollStatus.APPROVED ? 'SUPER_ADMIN' : 'FINANCE_ADMIN';
        await h.service.cancelPayroll('run-1', 'u-checker', 'wrong attendance cut-off', cancelRole);

        expect(h.store.run.status).toBe(PayrollStatus.CANCELLED);
        expect(h.loan()).toEqual({ ...STARTING_LOAN });
        expect(h.store.recoveries).toHaveLength(0);
        expect(h.store.payslips[0]).toMatchObject({
          reversedById: 'u-checker',
          reversalReason: 'wrong attendance cut-off',
        });

        // The cancelled run keeps its period, so the redo is a new run.
        Object.assign(h.store.run, {
          id: 'run-2',
          status: PayrollStatus.DRAFT,
          lockedAt: null,
          processedById: null,
        });
        await h.service.processPayroll('run-2', {} as any, { processedById: 'u-maker' });

        expect(h.loan()).toEqual(cleanLoan);
        expect(h.store.recoveries).toHaveLength(1);
        expect(h.store.recoveries[0].payrollRunId).toBe('run-2');
      }
    );

    it('cancelling a DRAFT run touches no loan', async () => {
      const h = buildHarness();

      await h.service.cancelPayroll('run-1', 'u-1', 'created by mistake');

      expect(h.loan()).toEqual({ ...STARTING_LOAN });
      expect(h.tx.loan.update).not.toHaveBeenCalled();
    });
  });

  describe('maker-checker', () => {
    const processedRun = (h: ReturnType<typeof buildHarness>) => {
      h.store.run.status = PayrollStatus.HR_ADMIN_APPROVED;
      h.store.run.lockedAt = new Date();
      h.store.run.processedById = 'u-maker';
      h.store.run.hrApprovedById = 'u-hr';
    };

    it('blocks the user who processed the run from approving it', async () => {
      const h = buildHarness();
      processedRun(h);

      await expect(h.service.approvePayroll('run-1', financeActor('u-maker'))).rejects.toThrow(
        ForbiddenException
      );
      expect(h.store.run.status).toBe(PayrollStatus.HR_ADMIN_APPROVED);
    });

    it('lets a different user approve', async () => {
      const h = buildHarness();
      processedRun(h);

      await h.service.approvePayroll('run-1', superAdmin('u-checker'));

      expect(h.store.run).toMatchObject({
        status: PayrollStatus.APPROVED,
        approvedById: 'u-checker',
      });
    });

    it('blocks the submitter from legacy final approval even with a super-admin override reason', async () => {
      const h = buildHarness();
      processedRun(h);
      h.store.run.submittedById = 'u-submitter';

      await expect(
        h.service.approvePayroll('run-1', superAdmin('u-submitter'), 'I verified it myself')
      ).rejects.toThrow(ForbiddenException);
      expect(h.store.run.status).toBe(PayrollStatus.HR_ADMIN_APPROVED);
    });

    it('does not let lock alone advance a PROCESSED run to approvable legacy state', async () => {
      const h = buildHarness();
      h.store.run.status = PayrollStatus.PROCESSED;
      h.store.run.processedById = 'u-maker';

      await h.service.lockPayroll('run-1', 'u-maker');
      expect(h.store.run).toMatchObject({
        status: PayrollStatus.PROCESSED,
        lockedAt: expect.any(Date),
      });

      await expect(h.service.approvePayroll('run-1', superAdmin('u-checker'))).rejects.toThrow(
        BadRequestException
      );
      await expect(
        h.service.approvePayroll('run-1', superAdmin('u-checker'), 'urgent release')
      ).rejects.toThrow(BadRequestException);
      expect(h.store.run.status).toBe(PayrollStatus.PROCESSED);
    });

    it('blocks the approver from marking the run paid', async () => {
      const h = buildHarness();
      h.store.run.status = PayrollStatus.APPROVED;
      h.store.run.approvedById = 'u-checker';

      await expect(h.service.markAsPaid('run-1', financeActor('u-checker'))).rejects.toThrow(
        ForbiddenException
      );
      await expect(h.service.markAsPaid('run-1', hrAdmin('u-payer'))).rejects.toThrow(
        ForbiddenException
      );
      h.store.run.bankFileGeneratedAt = new Date();
      h.store.run.totalNet = 1000;
      h.store.run.exceptionSummary = { bySeverity: { HIGH: 0, MEDIUM: 0 } };

      await h.service.markAsPaid('run-1', financeActor('u-payer'));
      expect(h.store.run).toMatchObject({ status: PayrollStatus.PAID, paidById: 'u-payer' });
    });

    it('requires a reason before a super admin may override', async () => {
      const h = buildHarness();
      processedRun(h);
      h.store.run.hrApprovedById = 'u-maker';

      await expect(h.service.approvePayroll('run-1', superAdmin('u-maker'))).rejects.toThrow(
        BadRequestException
      );
      await expect(
        h.service.approvePayroll('run-1', superAdmin('u-maker'), '   ')
      ).rejects.toThrow(BadRequestException);
    });

    it('audit-logs a super admin override with its reason', async () => {
      const h = buildHarness();
      processedRun(h);
      h.store.run.hrApprovedById = 'u-maker';

      await h.service.approvePayroll('run-1', superAdmin('u-maker'), 'Only finance user on leave');

      const entry = h.store.audits.find(a => a.action === 'PAYROLL_APPROVED');
      expect(entry).toMatchObject({
        userId: 'u-maker',
        entityId: 'run-1',
        newValue: expect.objectContaining({
          makerCheckerOverride: true,
          reason: 'Only finance user on leave',
        }),
      });
    });

    it('does not let a finance admin override even with a reason', async () => {
      const h = buildHarness();
      processedRun(h);
      h.store.run.hrApprovedById = 'u-maker';

      await expect(
        h.service.approvePayroll('run-1', financeActor('u-maker'), 'please')
      ).rejects.toThrow(ForbiddenException);
    });

    describe('old runs with no recorded processor or approver', () => {
      const legacyProcessedRun = (h: ReturnType<typeof buildHarness>) => {
        h.store.run.status = PayrollStatus.HR_ADMIN_APPROVED;
        h.store.run.lockedAt = new Date();
        h.store.run.processedById = null;
        h.store.run.hrApprovedById = null;
      };

      it('refuses approval by anyone but a super admin', async () => {
        const h = buildHarness();
        legacyProcessedRun(h);

        await expect(
          h.service.approvePayroll('run-1', financeActor('u-checker'), 'looks fine')
        ).rejects.toThrow(ForbiddenException);
        expect(h.store.run.status).toBe(PayrollStatus.HR_ADMIN_APPROVED);
      });

      it('needs a reason from the super admin to approve', async () => {
        const h = buildHarness();
        legacyProcessedRun(h);

        await expect(h.service.approvePayroll('run-1', superAdmin('u-root'))).rejects.toThrow(
          BadRequestException
        );
        expect(h.store.run.status).toBe(PayrollStatus.HR_ADMIN_APPROVED);
      });

      it('lets a super admin approve with a reason and logs the unknown processor', async () => {
        const h = buildHarness();
        legacyProcessedRun(h);

        await h.service.approvePayroll('run-1', superAdmin('u-root'), 'Run predates maker-checker');

        expect(h.store.run.status).toBe(PayrollStatus.APPROVED);
        expect(h.store.audits.find(a => a.action === 'PAYROLL_APPROVED')).toMatchObject({
          userId: 'u-root',
          oldValue: expect.objectContaining({ processedById: 'UNKNOWN' }),
          newValue: expect.objectContaining({
            makerCheckerOverride: true,
            reason: 'Run predates maker-checker',
          }),
        });
      });

      it('refuses payment by anyone but a super admin with a reason', async () => {
        const h = buildHarness();
        h.store.run.status = PayrollStatus.APPROVED;
        h.store.run.approvedById = null;

        await expect(
          h.service.markAsPaid('run-1', financeActor('u-payer'), 'bank confirmed')
        ).rejects.toThrow(ForbiddenException);
        await expect(h.service.markAsPaid('run-1', superAdmin('u-root'))).rejects.toThrow(
          BadRequestException
        );
        expect(h.store.run.status).toBe(PayrollStatus.APPROVED);

        h.store.run.bankFileGeneratedAt = new Date();
        h.store.run.totalNet = 1000;
        h.store.run.exceptionSummary = { bySeverity: { HIGH: 1, MEDIUM: 0 } };

        await h.service.markAsPaid('run-1', superAdmin('u-root'), 'Approved before tracking');

        expect(h.store.run).toMatchObject({ status: PayrollStatus.PAID, paidById: 'u-root' });
        expect(h.store.audits.find(a => a.action === 'PAYROLL_PAID')).toMatchObject({
          oldValue: expect.objectContaining({ approvedById: 'UNKNOWN' }),
          newValue: expect.objectContaining({
            makerCheckerOverride: true,
            reason: 'Approved before tracking',
          }),
        });
      });
    });
  });

  describe('unlock', () => {
    const lockedRun = (h: ReturnType<typeof buildHarness>) => {
      h.store.run.status = PayrollStatus.PROCESSED;
      h.store.run.lockedAt = new Date();
    };

    it('needs a reason to request an unlock', async () => {
      const h = buildHarness();
      lockedRun(h);
      await expect(h.service.requestPayrollUnlock('run-1', 'u-1', ' ')).rejects.toThrow(
        BadRequestException
      );
    });

    it('needs a second user to approve the unlock', async () => {
      const h = buildHarness();
      lockedRun(h);
      await h.service.requestPayrollUnlock('run-1', 'u-1', 'Missed two joiners');

      await expect(h.service.approvePayrollUnlock('run-1', 'u-1')).rejects.toThrow(
        ForbiddenException
      );
      expect(h.store.run.lockedAt).not.toBeNull();

      await h.service.approvePayrollUnlock('run-1', 'u-2');
      expect(h.store.run.lockedAt).toBeNull();
      expect(h.store.run.unlockRequestedById).toBeNull();

      const unlocked = h.store.audits.find(a => a.action === 'PAYROLL_UNLOCKED');
      expect(unlocked).toMatchObject({
        userId: 'u-2',
        newValue: expect.objectContaining({
          reason: 'Missed two joiners',
          requestedById: 'u-1',
        }),
      });
    });

    it('refuses unlock for runs that are not locked and processed', async () => {
      const h = buildHarness();
      h.store.run.status = PayrollStatus.APPROVED;
      h.store.run.lockedAt = new Date();
      await expect(h.service.requestPayrollUnlock('run-1', 'u-1', 'reason')).rejects.toThrow(
        BadRequestException
      );
    });

    it('refuses to approve when nobody requested an unlock', async () => {
      const h = buildHarness();
      lockedRun(h);
      await expect(h.service.approvePayrollUnlock('run-1', 'u-2')).rejects.toThrow(
        BadRequestException
      );
    });

    it('blocks legacy unlock-request when HR admin verification froze inputs', async () => {
      const h = buildHarness();
      h.store.run.status = PayrollStatus.HR_ADMIN_APPROVED;
      h.store.run.lockedAt = new Date();
      h.store.run.inputsFrozenAt = new Date();
      await expect(h.service.requestPayrollUnlock('run-1', 'u-finance', 'reopen')).rejects.toThrow(
        BadRequestException
      );
    });
  });

  describe('approval log on destructive run actions', () => {
    it('records reverse and approved cancel in payroll_approval_logs with a reason', async () => {
      const h = buildHarness();
      h.store.run.status = PayrollStatus.APPROVED;
      await h.service.reversePayroll('run-1', 'u-checker', 'Posted with wrong TDS', 'SUPER_ADMIN');
      expect(h.store.approvalLogs).toEqual([
        expect.objectContaining({
          action: 'REVERSE',
          fromStatus: PayrollStatus.APPROVED,
          toStatus: PayrollStatus.DRAFT,
          remarks: 'Posted with wrong TDS',
        }),
      ]);

      h.store.approvalLogs.length = 0;
      h.store.run.status = PayrollStatus.APPROVED;
      await h.service.cancelPayroll('run-1', 'u-checker', 'Duplicate run', 'SUPER_ADMIN');
      expect(h.store.approvalLogs).toEqual([
        expect.objectContaining({
          action: 'CANCEL',
          fromStatus: PayrollStatus.APPROVED,
          toStatus: PayrollStatus.CANCELLED,
          remarks: 'Duplicate run',
        }),
      ]);
    });

    it('forbids FINANCE_ADMIN from reversing or cancelling post-submit runs', async () => {
      const h = buildHarness();
      h.store.run.status = PayrollStatus.APPROVED;
      await expect(
        h.service.reversePayroll('run-1', 'u-finance', 'retry', 'FINANCE_ADMIN')
      ).rejects.toThrow(ForbiddenException);
      h.store.run.status = PayrollStatus.SUBMITTED;
      await expect(
        h.service.cancelPayroll('run-1', 'u-finance', 'oops', 'FINANCE_ADMIN')
      ).rejects.toThrow(ForbiddenException);
    });

    it('requires a reason to cancel or reverse an approved or paid run', async () => {
      const h = buildHarness();
      h.store.run.status = PayrollStatus.APPROVED;
      await expect(h.service.cancelPayroll('run-1', 'u-1', undefined, 'SUPER_ADMIN')).rejects.toThrow(
        BadRequestException
      );
      await expect(h.service.reversePayroll('run-1', 'u-1', undefined, 'SUPER_ADMIN')).rejects.toThrow(
        BadRequestException
      );
    });
  });

  describe('audit log', () => {
    it('records who did each lifecycle step, with before and after values', async () => {
      const h = buildHarness();

      await h.service.createPayrollRun(
        {
          companyId: 'company-1',
          month: 3,
          year: 2026,
          payPeriodStart: '2026-03-01',
          payPeriodEnd: '2026-03-31',
          payDate: '2026-03-31',
        } as any,
        'u-maker'
      );
      await h.service.savePayrollCorrections(
        'run-1',
        { arrearsByEmployeeId: { 'emp-1': 500 }, note: 'March arrears' },
        'u-maker'
      );
      await h.service.processPayroll('run-1', {} as any, { processedById: 'u-maker' });
      await h.service.lockPayroll('run-1', 'u-maker');
      h.store.run.status = PayrollStatus.HR_ADMIN_APPROVED;
      h.store.run.hrApprovedById = 'u-hr';
      await h.service.approvePayroll('run-1', superAdmin('u-checker'));
      h.store.run.bankFileGeneratedAt = new Date();
      h.store.run.totalNet = 1000;
      h.store.run.exceptionSummary = { bySeverity: { HIGH: 0, MEDIUM: 0 } };
      await h.service.markAsPaid('run-1', financeActor('u-payer'));
      await h.service.reversePayroll('run-1', 'u-checker', 'bank returned', 'SUPER_ADMIN');

      expect(h.auditActions()).toEqual([
        'PAYROLL_RUN_CREATED',
        'PAYROLL_CORRECTIONS_SAVED',
        'PAYROLL_PROCESSED',
        'PAYROLL_LOCKED',
        'PAYROLL_APPROVED',
        'PAYROLL_PAID',
        'PAYROLL_REVERSED',
      ]);
      for (const entry of h.store.audits) {
        expect(entry).toMatchObject({ module: 'PAYROLL', entityType: 'PAYROLL_RUN' });
        expect(entry.userId).toEqual(expect.any(String));
      }

      const corrections = h.store.audits.find(a => a.action === 'PAYROLL_CORRECTIONS_SAVED');
      expect(corrections.oldValue).toEqual({ manualCorrections: null });
      expect(corrections.newValue).toMatchObject({
        manualCorrections: { arrearsByEmployeeId: { 'emp-1': 500 } },
        reason: 'March arrears',
      });

      const paid = h.store.audits.find(a => a.action === 'PAYROLL_PAID');
      expect(paid).toMatchObject({
        userId: 'u-payer',
        oldValue: { status: PayrollStatus.APPROVED },
        newValue: expect.objectContaining({ status: PayrollStatus.PAID }),
      });

      const reversed = h.store.audits.find(a => a.action === 'PAYROLL_REVERSED');
      expect(reversed).toMatchObject({
        userId: 'u-checker',
        oldValue: { status: PayrollStatus.PAID },
        newValue: expect.objectContaining({
          status: PayrollStatus.CANCELLED,
          reason: 'bank returned',
        }),
      });
    });

    it('records cancel with its reason', async () => {
      const h = buildHarness();
      await h.service.cancelPayroll('run-1', 'u-1', 'duplicate run');

      expect(h.store.audits).toEqual([
        expect.objectContaining({
          action: 'PAYROLL_CANCELLED',
          userId: 'u-1',
          oldValue: { status: PayrollStatus.DRAFT },
          newValue: expect.objectContaining({
            status: PayrollStatus.CANCELLED,
            reason: 'duplicate run',
          }),
        }),
      ]);
    });
  });
});
