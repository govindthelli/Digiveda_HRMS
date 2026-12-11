import { readFileSync } from 'fs';
import { join } from 'path';
import * as handlebars from 'handlebars';
import {
  InterviewEmailViewModel,
  interviewPlainText,
  interviewTemplateContext,
} from './interview-email.viewmodel';

const baseModel: InterviewEmailViewModel = {
  event: 'interview-scheduled',
  candidateName: 'Ada Lovelace',
  jobTitle: 'Backend Engineer',
  interviewRound: 'Technical',
  interviewDate: 'Friday, December 18, 2026',
  startTime: '10:00 AM',
  endTime: '10:45 AM',
  timeZone: 'Asia/Kolkata',
  durationMinutes: 45,
  interviewMode: 'Online – Google Meet',
  interviewerName: 'Grace Hopper',
  interviewerDesignation: 'Engineering Manager',
  panelMembers: ['Lin Chen, Staff Engineer'],
  meetingLink: 'https://meet.google.com/abc-defg-hij',
  calendarEventUrl: 'https://calendar.google.com/event?eid=evt-1',
  location: '',
  instructions: 'Please join five minutes before the scheduled start time.',
  companyName: 'Acme Technologies',
  recruiterName: 'Rita Recruiter',
  recruiterEmail: 'rita@example.com',
  recruiterPhone: '+91 99999 99999',
  replyTo: 'rita@example.com',
  selfScheduleUrl: '',
  rescheduleRequestUrl: '',
  rescheduleInstructions: 'If you need another time, contact the recruitment team.',
};

function renderTemplate(name: 'interview-candidate' | 'interview-panel', model: InterviewEmailViewModel) {
  const source = readFileSync(
    join(__dirname, `../email/templates/${name}.hbs`),
    'utf8'
  );
  return handlebars.compile(source)(
    interviewTemplateContext(model, name === 'interview-candidate' ? 'candidate' : 'internal')
  );
}

describe('professional interview email view model', () => {
  it('renders distinct Meet and Calendar actions with complete candidate details', () => {
    const html = renderTemplate('interview-candidate', baseModel);

    expect(html).toContain('Interview confirmed');
    expect(html).toContain('Backend Engineer');
    expect(html).toContain('Technical');
    expect(html).toContain('10:00 AM–10:45 AM (Asia/Kolkata)');
    expect(html).toContain('Online – Google Meet');
    expect(html).toContain('Grace Hopper, Engineering Manager');
    expect(html).toContain('href="https://meet.google.com/abc-defg-hij"');
    expect(html).toContain('Join Google Meet');
    expect(html).toContain('href="https://calendar.google.com/event?eid&#x3D;evt-1"');
    expect(html).toContain('View Calendar event');
    expect(html).toContain('Rita Recruiter');
    expect(html).toContain('contact the recruitment team');
  });

  it('renders an internal panel message from the same persisted-data model', () => {
    const html = renderTemplate('interview-panel', baseModel);

    expect(html).toContain('Hello interview team');
    expect(html).toContain('Ada Lovelace');
    expect(html).toContain('Lin Chen, Staff Engineer');
    expect(html).toContain('Join Google Meet');
  });

  it('does not claim a Meet or Calendar link exists for an offline interview', () => {
    const offline = {
      ...baseModel,
      interviewMode: 'In person',
      meetingLink: '',
      calendarEventUrl: '',
      location: 'Conference Room 3',
    };
    const html = renderTemplate('interview-candidate', offline);
    const text = interviewPlainText(offline, 'candidate');

    expect(html).toContain('In person');
    expect(html).toContain('Conference Room 3');
    expect(html).not.toContain('Join Google Meet');
    expect(html).not.toContain('View Calendar event');
    expect(text).not.toContain('Join Google Meet:');
    expect(text).not.toContain('Calendar event:');
  });

  it('uses the same start, end, timezone and links in plain text', () => {
    const text = interviewPlainText(baseModel, 'candidate');

    expect(text).toContain('Time: 10:00 AM–10:45 AM');
    expect(text).toContain('Time zone: Asia/Kolkata');
    expect(text).toContain('Duration: 45 minutes');
    expect(text).toContain('Join Google Meet: https://meet.google.com/abc-defg-hij');
    expect(text).toContain('Calendar event: https://calendar.google.com/event?eid=evt-1');
  });

  it('suppresses stale join actions in a cancellation email', () => {
    const html = renderTemplate('interview-candidate', {
      ...baseModel,
      event: 'interview-cancelled',
    });

    expect(html).toContain('Interview cancelled');
    expect(html).not.toContain('Join Google Meet');
    expect(html).not.toContain('View Calendar event');
  });
});
