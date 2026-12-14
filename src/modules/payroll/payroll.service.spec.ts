import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EsopExerciseStatus, FnFStatus, PayrollStatus } from '@prisma/client';
import { PayrollService } from './payroll.service';

describe('PayrollService', () => {
  let service: PayrollService;
  let prisma: any;
  let tx: any;
  let webhooksService: any;
  let statutoryRatesService: any;

  beforeEach(() => {
    tx = {
      payslip: { create: jest.fn(), deleteMany: jest.fn(), findMany: jest.fn() },
      payslipItem: { createMany: jest.fn(), deleteMany: jest.fn() },
      payrollRun: {
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      company: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Kolkata', fiscalYearStart: 4 }),
      },
      auditLog: { create: jest.fn() },
      payrollStatutoryFiling: { deleteMany: jest.fn() },
      reimbursement: { updateMany: jest.fn() },
      overtimeRequest: { updateMany: jest.fn() },
      expenseAdvance: { findMany: jest.fn(), update: jest.fn() },
      payrollProcessingJob: { create: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
      payrollAdvanceRecovery: { findMany: jest.fn(), deleteMany: jest.fn(), create: jest.fn() },
      employee: { findUnique: jest.fn() },
      flexiDeclaration: { updateMany: jest.fn() },
      esopExerciseRequest: { findUnique: jest.fn(), update: jest.fn() },
      fullAndFinal: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
      loan: { update: jest.fn() },
      leaveBalance: { findUnique: jest.fn(), update: jest.fn() },
      leaveRequest: { update: jest.fn() },
      $queryRaw: jest.fn(),
    };

    prisma = {
      payrollRun: {
        findFirst: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
      payrollProcessingJob: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      payrollAdvanceRecovery: {
        findMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      employee: {
        findMany: jest.fn(),
      },
      payslip: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      payslipItem: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      salaryComponent: {
        upsert: jest.fn(),
      },
      benefitEnrollment: {
        findMany: jest.fn(),
      },
      insurancePolicy: {
        findMany: jest.fn(),
      },
      insuranceDependent: {
        findMany: jest.fn(),
      },
      insuranceECard: {
        findMany: jest.fn(),
      },
      flexiDeclaration: {
        findMany: jest.fn(),
      },
      flexiComponent: {
        findMany: jest.fn(),
      },
      retirementBenefitProfile: {
        findMany: jest.fn(),
      },
      esopExerciseRequest: {
        findMany: jest.fn(),
      },
      payrollLopInput: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      onDutyRequest: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      attendance: {
        count: jest.fn().mockImplementation((args: { where?: { status?: string } }) => {
          if (args?.where?.status === 'ABSENT') {
            return Promise.resolve(0);
          }
          return Promise.resolve(20);
        }),
        findMany: jest.fn().mockResolvedValue(
          Array.from({ length: 20 }, (_, index) => ({
            status: 'PRESENT',
            date: new Date(2026, 0, index + 1),
          }))
        ),
        findFirst: jest.fn().mockResolvedValue({ id: 'att-default' }),
      },
      employeeShift: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      holiday: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      taxDeclaration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      company: {
        findUnique: jest.fn().mockResolvedValue({ settings: {} }),
      },
      leaveRequest: {
        findMany: jest.fn(),
      },
      overtimeRequest: {
        findMany: jest.fn(),
      },
      reimbursement: {
        findMany: jest.fn(),
      },
      expenseAdvance: {
        findMany: jest.fn(),
      },
      employeeBankAccount: {
        findMany: jest.fn(),
      },
      professionalTax: {
        findFirst: jest.fn(),
      },
      loan: {
        findMany: jest.fn(),
      },
      payslip: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
      fullAndFinal: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(async (cb: any) => {
        if (typeof cb === 'function') {
          return cb(tx);
        }
        return Promise.all(cb);
      }),
    };

    webhooksService = {
      emitEvent: jest.fn().mockResolvedValue({ success: true, data: { triggered: 0 } }),
    };

    statutoryRatesService = {
      getPfRates: jest.fn().mockResolvedValue({
        wageCeiling: 15000,
        employeeRate: 0.12,
        employerRate: 0.12,
      }),
      getEsiRates: jest.fn().mockResolvedValue({
        wageCeiling: 21000,
        employeeRate: 0.0075,
        employerRate: 0.0325,
      }),
      calculateMonthlyTDS: jest.fn().mockResolvedValue(0),
    };

    service = new PayrollService(
      prisma,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
      webhooksService,
      statutoryRatesService
    );

    prisma.leaveRequest.findMany.mockResolvedValue([]);
    prisma.overtimeRequest.findMany.mockResolvedValue([]);
    prisma.reimbursement.findMany.mockResolvedValue([]);
    prisma.expenseAdvance.findMany.mockResolvedValue([]);
    prisma.loan.findMany.mockResolvedValue([]);
    prisma.benefitEnrollment.findMany.mockResolvedValue([]);
    prisma.insurancePolicy.findMany.mockResolvedValue([]);
    prisma.insuranceDependent.findMany.mockResolvedValue([]);
    prisma.insuranceECard.findMany.mockResolvedValue([]);
    prisma.flexiDeclaration.findMany.mockResolvedValue([]);
    prisma.flexiComponent.findMany.mockResolvedValue([]);
    prisma.retirementBenefitProfile.findMany.mockResolvedValue([]);
    prisma.esopExerciseRequest.findMany.mockResolvedValue([]);
    prisma.salaryComponent.upsert.mockImplementation(async ({ where, create }: any) => ({
      id: `system-${where.code_companyId.code.toLowerCase()}`,
      code: where.code_companyId.code,
      name: create.name,
      componentType: create.componentType,
    }));
    tx.expenseAdvance.findMany.mockResolvedValue([]);
    tx.payrollAdvanceRecovery.findMany.mockResolvedValue([]);
    tx.payrollAdvanceRecovery.deleteMany.mockResolvedValue({ count: 0 });
    tx.payrollProcessingJob.updateMany.mockResolvedValue({ count: 0 });
    tx.payslip.findMany.mockResolvedValue([]);
    tx.flexiDeclaration.updateMany.mockResolvedValue({ count: 0 });
    tx.esopExerciseRequest.findUnique.mockResolvedValue({ metadata: null });
    tx.esopExerciseRequest.update.mockResolvedValue({ id: 'esop-request-1' });
    tx.payrollRun.findUnique.mockResolvedValue({ id: 'run-1', notes: null });
    tx.payrollRun.updateMany.mockResolvedValue({ count: 1 });
    tx.$queryRaw.mockResolvedValue([]);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create payroll run when no duplicate exists', async () => {
    prisma.payrollRun.findFirst.mockResolvedValue(null);
    tx.payrollRun.create.mockResolvedValue({ id: 'run-1' });

    const dto = {
      companyId: 'company-1',
      month: 1,
      year: 2026,
      payPeriodStart: '2026-01-01',
      payPeriodEnd: '2026-01-30',
      payDate: '2026-01-31',
      notes: 'January payroll',
    } as any;

    const result = await service.createPayrollRun(dto);

    expect(result.id).toBe('run-1');
    expect(tx.payrollRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          status: PayrollStatus.DRAFT,
        }),
      })
    );
  });

  it('should throw conflict when payroll run already exists', async () => {
    prisma.payrollRun.findFirst.mockResolvedValue({ id: 'existing-run' });

    await expect(
      service.createPayrollRun({
        companyId: 'company-1',
        month: 1,
        year: 2026,
        payPeriodStart: '2026-01-01',
        payPeriodEnd: '2026-01-30',
        payDate: '2026-01-31',
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('should return payroll runs with optional year filter', async () => {
    prisma.payrollRun.findMany.mockResolvedValue([{ id: 'run-1' }]);

    const result = await service.findPayrollRuns('company-1', 2026);

    expect(result).toEqual([{ id: 'run-1', latestProcessingJob: null }]);
    expect(prisma.payrollRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1', year: 2026 }),
      })
    );
  });

  it('should queue draft payroll processing as a durable background job', async () => {
    const queuedAt = new Date('2026-01-31T09:00:00.000Z');
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      companyId: 'company-1',
      month: 1,
      year: 2026,
      status: PayrollStatus.DRAFT,
      lockedAt: null,
      notes: null,
      manualCorrections: null,
      payPeriodStart: new Date('2026-01-01'),
      payPeriodEnd: new Date('2026-01-31'),
      payslips: [],
      statutoryFilings: [],
      processingJobs: [],
    });
    prisma.payrollProcessingJob.findFirst.mockResolvedValue(null);
    tx.payrollProcessingJob.create.mockResolvedValue({
      id: 'job-1',
      status: 'PENDING',
      maxAttempts: 3,
      nextAttemptAt: queuedAt,
      createdAt: queuedAt,
      updatedAt: queuedAt,
    });

    const result = await service.queuePayrollProcessing(
      'run-1',
      { includeAttendance: false } as any,
      'user-1'
    );

    expect(tx.payrollRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'run-1', status: PayrollStatus.DRAFT }),
        data: expect.objectContaining({ status: PayrollStatus.PROCESSING }),
      })
    );
    expect(tx.payrollProcessingJob.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payrollRunId: 'run-1',
          requestedById: 'user-1',
        }),
      })
    );
    expect(result).toMatchObject({
      payrollRunId: 'run-1',
      jobId: 'job-1',
      status: 'QUEUED',
      alreadyQueued: false,
    });
  });

  it('should return the active payroll processing job when already queued', async () => {
    const queuedAt = new Date('2026-01-31T09:00:00.000Z');
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      companyId: 'company-1',
      month: 1,
      year: 2026,
      status: PayrollStatus.PROCESSING,
      lockedAt: null,
      notes: null,
      manualCorrections: null,
      payPeriodStart: new Date('2026-01-01'),
      payPeriodEnd: new Date('2026-01-31'),
      payslips: [],
      statutoryFilings: [],
      processingJobs: [],
    });
    prisma.payrollProcessingJob.findFirst.mockResolvedValue({
      id: 'job-1',
      status: 'PROCESSING',
      maxAttempts: 3,
      nextAttemptAt: queuedAt,
      createdAt: queuedAt,
      updatedAt: queuedAt,
    });

    const result = await service.queuePayrollProcessing(
      'run-1',
      { includeAttendance: false } as any,
      'user-1'
    );

    expect(tx.payrollRun.updateMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      payrollRunId: 'run-1',
      jobId: 'job-1',
      status: 'QUEUED',
      alreadyQueued: true,
    });
  });

  it('should throw when payroll run is not found', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue(null);

    await expect(service.findPayrollRunById('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should process draft payroll and create payslips', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      companyId: 'company-1',
      month: 1,
      year: 2026,
      status: PayrollStatus.DRAFT,
      payPeriodStart: new Date('2026-01-01'),
      payPeriodEnd: new Date('2026-01-30'),
      payslips: [],
    });
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        employeeCode: 'EMP001',
        salaries: [
          {
            monthlyGross: 50000,
            components: [
              {
                componentId: 'component-1',
                monthlyAmount: 20000,
                component: {
                  code: 'BASIC',
                  name: 'Basic',
                  componentType: 'EARNING',
                },
              },
            ],
          },
        ],
        bankAccounts: [{ id: 'bank-1', isPrimary: true }],
        location: { state: 'Karnataka' },
      },
      {
        id: 'emp-2',
        employeeCode: 'EMP002',
        salaries: [],
        bankAccounts: [],
        location: { state: 'Karnataka' },
      },
    ]);
    prisma.professionalTax.findFirst.mockResolvedValue({ monthlyTax: 250 });
    tx.payslip.create.mockResolvedValue({ id: 'payslip-1' });
    tx.payslipItem.createMany.mockResolvedValue({ count: 1 });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-1' });

    const result = await service.processPayroll('run-1', {
      includeAttendance: false,
      includeLoanEMI: false,
    } as any);

    expect(result).toMatchObject({
      payrollRunId: 'run-1',
      processedCount: 1,
    });
    expect(tx.payslip.create).toHaveBeenCalled();
    expect(tx.payslipItem.createMany).toHaveBeenCalled();
    expect(tx.payrollRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run-1' },
        data: expect.objectContaining({
          status: PayrollStatus.PROCESSED,
          totalEmployees: 1,
        }),
      })
    );
  });

  it('should consume benefits data while processing payroll', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-benefits',
      companyId: 'company-1',
      month: 1,
      year: 2026,
      status: PayrollStatus.DRAFT,
      lockedAt: null,
      manualCorrections: null,
      payPeriodStart: new Date('2026-01-01'),
      payPeriodEnd: new Date('2026-01-31'),
      payslips: [],
    });
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-benefits',
        employeeCode: 'EMPB01',
        salaries: [
          {
            monthlyGross: 60000,
            components: [
              {
                componentId: 'basic-component',
                monthlyAmount: 24000,
                component: {
                  code: 'BASIC',
                  name: 'Basic',
                  componentType: 'EARNING',
                },
              },
            ],
          },
        ],
        location: { state: 'Karnataka' },
      },
    ]);
    prisma.professionalTax.findFirst.mockResolvedValue({ monthlyTax: 200 });
    prisma.insurancePolicy.findMany.mockResolvedValue([
      {
        id: 'policy-1',
        name: 'Family Health',
        code: 'GMC-01',
        premiumAmount: 1500,
        policyStartDate: new Date('2026-01-01'),
        policyEndDate: new Date('2026-12-31'),
        policyDetails: null,
      },
    ]);
    prisma.insuranceDependent.findMany.mockResolvedValue([
      { employeeId: 'emp-benefits', policyId: 'policy-1' },
    ]);
    prisma.flexiDeclaration.findMany.mockResolvedValue([
      {
        id: 'flexi-1',
        employeeId: 'emp-benefits',
        selectedComponents: { MEAL: 12000 },
        window: {
          startDate: new Date('2026-01-01'),
          endDate: new Date('2026-12-31'),
        },
        proofs: [],
      },
    ]);
    prisma.flexiComponent.findMany.mockResolvedValue([
      {
        code: 'MEAL',
        annualLimit: 12000,
        monthlyLimit: 1000,
        taxExemptLimit: 12000,
        isProofRequired: false,
        isActive: true,
      },
    ]);
    prisma.esopExerciseRequest.findMany.mockResolvedValue([
      {
        id: 'esop-request-1',
        employeeId: 'emp-benefits',
        optionsToExercise: 10,
        exercisePrice: 40,
        status: EsopExerciseStatus.EXECUTED,
        metadata: { fairMarketValue: 100 },
        grant: {
          grantCode: 'ESOP-2026',
          strikePrice: 40,
          taxRate: 30,
          metadata: null,
        },
      },
    ]);
    prisma.retirementBenefitProfile.findMany.mockResolvedValue([
      {
        id: 'retirement-1',
        employeeId: 'emp-benefits',
        vpfEnabled: true,
        vpfPercentage: 5,
        npsEnabled: true,
        npsContributionEmployee: 2000,
        npsContributionEmployer: 500,
        superannuationEnabled: true,
        superannuationContribution: 750,
        contributions: [],
      },
    ]);
    tx.payslip.create.mockResolvedValue({ id: 'payslip-benefits' });
    tx.payslipItem.createMany.mockResolvedValue({ count: 7 });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-benefits' });

    const result = await service.processPayroll('run-benefits', {
      includeAttendance: false,
      includeLoanEMI: false,
    } as any);

    expect(result.processedCount).toBe(1);
    // January is not annualized as this month × 12. With an April financial year,
    // February and March remain, so taxable income is year-to-date pay (none) +
    // this month + two full salary months, after the standard deduction and
    // benefit reductions. The previous expectation was 658000 (708000 − 50000).
    expect(statutoryRatesService.calculateMonthlyTDS).toHaveBeenCalledWith(
      118000,
      'company-1',
      new Date('2026-01-01')
    );
    expect(tx.payslip.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          grossEarnings: 60000,
          totalDeductions: 6880,
          netPay: 53120,
        }),
      })
    );
    expect(tx.payslipItem.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            componentName: 'Insurance Premium - Family Health',
            amount: 1500,
          }),
          expect.objectContaining({
            componentName: 'Flexi Tax Exemption',
            amount: 1000,
          }),
          expect.objectContaining({
            componentName: 'ESOP Perquisite Tax - ESOP-2026',
            amount: 180,
          }),
          expect.objectContaining({
            componentName: 'VPF Contribution',
            amount: 1200,
          }),
          expect.objectContaining({
            componentName: 'NPS Contribution',
            amount: 2000,
          }),
          expect.objectContaining({
            componentName: 'Employer NPS Contribution',
            amount: 500,
          }),
          expect.objectContaining({
            componentName: 'Employer Superannuation Contribution',
            amount: 750,
          }),
        ]),
      })
    );
    expect(tx.flexiDeclaration.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['flexi-1'] },
        }),
        data: expect.objectContaining({
          payrollSyncedAt: expect.any(Date),
        }),
      })
    );
    // The exercised ESOP request is marked perquisite-taxed for THIS run so a later/overlapping
    // run cannot re-deduct the same tax (idempotency).
    expect(tx.esopExerciseRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'esop-request-1' },
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            payrollPerquisiteTaxRuns: ['run-benefits'],
          }),
        }),
      })
    );
    expect(prisma.salaryComponent.upsert).toHaveBeenCalled();
  });

  it('should not re-deduct ESOP perquisite tax once a run has already taxed it', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-benefits',
      companyId: 'company-1',
      month: 1,
      year: 2026,
      status: PayrollStatus.DRAFT,
      payPeriodStart: new Date('2026-01-01'),
      payPeriodEnd: new Date('2026-01-30'),
      payDate: new Date('2026-01-31'),
      payslips: [],
    });
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-benefits',
        firstName: 'Bea',
        lastName: 'Nefit',
        employeeCode: 'EMPB01',
        salaries: [
          {
            monthlyGross: 60000,
            components: [
              {
                componentId: 'basic-component',
                monthlyAmount: 24000,
                component: { code: 'BASIC', name: 'Basic', componentType: 'EARNING' },
              },
            ],
          },
        ],
        location: { state: 'Karnataka' },
      },
    ]);
    prisma.professionalTax.findFirst.mockResolvedValue({ monthlyTax: 200 });
    // The request has already been taxed in run-benefits — it must be skipped entirely.
    prisma.esopExerciseRequest.findMany.mockResolvedValue([
      {
        id: 'esop-request-1',
        employeeId: 'emp-benefits',
        optionsToExercise: 10,
        exercisePrice: 40,
        status: EsopExerciseStatus.EXECUTED,
        metadata: { fairMarketValue: 100, payrollPerquisiteTaxRuns: ['run-benefits'] },
        grant: { grantCode: 'ESOP-2026', strikePrice: 40, taxRate: 30, metadata: null },
      },
    ]);
    tx.payslip.create.mockResolvedValue({ id: 'payslip-benefits' });
    tx.payslipItem.createMany.mockResolvedValue({ count: 1 });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-benefits' });

    await service.processPayroll('run-benefits', {
      includeAttendance: false,
      includeLoanEMI: false,
    } as any);

    const esopItems = tx.payslipItem.createMany.mock.calls
      .flatMap((call: any) => call[0].data)
      .filter((item: any) => String(item.componentName).startsWith('ESOP Perquisite Tax'));
    expect(esopItems).toHaveLength(0);
    expect(tx.esopExerciseRequest.update).not.toHaveBeenCalled();
  });

  it('should reject processing when payroll is not in draft status', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      companyId: 'company-1',
      month: 1,
      year: 2026,
      status: PayrollStatus.APPROVED,
      payPeriodStart: new Date('2026-01-01'),
      payPeriodEnd: new Date('2026-01-30'),
      payslips: [],
    });

    await expect(
      service.processPayroll('run-1', { includeAttendance: false } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should fail payroll processing for invalid pay period length', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      companyId: 'company-1',
      month: 1,
      year: 2026,
      status: PayrollStatus.DRAFT,
      payPeriodStart: new Date('2026-01-01'),
      payPeriodEnd: new Date('2026-01-30'),
      payslips: [],
    });
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        employeeCode: 'EMP001',
        salaries: [{ monthlyGross: 30000, components: [] }],
        bankAccounts: [{ id: 'bank-1', isPrimary: true }],
        location: { state: 'Karnataka' },
      },
    ]);
    jest.spyOn(service as any, 'calculateTotalDays').mockReturnValue(0);

    await expect(service.processPayroll('run-1', {} as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('should process attendance, ESI, PT and loan EMI branches', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-esi',
      companyId: 'company-1',
      month: 2,
      year: 2026,
      status: PayrollStatus.DRAFT,
      payPeriodStart: new Date('2026-02-01'),
      payPeriodEnd: new Date('2026-02-28'),
      payslips: [],
    });
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-esi',
        employeeCode: 'EMP003',
        salaries: [{ monthlyGross: 20000, components: [] }],
        bankAccounts: [{ id: 'bank-1', isPrimary: true }],
        location: { state: 'Karnataka' },
      },
    ]);
    prisma.attendance.count.mockResolvedValue(20);
    prisma.professionalTax.findFirst.mockResolvedValue({ monthlyTax: 300 });
    prisma.loan.findMany.mockResolvedValue([{ emiAmount: 1000 }, { emiAmount: 500 }]);
    tx.payslip.create.mockResolvedValue({ id: 'payslip-esi' });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-esi' });

    const result = await service.processPayroll('run-esi', {
      includeAttendance: true,
      includeLoanEMI: true,
    } as any);

    expect(result.processedCount).toBe(1);
    expect(prisma.attendance.count).toHaveBeenCalled();
    expect(prisma.loan.findMany).toHaveBeenCalled();
    expect(tx.payslip.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          presentDays: 20,
          lopDays: expect.any(Number),
          esiEmployee: expect.any(Number),
          esiEmployer: expect.any(Number),
          professionalTax: 300,
        }),
      })
    );
  });

  it('should not double-count unpaid leave as LOP (explicit unpaid leave only)', async () => {
    // 30-day period: 20 present rows, 5 paid leave, 5 unpaid leave.
    // LOP must be only the 5 unpaid-leave days (not inferred from calendar gaps).
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-lop',
      companyId: 'company-1',
      month: 1,
      year: 2026,
      status: PayrollStatus.DRAFT,
      payPeriodStart: new Date('2026-01-01'),
      payPeriodEnd: new Date('2026-01-30'),
      payslips: [],
    });
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-lop',
        employeeCode: 'EMP-LOP',
        salaries: [{ monthlyGross: 30000, components: [] }],
        bankAccounts: [{ id: 'bank-1', isPrimary: true }],
        location: { state: 'Karnataka' },
      },
    ]);
    prisma.attendance.findMany.mockResolvedValue(
      Array.from({ length: 20 }, (_, index) => ({
        status: 'PRESENT',
        date: new Date(2026, 0, index + 1),
      }))
    );
    prisma.attendance.count.mockImplementation((args: { where?: { status?: string } }) => {
      if (args?.where?.status === 'ABSENT') {
        return Promise.resolve(0);
      }
      return Promise.resolve(20);
    });
    // 5 paid + 5 unpaid leave days, all inside the period (overlap === request days).
    prisma.leaveRequest.findMany.mockResolvedValue([
      {
        fromDate: new Date('2026-01-06'),
        toDate: new Date('2026-01-10'),
        totalDays: 5,
        leaveType: { isPaid: true },
      },
      {
        fromDate: new Date('2026-01-16'),
        toDate: new Date('2026-01-20'),
        totalDays: 5,
        leaveType: { isPaid: false },
      },
    ]);
    prisma.professionalTax.findFirst.mockResolvedValue({ monthlyTax: 200 });
    tx.payslip.create.mockResolvedValue({ id: 'payslip-lop' });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-lop' });

    await service.processPayroll('run-lop', {
      includeAttendance: true,
      includeLeaveData: true,
    } as any);

    expect(tx.payslip.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          presentDays: 25,
          lopDays: 5,
          leaveDays: 10,
        }),
      })
    );
  });

  it('should paginate employee fetches during payroll processing without truncating results', async () => {
    const exceptionEmployees = [
      {
        id: 'emp-1',
        employeeCode: 'EMP001',
        salaries: [{ monthlyGross: 45000, components: [] }],
        bankAccounts: [],
        location: { state: 'Karnataka' },
      },
      {
        id: 'emp-501',
        employeeCode: 'EMP501',
        salaries: [{ monthlyGross: 55000, components: [] }],
        bankAccounts: [],
        location: { state: 'Karnataka' },
      },
    ];
    const firstBatch = Array.from({ length: 500 }, (_, index) => ({
      id: `emp-${index + 1}`,
      employeeCode: `EMP${String(index + 1).padStart(3, '0')}`,
      salaries: index === 0 ? [{ monthlyGross: 45000, components: [] }] : [],
      location: { state: 'Karnataka' },
    }));

    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-batched',
      companyId: 'company-1',
      month: 3,
      year: 2026,
      status: PayrollStatus.DRAFT,
      payPeriodStart: new Date('2026-03-01'),
      payPeriodEnd: new Date('2026-03-31'),
      payslips: [],
    });
    prisma.employee.findMany
      .mockResolvedValueOnce(exceptionEmployees)
      .mockResolvedValueOnce(firstBatch)
      .mockResolvedValueOnce([
        {
          id: 'emp-501',
          employeeCode: 'EMP501',
          salaries: [{ monthlyGross: 55000, components: [] }],
          location: { state: 'Karnataka' },
        },
      ]);
    prisma.professionalTax.findFirst.mockResolvedValue({ monthlyTax: 200 });
    tx.payslip.create
      .mockResolvedValueOnce({ id: 'payslip-1' })
      .mockResolvedValueOnce({ id: 'payslip-2' });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-batched' });

    const result = await service.processPayroll('run-batched', {
      includeAttendance: false,
      includeLoanEMI: false,
    } as any);

    expect(result.processedCount).toBe(2);
    expect(prisma.employee.findMany).toHaveBeenCalledTimes(3);
    expect(prisma.employee.findMany).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        cursor: { id: 'emp-500' },
        skip: 1,
        take: 500,
      })
    );
    expect(tx.payslip.create).toHaveBeenCalledTimes(2);
  });

  it('should approve only processed payroll', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.APPROVED,
      payslips: [],
    });

    await expect(service.approvePayroll('run-1', 'approver-1')).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.PROCESSED,
      lockedAt: null,
      payslips: [],
    });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-1', status: PayrollStatus.APPROVED });
    await expect(service.approvePayroll('run-1', 'approver-1')).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.HR_ADMIN_APPROVED,
      lockedAt: new Date('2026-01-30'),
      processedById: 'processor-1',
      hrApprovedById: 'hr-1',
      payslips: [],
    });

    const result = await service.approvePayroll('run-1', {
      userId: 'approver-1',
      roleCode: 'SUPER_ADMIN',
    });
    expect(result.status).toBe(PayrollStatus.APPROVED);
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'PAYROLL_APPROVED',
          module: 'PAYROLL',
          entityId: 'run-1',
        }),
      })
    );
  });

  it('should mark approved payroll as paid and block others', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.PROCESSED,
      payslips: [],
    });

    await expect(service.markAsPaid('run-1')).rejects.toBeInstanceOf(BadRequestException);

    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.APPROVED,
      approvedById: 'approver-1',
      bankFileGeneratedAt: new Date(),
      totalNet: 50000,
      exceptionSummary: { bySeverity: { HIGH: 0, MEDIUM: 0 } },
      payslips: [],
    });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-1', status: PayrollStatus.PAID });

    const result = await service.markAsPaid('run-1', { userId: 'payer-1', roleCode: 'FINANCE_ADMIN' });
    expect(result.status).toBe(PayrollStatus.PAID);
  });

  it('refuses mark paid without bank file or zero total net', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.APPROVED,
      approvedById: 'approver-1',
      bankFileGeneratedAt: null,
      totalNet: 50000,
      exceptionSummary: { bySeverity: { HIGH: 0, MEDIUM: 0 } },
      payslips: [],
    });
    await expect(
      service.markAsPaid('run-1', { userId: 'payer-1', roleCode: 'FINANCE_ADMIN' })
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.APPROVED,
      approvedById: 'approver-1',
      bankFileGeneratedAt: new Date(),
      totalNet: 0,
      exceptionSummary: { bySeverity: { HIGH: 0, MEDIUM: 0 } },
      payslips: [],
    });
    await expect(
      service.markAsPaid('run-1', { userId: 'payer-1', roleCode: 'FINANCE_ADMIN' })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should cancel payroll unless already paid', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.PAID,
      payslips: [],
    });
    await expect(service.cancelPayroll('run-1')).rejects.toBeInstanceOf(BadRequestException);

    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.PROCESSED,
      payslips: [],
    });
    tx.payrollRun.update.mockResolvedValue({
      id: 'run-1',
      status: PayrollStatus.CANCELLED,
    });
    tx.payrollAdvanceRecovery.findMany.mockResolvedValue([]);
    tx.payrollLoanRecovery = {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    };
    tx.payslip.updateMany = jest.fn().mockResolvedValue({ count: 0 });

    const result = await service.cancelPayroll('run-1');
    expect(result.status).toBe(PayrollStatus.CANCELLED);
    expect(tx.payrollLoanRecovery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { payrollRunId: 'run-1' } })
    );
  });

  it('should return employee payslips and filter by year', async () => {
    prisma.payslip.findMany.mockResolvedValue([{ id: 'payslip-1' }]);

    const result = await service.findEmployeePayslips('emp-1', 2026);

    expect(result).toEqual([{ id: 'payslip-1' }]);
    expect(prisma.payslip.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employeeId: 'emp-1', year: 2026 }),
      })
    );
  });

  it('should find payslip by id and throw when missing', async () => {
    prisma.payslip.findUnique.mockResolvedValue(null);
    await expect(service.findPayslipById('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.payslip.findUnique.mockResolvedValue({ id: 'payslip-1' });
    const result = await service.findPayslipById('payslip-1');
    expect(result).toEqual({ id: 'payslip-1' });
  });

  it('should initiate full and final settlement and block duplicates', async () => {
    tx.employee.findUnique.mockResolvedValue(null);
    await expect(
      service.initiateFullAndFinal({
        employeeId: 'emp-1',
        lastWorkingDate: '2026-02-28',
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    tx.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      dateOfJoining: new Date('2018-01-01'),
      lastWorkingDate: new Date('2026-02-28T00:00:00.000Z'),
      salaries: [{ monthlyGross: 60000 }],
      leaveBalances: [{ currentBalance: 5 }, { currentBalance: 2 }],
      loans: [{ remainingAmount: 1000 }, { remainingAmount: 500 }],
      reimbursements: [],
    });
    tx.fullAndFinal.findUnique.mockResolvedValue({ id: 'fnf-existing' });
    await expect(
      service.initiateFullAndFinal({
        employeeId: 'emp-1',
        lastWorkingDate: '2026-02-28',
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    tx.fullAndFinal.findUnique.mockResolvedValue(null);
    tx.fullAndFinal.create.mockImplementation(async ({ data }: any) => ({
      id: 'fnf-1',
      ...data,
    }));

    const created = await service.initiateFullAndFinal({
      employeeId: 'emp-1',
      lastWorkingDate: '2026-02-28',
      resignationDate: '2026-01-31',
      noticePeriodDays: 30,
      noticePeriodServed: 20,
    } as any);

    expect(created.status).toBe(FnFStatus.INITIATED);
    expect(created.salaryDue).toBe(0);
    expect(created.grossAmount).toBeGreaterThan(0);
    expect(created.totalDeductions).toBeGreaterThan(0);
    expect(created.payrollWarnings.join(' ')).toContain('No draft payroll run');

    tx.payrollRun.findMany.mockResolvedValue([
      {
        id: 'run-draft',
        status: PayrollStatus.DRAFT,
        cycleType: 'MONTHLY',
        lockedAt: null,
        inputsFrozenAt: null,
        payPeriodStart: new Date('2026-02-01T00:00:00.000Z'),
        payPeriodEnd: new Date('2026-02-28T00:00:00.000Z'),
      },
    ]);
    const whileDraftIsOpen = await service.initiateFullAndFinal({
      employeeId: 'emp-1',
      lastWorkingDate: '2026-02-28',
    } as any);
    expect(whileDraftIsOpen.salaryDue).toBe(0);

    tx.payrollRun.findMany.mockResolvedValue([
      {
        id: 'run-paid',
        status: PayrollStatus.PAID,
        lockedAt: null,
        inputsFrozenAt: null,
        payPeriodStart: new Date('2026-02-01T00:00:00.000Z'),
        payPeriodEnd: new Date('2026-02-28T00:00:00.000Z'),
      },
    ]);
    const afterPayroll = await service.initiateFullAndFinal({
      employeeId: 'emp-1',
      lastWorkingDate: '2026-02-28',
    } as any);
    expect(afterPayroll.salaryDue).toBeGreaterThan(0);
    expect(afterPayroll.otherDeductions).toBeGreaterThan(0);
    expect(afterPayroll.payrollWarnings.join(' ')).toContain('approved, paid, or locked');

    prisma.payslip.findFirst.mockResolvedValue({ id: 'regular-payslip' });
    const alreadyPaid = await service.initiateFullAndFinal({
      employeeId: 'emp-1',
      lastWorkingDate: '2026-02-28',
    } as any);
    expect(alreadyPaid.salaryDue).toBe(0);

    await expect(
      service.initiateFullAndFinal({
        employeeId: 'emp-1',
        lastWorkingDate: '2026-03-15',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('pays the exit month from full and final when the open draft is cancelled', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      companyId: 'company-1',
      status: PayrollStatus.DRAFT,
      cycleType: 'MONTHLY',
      payPeriodStart: new Date('2026-02-01T00:00:00.000Z'),
      payPeriodEnd: new Date('2026-02-28T00:00:00.000Z'),
      payslips: [],
    });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-1', status: PayrollStatus.CANCELLED });
    tx.payrollRun.findMany.mockResolvedValue([]);
    tx.fullAndFinal.findMany = jest.fn().mockResolvedValue([
      {
        id: 'fnf-1',
        employeeId: 'emp-1',
        lastWorkingDate: new Date('2026-02-28T00:00:00.000Z'),
        salaryDue: 0,
        grossAmount: 1000,
        totalDeductions: 100,
      },
    ]);
    tx.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      dateOfJoining: new Date('2018-01-01T00:00:00.000Z'),
      salaries: [
        {
          monthlyGross: 60000,
          isCurrent: true,
          approvalStatus: 'APPROVED',
          effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
        },
      ],
    });
    tx.fullAndFinal.update.mockResolvedValue({ id: 'fnf-1' });
    await service.cancelPayroll('run-1', 'user-1', undefined, 'FINANCE_ADMIN');
    expect(tx.fullAndFinal.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ salaryDue: 60000 }),
      })
    );
  });

  it('deducts exit-month professional tax and TDS once on full and final salary', async () => {
    tx.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      dateOfJoining: new Date('2018-01-01'),
      lastWorkingDate: new Date('2026-02-28T00:00:00.000Z'),
      location: { state: 'Karnataka' },
      salaries: [{ monthlyGross: 60000, isCurrent: true, approvalStatus: 'APPROVED' }],
      leaveBalances: [],
      loans: [],
      reimbursements: [],
    });
    tx.fullAndFinal.findUnique.mockResolvedValue(null);
    tx.fullAndFinal.create.mockImplementation(async ({ data }: any) => ({ id: 'fnf-1', ...data }));
    tx.payrollRun.findMany.mockResolvedValue([
      {
        id: 'run-paid',
        status: PayrollStatus.PAID,
        cycleType: 'MONTHLY',
        payPeriodStart: new Date('2026-02-01T00:00:00.000Z'),
        payPeriodEnd: new Date('2026-02-28T00:00:00.000Z'),
      },
    ]);
    prisma.professionalTax.findFirst.mockResolvedValue({ monthlyTax: 200 });
    statutoryRatesService.calculateAnnualTDS = jest.fn().mockResolvedValue(12000);
    prisma.payslip.findMany.mockResolvedValue([
      {
        employeeId: 'emp-1',
        payrollRunId: 'run-prior',
        grossEarnings: 100000,
        tds: 2000,
      },
    ]);
    prisma.payslip.findFirst.mockResolvedValue(null);

    const settled = await service.initiateFullAndFinal({
      employeeId: 'emp-1',
      lastWorkingDate: '2026-02-28',
    } as any);

    expect(settled.salaryDue).toBe(60000);
    expect(settled.otherDeductions).toBe(2000);
    expect(settled.tdsDeduction).toBe(10000);
    expect(statutoryRatesService.calculateAnnualTDS).toHaveBeenCalledWith(
      expect.any(Number),
      'company-1',
      expect.any(Date)
    );

    statutoryRatesService.calculateAnnualTDS.mockResolvedValue(12000);
    prisma.payslip.findMany.mockResolvedValue([
      {
        employeeId: 'emp-1',
        payrollRunId: 'run-prior',
        grossEarnings: 100000,
        tds: 20000,
      },
    ]);
    const alreadyWithheld = await service.initiateFullAndFinal({
      employeeId: 'emp-1',
      lastWorkingDate: '2026-02-28',
    } as any);
    expect(alreadyWithheld.salaryDue).toBe(60000);
    expect(alreadyWithheld.tdsDeduction).toBe(0);
    expect(alreadyWithheld.otherDeductions).toBe(2000);

    prisma.payslip.findFirst.mockResolvedValue({ id: 'regular-payslip' });
    const alreadyOnPayroll = await service.initiateFullAndFinal({
      employeeId: 'emp-1',
      lastWorkingDate: '2026-02-28',
    } as any);
    expect(alreadyOnPayroll.salaryDue).toBe(0);
    expect(alreadyOnPayroll.tdsDeduction).toBe(0);
    expect(alreadyOnPayroll.otherDeductions).toBe(0);
  });

  it('does not rewrite a paid or approved settlement when the draft run is cancelled', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      companyId: 'company-1',
      status: PayrollStatus.DRAFT,
      cycleType: 'MONTHLY',
      payPeriodStart: new Date('2026-02-01T00:00:00.000Z'),
      payPeriodEnd: new Date('2026-02-28T00:00:00.000Z'),
      payslips: [],
    });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-1', status: PayrollStatus.CANCELLED });
    tx.payrollRun.findMany.mockResolvedValue([]);
    tx.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      dateOfJoining: new Date('2018-01-01T00:00:00.000Z'),
      location: { state: 'Karnataka' },
      salaries: [
        {
          monthlyGross: 60000,
          isCurrent: true,
          approvalStatus: 'APPROVED',
          effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
        },
      ],
    });
    prisma.professionalTax.findFirst.mockResolvedValue({ monthlyTax: 200 });
    statutoryRatesService.calculateAnnualTDS = jest.fn().mockResolvedValue(12000);
    tx.fullAndFinal.update.mockResolvedValue({ id: 'fnf-1' });

    tx.fullAndFinal.findMany = jest.fn().mockResolvedValue([
      {
        id: 'fnf-paid',
        employeeId: 'emp-1',
        status: FnFStatus.PAID,
        lastWorkingDate: new Date('2026-02-28T00:00:00.000Z'),
        salaryDue: 0,
        otherDeductions: 0,
        tdsDeduction: 0,
        grossAmount: 1000,
        totalDeductions: 100,
        approverComments: 'Paid in full',
      },
    ]);
    await service.cancelPayroll('run-1', 'user-1', undefined, 'FINANCE_ADMIN');
    expect(tx.fullAndFinal.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'fnf-paid' },
        data: {
          approverComments: expect.stringContaining('after this full and final was paid'),
        },
      })
    );
    expect(tx.fullAndFinal.update.mock.calls[0][0].data.salaryDue).toBeUndefined();

    tx.fullAndFinal.update.mockClear();
    tx.fullAndFinal.findMany = jest.fn().mockResolvedValue([
      {
        id: 'fnf-approved',
        employeeId: 'emp-1',
        status: FnFStatus.APPROVED,
        lastWorkingDate: new Date('2026-02-28T00:00:00.000Z'),
        salaryDue: 0,
        otherDeductions: 0,
        tdsDeduction: 0,
        grossAmount: 1000,
        totalDeductions: 100,
        approverComments: null,
      },
    ]);
    await service.cancelPayroll('run-1', 'user-1', undefined, 'FINANCE_ADMIN');
    const approvedUpdate = tx.fullAndFinal.update.mock.calls[0][0];
    expect(approvedUpdate.where).toEqual({ id: 'fnf-approved' });
    expect(approvedUpdate.data.salaryDue).toBeUndefined();
    expect(approvedUpdate.data.approverComments).toContain('before it was paid');
    expect(approvedUpdate.data.approverComments).toContain('HR must reprocess');
  });

  it('should find and update full and final settlement', async () => {
    prisma.fullAndFinal.findUnique.mockResolvedValue(null);
    await expect(service.updateFullAndFinal('missing', {} as any)).rejects.toBeInstanceOf(
      NotFoundException
    );

    prisma.fullAndFinal.findUnique.mockResolvedValue({
      id: 'fnf-1',
      leaveEncashmentAmount: 1000,
      gratuityAmount: 2000,
      salaryDue: 3000,
      bonusDue: 4000,
      reimbursementDue: 0,
      noticeRecoveryAmount: 200,
      loanRecovery: 300,
      advanceRecovery: 100,
      assetRecovery: 50,
      otherDeductions: 20,
      tdsDeduction: 30,
    });
    prisma.fullAndFinal.update.mockResolvedValue({ id: 'fnf-1' });

    const result = await service.updateFullAndFinal('fnf-1', {
      salaryDue: 5000,
      bonusDue: 500,
      tdsDeduction: 120,
    } as any);

    expect(result).toEqual({ id: 'fnf-1' });
    expect(prisma.fullAndFinal.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'fnf-1' },
        data: expect.objectContaining({
          grossAmount: expect.any(Number),
          totalDeductions: expect.any(Number),
          netPayable: expect.any(Number),
        }),
      })
    );

    // Defence-in-depth guard: negative monetary inputs must be rejected so a negative
    // deduction cannot inflate the net payable.
    prisma.fullAndFinal.update.mockClear();
    await expect(
      service.updateFullAndFinal('fnf-1', { tdsDeduction: -1 } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.fullAndFinal.update).not.toHaveBeenCalled();
  });

  it('should approve full and final settlement', async () => {
    prisma.fullAndFinal.findUnique.mockResolvedValue(null);
    await expect(service.approveFullAndFinal('missing', 'approver-1')).rejects.toBeInstanceOf(
      NotFoundException
    );

    prisma.fullAndFinal.findUnique.mockResolvedValue({
      id: 'fnf-1',
      status: FnFStatus.INITIATED,
    });
    prisma.fullAndFinal.update.mockResolvedValue({
      id: 'fnf-1',
      status: FnFStatus.APPROVED,
    });

    const result = await service.approveFullAndFinal('fnf-1', 'approver-1', 'Approved');
    expect(result.status).toBe(FnFStatus.APPROVED);

    // Guard: an already-PAID settlement must not be reset to APPROVED, otherwise
    // markFullAndFinalAsPaid could disburse and recover loans/advances a second time.
    prisma.fullAndFinal.update.mockClear();
    prisma.fullAndFinal.findUnique.mockResolvedValue({
      id: 'fnf-1',
      status: FnFStatus.PAID,
    });
    await expect(
      service.approveFullAndFinal('fnf-1', 'approver-1', 'Approved')
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.fullAndFinal.update).not.toHaveBeenCalled();
  });

  it('should reconcile and close the loan ledger when F&F is paid', async () => {
    tx.fullAndFinal.findUnique.mockResolvedValue({
      id: 'fnf-1',
      employeeId: 'emp-1',
      status: FnFStatus.APPROVED,
      loanRecovery: 1500,
      advanceRecovery: 0,
    });
    // One active loan with 1500 outstanding — fully recovered at F&F => CLOSED.
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'loan-1', totalRepaid: 0, remainingAmount: 1500 }]);
    tx.loan.update.mockResolvedValue({ id: 'loan-1' });
    tx.fullAndFinal.update.mockResolvedValue({ id: 'fnf-1', status: FnFStatus.PAID });

    const result = await service.markFullAndFinalAsPaid('fnf-1', 'REF-1');

    expect(tx.loan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'loan-1' },
        data: expect.objectContaining({
          totalRepaid: 1500,
          remainingAmount: 0,
          status: 'CLOSED',
        }),
      })
    );
    expect(result.status).toBe(FnFStatus.PAID);
  });

  it('should reject paying an F&F that is not approved', async () => {
    tx.fullAndFinal.findUnique.mockResolvedValue({
      id: 'fnf-1',
      employeeId: 'emp-1',
      status: FnFStatus.INITIATED,
      loanRecovery: 0,
      advanceRecovery: 0,
    });

    await expect(service.markFullAndFinalAsPaid('fnf-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(tx.fullAndFinal.update).not.toHaveBeenCalled();
  });

  it('resolveProfessionalTax returns zero PT for zero gross without slab lookup', async () => {
    const zeroPt = await (service as any).resolveProfessionalTax(0, 'Karnataka');
    expect(zeroPt).toEqual({ tax: 0, slabMissing: false });
    expect(prisma.professionalTax.findFirst).not.toHaveBeenCalled();
  });

  it('computePayroll uses gross earnings for PT and skips employee when slab is missing', async () => {
    const approvedSalary = {
      monthlyGross: 50000,
      approvalStatus: 'APPROVED',
      effectiveFrom: new Date('2026-01-01'),
      components: [],
    };
    const run = {
      id: 'run-pt',
      companyId: 'company-1',
      payPeriodStart: new Date('2027-01-01'),
      payPeriodEnd: new Date('2027-01-31'),
      month: 1,
      year: 2027,
      cycleType: 'MONTHLY',
    };

    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-lop',
        employeeCode: 'EMP-0001',
        salaries: [approvedSalary],
        location: { state: 'Karnataka' },
      },
    ]);

    const lopOnly = await (service as any).computePayroll(run, {
      includeAttendance: false,
      includeLeaveData: false,
      includeLoanEMI: false,
      includeAdvanceRecovery: false,
      includeOvertime: false,
      includeApprovedReimbursements: false,
      leaveWithoutPayDaysByEmployeeId: { 'emp-lop': 31 },
    });
    expect(lopOnly.entries).toHaveLength(1);
    expect(lopOnly.entries[0].grossEarnings).toBe(0);
    expect(lopOnly.entries[0].professionalTax).toBe(0);
    expect(prisma.professionalTax.findFirst).not.toHaveBeenCalled();

    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-ok',
        employeeCode: 'EMP-0001',
        salaries: [approvedSalary],
        location: { state: 'Karnataka' },
      },
      {
        id: 'emp-pt-missing',
        employeeCode: 'EMP-0002',
        salaries: [approvedSalary],
        location: { state: 'Karnataka' },
      },
    ]);
    prisma.professionalTax.findFirst
      .mockResolvedValueOnce({ monthlyTax: 200 })
      .mockResolvedValueOnce(null);

    const mixed = await (service as any).computePayroll(run, {
      includeAttendance: false,
      includeLeaveData: false,
      includeLoanEMI: false,
      includeAdvanceRecovery: false,
      includeOvertime: false,
      includeApprovedReimbursements: false,
    });
    expect(mixed.entries).toHaveLength(1);
    expect(mixed.entries[0].employeeId).toBe('emp-ok');
    expect(mixed.computationExceptions).toEqual([
      expect.objectContaining({ code: 'PT_SLAB_MISSING', employeeCode: 'EMP-0002' }),
    ]);
  });

  it('processPayroll completes when some employees have PT or salary exceptions', async () => {
    const approvedSalary = {
      monthlyGross: 50000,
      approvalStatus: 'APPROVED',
      effectiveFrom: new Date('2026-01-01'),
      components: [],
    };
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-pt',
      companyId: 'company-1',
      month: 1,
      year: 2027,
      status: PayrollStatus.DRAFT,
      payPeriodStart: new Date('2027-01-01'),
      payPeriodEnd: new Date('2027-01-31'),
      payslips: [],
      cycleType: 'MONTHLY',
      manualCorrections: null,
    });
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-no-salary',
        employeeCode: 'EMP-0010',
        salaries: [],
        bankAccounts: [{ id: 'bank-1', isPrimary: true }],
        location: { state: 'Karnataka' },
      },
      {
        id: 'emp-ok',
        employeeCode: 'EMP-0001',
        salaries: [approvedSalary],
        bankAccounts: [{ id: 'bank-2', isPrimary: true }],
        location: { state: 'Karnataka' },
      },
      {
        id: 'emp-pt-missing',
        employeeCode: 'EMP-0002',
        salaries: [approvedSalary],
        bankAccounts: [{ id: 'bank-3', isPrimary: true }],
        location: { state: 'Karnataka' },
      },
    ]);
    let ptLookup = 0;
    prisma.professionalTax.findFirst.mockImplementation(async () => {
      ptLookup += 1;
      return ptLookup % 2 === 0 ? null : { monthlyTax: 200 };
    });
    tx.payslip.create.mockResolvedValue({ id: 'payslip-pt' });
    tx.payrollRun.update.mockResolvedValue({ id: 'run-pt' });

    await service.processPayroll('run-pt', {
      includeAttendance: false,
      includeLeaveData: false,
      includeLoanEMI: false,
      includeAdvanceRecovery: false,
      includeOvertime: false,
      includeApprovedReimbursements: false,
    } as any);

    expect(tx.payslip.create).toHaveBeenCalledTimes(1);
    expect(tx.payrollRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PayrollStatus.PROCESSED,
          exceptionSummary: expect.objectContaining({
            byCode: expect.objectContaining({
              MISSING_SALARY: 1,
              PT_SLAB_MISSING: 1,
            }),
          }),
        }),
      })
    );
  });

  it('covers helper methods for PT config, loan EMI reduce and TDS slabs', async () => {
    prisma.professionalTax.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
      monthlyTax: 300,
    });
    prisma.loan.findMany.mockResolvedValue([
      { emiAmount: 750, remainingAmount: 5000 },
      { emiAmount: 250, remainingAmount: 5000 },
    ]);

    await expect(
      (service as any).calculateProfessionalTax(50000, 'Karnataka')
    ).rejects.toBeInstanceOf(BadRequestException);
    const configuredPt = await (service as any).calculateProfessionalTax(50000, 'Karnataka');
    const emi = await (service as any).calculateLoanEMI('emp-1');

    // Final installment is capped at the remaining balance so the loan never over-deducts.
    prisma.loan.findMany.mockResolvedValueOnce([{ emiAmount: 750, remainingAmount: 200 }]);
    const cappedEmi = await (service as any).calculateLoanEMI('emp-1');
    expect(cappedEmi).toBe(200);

    const tdsLow = (service as any).calculateMonthlyTDS(250000);
    const tdsMid = (service as any).calculateMonthlyTDS(850000);
    const tdsUpperMid = (service as any).calculateMonthlyTDS(1100000);
    const tdsHigh = (service as any).calculateMonthlyTDS(1300000);

    expect(configuredPt).toBe(300);
    expect(emi).toBe(1000);
    expect(tdsLow).toBe(0);
    expect(tdsMid).toBeGreaterThan(0);
    expect(tdsUpperMid).toBeGreaterThan(tdsMid);
    expect(tdsHigh).toBeGreaterThan(tdsUpperMid);
  });

  it('should compare payslip with previous month and return deltas', async () => {
    prisma.payslip.findUnique.mockResolvedValue({
      id: 'ps-current',
      employeeId: 'emp-1',
      month: 6,
      year: 2026,
      grossEarnings: 55000,
      totalDeductions: 8000,
      netPay: 47000,
      pfEmployee: 1800,
      pfEmployer: 1800,
      esiEmployee: 0,
      esiEmployer: 0,
      professionalTax: 200,
      tds: 3000,
      totalDays: 30,
      presentDays: 30,
      leaveDays: 0,
      lopDays: 0,
      disbursementStatus: 'PENDING',
      employee: {
        firstName: 'Alice',
        lastName: 'Doe',
        employeeCode: 'EMP001',
        companyId: 'company-1',
        workEmail: 'alice@example.com',
        personalEmail: null,
        department: { name: 'Engineering' },
        designation: { name: 'Developer' },
      },
      items: [],
    });
    prisma.payslip.findFirst.mockResolvedValue({
      id: 'ps-prev',
      month: 5,
      year: 2026,
      grossEarnings: 50000,
      totalDeductions: 7000,
      netPay: 43000,
      pfEmployee: 1600,
      esiEmployee: 0,
      professionalTax: 200,
      tds: 2500,
    });

    const result = await service.getPayslipComparison('ps-current');

    expect(result.previous?.id).toBe('ps-prev');
    expect(result.delta?.grossEarnings).toBe(5000);
    expect(result.delta?.netPay).toBe(4000);
    expect(result.delta?.tds).toBe(500);
  });
});
