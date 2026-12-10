const DAY_MS = 24 * 60 * 60 * 1000;

/** Prisma `employee.salaries` filter used by payroll compute (Step 2). */
export const payrollEmployeeSalaryWhere = {
  approvalStatus: 'APPROVED' as const,
};

export type PeriodSalary = {
  id?: string;
  monthlyGross: number | { toString(): string };
  effectiveFrom?: Date | string | null;
  effectiveTo?: Date | string | null;
  approvalStatus?: string | null;
  isCurrent?: boolean | null;
  components?: Array<{
    monthlyAmount: number | { toString(): string };
    component?: { code?: string | null };
    [key: string]: unknown;
  }>;
};

type PeriodComponent = NonNullable<PeriodSalary['components']>[number];

export function inclusiveDays(start: Date, end: Date) {
  const diff = Math.abs(end.getTime() - start.getTime());
  return Math.ceil(diff / DAY_MS) + 1;
}

/** Settled-arrears idempotency key: period plus the salary pair that was already paid. */
export function arrearsSettledKey(
  periodKey: string,
  previousMonthly: number,
  revisedMonthly: number
) {
  return `${periodKey}:${previousMonthly}:${revisedMonthly}`;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Human-readable arrears label for payslips (e.g. "Arrears Feb 2026"). */
export function formatArrearsPeriodLabel(periodKey: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!match) {
    return `Arrears ${periodKey}`;
  }
  const month = Number(match[2]);
  const year = match[1];
  const name = MONTHS[month - 1];
  return name ? `Arrears ${name} ${year}` : `Arrears ${periodKey}`;
}

function asDate(value: Date | string | null | undefined, fallback: Date) {
  if (!value) return fallback;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date;
}

export function approvedSalariesForPeriod<T extends PeriodSalary>(
  salaries: T[],
  periodStart: Date,
  periodEnd: Date
) {
  return salaries
    .filter(salary => !salary.approvalStatus || salary.approvalStatus === 'APPROVED')
    .filter(salary => {
      const from = asDate(salary.effectiveFrom, new Date(0));
      const to = salary.effectiveTo ? asDate(salary.effectiveTo, periodEnd) : null;
      return from.getTime() <= periodEnd.getTime() && (!to || to.getTime() >= periodStart.getTime());
    })
    .sort(
      (left, right) =>
        asDate(left.effectiveFrom, new Date(0)).getTime() -
        asDate(right.effectiveFrom, new Date(0)).getTime()
    );
}

/**
 * When no APPROVED row overlaps the pay period (common when effectiveFrom is set to a future
 * revision date but isCurrent stayed on the only row), use the current APPROVED assignment.
 */
export function fallbackApprovedSalaryForPeriod<T extends PeriodSalary>(salaries: T[]) {
  const approved = salaries.filter(
    salary => !salary.approvalStatus || salary.approvalStatus === 'APPROVED'
  );
  if (!approved.length) {
    return null;
  }
  const current = approved.find(salary => salary.isCurrent === true);
  if (current) {
    return current;
  }
  return approved
    .slice()
    .sort(
      (left, right) =>
        asDate(right.effectiveFrom, new Date(0)).getTime() -
        asDate(left.effectiveFrom, new Date(0)).getTime()
    )[0];
}

export function hasPayrollSalaryForPeriod(
  salaries: PeriodSalary[],
  periodStart: Date,
  periodEnd: Date
) {
  if (approvedSalariesForPeriod(salaries, periodStart, periodEnd).length > 0) {
    return true;
  }
  return fallbackApprovedSalaryForPeriod(salaries) !== null;
}

/** Day-weighted monthly gross and component amounts for the pay period. */
export function blendSalaryForPeriod<T extends PeriodSalary>(
  salaries: T[],
  periodStart: Date,
  periodEnd: Date
) {
  const covering = approvedSalariesForPeriod(salaries, periodStart, periodEnd);
  const totalDays = inclusiveDays(periodStart, periodEnd);
  if (totalDays <= 0) return null;
  const fallbackRow =
    covering.length === 0 ? fallbackApprovedSalaryForPeriod(salaries) : null;
  const salaryRows = covering.length ? covering : fallbackRow ? [fallbackRow] : [];
  if (!salaryRows.length) return null;

  if (fallbackRow && salaryRows.length === 1) {
    const salary = salaryRows[0];
    const monthlyGross = Number(salary.monthlyGross);
    const components = new Map<string, { days: number; amount: number; sample: PeriodComponent }>();
    for (const component of salary.components || []) {
      const code = component.component?.code || `component-${components.size}`;
      components.set(code, {
        days: totalDays,
        amount: Number(component.monthlyAmount) * totalDays,
        sample: component,
      });
    }
    return {
      monthlyGross,
      components: [...components.values()].map(entry => ({
        ...entry.sample,
        monthlyAmount: entry.amount / totalDays,
      })),
    };
  }

  let weightedGross = 0;
  const components = new Map<string, { days: number; amount: number; sample: PeriodComponent }>();

  salaryRows.forEach((salary, index) => {
    const from = asDate(salary.effectiveFrom, periodStart);
    const nextFrom = salaryRows[index + 1]
      ? asDate(salaryRows[index + 1].effectiveFrom, periodEnd)
      : null;
    const segmentStart = from.getTime() > periodStart.getTime() ? from : periodStart;
    let segmentEnd = periodEnd;
    if (salary.effectiveTo) {
      const to = asDate(salary.effectiveTo, periodEnd);
      if (to.getTime() < segmentEnd.getTime()) segmentEnd = to;
    }
    if (nextFrom && nextFrom.getTime() <= segmentEnd.getTime()) {
      segmentEnd = new Date(nextFrom.getTime() - DAY_MS);
    }
    if (segmentEnd.getTime() < segmentStart.getTime()) return;
    const days = inclusiveDays(segmentStart, segmentEnd);
    weightedGross += Number(salary.monthlyGross) * days;
    for (const component of salary.components || []) {
      const code = component.component?.code || `component-${components.size}`;
      const current = components.get(code) || { days: 0, amount: 0, sample: component };
      current.amount += Number(component.monthlyAmount) * days;
      current.days += days;
      components.set(code, current);
    }
  });

  return {
    monthlyGross: weightedGross / totalDays,
    components: [...components.values()].map(entry => ({
      ...entry.sample,
      monthlyAmount: entry.amount / totalDays,
    })),
  };
}

export function arrearsForBackdatedRevision(input: {
  previousMonthly: number;
  revisedMonthly: number;
  effectiveFrom: Date;
  paidPeriods: Array<{ key: string; start: Date; end: Date }>;
  settledKeys: string[];
}) {
  const lines: Array<{ key: string; amount: number }> = [];
  for (const period of input.paidPeriods) {
    const settledKey = arrearsSettledKey(
      period.key,
      input.previousMonthly,
      input.revisedMonthly
    );
    if (input.settledKeys.includes(settledKey)) continue;
    if (input.effectiveFrom.getTime() > period.end.getTime()) continue;
    const totalDays = inclusiveDays(period.start, period.end);
    const segmentStart =
      input.effectiveFrom.getTime() > period.start.getTime() ? input.effectiveFrom : period.start;
    if (segmentStart.getTime() > period.end.getTime() || totalDays <= 0) continue;
    const days = inclusiveDays(segmentStart, period.end);
    const amount = ((input.revisedMonthly - input.previousMonthly) * days) / totalDays;
    if (amount === 0) continue;
    lines.push({
      key: settledKey,
      amount: Math.round(amount * 100) / 100,
    });
  }
  const total = Math.round(lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;
  return { total, lines };
}
