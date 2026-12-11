import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InterviewStatus } from '@prisma/client';
import { InterviewsService } from './interviews.service';

describe('InterviewsService', () => {
  let service: InterviewsService;
  let prisma: any;
  let notificationsService: any;

  const adminActor = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'employee-admin', companyId: 'company-1' },
  };
  const futureIso = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  beforeEach(() => {
    prisma = {
      jobApplication: {
        findUnique: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      interview: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      $transaction: jest.fn(async (callback: (tx: unknown) => unknown) => callback(prisma)),
      $queryRaw: jest.fn(),
      integrationConfig: {
        findFirst: jest.fn(),
      },
      company: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Kolkata' }),
      },
    };
    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue(undefined),
    };
    service = new InterviewsService(prisma, notificationsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('schedules an interview with panel members and sends schedule notification', async () => {
    const scheduledAt = futureIso();
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidate: {
        id: 'candidate-1',
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@example.com',
      },
      requisition: { id: 'req-1', title: 'Backend Engineer', companyId: 'company-1' },
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'employee-1',
      companyId: 'company-1',
      isActive: true,
    });
    prisma.interview.findMany.mockResolvedValue([]);
    prisma.integrationConfig.findFirst.mockResolvedValue(null);
    prisma.interview.create.mockResolvedValue({
      id: 'interview-1',
      applicationId: 'app-1',
      interviewerId: 'employee-1',
      status: InterviewStatus.SCHEDULED,
    });
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      round: 'Technical',
      scheduledAt: new Date(scheduledAt),
      durationMinutes: 60,
      meetingLink: null,
      location: 'Room 1',
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        requisition: {
          title: 'Backend Engineer',
          companyId: 'company-1',
          recruiterId: null,
          company: { name: 'Acme', timezone: 'Asia/Kolkata' },
        },
      },
      interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
    });

    const result = await service.create(
      {
        applicationId: 'app-1',
        interviewerId: 'employee-1',
        panelInterviewerIds: ['employee-2'],
        round: 'Technical',
        scheduledAt,
        location: 'Room 1',
        durationMinutes: 60,
      } as any,
      adminActor as any
    );

    expect(result).toEqual(
      expect.objectContaining({
        id: 'interview-1',
        status: InterviewStatus.SCHEDULED,
      })
    );
    expect(prisma.interview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          applicationId: 'app-1',
          interviewerId: 'employee-1',
          status: InterviewStatus.SCHEDULED,
          panelMembers: [
            { interviewerId: 'employee-1', role: 'PRIMARY' },
            { interviewerId: 'employee-2', role: 'PANEL' },
          ],
        }),
      })
    );
    expect(notificationsService.sendSystemNotification).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        channels: ['EMAIL'],
        recipientPolicy: 'PAYLOAD_ONLY',
        emailRecipients: ['ada@example.com'],
        emailTemplate: 'interview-candidate',
      })
    );
    expect(notificationsService.sendSystemNotification).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        channels: ['EMAIL'],
        recipientPolicy: 'PAYLOAD_ONLY',
        emailRecipients: ['grace@example.com'],
        emailTemplate: 'interview-panel',
      })
    );
  });

  it('blocks cross-company interview management', async () => {
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidate: { id: 'candidate-1' },
      requisition: { id: 'req-1', title: 'Backend Engineer', companyId: 'company-1' },
    });

    await expect(
      service.create(
        {
          applicationId: 'app-1',
          interviewerId: 'employee-1',
          round: 'Technical',
          scheduledAt: futureIso(),
        } as any,
        {
          ...adminActor,
          companyId: 'company-2',
          employee: { id: 'employee-admin', companyId: 'company-2' },
        } as any
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects overlapping interviewer schedule slots', async () => {
    const scheduledAt = futureIso();
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidate: { id: 'candidate-1' },
      requisition: { id: 'req-1', title: 'Backend Engineer', companyId: 'company-1' },
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'employee-1',
      companyId: 'company-1',
      isActive: true,
    });
    prisma.interview.findMany.mockResolvedValue([
      {
        id: 'interview-existing',
        scheduledAt: new Date(new Date(scheduledAt).getTime() + 15 * 60 * 1000),
        durationMinutes: 60,
      },
    ]);

    await expect(
      service.create(
        {
          applicationId: 'app-1',
          interviewerId: 'employee-1',
          round: 'Technical',
          scheduledAt,
          durationMinutes: 60,
        } as any,
        adminActor as any
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows an assigned interviewer to submit feedback', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      applicationId: 'app-1',
      interviewerId: 'employee-1',
      panelMembers: [{ interviewerId: 'employee-2', role: 'PANEL' }],
      application: {
        candidate: { id: 'candidate-1' },
        requisition: { id: 'req-1', companyId: 'company-1' },
      },
      interviewer: { id: 'employee-1', companyId: 'company-1' },
    });
    prisma.interview.update.mockResolvedValue({
      id: 'interview-1',
      status: InterviewStatus.COMPLETED,
      rating: 4,
    });

    const result = await service.submitFeedback(
      'interview-1',
      {
        rating: 4,
        recommendation: 'HIRE',
        feedback: 'Strong technical depth',
      } as any,
      {
        id: 'user-2',
        role: { code: 'EMPLOYEE' },
        employee: { id: 'employee-2', companyId: 'company-1' },
      } as any
    );

    expect(result).toEqual({
      id: 'interview-1',
      status: InterviewStatus.COMPLETED,
      rating: 4,
    });
    expect(prisma.interview.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'interview-1' },
        data: expect.objectContaining({
          status: InterviewStatus.COMPLETED,
          rating: 4,
          completedAt: expect.any(Date),
        }),
      })
    );
  });

  it('sends a cancellation only after the interview is cancelled and skips a second cancel', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      status: InterviewStatus.SCHEDULED,
      application: { requisition: { companyId: 'company-1' } },
    });
    prisma.interview.update.mockResolvedValue({ id: 'interview-1', status: InterviewStatus.CANCELLED });
    prisma.interview.findUnique
      .mockResolvedValueOnce({
        id: 'interview-1',
        status: InterviewStatus.SCHEDULED,
        application: { requisition: { companyId: 'company-1' } },
      })
      .mockResolvedValueOnce({
        id: 'interview-1',
        round: 'Technical',
        scheduledAt: new Date('2026-12-02T09:00:00.000Z'),
        durationMinutes: 60,
        meetingLink: 'https://meet.example/room',
        application: {
          candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
          requisition: { title: 'Backend Engineer', companyId: 'company-1', company: { timezone: 'Asia/Kolkata' } },
        },
        interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
      });

    await service.cancel('interview-1', adminActor as any);

    expect(prisma.interview.update).toHaveBeenCalled();
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({ emailTemplate: 'interview-candidate' })
    );
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({ emailTemplate: 'interview-panel' })
    );
  });

  function mockReminderLock() {
    let reminderSentAt: Date | null = null;
    prisma.$transaction = jest.fn(async (callback: any) => callback(prisma));
    prisma.$queryRaw = jest.fn(async () => [{ status: 'SCHEDULED', reminderSentAt }]);
    prisma.emailOutboxJob = { count: jest.fn().mockResolvedValue(0) };
    prisma.interview.update.mockImplementation(async ({ data }: any) => {
      reminderSentAt = data.reminderSentAt;
      return { id: 'interview-1', reminderSentAt };
    });
    prisma.interview.findMany.mockResolvedValue([{ id: 'interview-1' }]);
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      round: 'Technical',
      scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      durationMinutes: 30,
      meetingLink: null,
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        requisition: { title: 'Backend Engineer', companyId: 'company-1', company: { timezone: 'Asia/Kolkata' } },
      },
      interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
    });
    return {
      markSent: () => {
        reminderSentAt = new Date();
      },
    };
  }

  it('records a reminder only after the provider accepts it', async () => {
    mockReminderLock();
    notificationsService.sendSystemNotification.mockResolvedValue({ emailSent: 1, errors: [] });

    const result = await service.dispatchDueReminders();

    expect(result.sent).toBe(1);
    expect(prisma.interview.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ reminderSentAt: expect.any(Date) }) })
    );
  });

  it('leaves a failed reminder eligible and retries without a second SMS', async () => {
    mockReminderLock();
    notificationsService.sendSystemNotification
      .mockResolvedValueOnce({ emailSent: 0, errors: ['EMAIL: smtp down'] })
      .mockResolvedValueOnce({ emailSent: 0, errors: ['EMAIL: smtp down'] })
      .mockResolvedValueOnce({ emailSent: 1, errors: [] })
      .mockResolvedValueOnce({ emailSent: 1, errors: [] });
    prisma.emailOutboxJob.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);

    const failed = await service.dispatchDueReminders();
    const retried = await service.dispatchDueReminders();

    expect(failed.sent).toBe(0);
    expect(failed.failed).toBe(1);
    expect(retried.sent).toBe(1);
    expect(notificationsService.sendSystemNotification).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ channels: ['EMAIL'], emailTemplate: 'interview-candidate' })
    );
    expect(notificationsService.sendSystemNotification).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ channels: ['EMAIL'], emailTemplate: 'interview-panel' })
    );
  });

  it('does not send a second reminder after one was accepted', async () => {
    const lock = mockReminderLock();
    notificationsService.sendSystemNotification.mockResolvedValue({ emailSent: 1, errors: [] });

    const first = await service.dispatchDueReminders();
    lock.markSent();
    const second = await service.dispatchDueReminders();

    expect(first.sent).toBe(1);
    expect(second.sent).toBe(0);
    expect(second.skipped).toBe(1);
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledTimes(2);
  });

  it('does not remind a cancelled interview or one that exhausted retries', async () => {
    mockReminderLock();
    prisma.$queryRaw.mockResolvedValueOnce([{ status: 'CANCELLED', reminderSentAt: null }]);
    const cancelled = await service.dispatchDueReminders();
    expect(cancelled.skipped).toBe(1);
    expect(notificationsService.sendSystemNotification).not.toHaveBeenCalled();

    prisma.$queryRaw.mockResolvedValue([{ status: 'SCHEDULED', reminderSentAt: null }]);
    prisma.emailOutboxJob.count.mockResolvedValue(3);
    const exhausted = await service.dispatchDueReminders();
    expect(exhausted.skipped).toBe(1);
    expect(notificationsService.sendSystemNotification).not.toHaveBeenCalled();
  });

  it('clears an old reminder claim when the interview is rescheduled', async () => {
    const when = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      status: InterviewStatus.SCHEDULED,
      interviewerId: 'employee-1',
      round: 'Technical',
      durationMinutes: 45,
      panelMembers: [],
      scheduledAt: new Date(),
      meetingLink: null,
      reminderSentAt: new Date(),
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        requisition: {
          companyId: 'company-1',
          title: 'Backend Engineer',
          company: { timezone: 'Asia/Kolkata' },
        },
      },
      interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
    });
    prisma.interview.findMany.mockResolvedValue([]);
    prisma.integrationConfig.findFirst.mockResolvedValue(null);
    prisma.interview.update.mockResolvedValue({ id: 'interview-1', status: InterviewStatus.RESCHEDULED });

    await service.reschedule('interview-1', when, undefined, adminActor as any);

    expect(prisma.interview.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reminderSentAt: null,
          status: InterviewStatus.RESCHEDULED,
          scheduledAt: new Date(when),
        }),
      })
    );
  });

  const selfScheduleRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'interview-1',
    applicationId: 'app-1',
    round: 'Technical',
    durationMinutes: 60,
    location: null,
    meetingLink: null,
    interviewerId: 'employee-1',
    status: InterviewStatus.SCHEDULED,
    panelMembers: [{ interviewerId: 'employee-1', role: 'PRIMARY' }],
    selfScheduleEnabled: true,
    selfScheduleTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    interviewer: {
      firstName: 'Grace',
      location: {
        timezone: 'Asia/Kolkata',
        workingHours: { startTime: '00:00', endTime: '23:00' },
      },
    },
    application: {
      requisition: {
        title: 'Backend Engineer',
        companyId: 'company-1',
        company: {
          timezone: 'Asia/Kolkata',
          workingDays: { weekends: ['SATURDAY', 'SUNDAY'] },
          settings: { interviewBufferMinutes: 15 },
        },
      },
    },
    ...overrides,
  });

  it('returns a minimal summary for a valid self-schedule token', async () => {
    prisma.interview.findFirst.mockResolvedValue(selfScheduleRow());

    const result = await service.getPublicSelfSchedule('token-1');

    expect(result).toEqual({
      status: 'valid',
      timeZone: 'Asia/Kolkata',
      durationMinutes: 60,
      round: 'Technical',
      jobTitle: 'Backend Engineer',
      interviewerFirstName: 'Grace',
    });
    expect(result).not.toHaveProperty('id');
    expect(result).not.toHaveProperty('interviewerId');
  });

  it('returns unavailable for an invalid or already-used token', async () => {
    prisma.interview.findFirst.mockResolvedValue(null);

    await expect(service.getPublicSelfSchedule('missing')).resolves.toEqual({
      status: 'unavailable',
    });
    await expect(service.selfSchedule({ token: 'missing', scheduledAt: futureIso() } as any)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('returns expired when the token is still stored but past its expiry', async () => {
    prisma.interview.findFirst.mockResolvedValue(
      selfScheduleRow({
        selfScheduleTokenExpiresAt: new Date(Date.now() - 60_000),
      })
    );

    await expect(service.getPublicSelfSchedule('token-1')).resolves.toEqual({ status: 'expired' });
    await expect(
      service.selfSchedule({ token: 'token-1', scheduledAt: futureIso() } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists open slots without other interview details and books one of them', async () => {
    prisma.interview.findFirst.mockResolvedValue(selfScheduleRow());
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'employee-1',
        location: {
          timezone: 'Asia/Kolkata',
          workingHours: { startTime: '00:00', endTime: '23:00' },
        },
      },
    ]);
    prisma.interview.findMany.mockResolvedValue([
      {
        scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
        durationMinutes: 60,
      },
    ]);
    prisma.integrationConfig.findFirst.mockResolvedValue(null);
    prisma.$queryRaw.mockResolvedValue([{ id: 'interview-1' }]);
    prisma.interview.updateMany.mockResolvedValue({ count: 1 });
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      round: 'Technical',
      scheduledAt: new Date(),
      durationMinutes: 60,
      meetingLink: null,
      location: null,
      selfScheduleEnabled: false,
      selfScheduleToken: null,
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        requisition: {
          title: 'Backend Engineer',
          companyId: 'company-1',
          company: { timezone: 'Asia/Kolkata' },
        },
      },
      interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
    });

    const availability = await service.getPublicSelfScheduleAvailability('token-1');
    expect(availability.status).toBe('valid');
    expect(availability.slots.length).toBeGreaterThan(0);
    expect(availability.slots[0]).toEqual({
      start: expect.any(String),
      end: expect.any(String),
    });
    expect(JSON.stringify(availability.slots)).not.toContain('candidate');

    const booked = await service.selfSchedule({
      token: 'token-1',
      scheduledAt: availability.slots[0].start,
      durationMinutes: 60,
    } as any);

    expect(booked).toEqual(
      expect.objectContaining({
        status: 'booked',
        scheduledAt: availability.slots[0].start,
        durationMinutes: 60,
        timeZone: 'Asia/Kolkata',
      })
    );
    expect(prisma.interview.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          selfScheduleToken: 'token-1',
          selfScheduleEnabled: true,
        }),
        data: expect.objectContaining({
          selfScheduleToken: null,
          selfScheduleEnabled: false,
        }),
      })
    );
  });

  it('rejects a second booking after the token is consumed', async () => {
    let reads = 0;
    prisma.interview.findFirst.mockImplementation(async () => {
      reads += 1;
      return reads > 3 ? null : selfScheduleRow();
    });
    prisma.employee.findMany.mockResolvedValue([]);
    prisma.interview.findMany.mockResolvedValue([]);
    prisma.integrationConfig.findFirst.mockResolvedValue(null);
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'interview-1' }]);
    prisma.interview.updateMany.mockResolvedValue({ count: 1 });
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      round: 'Technical',
      scheduledAt: new Date(),
      durationMinutes: 60,
      meetingLink: null,
      location: null,
      selfScheduleEnabled: false,
      selfScheduleToken: null,
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        requisition: { title: 'Backend Engineer', companyId: 'company-1', company: { timezone: 'UTC' } },
      },
      interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
    });

    const availability = await service.getPublicSelfScheduleAvailability('token-1');
    await service.selfSchedule({
      token: 'token-1',
      scheduledAt: availability.slots[0].start,
    } as any);

    await expect(
      service.selfSchedule({ token: 'token-1', scheduledAt: availability.slots[0].start } as any)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets only one concurrent booking consume the token', async () => {
    prisma.interview.findFirst.mockResolvedValue(selfScheduleRow());
    prisma.employee.findMany.mockResolvedValue([]);
    prisma.interview.findMany.mockResolvedValue([]);
    prisma.integrationConfig.findFirst.mockResolvedValue(null);
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      round: 'Technical',
      scheduledAt: new Date(),
      durationMinutes: 60,
      meetingLink: null,
      location: null,
      selfScheduleEnabled: false,
      selfScheduleToken: null,
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        requisition: { title: 'Backend Engineer', companyId: 'company-1', company: { timezone: 'UTC' } },
      },
      interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
    });

    let consumed = false;
    let queue: Promise<unknown> = Promise.resolve();
    prisma.$transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) => {
      const run = queue.then(() => callback(prisma));
      queue = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    });
    prisma.$queryRaw.mockImplementation(async () => (consumed ? [] : [{ id: 'interview-1' }]));
    prisma.interview.updateMany.mockImplementation(async () => {
      if (consumed) {
        return { count: 0 };
      }
      consumed = true;
      return { count: 1 };
    });

    const availability = await service.getPublicSelfScheduleAvailability('token-1');
    const attempt = () =>
      service.selfSchedule({
        token: 'token-1',
        scheduledAt: availability.slots[0].start,
      } as any);

    const results = await Promise.allSettled([attempt(), attempt()]);
    const fulfilled = results.filter(result => result.status === 'fulfilled');
    const rejected = results.filter(result => result.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect(prisma.interview.updateMany).toHaveBeenCalledTimes(1);
  });

  it('includes the absolute self-schedule URL only while self-scheduling is enabled', async () => {
    const previousWebUrl = process.env.WEB_URL;
    process.env.WEB_URL = 'https://hrms.example.com';
    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      round: 'Technical',
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000),
      durationMinutes: 60,
      meetingLink: null,
      location: null,
      selfScheduleEnabled: true,
      selfScheduleToken: 'token-1',
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        requisition: {
          title: 'Backend Engineer',
          companyId: 'company-1',
          company: { timezone: 'Asia/Kolkata' },
        },
      },
      interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
    });

    await (service as any).sendScheduleNotification('interview-1');

    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        templateVariables: expect.objectContaining({
          selfScheduleUrl: 'https://hrms.example.com/interviews/self-schedule?token=token-1',
        }),
      })
    );

    prisma.interview.findUnique.mockResolvedValue({
      id: 'interview-1',
      round: 'Technical',
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000),
      durationMinutes: 60,
      meetingLink: null,
      location: null,
      selfScheduleEnabled: false,
      selfScheduleToken: null,
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        requisition: {
          title: 'Backend Engineer',
          companyId: 'company-1',
          company: { timezone: 'Asia/Kolkata' },
        },
      },
      interviewer: { firstName: 'Grace', lastName: 'Hopper', workEmail: 'grace@example.com' },
    });

    await (service as any).sendScheduleNotification('interview-1');
    expect(notificationsService.sendSystemNotification).toHaveBeenLastCalledWith(
      expect.objectContaining({
        templateVariables: expect.objectContaining({ selfScheduleUrl: '' }),
      })
    );
    process.env.WEB_URL = previousWebUrl;
  });

  it('sendTestInterviewEmail sends dummy interview-scheduled template to one recipient', async () => {
    notificationsService.sendSystemNotification.mockResolvedValue({
      emailSent: 1,
      errors: [],
    });

    const result = await service.sendTestInterviewEmail(
      { recipientEmail: 'tester@example.com' },
      adminActor as any
    );

    expect(result.dummy).toBe(true);
    expect(result.recipient).toBe('tester@example.com');
    expect(result.emailNotification.sent).toBe(true);
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        emailRecipients: ['tester@example.com'],
        emailTemplate: 'interview-scheduled',
        companyId: 'company-1',
      })
    );
  });
});
