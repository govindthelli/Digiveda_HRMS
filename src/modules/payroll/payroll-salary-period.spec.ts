import {
  arrearsForBackdatedRevision,
  blendSalaryForPeriod,
  formatArrearsPeriodLabel,
  hasPayrollSalaryForPeriod,
} from './payroll-salary-period';

const salary = (
  monthlyGross: number,
  effectiveFrom: string,
  approvalStatus = 'APPROVED',
  effectiveTo?: string,
  isCurrent = false
) => ({
  monthlyGross,
  effectiveFrom: new Date(effectiveFrom),
  effectiveTo: effectiveTo ? new Date(effectiveTo) : null,
  approvalStatus,
  isCurrent,
  components: [{ monthlyAmount: monthlyGross * 0.4, component: { code: 'BASIC' } }],
});

describe('effective-dated salary', () => {
  it('splits a mid-month revision by calendar days', () => {
    const blended = blendSalaryForPeriod(
      [salary(30000, '2026-01-01'), salary(60000, '2026-03-16')],
      new Date('2026-03-01T00:00:00.000Z'),
      new Date('2026-03-31T00:00:00.000Z')
    );
    expect(blended).not.toBeNull();
    // 15 days at 30000 and 16 days at 60000.
    expect(blended!.monthlyGross).toBeCloseTo((15 * 30000 + 16 * 60000) / 31, 2);
    expect(blended!.components[0].monthlyAmount).toBeCloseTo(
      (15 * 12000 + 16 * 24000) / 31,
      2
    );
  });

  it('treats isCurrent APPROVED as usable when effectiveFrom is after the pay period', () => {
    const periodStart = new Date('2026-12-01T00:00:00.000Z');
    const periodEnd = new Date('2026-12-31T00:00:00.000Z');
    expect(
      hasPayrollSalaryForPeriod(
        [
          salary(40000, '2027-01-01', 'APPROVED', undefined, true),
        ],
        periodStart,
        periodEnd
      )
    ).toBe(true);
    const blended = blendSalaryForPeriod(
      [salary(40000, '2027-01-01', 'APPROVED', undefined, true)],
      periodStart,
      periodEnd
    );
    expect(blended?.monthlyGross).toBe(40000);
  });

  it('ignores a pending revision', () => {
    const blended = blendSalaryForPeriod(
      [salary(30000, '2026-01-01'), salary(90000, '2026-03-01', 'PENDING_HR')],
      new Date('2026-03-01T00:00:00.000Z'),
      new Date('2026-03-31T00:00:00.000Z')
    );
    expect(blended!.monthlyGross).toBe(30000);
  });

  it('adds backdated arrears once and leaves the formula independent of old payslip rows', () => {
    const first = arrearsForBackdatedRevision({
      previousMonthly: 30000,
      revisedMonthly: 60000,
      effectiveFrom: new Date('2026-02-01T00:00:00.000Z'),
      paidPeriods: [
        {
          key: '2026-02',
          start: new Date('2026-02-01T00:00:00.000Z'),
          end: new Date('2026-02-28T00:00:00.000Z'),
        },
      ],
      settledKeys: [],
    });
    expect(first.total).toBe(30000);
    const again = arrearsForBackdatedRevision({
      previousMonthly: 30000,
      revisedMonthly: 60000,
      effectiveFrom: new Date('2026-02-01T00:00:00.000Z'),
      paidPeriods: [
        {
          key: '2026-02',
          start: new Date('2026-02-01T00:00:00.000Z'),
          end: new Date('2026-02-28T00:00:00.000Z'),
        },
      ],
      settledKeys: first.lines.map(line => line.key),
    });
    expect(again.total).toBe(0);
  });

  it('pays a second backdated revision for the same month without dropping the delta', () => {
    const period = {
      key: '2026-02',
      start: new Date('2026-02-01T00:00:00.000Z'),
      end: new Date('2026-02-28T00:00:00.000Z'),
    };
    const first = arrearsForBackdatedRevision({
      previousMonthly: 30000,
      revisedMonthly: 60000,
      effectiveFrom: new Date('2026-02-01T00:00:00.000Z'),
      paidPeriods: [period],
      settledKeys: [],
    });
    expect(first.total).toBe(30000);
    const second = arrearsForBackdatedRevision({
      previousMonthly: 60000,
      revisedMonthly: 70000,
      effectiveFrom: new Date('2026-02-01T00:00:00.000Z'),
      paidPeriods: [period],
      settledKeys: first.lines.map(line => line.key),
    });
    expect(second.total).toBe(10000);
    expect(second.lines[0].key).toBe('2026-02:60000:70000');
    expect(formatArrearsPeriodLabel('2026-02')).toBe('Arrears Feb 2026');
  });
});
