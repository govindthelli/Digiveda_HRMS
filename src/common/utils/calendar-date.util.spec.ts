import { calendarDateInZone, toCalendarDate } from './calendar-date.util';

const iso = (date: Date) => date.toISOString();

describe('calendar-date util', () => {
  describe('calendarDateInZone', () => {
    // The regression: 12:16 IST on the 25th used to be stored as the 24th, because
    // IST midnight is 18:30Z on the 24th and @db.Date truncates in UTC.
    it('keeps a midday IST instant on its own calendar day', () => {
      expect(iso(calendarDateInZone(new Date('2026-08-25T06:46:32Z'), 'Asia/Kolkata'))).toBe(
        '2026-08-25T00:00:00.000Z'
      );
    });

    it('maps an early-morning IST instant to the same local day, not the UTC one', () => {
      // 00:30 IST on the 25th is still 19:00Z on the 24th.
      expect(iso(calendarDateInZone(new Date('2026-08-24T19:00:00Z'), 'Asia/Kolkata'))).toBe(
        '2026-08-25T00:00:00.000Z'
      );
    });

    it('maps a late-evening IST instant to the same local day', () => {
      // 23:30 IST on the 25th is 18:00Z the same day.
      expect(iso(calendarDateInZone(new Date('2026-08-25T18:00:00Z'), 'Asia/Kolkata'))).toBe(
        '2026-08-25T00:00:00.000Z'
      );
    });

    it('handles negative offsets, where the local day trails UTC', () => {
      // 20:00 on the 24th in New York is 00:00Z on the 25th.
      expect(iso(calendarDateInZone(new Date('2026-08-25T00:00:00Z'), 'America/New_York'))).toBe(
        '2026-08-24T00:00:00.000Z'
      );
    });

    it('is stable across a month boundary — the case that mis-attributed payroll', () => {
      // 09:00 IST on Sept 1 is 03:30Z Sept 1; the old code stored Aug 31, pushing the
      // day into the previous payroll period.
      expect(iso(calendarDateInZone(new Date('2026-09-01T03:30:00Z'), 'Asia/Kolkata'))).toBe(
        '2026-09-01T00:00:00.000Z'
      );
    });
  });

  describe('toCalendarDate', () => {
    it('takes a plain YYYY-MM-DD literally, without shifting it', () => {
      expect(iso(toCalendarDate('2026-08-25', 'Asia/Kolkata'))).toBe('2026-08-25T00:00:00.000Z');
      expect(iso(toCalendarDate('2026-08-25', 'America/New_York'))).toBe(
        '2026-08-25T00:00:00.000Z'
      );
    });

    it('resolves a full timestamp string to its local calendar day', () => {
      expect(iso(toCalendarDate('2026-08-25T06:46:32Z', 'Asia/Kolkata'))).toBe(
        '2026-08-25T00:00:00.000Z'
      );
    });

    it('resolves a Date instance to its local calendar day', () => {
      expect(iso(toCalendarDate(new Date('2026-08-25T06:46:32Z'), 'Asia/Kolkata'))).toBe(
        '2026-08-25T00:00:00.000Z'
      );
    });

    it('rejects an unparseable value rather than silently returning Invalid Date', () => {
      expect(() => toCalendarDate('not-a-date', 'Asia/Kolkata')).toThrow(RangeError);
    });
  });
});
