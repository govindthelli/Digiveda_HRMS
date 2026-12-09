const IST = 'Asia/Kolkata';

/** Calendar date stored on the posting. @db.Date arrives as UTC midnight. */
export function calendarDateKey(value: Date): string {
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  const day = String(value.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Today's calendar date in India. */
export function istTodayKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Whole days from today (IST) until the due date. Zero means the due date is today. */
export function daysUntilDue(due: Date, now = new Date()): number {
  const today = Date.parse(`${istTodayKey(now)}T00:00:00.000Z`);
  const dueMs = Date.parse(`${calendarDateKey(due)}T00:00:00.000Z`);
  return Math.round((dueMs - today) / 86_400_000);
}

/**
 * The due date itself stays open through 23:59:59 in IST.
 * It is past only after that calendar day has ended in IST.
 */
export function isPastDueDate(due: Date, now = new Date()): boolean {
  return daysUntilDue(due, now) < 0;
}

export function dueDateFromQuery(value: string): Date {
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Error('Invalid due date');
  }
  return new Date(`${day}T00:00:00.000Z`);
}
