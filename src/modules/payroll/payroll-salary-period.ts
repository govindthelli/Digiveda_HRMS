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

/** Calendar date in the company timezone, `YYYY-MM-DD`. */
export function calendarDateKey(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const year = parts.find(part => part.type === 'year')?.value ?? '0000';
  const month = parts.find(part => part.type === 'month')?.value ?? '01';
  const day = parts.find(part => part.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function utcDateFromCalendarKey(key: string) {
  return new Date(`${key}T00:00:00.000Z`);
}

/**
 * Payable window inside the pay period. Missing joining date means the employee
 * was already employed. Missing last working date means they work through period end.
 * Returns null when the window is empty.
 */
export function employmentWindow(
  periodStart: Date,
  periodEnd: Date,
  joining: Date | null | undefined,
  lastWorking: Date | null | undefined,
  timeZone: string
) {
  const periodStartKey = calendarDateKey(periodStart, timeZone);
  const periodEndKey = calendarDateKey(periodEnd, timeZone);
  const startKey = joining
    ? maxCalendarKey(calendarDateKey(joining, timeZone), periodStartKey)
    : periodStartKey;
  const endKey = lastWorking
    ? minCalendarKey(calendarDateKey(lastWorking, timeZone), periodEndKey)
    : periodEndKey;
  if (startKey > endKey) {
    return null;
  }
  const start = utcDateFromCalendarKey(startKey);
  const end = utcDateFromCalendarKey(endKey);
  return {
    start,
    end,
    windowDays: inclusiveDays(start, end),
    periodDays: inclusiveDays(utcDateFromCalendarKey(periodStartKey), utcDateFromCalendarKey(periodEndKey)),
  };
}

export function inactiveLastWorkingCoversPeriod(
  lastWorking: Date,
  periodStart: Date,
  timeZone: string
) {
  return calendarDateKey(lastWorking, timeZone) >= calendarDateKey(periodStart, timeZone);
}

export function calendarDateFallsInPeriod(
  value: Date,
  periodStart: Date,
  periodEnd: Date,
  timeZone: string
) {
  const key = calendarDateKey(value, timeZone);
  return key >= calendarDateKey(periodStart, timeZone) && key <= calendarDateKey(periodEnd, timeZone);
}

/**
 * Full salary months after this run and before financial-year end.
 * The exit month is not a full month, and nothing is projected after exit.
 */
export function remainingFullSalaryMonths(input: {
  runYear: number;
  runMonth: number;
  fiscalYearStartMonth: number;
  exitYear?: number | null;
  exitMonth?: number | null;
}) {
  const fiscalStart = input.fiscalYearStartMonth >= 1 && input.fiscalYearStartMonth <= 12
    ? input.fiscalYearStartMonth
    : 4;
  const endMonth = fiscalStart === 1 ? 12 : fiscalStart - 1;
  const endYear = input.runMonth >= fiscalStart ? input.runYear + 1 : input.runYear;
  let year = input.runYear;
  let month = input.runMonth;
  let count = 0;
  for (let step = 0; step < 12; step += 1) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    if (year > endYear || (year === endYear && month > endMonth)) {
      break;
    }
    if (
      input.exitYear &&
      input.exitMonth &&
      (year > input.exitYear || (year === input.exitYear && month >= input.exitMonth))
    ) {
      break;
    }
    count += 1;
  }
  return count;
}

/** This month's tax. Never negative when too much was already deducted. */
export function payrollTaxInstallment(
  annualTax: number,
  alreadyDeducted: number,
  remainingPayrollMonths: number
) {
  const months = Math.max(1, remainingPayrollMonths);
  const installment = (annualTax - alreadyDeducted) / months;
  return Math.max(0, Math.round(installment * 100) / 100);
}

/** Paid FY earnings + this month + full salary for later full months. */
export function projectAnnualEarnings(input: {
  paidThisYear: number;
  thisMonthEarnings: number;
  fullMonthlyGross: number;
  remainingFullMonths: number;
}) {
  return (
    input.paidThisYear +
    input.thisMonthEarnings +
    input.fullMonthlyGross * Math.max(0, input.remainingFullMonths)
  );
}

function maxCalendarKey(left: string, right: string) {
  return left > right ? left : right;
}

function minCalendarKey(left: string, right: string) {
  return left < right ? left : right;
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
