const FALLBACK_TIME_ZONE = 'Asia/Kolkata';

/** Calendar date YYYY-MM-DD in the company timezone. Invalid zones use Asia/Kolkata. */
export function companyCivilDate(timeZone: string | null | undefined, instant = new Date()): string {
  const zone = timeZone?.trim() || FALLBACK_TIME_ZONE;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: FALLBACK_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant);
  }
}

/** Civil date stored in a PostgreSQL date column (UTC calendar date, not a zoned instant). */
export function storedCivilDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function addCivilDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day));
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function sameMonthDay(leftIso: string, rightIso: string): boolean {
  return leftIso.slice(5) === rightIso.slice(5);
}

export function civilDateAsUtc(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}
