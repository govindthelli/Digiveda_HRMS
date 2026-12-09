import { CalendarConnectionStatus } from '@prisma/client';
import { GoogleInterviewSyncService, nextMeetRequestId } from './google-interview-sync.service';

const command = {
  interviewId: 'interview-1',
  companyId: 'company-1',
  operation: 'CREATE' as const,
  scheduledAt: new Date('2026-12-10T04:30:00.000Z'),
  durationMinutes: 45,
  timeZone: 'Asia/Kolkata',
  summary: 'Technical: Ada',
  description: 'Engineer',
  attendees: [
    { email: 'candidate@example.com', displayName: 'Ada Lovelace' },
    { email: 'interviewer@example.com', displayName: 'Grace Hopper' },
    { email: 'panel@example.com', displayName: 'Panel' },
  ],
};

function syncRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sync-1',
    externalEventId: null,
    meetingUrl: null,
    htmlLink: null,
    ...overrides,
  };
}

describe('GoogleInterviewSyncService', () => {
  const prisma = {
    runAsSystem: jest.fn((callback: () => unknown) => callback()),
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
    interviewCalendarSync: {
      findUnique: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
    },
    calendarSyncJob: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const connections = {
    findReadyGoogleConnection: jest.fn(),
    accessTokenForGoogle: jest.fn(),
  };
  const google = {
    getEvent: jest.fn(),
    findEventByInterview: jest.fn(),
    insertEvent: jest.fn(),
    patchEvent: jest.fn(),
    deleteEvent: jest.fn(),
  };
  const service = new GoogleInterviewSyncService(prisma as any, connections as any, google as any);

  beforeEach(() => {
    jest.clearAllMocks();
    service.pollDelayMs = 0;
    service.maxPolls = 2;
    connections.findReadyGoogleConnection.mockResolvedValue({
      id: 'conn-1',
      calendarId: 'primary',
      status: CalendarConnectionStatus.ACTIVE,
      refreshTokenCipher: 'enc',
    });
    connections.accessTokenForGoogle.mockResolvedValue('access-1');
    prisma.interviewCalendarSync.findUnique.mockResolvedValue(null);
    prisma.interviewCalendarSync.create.mockResolvedValue(syncRow());
    prisma.interviewCalendarSync.upsert.mockResolvedValue(syncRow());
    prisma.$executeRaw.mockResolvedValue(1);
    prisma.$queryRaw.mockResolvedValue([]);
  });

  it('does not email-ready a pending Meet conference and saves the event id for retry', async () => {
    google.findEventByInterview.mockResolvedValue(null);
    google.insertEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: null,
      conferenceStatus: 'pending',
      etag: null,
    });
    google.getEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: null,
      conferenceStatus: 'pending',
      etag: null,
    });

    const outcome = await service.synchronize(command);

    expect(outcome.status).toBe('PENDING');
    expect(outcome.meetingLink).toBeNull();
    expect(outcome.calendarEventId).toBe('evt-1');
    expect(google.insertEvent).toHaveBeenCalledTimes(1);
    expect(prisma.interviewCalendarSync.upsert.mock.calls[0][0].update.externalEventId).toBe('evt-1');
  });

  it('reuses a saved event id instead of inserting again', async () => {
    prisma.interviewCalendarSync.findUnique.mockResolvedValue(syncRow({ externalEventId: 'evt-1' }));
    google.getEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      conferenceStatus: 'success',
      etag: 'etag',
    });
    google.patchEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      conferenceStatus: 'success',
      etag: 'etag',
    });

    const outcome = await service.synchronize({ ...command, operation: 'UPDATE' });

    expect(google.insertEvent).not.toHaveBeenCalled();
    expect(google.patchEvent).toHaveBeenCalledWith('evt-1', expect.any(Object));
    expect(outcome.status).toBe('SYNCED');
    expect(outcome.meetingLink).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('does not insert a replacement event when a reschedule cannot find the Google event', async () => {
    prisma.interviewCalendarSync.findUnique.mockResolvedValue(syncRow({ externalEventId: 'evt-1' }));
    google.getEvent.mockResolvedValue(null);
    google.findEventByInterview.mockResolvedValue(null);

    const outcome = await service.synchronize({ ...command, operation: 'UPDATE' });

    expect(google.insertEvent).not.toHaveBeenCalled();
    expect(outcome.status).toBe('FAILED');
  });

  it('treats an already deleted Google event as a completed cancellation', async () => {
    prisma.interviewCalendarSync.findUnique.mockResolvedValue(syncRow({ externalEventId: 'evt-1' }));
    google.getEvent.mockResolvedValue(null);
    google.findEventByInterview.mockResolvedValue(null);

    const outcome = await service.synchronize({ ...command, operation: 'CANCEL' });

    expect(google.insertEvent).not.toHaveBeenCalled();
    expect(google.deleteEvent).not.toHaveBeenCalled();
    expect(outcome.status).toBe('CANCELLED');
  });

  it('refuses background sync when the connection cannot refresh', async () => {
    connections.findReadyGoogleConnection.mockResolvedValue(null);

    const outcome = await service.synchronize(command);

    expect(outcome.status).toBe('FAILED');
    expect(google.insertEvent).not.toHaveBeenCalled();
  });

  it('recovers a failed Meet conference by patching the same event once', async () => {
    google.findEventByInterview.mockResolvedValue(null);
    google.insertEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: null,
      conferenceStatus: 'failure',
      conferenceRequestId: 'interview-1',
      etag: null,
    });
    google.patchEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      conferenceStatus: 'success',
      conferenceRequestId: 'interview-1:meet:2',
      etag: null,
    });

    const outcome = await service.synchronize(command);

    expect(google.insertEvent).toHaveBeenCalledTimes(1);
    expect(google.patchEvent).toHaveBeenCalledTimes(1);
    expect(google.patchEvent.mock.calls[0][0]).toBe('evt-1');
    expect(google.patchEvent.mock.calls[0][1].meetRequestId).toBe('interview-1:meet:2');
    expect(outcome.status).toBe('SYNCED');
    expect(outcome.meetingLink).toBe('https://meet.google.com/abc-defg-hij');
    expect(outcome.calendarEventId).toBe('evt-1');
  });

  it('does not replace a Meet link that already succeeded', async () => {
    prisma.interviewCalendarSync.findUnique.mockResolvedValue(syncRow({ externalEventId: 'evt-1' }));
    google.getEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      conferenceStatus: 'success',
      conferenceRequestId: 'interview-1',
      etag: 'etag',
    });
    google.patchEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      conferenceStatus: 'success',
      conferenceRequestId: 'interview-1',
      etag: 'etag',
    });

    const outcome = await service.synchronize({ ...command, operation: 'UPDATE' });

    expect(google.insertEvent).not.toHaveBeenCalled();
    expect(google.patchEvent.mock.calls[0][1].meetRequestId).toBeUndefined();
    expect(outcome.meetingLink).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('reuses the stored recovery request id instead of allocating another', async () => {
    prisma.interviewCalendarSync.findUnique.mockResolvedValue(null);
    prisma.interviewCalendarSync.create.mockResolvedValue(syncRow());
    prisma.$queryRaw.mockResolvedValue([
      { meetRequestId: 'interview-1:meet:2', meetRequestStatus: 'ISSUED' },
    ]);
    google.findEventByInterview.mockResolvedValue(null);
    google.insertEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: null,
      meetUrl: null,
      conferenceStatus: 'failure',
      conferenceRequestId: 'interview-1',
      etag: null,
    });
    google.patchEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: null,
      meetUrl: null,
      conferenceStatus: 'pending',
      conferenceRequestId: 'interview-1:meet:2',
      etag: null,
    });

    await service.synchronize(command);

    expect(google.insertEvent).toHaveBeenCalledTimes(1);
    expect(google.patchEvent.mock.calls[0][1].meetRequestId).toBe('interview-1:meet:2');
  });

  it('does not insert when another worker holds the create claim', async () => {
    prisma.$executeRaw.mockResolvedValueOnce(0);
    google.findEventByInterview.mockResolvedValue(null);

    const outcome = await service.synchronize(command);

    expect(google.insertEvent).not.toHaveBeenCalled();
    expect(outcome.status).toBe('PENDING');
  });

  it('records the Google event id before later steps can fail', async () => {
    google.findEventByInterview.mockResolvedValue(null);
    google.insertEvent.mockResolvedValue({
      id: 'evt-1',
      htmlLink: 'https://calendar.google.com/event',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      conferenceStatus: 'success',
      conferenceRequestId: 'interview-1',
      etag: null,
    });

    await service.synchronize(command);

    const eventSaved = prisma.$executeRaw.mock.calls.some(call =>
      JSON.stringify(call[0]).includes('externalEventId')
    );
    expect(eventSaved).toBe(true);
    expect(google.insertEvent).toHaveBeenCalledTimes(1);
  });
});

describe('nextMeetRequestId', () => {
  it('advances a failed conference request without reusing the ignored id', () => {
    expect(nextMeetRequestId('interview-1', 'interview-1')).toBe('interview-1:meet:2');
    expect(nextMeetRequestId('interview-1', 'interview-1:meet:2')).toBe('interview-1:meet:3');
    expect(nextMeetRequestId('interview-1', 'interview-1:meet:6')).toBeNull();
  });
});

describe('calendar sync job enqueue', () => {
  it('does not reset attempts when the same operation is already retrying', async () => {
    const jobs = {
      findUnique: jest.fn().mockResolvedValue({
        id: 'job-1',
        status: 'RETRY',
        attempts: 3,
        maxAttempts: 5,
      }),
      create: jest.fn(),
      update: jest.fn(),
    };
    const service = new GoogleInterviewSyncService(
      {
        runAsSystem: (callback: () => unknown) => callback(),
        calendarSyncJob: jobs,
        interviewCalendarSync: {},
      } as any,
      { findReadyGoogleConnection: jest.fn() } as any,
      {} as any
    );

    const result = await service.enqueue('interview-1', 'company-1', 'CREATE');

    expect(result).toMatchObject({ attempts: 3, status: 'RETRY' });
    expect(jobs.update).not.toHaveBeenCalled();
    expect(jobs.create).not.toHaveBeenCalled();
  });
});
