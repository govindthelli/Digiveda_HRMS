/**
 * Calendar-day helpers for `@db.Date` columns (attendance.date and friends).
 *
 * Postgres stores a DATE with no timezone and truncates whatever instant it is
 * given **in UTC**. So the value written for "the working day D" must be UTC
 * midnight of D — NOT the instant local midnight of D falls on.
 *
 * The distinction is not academic: local midnight in any UTC+ zone is the
 * *previous* UTC day (IST midnight is 18:30Z the day before), so writing it
 * truncates to D-1. That is how every attendance row in an IST deployment came
 * to be stamped a day early, which in turn mis-attributed the first working day
 * of each month to the previous payroll period.
 *
 * `new Date(x).setHours(0, 0, 0, 0)` has exactly the same defect whenever the
 * server process is not running in UTC — use these helpers instead.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Wall-clock y/m/d observed in `timeZone` at `instant`. */
function zonedParts(instant: Date, timeZone: string): { year: number; month: number; day: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(instant);
  const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return { year: value('year'), month: value('month'), day: value('day') };
}

/**
 * UTC midnight of the calendar day `instant` falls on in `timeZone` — the value
 * a `@db.Date` column should receive.
 */
export function calendarDateInZone(instant: Date, timeZone: string): Date {
  const { year, month, day } = zonedParts(instant, timeZone);
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * Normalize a caller-supplied day to the value a `@db.Date` column should hold.
 *
 * A plain `YYYY-MM-DD` names a calendar day outright, so it is taken literally
 * and no timezone is applied — that avoids re-deriving (and shifting) a day the
 * caller already stated. Anything else is an instant, and is resolved to the
 * calendar day it falls on in `timeZone`.
 */
export function toCalendarDate(value: string | Date, timeZone: string): Date {
  if (typeof value === 'string') {
    const match = DATE_ONLY.exec(value.trim());
    if (match) {
      return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    }
  }
  const instant = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(instant.getTime())) {
    throw new RangeError(`Invalid date: ${String(value)}`);
  }
  return calendarDateInZone(instant, timeZone);
}

/** Minimal shape of the Prisma client this resolver needs. */
type EmployeeTimeZoneLookup = {
  employee: {
    findUnique(args: {
      where: { id: string };
      select: { location: { select: { timezone: true } }; company: { select: { timezone: true } } };
    }): Promise<{
      location?: { timezone?: string | null } | null;
      company?: { timezone?: string | null } | null;
    } | null>;
  };
};

export const DEFAULT_ATTENDANCE_TIME_ZONE = 'Asia/Kolkata';

/**
 * The timezone an employee's working day is bucketed in: their location's, else
 * their company's, else the deployment default. Shared so every writer of an
 * attendance-day column agrees on the day boundary — they previously each used
 * `setHours(0, 0, 0, 0)`, which silently means "the server's timezone".
 */
export async function resolveEmployeeCalendarTimeZone(
  prisma: EmployeeTimeZoneLookup,
  employeeId: string
): Promise<string> {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { location: { select: { timezone: true } }, company: { select: { timezone: true } } },
  });
  const candidate = employee?.location?.timezone || employee?.company?.timezone;
  if (!candidate) return DEFAULT_ATTENDANCE_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_ATTENDANCE_TIME_ZONE;
  }
}
