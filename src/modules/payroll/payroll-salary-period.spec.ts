import {
  arrearsForBackdatedRevision,
  blendSalaryForPeriod,
  employmentWindow,
  formatArrearsPeriodLabel,
  hasPayrollSalaryForPeriod,
  payrollTaxInstallment,
  projectAnnualEarnings,
  remainingFullSalaryMonths,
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

const TZ = 'Asia/Kolkata';
const decStart = new Date('2026-12-01T00:00:00.000Z');
const decEnd = new Date('2026-12-31T00:00:00.000Z');

function payOf(monthly: number, windowDays: number, periodDays: number, lopDays = 0) {
  return Math.round(monthly * (Math.max(0, windowDays - lopDays) / periodDays) * 100) / 100;
}

describe('employment window proration', () => {
  it('pays 16/31 for a 16 December joiner at 30,000', () => {
    const window = employmentWindow(decStart, decEnd, new Date('2026-12-16T00:00:00.000Z'), null, TZ);
    expect(window).not.toBeNull();
    expect(window!.windowDays).toBe(16);
    expect(window!.periodDays).toBe(31);
    expect(payOf(30000, window!.windowDays, window!.periodDays)).toBe(15483.87);
  });

  it('pays a full month when joining on the first day or leaving on the last day', () => {
    const joinedFirst = employmentWindow(decStart, decEnd, new Date('2026-12-01T00:00:00.000Z'), null, TZ);
    const leftLast = employmentWindow(decStart, decEnd, null, new Date('2026-12-31T00:00:00.000Z'), TZ);
    expect(payOf(30000, joinedFirst!.windowDays, joinedFirst!.periodDays)).toBe(30000);
    expect(payOf(30000, leftLast!.windowDays, leftLast!.periodDays)).toBe(30000);
  });

  it('pays February and a 31-day month from the real calendar length', () => {
    const february = employmentWindow(
      new Date('2026-02-01T00:00:00.000Z'),
      new Date('2026-02-28T00:00:00.000Z'),
      new Date('2026-02-01T00:00:00.000Z'),
      null,
      TZ
    );
    expect(february!.periodDays).toBe(28);
    expect(payOf(30000, february!.windowDays, february!.periodDays)).toBe(30000);
    const march = employmentWindow(
      new Date('2026-03-01T00:00:00.000Z'),
      new Date('2026-03-31T00:00:00.000Z'),
      null,
      new Date('2026-03-15T00:00:00.000Z'),
      TZ
    );
    expect(march!.periodDays).toBe(31);
    expect(march!.windowDays).toBe(15);
  });

  it('excludes employees who left before the period or join after it', () => {
    expect(
      employmentWindow(decStart, decEnd, null, new Date('2026-11-30T00:00:00.000Z'), TZ)
    ).toBeNull();
    expect(
      employmentWindow(decStart, decEnd, new Date('2027-01-01T00:00:00.000Z'), null, TZ)
    ).toBeNull();
  });

  it('clips a revision to the payable window and applies that window once', () => {
    const window = employmentWindow(decStart, decEnd, new Date('2026-12-16T00:00:00.000Z'), null, TZ);
    const blended = blendSalaryForPeriod(
      [salary(30000, '2026-12-01'), salary(60000, '2026-12-21')],
      window!.start,
      window!.end
    );
    // 5 days at 30,000 (16-20 Dec) and 11 days at 60,000.
    expect(blended!.monthlyGross).toBeCloseTo((5 * 30000 + 11 * 60000) / 16, 2);
    expect(payOf(blended!.monthlyGross, window!.windowDays, window!.periodDays)).toBe(26129.03);
  });

  it('deducts undated LOP only inside the window', () => {
    const window = employmentWindow(decStart, decEnd, new Date('2026-12-16T00:00:00.000Z'), null, TZ);
    expect(payOf(30000, window!.windowDays, window!.periodDays, 2)).toBe(13548.39);
    expect(payOf(30000, window!.windowDays, window!.periodDays, 40)).toBe(0);
  });

  it('does not project full salary after the exit month', () => {
    expect(
      remainingFullSalaryMonths({
        runYear: 2026,
        runMonth: 1,
        fiscalYearStartMonth: 4,
        exitYear: 2026,
        exitMonth: 1,
      })
    ).toBe(0);
    expect(
      remainingFullSalaryMonths({ runYear: 2026, runMonth: 1, fiscalYearStartMonth: 4 })
    ).toBe(2);
    expect(
      projectAnnualEarnings({
        paidThisYear: 120000,
        thisMonthEarnings: 15483.87,
        fullMonthlyGross: 30000,
        remainingFullMonths: 0,
      })
    ).toBe(135483.87);
  });

  it('collects the remaining tax over the months left and does not refund an excess', () => {
    expect(payrollTaxInstallment(12000, 2000, 1)).toBe(10000);
    expect(payrollTaxInstallment(12000, 3000, 3)).toBe(3000);
    expect(payrollTaxInstallment(5000, 8000, 2)).toBe(0);
  });
});
