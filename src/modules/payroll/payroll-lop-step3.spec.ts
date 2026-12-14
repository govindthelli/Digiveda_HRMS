import { BadRequestException } from '@nestjs/common';
import { PayrollCycleType, PayrollStatus } from '@prisma/client';
import { assertPayReleaseReadiness } from './payroll-governance';
import { PayrollSharedService } from './payroll-shared.service';

class TestPayroll extends PayrollSharedService {
  public runCompute(run: any, dto: any) {
    return this.computePayroll(run, dto);
  }
}

const PERIOD_START = new Date('2026-03-01');
const PERIOD_END = new Date('2026-03-30');

function baseRun() {
  return {
    companyId: 'company-1',
    year: 2026,
    month: 3,
    cycleType: PayrollCycleType.MONTHLY,
    offCycleType: null,
    payPeriodStart: PERIOD_START,
    payPeriodEnd: PERIOD_END,
  };
}

function baseEmployee() {
  return {
    id: 'emp-1',
    employeeCode: 'EMP-0001',
    salaries: [
      {
        monthlyGross: 30000,
        approvalStatus: 'APPROVED',
        effectiveFrom: new Date('2020-01-01'),
        effectiveTo: null,
        isCurrent: true,
        components: [],
      },
    ],
    location: { state: 'Karnataka' },
  };
}

function buildService(overrides: { prisma?: Record<string, unknown> } = {}) {
  const statutoryRatesService = {
    getPfRates: jest.fn().mockResolvedValue({ employeeRate: 0.12, employerRate: 0.12, wageCeiling: 15000 }),
    getEsiRates: jest
      .fn()
      .mockResolvedValue({ employeeRate: 0.0075, employerRate: 0.0325, eligibilityCeiling: 21000 }),
    calculateMonthlyTDS: jest.fn().mockImplementation((taxableAnnual: number) => taxableAnnual * 0.1),
  };

  const prisma = {
    employeeShift: { findFirst: jest.fn().mockResolvedValue(null) },
    attendance: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
    },
    payrollLopInput: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    onDutyRequest: { findMany: jest.fn().mockResolvedValue([]) },
    holiday: { findMany: jest.fn().mockResolvedValue([]) },
    taxDeclaration: { findMany: jest.fn().mockResolvedValue([]) },
    company: { findUnique: jest.fn().mockResolvedValue({ settings: {} }) },
    leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    ...overrides.prisma,
  };

  const svc = new TestPayroll(
    prisma as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    statutoryRatesService as any
  );

  Object.assign(svc as any, {
    listEmployeesForPayroll: jest.fn().mockImplementation(async () => [baseEmployee()]),
    loadBenefitPayrollContext: jest.fn().mockResolvedValue({}),
    blendedApprovedSalary: jest.fn().mockReturnValue({ monthlyGross: 30000, components: [] }),
    getLeaveSummary: jest.fn().mockResolvedValue({ paidLeaveDays: 0, unpaidLeaveDays: 0 }),
    getOvertimeSummary: jest.fn().mockResolvedValue({ hours: 0, requestIds: [] }),
    getApprovedReimbursements: jest.fn().mockResolvedValue({ totalAmount: 0, reimbursementIds: [] }),
    resolveProfessionalTax: jest.fn().mockResolvedValue({ tax: 200, slabMissing: false }),
    calculateLwfContribution: jest.fn().mockReturnValue({ employee: 0, employer: 0 }),
    calculateLoanEMI: jest.fn().mockResolvedValue(0),
    getOutstandingAdvanceBalance: jest.fn().mockResolvedValue(0),
    buildEmployeeBenefitPayrollAdjustments: jest.fn().mockReturnValue({
      items: [],
      employeeDeductions: 0,
      taxableAnnualReduction: 0,
      flexiDeclarationIds: [],
      esopRequestIds: [],
    }),
    buildPayslipItems: jest.fn().mockReturnValue([]),
    automaticBackdatedArrears: jest.fn().mockResolvedValue({ lines: [], total: 0 }),
    loadVerifiedTaxDeclarations: jest.fn().mockResolvedValue(new Map()),
  });

  return { svc, prisma };
}

describe('Payroll LOP Step 3', () => {
  it('uses 0 LOP and emits NO_ATTENDANCE_DATA when there is no attendance or LOP input', async () => {
    const { svc } = buildService();
    const result = await svc.runCompute(baseRun(), {} as any);
    expect(result.entries[0].lopDays).toBe(0);
    expect(result.computationExceptions).toEqual([
      expect.objectContaining({ code: 'NO_ATTENDANCE_DATA', severity: 'MEDIUM', employeeCode: 'EMP-0001' }),
    ]);
  });

  it('uses payroll_lop_inputs when present (3 LOP days)', async () => {
    const { svc, prisma } = buildService({
      prisma: {
        payrollLopInput: {
          findMany: jest.fn().mockResolvedValue([{ lopDays: 3 }]),
          findFirst: jest.fn().mockResolvedValue({ id: 'lop-1' }),
        },
        attendance: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue({ id: 'att-1' }),
          count: jest.fn().mockResolvedValue(0),
        },
      },
    });
    const result = await svc.runCompute(baseRun(), {} as any);
    expect(result.entries[0].lopDays).toBe(3);
  });

  it('manual LOP 0 overrides payroll_lop_inputs', async () => {
    const { svc, prisma } = buildService({
      prisma: {
        payrollLopInput: {
          findMany: jest.fn().mockResolvedValue([{ lopDays: 3 }]),
          findFirst: jest.fn().mockResolvedValue({ id: 'lop-1' }),
        },
      },
    });
    const result = await svc.runCompute(baseRun(), {
      leaveWithoutPayDaysByEmployeeId: { 'emp-1': 0 },
    } as any);
    expect(result.entries[0].lopDays).toBe(0);
    expect(prisma.payrollLopInput.findMany).not.toHaveBeenCalled();
  });

  it('counts ABSENT attendance rows as LOP when no manual input or lop_inputs', async () => {
    const { svc } = buildService({
      prisma: {
        attendance: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue({ id: 'att-absent' }),
          count: jest.fn().mockResolvedValue(2),
        },
      },
    });
    const result = await svc.runCompute(baseRun(), {} as any);
    expect(result.entries[0].lopDays).toBe(2);
  });

  it('does not infer LOP from partial attendance (one present day, no absent rows)', async () => {
    const { svc } = buildService({
      prisma: {
        attendance: {
          findMany: jest.fn().mockResolvedValue([{ status: 'PRESENT', date: new Date('2026-03-05') }]),
          findFirst: jest.fn().mockResolvedValue({ id: 'att-1' }),
          count: jest.fn().mockResolvedValue(0),
        },
      },
    });
    const result = await svc.runCompute(baseRun(), {} as any);
    expect(result.entries[0].lopDays).toBe(0);
    expect(result.entries[0].presentDays).toBeGreaterThanOrEqual(1);
  });

  it('pays a 16 December joiner 15,483.87 and does not pay salary already settled by full and final', async () => {
    const { svc, prisma } = buildService();
    (svc as any).blendedApprovedSalary = PayrollSharedService.prototype.blendedApprovedSalary;
    (svc as any).listEmployeesForPayroll = jest.fn().mockResolvedValue([
      {
        ...baseEmployee(),
        dateOfJoining: new Date('2026-12-16T00:00:00.000Z'),
        salaries: [
          {
            monthlyGross: 30000,
            approvalStatus: 'APPROVED',
            effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
            effectiveTo: null,
            isCurrent: true,
            components: [],
          },
        ],
      },
      {
        ...baseEmployee(),
        id: 'emp-settled',
        employeeCode: 'EMP-0002',
        lastWorkingDate: new Date('2026-12-20T00:00:00.000Z'),
      },
    ]);
    prisma.fullAndFinal = {
      findMany: jest.fn().mockResolvedValue([
        {
          employeeId: 'emp-settled',
          salaryDue: 15000,
          lastWorkingDate: new Date('2026-12-20T00:00:00.000Z'),
        },
      ]),
    };
    prisma.company.findUnique.mockResolvedValue({ timezone: 'Asia/Kolkata', fiscalYearStart: 4 });
    const result = await svc.runCompute(
      {
        ...baseRun(),
        month: 12,
        payPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
        payPeriodEnd: new Date('2026-12-31T00:00:00.000Z'),
      },
      { includeAttendance: false, includeLeaveData: false } as any
    );
    const joiner = result.entries.find(entry => entry.employeeId === 'emp-1');
    const settled = result.entries.find(entry => entry.employeeId === 'emp-settled');
    expect(joiner?.grossEarnings).toBe(15483.87);
    expect(settled?.grossEarnings).toBe(0);
    expect(result.computationExceptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ employeeId: 'emp-settled', code: 'FNF_SALARY_ALREADY_SETTLED' }),
      ])
    );
  });
});

describe('Pay release safeguard', () => {
  const approvedRun = {
    bankFileGeneratedAt: new Date(),
    totalNet: 1000,
    exceptionSummary: { bySeverity: { HIGH: 0, MEDIUM: 1 } },
  };

  it('refuses pay without a bank file', () => {
    expect(() =>
      assertPayReleaseReadiness(
        { ...approvedRun, bankFileGeneratedAt: null },
        { userId: 'u1', roleCode: 'HR_ADMIN' }
      )
    ).toThrow(BadRequestException);
  });

  it('refuses pay when total net is zero', () => {
    expect(() =>
      assertPayReleaseReadiness(
        { ...approvedRun, totalNet: 0 },
        { userId: 'u1', roleCode: 'HR_ADMIN' }
      )
    ).toThrow(BadRequestException);
  });

  it('refuses pay with unresolved HIGH exceptions for HR_ADMIN', () => {
    expect(() =>
      assertPayReleaseReadiness(
        {
          ...approvedRun,
          exceptionSummary: { bySeverity: { HIGH: 2, MEDIUM: 0 }, byCode: { PT_SLAB_MISSING: 2 } },
        },
        { userId: 'u1', roleCode: 'HR_ADMIN' }
      )
    ).toThrow(BadRequestException);
  });

  it('allows SUPER_ADMIN override with reason when HIGH exceptions remain', () => {
    expect(
      assertPayReleaseReadiness(
        {
          ...approvedRun,
          exceptionSummary: { bySeverity: { HIGH: 1, MEDIUM: 0 } },
        },
        { userId: 'u1', roleCode: 'SUPER_ADMIN', isSuperAdmin: true },
        'Bank confirmed manually'
      )
    ).toEqual({ makerCheckerOverride: true, reason: 'Bank confirmed manually' });
  });
});