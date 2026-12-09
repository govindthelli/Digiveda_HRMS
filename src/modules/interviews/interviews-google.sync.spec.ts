import { InterviewStatus } from '@prisma/client';
import { InterviewsService } from './interviews.service';

describe('InterviewsService Google sync', () => {
  const interview = {
    id: 'interview-1',
    applicationId: 'app-1',
    round: 'Technical',
    scheduledAt: new Date('2026-12-10T04:30:00.000Z'),
    durationMinutes: 45,
    location: null,
    meetingLink: null,
    videoProvider: 'GOOGLE_MEET',
    calendarEventId: null,
    timeZone: 'Asia/Kolkata',
    interviewerId: 'emp-1',
    panelMembers: [{ interviewerId: 'emp-1', role: 'PRIMARY' }, { interviewerId: 'emp-2', role: 'PANEL' }],
    status: InterviewStatus.SCHEDULED,
    application: {
      candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'candidate@example.com' },
      requisition: { companyId: 'company-1', title: 'Engineer' },
    },
    interviewer: { id: 'emp-1', firstName: 'Grace', lastName: 'Hopper', workEmail: 'interviewer@example.com', companyId: 'company-1' },
  };
  const prisma = {
    interview: {
      findUnique: jest.fn().mockResolvedValue(interview),
      update: jest.fn().mockResolvedValue(interview),
    },
    employee: {
      findMany: jest.fn().mockResolvedValue([
        { firstName: 'Panel', lastName: 'Member', workEmail: 'panel@example.com' },
      ]),
    },
    company: { findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Kolkata' }) },
    emailOutboxJob: { count: jest.fn().mockResolvedValue(0) },
  };
  const notifications = { sendSystemNotification: jest.fn().mockResolvedValue({ emailSent: 1, errors: [] }) };
  const googleSync = {
    synchronize: jest.fn(),
    enqueue: jest.fn(),
    claimDue: jest.fn().mockResolvedValue([]),
    completeJob: jest.fn(),
    failJob: jest.fn(),
  };
  const service = new InterviewsService(prisma as any, notifications as any, googleSync as any);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.interview.findUnique.mockResolvedValue(interview);
    prisma.emailOutboxJob.count.mockResolvedValue(0);
    notifications.sendSystemNotification.mockResolvedValue({ emailSent: 1, errors: [] });
  });

  it('does not send the branded email while Meet is still pending', async () => {
    googleSync.synchronize.mockResolvedValue({
      status: 'PENDING',
      meetingLink: null,
      htmlLink: null,
      calendarEventId: 'evt-1',
      lastError: 'Google Meet link is not ready yet.',
    });

    const result = await (service as any).finishGoogleSync('interview-1', 'CREATE', 'interview-scheduled');

    expect(result.emailNotification).toBeNull();
    expect(notifications.sendSystemNotification).not.toHaveBeenCalled();
    expect(googleSync.enqueue).toHaveBeenCalledWith('interview-1', 'company-1', 'CREATE');
    expect(prisma.interview.update.mock.calls[0][0].data.calendarSyncStatus).toBe('PENDING');
  });

  it('sends the branded email once after a Meet URL exists and skips a retry', async () => {
    googleSync.synchronize.mockResolvedValue({
      status: 'SYNCED',
      meetingLink: 'https://meet.google.com/abc-defg-hij',
      htmlLink: 'https://calendar.google.com/event',
      calendarEventId: 'evt-1',
      lastError: null,
    });

    await (service as any).finishGoogleSync('interview-1', 'CREATE', 'interview-scheduled');
    prisma.emailOutboxJob.count.mockResolvedValue(1);
    await (service as any).finishGoogleSync('interview-1', 'CREATE', 'interview-scheduled', false);

    expect(notifications.sendSystemNotification).toHaveBeenCalledTimes(1);
    const attendees = googleSync.synchronize.mock.calls[0][0].attendees.map((person: { email: string }) => person.email);
    expect(attendees).toEqual(['candidate@example.com', 'interviewer@example.com', 'panel@example.com']);
  });

  it('keeps a cancellation successful when Google delete fails and does not create an event', async () => {
    googleSync.synchronize.mockResolvedValue({
      status: 'FAILED',
      meetingLink: null,
      htmlLink: null,
      calendarEventId: 'evt-1',
      lastError: 'Google request failed.',
    });

    const result = await (service as any).finishGoogleSync('interview-1', 'CANCEL', 'interview-cancelled');

    expect(result.emailNotification.sent).toBe(true);
    expect(googleSync.enqueue).toHaveBeenCalledWith('interview-1', 'company-1', 'CANCEL');
    expect(result.outcome.status).toBe('FAILED');
  });
});
