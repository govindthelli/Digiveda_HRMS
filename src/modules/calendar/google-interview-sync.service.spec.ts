import { CalendarConnectionStatus, CalendarSyncJobStatus } from '@prisma/client';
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
    attendeeSnapshot: null,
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
      update: jest.fn(),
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
    prisma.interviewCalendarSync.update.mockResolvedValue(syncRow());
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
    expect(google.patchEvent).not.toHaveBeenCalled();
    expect(prisma.interviewCalendarSync.update).not.toHaveBeenCalled();
    expect(prisma.interviewCalendarSync.upsert.mock.calls[1][0].update.externalEventId).toBe('evt-1');
  });

  it('reuses a saved event id instead of inserting again', async () => {
    prisma.interviewCalendarSync.upsert.mockResolvedValue(syncRow({ externalEventId: 'evt-1' }));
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
    expect(google.patchEvent).toHaveBeenNthCalledWith(1, 'evt-1', expect.any(Object), 'none');
    expect(google.patchEvent).toHaveBeenNthCalledWith(2, 'evt-1', expect.any(Object), 'all');
    expect(prisma.interviewCalendarSync.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          attendeeSnapshot: expect.objectContaining({ fingerprint: expect.any(String) }),
        }),
      })
    );
    expect(outcome.status).toBe('SYNCED');
    expect(outcome.meetingLink).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('does not insert a replacement event when a reschedule cannot find the Google event', async () => {
    prisma.interviewCalendarSync.upsert.mockResolvedValue(syncRow({ externalEventId: 'evt-1' }));
    google.getEvent.mockResolvedValue(null);
    google.findEventByInterview.mockResolvedValue(null);

    const outcome = await service.synchronize({ ...command, operation: 'UPDATE' });

    expect(google.insertEvent).not.toHaveBeenCalled();
    expect(outcome.status).toBe('FAILED');
  });

  it('treats an already deleted Google event as a completed cancellation', async () => {
    prisma.interviewCalendarSync.upsert.mockResolvedValue(syncRow({ externalEventId: 'evt-1' }));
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
    expect(google.patchEvent).toHaveBeenCalledTimes(2);
    expect(google.patchEvent).toHaveBeenNthCalledWith(
      1,
      'evt-1',
      expect.objectContaining({ meetRequestId: 'interview-1:meet:2' }),
      'none'
    );
    expect(google.patchEvent).toHaveBeenNthCalledWith(2, 'evt-1', expect.any(Object), 'all');
    expect(outcome.status).toBe('SYNCED');
    expect(outcome.meetingLink).toBe('https://meet.google.com/abc-defg-hij');
    expect(outcome.calendarEventId).toBe('evt-1');
  });

  it('does not replace a Meet link that already succeeded', async () => {
    prisma.interviewCalendarSync.upsert.mockResolvedValue(syncRow({ externalEventId: 'evt-1' }));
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
    expect(google.patchEvent).toHaveBeenNthCalledWith(
      1,
      'evt-1',
      expect.not.objectContaining({ meetRequestId: expect.anything() }),
      'none'
    );
    expect(google.patchEvent).toHaveBeenNthCalledWith(
      2,
      'evt-1',
      expect.not.objectContaining({ meetRequestId: expect.anything() }),
      'all'
    );
    expect(outcome.meetingLink).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('reuses the stored recovery request id instead of allocating another', async () => {
    prisma.interviewCalendarSync.upsert.mockResolvedValue(syncRow());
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
    expect(google.patchEvent).toHaveBeenCalledWith(
      'evt-1',
      expect.objectContaining({ meetRequestId: 'interview-1:meet:2' }),
      'none'
    );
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
    google.patchEvent.mockResolvedValue({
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
    expect(google.patchEvent).toHaveBeenCalledWith('evt-1', expect.any(Object), 'all');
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

    const result = await service.enqueue('interview-1', 'company-1', 'CREATE', 'state-v1');

    expect(result).toMatchObject({ attempts: 3, status: 'RETRY' });
    expect(jobs.update).not.toHaveBeenCalled();
    expect(jobs.create).not.toHaveBeenCalled();
  });

  it('reopens an exhausted job only when an explicit lifecycle enqueue occurs', async () => {
    const jobs = {
      findUnique: jest.fn().mockResolvedValue({
        id: 'job-1',
        status: CalendarSyncJobStatus.FAILED,
        attempts: 5,
        maxAttempts: 5,
      }),
      create: jest.fn(),
      update: jest.fn().mockResolvedValue({ id: 'job-1', status: CalendarSyncJobStatus.PENDING }),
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

    await service.enqueue('interview-1', 'company-1', 'UPDATE', 'state-v2');

    expect(jobs.update).toHaveBeenCalledWith({
      where: { id: 'job-1' },
      data: expect.objectContaining({
        attempts: 0,
        status: CalendarSyncJobStatus.PENDING,
        payload: { interviewId: 'interview-1', operation: 'UPDATE', stateKey: 'state-v2' },
      }),
    });
  });

  it('selects and reclaims stale processing jobs', async () => {
    const staleJob = {
      id: 'job-1',
      status: CalendarSyncJobStatus.PROCESSING,
      attempts: 1,
      maxAttempts: 5,
      lockedAt: new Date(Date.now() - 10 * 60 * 1000),
    };
    const jobs = {
      findMany: jest.fn().mockResolvedValue([staleJob]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const service = new GoogleInterviewSyncService(
      {
        runAsSystem: (callback: () => unknown) => callback(),
        calendarSyncJob: jobs,
      } as any,
      {} as any,
      {} as any
    );

    const claimed = await service.claimDue(10);

    expect(claimed).toEqual([expect.objectContaining({ id: 'job-1', attempts: 2 })]);
    expect(jobs.findMany.mock.calls[0][0].where.OR).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: CalendarSyncJobStatus.PROCESSING,
          lockedAt: expect.objectContaining({ lt: expect.any(Date) }),
        }),
      ])
    );
  });

  it('uses the configured 30-second delay after the first failed attempt', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    const jobs = { update: jest.fn().mockResolvedValue({ id: 'job-1' }) };
    const service = new GoogleInterviewSyncService(
      {
        runAsSystem: (callback: () => unknown) => callback(),
        calendarSyncJob: jobs,
      } as any,
      {} as any,
      {} as any
    );

    await service.failJob('job-1', 'temporary failure', 1, 5);

    expect(jobs.update.mock.calls[0][0].data.nextAttemptAt).toEqual(
      new Date('2026-12-10T00:00:30.000Z')
    );
    jest.useRealTimers();
  });
});
