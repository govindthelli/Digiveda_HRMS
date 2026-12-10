import { buildSelfScheduleSlots } from './self-schedule-availability';

describe('self-schedule availability', () => {
  const now = new Date('2026-06-03T02:00:00.000Z');
  const participants = [
    {
      timeZone: 'Asia/Kolkata',
      workingHours: { startTime: '09:00', endTime: '13:00' },
    },
  ];

  it('builds slots in the company timezone and skips weekends', () => {
    const slots = buildSelfScheduleSlots({
      now,
      durationMinutes: 60,
      timeZone: 'Asia/Kolkata',
      workingDays: { weekends: ['SATURDAY', 'SUNDAY'] },
      bufferMinutes: 0,
      participants,
      busy: [],
      horizonDays: 5,
    });

    expect(slots[0]).toEqual({
      start: '2026-06-03T03:30:00.000Z',
      end: '2026-06-03T04:30:00.000Z',
    });
    expect(slots.some(slot => slot.start.startsWith('2026-06-06'))).toBe(false);
    expect(slots.some(slot => slot.start.startsWith('2026-06-07'))).toBe(false);
  });

  it('keeps a buffer around existing bookings and panel hours', () => {
    const slots = buildSelfScheduleSlots({
      now,
      durationMinutes: 60,
      timeZone: 'Asia/Kolkata',
      bufferMinutes: 30,
      participants: [
        { timeZone: 'Asia/Kolkata', workingHours: { startTime: '09:00', endTime: '18:00' } },
        { timeZone: 'Asia/Kolkata', workingHours: { startTime: '11:00', endTime: '18:00' } },
      ],
      busy: [{ start: new Date('2026-06-03T05:30:00.000Z'), durationMinutes: 60 }],
      horizonDays: 1,
    });

    expect(slots.map(slot => slot.start)).toEqual([
      '2026-06-03T07:30:00.000Z',
      '2026-06-03T08:30:00.000Z',
      '2026-06-03T09:30:00.000Z',
      '2026-06-03T10:30:00.000Z',
      '2026-06-03T11:30:00.000Z',
    ]);
  });
});