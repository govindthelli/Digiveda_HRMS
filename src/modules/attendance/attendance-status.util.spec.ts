import { deriveAttendanceStatus, isWeeklyOff, policyRulesForDate } from './attendance-status.util';

describe('deriveAttendanceStatus', () => {
  const base = { hasCheckIn: true, hasCheckOut: true, workedMinutes: 480, fullDayMinutes: 480 };

  it('keeps leave, holiday, and weekly off ahead of punches', () => {
    expect(deriveAttendanceStatus({ ...base, onLeave: true })).toBe('ON_LEAVE');
    expect(deriveAttendanceStatus({ ...base, holiday: true })).toBe('HOLIDAY');
    expect(deriveAttendanceStatus({ ...base, weeklyOff: true })).toBe('WEEKEND');
  });

  it('marks a short day as half day and a missing punch as missing', () => {
    expect(deriveAttendanceStatus({ ...base, workedMinutes: 300, halfDayMinutes: 240 })).toBe('HALF_DAY');
    expect(deriveAttendanceStatus({ ...base, hasCheckOut: false, workedMinutes: null })).toBe('MISSING_PUNCH');
    expect(deriveAttendanceStatus({ ...base, hasCheckIn: false })).toBe('ABSENT');
  });

  it('returns the same status when run twice', () => {
    const input = { ...base, workedMinutes: 300, halfDayMinutes: 240 };
    expect(deriveAttendanceStatus(input)).toBe(deriveAttendanceStatus(input));
  });
});

describe('isWeeklyOff', () => {
  it('uses the configured days and defaults to Saturday and Sunday', () => {
    expect(isWeeklyOff(new Date('2026-11-15T00:00:00.000Z'), ['FRIDAY'])).toBe(false);
    expect(isWeeklyOff(new Date('2026-11-13T00:00:00.000Z'), ['FRIDAY'])).toBe(true);
    expect(isWeeklyOff(new Date('2026-11-14T00:00:00.000Z'), undefined)).toBe(true);
  });
});

import { rotationShiftCode } from '../shifts/shifts.service';

describe('policyRulesForDate', () => {
  it('uses the policy only inside its dates', () => {
    const rules = { minimumHours: 9, effectiveFrom: '2026-11-01', effectiveTo: '2026-11-30' };
    expect(policyRulesForDate(rules, new Date('2026-11-16T00:00:00.000Z'))?.minimumHours).toBe(9);
    expect(policyRulesForDate(rules, new Date('2026-12-01T00:00:00.000Z'))).toBeNull();
  });
});

describe('rotationShiftCode', () => {
  it('picks the week slot from the assignment start without a Monday job', () => {
    const code = rotationShiftCode(
      { week1: 'GENDAY', week2: '0002' },
      new Date('2026-11-02T00:00:00.000Z'),
      new Date('2026-11-09T00:00:00.000Z')
    );
    expect(code).toBe('0002');
  });
});
