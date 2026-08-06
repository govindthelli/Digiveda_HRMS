import { BadRequestException, ForbiddenException } from '@nestjs/common';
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
        findUnique: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      integrationConfig: {
        findFirst: jest.fn(),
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
        requisition: { title: 'Backend Engineer' },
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
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        emailRecipients: ['ada@example.com', 'grace@example.com'],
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
});
