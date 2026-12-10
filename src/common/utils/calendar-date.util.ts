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

function zonedClock(instant: Date, timeZone: string): { hour: number; minute: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(instant);
  const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return { hour: value('hour'), minute: value('minute') };
}

function clockMinutes(value: string | null | undefined): number | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return undefined;
  return hour * 60 + minute;
}

/**
 * Attendance day for a punch. A night shift that crosses midnight is stored on
 * the shift's start date, so a 01:00 punch on a 22:00–06:00 shift belongs to
 * the previous calendar day in `timeZone`.
 */
export function shiftAttendanceDate(
  instant: Date,
  timeZone: string,
  shift?: {
    startTime?: string | null;
    endTime?: string | null;
    isCrossDayShift?: boolean | null;
    isNightShift?: boolean | null;
  } | null
): Date {
  const calendar = calendarDateInZone(instant, timeZone);
  const start = clockMinutes(shift?.startTime);
  const end = clockMinutes(shift?.endTime);
  if (start === undefined || end === undefined) return calendar;
  const crosses = Boolean(shift?.isCrossDayShift || shift?.isNightShift) || end <= start;
  if (!crosses) return calendar;
  const clock = zonedClock(instant, timeZone);
  const minutes = clock.hour * 60 + clock.minute;
  if (minutes < end) {
    return new Date(calendar.getTime() - 24 * 60 * 60 * 1000);
  }
  return calendar;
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
