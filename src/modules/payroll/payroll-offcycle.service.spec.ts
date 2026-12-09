import { BadRequestException } from '@nestjs/common';
import { PayrollCycleType, OffCyclePayrollType } from '@prisma/client';
import { PayrollSharedService } from './payroll-shared.service';

/**
 * Regression tests for the off-cycle payroll fix (M5): an OFF_CYCLE run
 * (bonus / arrears / advance-salary) must pay ONLY the supplemental amount, never
 * a full month's regular salary on top of it, and must not re-levy the monthly
 * statutory items (PF/ESI/PT/LWF/loan/advance recovery).
 */
class TestPayroll extends PayrollSharedService {
  public runCompute(run: any, dto: any) {
    return this.computePayroll(run, dto);
  }
  public runValidate(cycleType: any, start: Date, end: Date, customCycleDays?: number) {
    return this.validateCyclePeriod(cycleType, start, end, customCycleDays);
  }
}

function buildService(): { svc: TestPayroll; prisma: any } {
  const statutoryRatesService = {
    getPfRates: jest
      .fn()
      .mockResolvedValue({ employeeRate: 0.12, employerRate: 0.12, wageCeiling: 15000 }),
    getEsiRates: jest
      .fn()
      .mockResolvedValue({ employeeRate: 0.0075, employerRate: 0.0325, eligibilityCeiling: 21000 }),
    // Echo the taxable annual income through a flat 10% so we can assert annualization behavior.
    calculateMonthlyTDS: jest
      .fn()
      .mockImplementation((taxableAnnual: number) => taxableAnnual * 0.1),
  };

  const prisma = {
    employeeShift: { findFirst: jest.fn().mockResolvedValue(null) },
    attendance: {
      findMany: jest.fn().mockResolvedValue([{ status: 'PRESENT', date: new Date('2026-03-01') }]),
      findFirst: jest.fn().mockResolvedValue({ id: 'att-seed' }),
      count: jest.fn().mockImplementation((args: { where?: { status?: string } }) => {
        if (args?.where?.status === 'ABSENT') {
          return Promise.resolve(0);
        }
        return Promise.resolve(30);
      }),
    },
    payrollLopInput: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    onDutyRequest: { findMany: jest.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    holiday: { findMany: jest.fn().mockResolvedValue([]) },
    // Default: no verified tax declarations -> no declared exemptions netted from TDS.
    taxDeclaration: { findMany: jest.fn().mockResolvedValue([]) },
    // Default: no country tax configs -> India regime (PF/ESI/PT/TDS).
    company: { findUnique: jest.fn().mockResolvedValue({ settings: {} }) },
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

  // Stub the data-loading helpers so the test isolates the computation logic.
  Object.assign(svc as any, {
    listEmployeesForPayroll: jest.fn().mockImplementation(async () => [
      {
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
        location: { state: 'KA' },
      },
    ]),
    loadBenefitPayrollContext: jest.fn().mockResolvedValue({}),
    blendedApprovedSalary: jest
      .fn()
      .mockReturnValue({ monthlyGross: 30000, components: [] }),
    getAttendanceSummary: jest.fn().mockResolvedValue({ presentDays: 30 }),
    getLeaveSummary: jest.fn().mockResolvedValue({ paidLeaveDays: 0, unpaidLeaveDays: 0 }),
    getOvertimeSummary: jest.fn().mockResolvedValue({ hours: 0, requestIds: [] }),
    getApprovedReimbursements: jest
      .fn()
      .mockResolvedValue({ totalAmount: 0, reimbursementIds: [] }),
    calculateProfessionalTax: jest.fn().mockResolvedValue(200),
    resolveProfessionalTax: jest
      .fn()
      .mockResolvedValue({ tax: 200, slabMissing: false }),
    calculateLwfContribution: jest.fn().mockReturnValue({ employee: 20, employer: 40 }),
    calculateLoanEMI: jest.fn().mockResolvedValue(1000),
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

describe('PayrollSharedService — off-cycle runs', () => {
  it('regular monthly run pays the full base salary plus any variable pay', async () => {
    const { svc } = buildService();
    const run: any = {
      companyId: 'company-1',
      cycleType: PayrollCycleType.MONTHLY,
      offCycleType: null,
      payPeriodStart: new Date('2026-03-01'),
      payPeriodEnd: new Date('2026-03-30'), // 30 days
    };

    const result = await svc.runCompute(run, { variablePayByEmployeeId: { 'emp-1': 5000 } } as any);
    const entry = result.entries[0];

    // Full month gross (30000) + 5000 bonus.
    expect(entry.grossEarnings).toBe(35000);
    expect(entry.pfEmployee).toBeGreaterThan(0); // PF deducted on regular salary
    expect(entry.professionalTax).toBe(200);
  });

  it('records PT_SLAB_MISSING with employee code but still produces an entry when PT slab is missing', async () => {
    const { svc } = buildService();
    (svc as any).resolveProfessionalTax = jest
      .fn()
      .mockResolvedValue({ tax: 0, slabMissing: true });

    const run: any = {
      companyId: 'company-1',
      cycleType: PayrollCycleType.MONTHLY,
      offCycleType: null,
      payPeriodStart: new Date('2026-03-01'),
      payPeriodEnd: new Date('2026-03-30'),
    };

    const result = await svc.runCompute(run, {} as any);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].professionalTax).toBe(0);
    expect(result.entries[0].grossEarnings).toBe(30000);
    expect(result.computationExceptions).toEqual([
      expect.objectContaining({
        code: 'PT_SLAB_MISSING',
        employeeCode: 'EMP-0001',
        severity: 'HIGH',
      }),
    ]);
  });

  it('off-cycle bonus run pays ONLY the bonus, not a full month of base salary', async () => {
    const { svc } = buildService();
    const run: any = {
      companyId: 'company-1',
      cycleType: PayrollCycleType.OFF_CYCLE,
      offCycleType: OffCyclePayrollType.BONUS_PAYOUT,
      payPeriodStart: new Date('2026-03-10'),
      payPeriodEnd: new Date('2026-03-10'), // single-day off-cycle run
    };

    const result = await svc.runCompute(run, { variablePayByEmployeeId: { 'emp-1': 5000 } } as any);
    const entry = result.entries[0];

    // Only the 5000 bonus — NOT 30000 (or 35000).
    expect(entry.grossEarnings).toBe(5000);
    // Regular monthly statutory items are not re-levied off-cycle.
    expect(entry.pfEmployee).toBe(0);
    expect(entry.esiEmployee).toBe(0);
    expect(entry.professionalTax).toBe(0);
    expect(entry.lwfEmployee).toBe(0);
    expect(entry.loanEMI).toBe(0);
    expect(entry.advanceRecovery).toBe(0);
    // TDS is computed on the one-time amount (not annualized ×12): 5000 * 10% = 500.
    expect(entry.tds).toBe(500);
    expect(entry.netPay).toBe(4500);
  });

  it('pays configured shift allowances and weekend/holiday premiums on a regular run', async () => {
    const { svc, prisma } = buildService();
    // Active shift: 1000 fixed allowance + 500 night allowance, weekend pay at 2x.
    prisma.employeeShift.findFirst.mockResolvedValue({
      shift: {
        shiftAllowance: 1000,
        nightShiftAllowance: 500,
        weekendPremiumMultiplier: 2,
        holidayPremiumMultiplier: 2,
        shiftDifferentialMultiplier: 1,
        isNightShift: false,
      },
    });
    // One worked day on a Saturday (2026-03-07 is a Saturday).
    prisma.attendance.findMany.mockResolvedValue([{ date: new Date('2026-03-07') }]);

    const run: any = {
      companyId: 'company-1',
      cycleType: PayrollCycleType.MONTHLY,
      offCycleType: null,
      payPeriodStart: new Date('2026-03-01'),
      payPeriodEnd: new Date('2026-03-30'), // 30 days -> perDayGross = 1000
    };

    const result = await svc.runCompute(run, {} as any);
    const entry = result.entries[0];

    // base 30000 + fixed shift allowances 1500 + weekend premium (perDayGross 1000 * (2-1) = 1000).
    expect(entry.grossEarnings).toBe(32500);
  });

  it('stacks weekend + night-shift premiums on a day when stackShiftPremiums is set', async () => {
    const { svc, prisma } = buildService();
    prisma.employeeShift.findFirst.mockResolvedValue({
      shift: {
        shiftAllowance: 1000,
        nightShiftAllowance: 500,
        weekendPremiumMultiplier: 2, // +1x
        holidayPremiumMultiplier: 1,
        shiftDifferentialMultiplier: 1.5, // +0.5x for night shift
        isNightShift: true,
      },
    });
    prisma.attendance.findMany.mockResolvedValue([{ date: new Date('2026-03-07') }]); // Saturday

    const run: any = {
      companyId: 'company-1',
      cycleType: PayrollCycleType.MONTHLY,
      offCycleType: null,
      payPeriodStart: new Date('2026-03-01'),
      payPeriodEnd: new Date('2026-03-30'), // perDayGross = 1000
    };

    const result = await svc.runCompute(run, { stackShiftPremiums: true } as any);
    const entry = result.entries[0];

    // base 30000 + fixed 1500 + stacked premium 1000*((2-1)+(1.5-1)) = 1500 => 33000.
    expect(entry.grossEarnings).toBe(33000);
  });

  it('applies multi-country tax rules and skips Indian statutory for a CUSTOM-regime entity', async () => {
    const { svc, prisma } = buildService();
    // Entity configured with non-India tax rules -> CUSTOM regime.
    prisma.company.findUnique.mockResolvedValue({
      settings: {
        countryTaxConfigs: [
          {
            countryCode: 'AE',
            taxType: 'WITHHOLDING',
            ratePercentage: 5,
            threshold: 0,
            enabled: true,
          },
          {
            countryCode: 'AE',
            taxType: 'SOCIAL_SECURITY',
            ratePercentage: 5,
            threshold: 0,
            enabled: true,
          },
        ],
      },
    });

    const run: any = {
      companyId: 'company-1',
      cycleType: PayrollCycleType.MONTHLY,
      offCycleType: null,
      payPeriodStart: new Date('2026-03-01'),
      payPeriodEnd: new Date('2026-03-30'),
    };

    const result = await svc.runCompute(run, {} as any);
    const entry = result.entries[0];

    // Indian statutory is not levied for a CUSTOM-regime entity.
    expect(entry.pfEmployee).toBe(0);
    expect(entry.esiEmployee).toBe(0);
    expect(entry.professionalTax).toBe(0);
    // gross 30000; two 5% rules over the full base => 1500 + 1500 = 3000 in the tds slot.
    expect(entry.tds).toBe(3000);
    expect(entry.taxBreakdown?.regime).toBe('CUSTOM');
    expect(entry.taxBreakdown?.lines).toHaveLength(2);
    // gross 30000 - tds 3000 - loan EMI 1000 (loans recovered regardless of regime) = 26000.
    expect(entry.netPay).toBe(26000);
  });

  it('accepts any valid period length for OFF_CYCLE in validateCyclePeriod', () => {
    const { svc } = buildService();
    expect(() =>
      svc.runValidate(PayrollCycleType.OFF_CYCLE, new Date('2026-03-10'), new Date('2026-03-10'))
    ).not.toThrow();
    // A 1-day MONTHLY run is still rejected.
    expect(() =>
      svc.runValidate(PayrollCycleType.MONTHLY, new Date('2026-03-10'), new Date('2026-03-10'))
    ).toThrow(BadRequestException);
  });
});
