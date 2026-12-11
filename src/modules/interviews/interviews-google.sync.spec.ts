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
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue(interview),
    },
    employee: {
      findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', companyId: 'company-1', isActive: true }),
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
    expect(googleSync.enqueue).toHaveBeenCalledWith(
      'interview-1',
      'company-1',
      'CREATE',
      expect.any(String)
    );
    expect(prisma.interview.update.mock.calls[0][0].data.calendarSyncStatus).toBe('PENDING');
  });

  it('sends the branded email once after a Meet URL exists and skips a retry', async () => {
    const syncedInterview = {
      ...interview,
      meetingLink: 'https://meet.google.com/abc-defg-hij',
      calendarHtmlLink: 'https://calendar.google.com/event',
      calendarEventId: 'evt-1',
      application: {
        ...interview.application,
        requisition: {
          ...interview.application.requisition,
          recruiterId: null,
          requester: null,
          company: {
            name: 'Acme Technologies',
            email: 'recruitment@example.com',
            phone: '+91 99999 99999',
            timezone: 'Asia/Kolkata',
            settings: null,
          },
        },
      },
      interviewer: {
        ...interview.interviewer,
        designation: { name: 'Engineering Manager' },
      },
    };
    prisma.interview.findUnique.mockResolvedValueOnce(interview).mockResolvedValue(syncedInterview);
    prisma.interview.update.mockResolvedValue(syncedInterview);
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

    expect(notifications.sendSystemNotification).toHaveBeenCalledTimes(2);
    expect(notifications.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        emailRecipients: ['candidate@example.com'],
        emailTemplate: 'interview-candidate',
        recipientPolicy: 'PAYLOAD_ONLY',
        templateVariables: expect.objectContaining({
          meetingLink: 'https://meet.google.com/abc-defg-hij',
          calendarEventUrl: 'https://calendar.google.com/event',
          interviewRound: 'Technical',
          timeZone: 'Asia/Kolkata',
          interviewerDesignation: 'Engineering Manager',
        }),
      })
    );
    expect(notifications.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        emailRecipients: ['interviewer@example.com', 'panel@example.com'],
        emailTemplate: 'interview-panel',
        recipientPolicy: 'PAYLOAD_ONLY',
      })
    );
    const attendees = googleSync.synchronize.mock.calls[0][0].attendees.map((person: { email: string }) => person.email);
    expect(attendees).toEqual(['candidate@example.com', 'interviewer@example.com', 'panel@example.com']);
  });

  it('routes generic Google schedule updates through the existing Google event', async () => {
    const movedAt = new Date('2027-01-10T04:30:00.000Z');
    const existingGoogleInterview = { ...interview, calendarEventId: 'evt-1' };
    const moved = {
      ...existingGoogleInterview,
      scheduledAt: movedAt,
      status: InterviewStatus.RESCHEDULED,
    };
    prisma.interview.findUnique.mockResolvedValueOnce(existingGoogleInterview).mockResolvedValue(moved);
    prisma.interview.update.mockResolvedValue(moved);
    googleSync.synchronize.mockResolvedValue({
      status: 'SYNCED',
      meetingLink: 'https://meet.google.com/abc-defg-hij',
      htmlLink: 'https://calendar.google.com/event',
      calendarEventId: 'evt-1',
      lastError: null,
    });

    await service.update(
      'interview-1',
      { scheduledAt: movedAt.toISOString() } as any,
      { companyId: 'company-1', role: { code: 'HR_ADMIN' } } as any
    );

    expect(googleSync.synchronize).toHaveBeenCalledWith(
      expect.objectContaining({
        interviewId: 'interview-1',
        operation: 'UPDATE',
        scheduledAt: movedAt,
      })
    );
    expect(prisma.interview.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scheduledAt: movedAt,
          status: InterviewStatus.RESCHEDULED,
          reminderSentAt: null,
        }),
      })
    );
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
    expect(googleSync.enqueue).toHaveBeenCalledWith(
      'interview-1',
      'company-1',
      'CANCEL',
      expect.any(String)
    );
    expect(result.outcome.status).toBe('FAILED');
  });

  it('clears stale interview calendar links after Google cancellation succeeds', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      ...interview,
      meetingLink: 'https://meet.google.com/old-link',
      calendarEventId: 'evt-1',
      calendarHtmlLink: 'https://calendar.google.com/old-event',
      status: InterviewStatus.CANCELLED,
    });
    googleSync.synchronize.mockResolvedValue({
      status: 'CANCELLED',
      meetingLink: null,
      htmlLink: null,
      calendarEventId: 'evt-1',
      lastError: null,
    });

    await (service as any).finishGoogleSync('interview-1', 'CANCEL', 'interview-cancelled');

    expect(prisma.interview.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          meetingLink: null,
          calendarEventId: null,
          calendarHtmlLink: null,
          calendarSyncStatus: 'CANCELLED',
        }),
      })
    );
  });

  it('completes an outdated calendar job without calling Google', async () => {
    googleSync.claimDue.mockResolvedValue([
      {
        id: 'job-1',
        interviewId: 'interview-1',
        operation: 'UPDATE',
        attempts: 1,
        maxAttempts: 5,
        payload: { interviewId: 'interview-1', operation: 'UPDATE', stateKey: 'old-state' },
      },
    ]);

    const result = await service.dispatchDueCalendarJobs();

    expect(result).toEqual({ considered: 1, synced: 0, failed: 0, superseded: 1 });
    expect(googleSync.synchronize).not.toHaveBeenCalled();
    expect(googleSync.completeJob).toHaveBeenCalledWith('job-1');
    expect(googleSync.failJob).not.toHaveBeenCalled();
  });
});
