import { readFileSync } from 'fs';
import { join } from 'path';

describe('calendar foundation boundary', () => {
  const interviews = readFileSync(join(__dirname, '../interviews/interviews.service.ts'), 'utf8');
  const calendarRoot = join(__dirname);

  it('keeps the custom webhook beside Google sync and does not call Google from the interview service', () => {
    expect(interviews).toContain('syncCalendarEvent');
    expect(interviews).toContain('sendScheduleNotification');
    expect(interviews).toContain('isGoogleMeet');
    expect(interviews).not.toContain('googleapis.com');
    expect(interviews).not.toContain('graph.microsoft.com');
  });

  it('does not call a calendar event API from the foundation adapters', () => {
    const google = readFileSync(join(calendarRoot, 'adapters/google-calendar.adapter.ts'), 'utf8');
    const microsoft = readFileSync(join(calendarRoot, 'adapters/microsoft-calendar.adapter.ts'), 'utf8');
    expect(google).not.toContain('/calendar/v3/events');
    expect(google).not.toContain('fetch(');
    expect(microsoft).not.toContain('/me/events');
    expect(microsoft).not.toContain('fetch(');
  });
});
