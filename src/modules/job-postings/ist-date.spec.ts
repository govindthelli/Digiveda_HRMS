import { daysUntilDue, isPastDueDate } from './ist-date';

describe('IST due date', () => {
  const due = new Date('2026-11-27T00:00:00.000Z');

  it('keeps the due date open through 23:59 IST', () => {
    const almostMidnight = new Date('2026-11-27T18:29:00.000Z');
    expect(daysUntilDue(due, almostMidnight)).toBe(0);
    expect(isPastDueDate(due, almostMidnight)).toBe(false);
  });

  it('treats the next IST day as past the due date', () => {
    const nextDay = new Date('2026-11-27T18:30:00.000Z');
    expect(daysUntilDue(due, nextDay)).toBe(-1);
    expect(isPastDueDate(due, nextDay)).toBe(true);
  });

  it('warns when the due date is within three IST days', () => {
    const today = new Date('2026-11-24T04:00:00.000Z');
    expect(daysUntilDue(due, today)).toBe(3);
  });
});
