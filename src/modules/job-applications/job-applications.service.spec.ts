import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ApplicationStage, ApplicationStatus } from '@prisma/client';
import { JobApplicationsService } from './job-applications.service';

describe('JobApplicationsService', () => {
  let service: JobApplicationsService;
  let prisma: any;
  let notificationsService: any;

  beforeEach(() => {
    prisma = {
      jobRequisition: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      jobApplication: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
      },
      recruitmentStageConfig: {
        findMany: jest.fn(),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
      interview: {
        findMany: jest.fn(),
      },
      $transaction: jest.fn(async (arg: any) => {
        if (typeof arg === 'function') {
          return arg(prisma);
        }
        return Promise.all(arg);
      }),
    };
    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue(undefined),
    };
    service = new JobApplicationsService(prisma, notificationsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates an application and rejects immediately when a knockout response fails', async () => {
    prisma.jobRequisition.findUnique.mockResolvedValue({
      id: 'req-1',
      title: 'Backend Engineer',
      requisitionCode: 'REQ-1',
      status: 'OPEN',
      postingData: {
        screeningQuestions: [
          {
            id: 'work_auth',
            question: 'Can you work full time?',
            expectedAnswer: 'yes',
            knockout: true,
            weight: 1,
          },
        ],
      },
    });
    prisma.jobApplication.findUnique.mockResolvedValue(null);
    prisma.jobApplication.create.mockResolvedValue({
      id: 'app-1',
      stage: ApplicationStage.REJECTED,
      status: ApplicationStatus.REJECTED,
      candidate: {
        id: 'candidate-1',
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@example.com',
      },
      requisition: {
        id: 'req-1',
        title: 'Backend Engineer',
        requisitionCode: 'REQ-1',
        companyId: 'company-1',
      },
    });

    const result = await service.create({
      applicationId: 'ignored',
      candidateId: 'candidate-1',
      requisitionId: 'req-1',
      screeningResponses: { work_auth: 'no' },
    } as any);

    expect(result.screeningEvaluation).toEqual(
      expect.objectContaining({
        score: 0,
        knockoutFailed: true,
        knockoutReason: 'Knockout question failed: Can you work full time?',
      })
    );
    expect(prisma.jobApplication.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          stage: ApplicationStage.REJECTED,
          status: ApplicationStatus.REJECTED,
          knockoutFailed: true,
          rejectionReason: 'Knockout question failed: Can you work full time?',
        }),
      })
    );
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        emailRecipients: ['ada@example.com'],
        templateCode: 'RECRUITMENT_APPLICATION_RECEIVED',
        emailTemplate: 'application-received',
      })
    );
  });

  it('blocks duplicate applications for the same candidate and requisition', async () => {
    prisma.jobRequisition.findUnique.mockResolvedValue({
      id: 'req-1',
      status: 'OPEN',
      postingData: {},
    });
    prisma.jobApplication.findUnique.mockResolvedValue({ id: 'existing-app' });

    await expect(
      service.create({ candidateId: 'candidate-1', requisitionId: 'req-1' } as any)
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects applications against a requisition that is not OPEN', async () => {
    prisma.jobRequisition.findUnique.mockResolvedValue({
      id: 'req-1',
      title: 'Backend Engineer',
      requisitionCode: 'REQ-1',
      status: 'CLOSED',
      postingData: {},
    });

    await expect(
      service.create({ candidateId: 'candidate-1', requisitionId: 'req-1' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    // The status gate must fire before any write or duplicate lookup.
    expect(prisma.jobApplication.findUnique).not.toHaveBeenCalled();
    expect(prisma.jobApplication.create).not.toHaveBeenCalled();
  });

  it('updates stage only when the application is active and the stage is configured', async () => {
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      stage: ApplicationStage.APPLIED,
      status: ApplicationStatus.ACTIVE,
      remarks: null,
      stageHistory: [],
      hiredAt: null,
      rejectedAt: null,
      requisition: {
        companyId: 'company-1',
        department: null,
        location: null,
      },
      candidate: {},
      interviews: [],
      assessments: [],
      offer: null,
    });
    prisma.recruitmentStageConfig.findMany.mockResolvedValue([
      { stageCode: ApplicationStage.SCREENING },
    ]);
    prisma.jobApplication.update.mockResolvedValue({
      id: 'app-1',
      stage: ApplicationStage.SCREENING,
    });

    const result = await service.updateStage('app-1', {
      stage: ApplicationStage.SCREENING,
      remarks: 'Move forward',
    } as any);

    expect(result).toEqual({ id: 'app-1', stage: ApplicationStage.SCREENING });
    expect(prisma.jobApplication.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'app-1' },
        data: expect.objectContaining({
          stage: ApplicationStage.SCREENING,
          remarks: 'Move forward',
          stageHistory: expect.arrayContaining([
            expect.objectContaining({
              from: ApplicationStage.APPLIED,
              to: ApplicationStage.SCREENING,
            }),
          ]),
        }),
      })
    );
  });

  it('rejects inactive applications and unconfigured stages', async () => {
    prisma.jobApplication.findUnique.mockResolvedValueOnce({
      id: 'app-1',
      status: ApplicationStatus.REJECTED,
      stage: ApplicationStage.REJECTED,
      requisition: { companyId: 'company-1' },
      candidate: {},
      interviews: [],
      assessments: [],
      offer: null,
    });

    await expect(
      service.updateStage('app-1', { stage: ApplicationStage.SCREENING } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.jobApplication.findUnique.mockResolvedValueOnce({
      id: 'app-1',
      status: ApplicationStatus.ACTIVE,
      stage: ApplicationStage.APPLIED,
      requisition: { companyId: 'company-1' },
      candidate: {},
      interviews: [],
      assessments: [],
      offer: null,
    });
    prisma.recruitmentStageConfig.findMany.mockResolvedValueOnce([
      { stageCode: ApplicationStage.APPLIED },
    ]);

    await expect(
      service.updateStage('app-1', { stage: ApplicationStage.SCREENING } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws not found when an application lookup misses', async () => {
    prisma.jobApplication.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('hides cross-tenant applications from a scoped actor (no existence leak)', async () => {
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      requisition: { companyId: 'company-1' },
      candidate: {},
      interviews: [],
      assessments: [],
      offer: null,
    });

    const otherCompanyActor = {
      id: 'user-2',
      employee: { id: 'emp-2', companyId: 'company-2' },
    } as any;

    await expect(service.findOne('app-1', otherCompanyActor)).rejects.toBeInstanceOf(
      NotFoundException
    );

    const sameCompanyActor = {
      id: 'user-1',
      employee: { id: 'emp-1', companyId: 'company-1' },
    } as any;

    await expect(service.findOne('app-1', sameCompanyActor)).resolves.toEqual(
      expect.objectContaining({ id: 'app-1' })
    );
  });

  it('scopes the application list query to the actor company', async () => {
    prisma.jobApplication.findMany.mockResolvedValue([]);
    prisma.jobApplication.count.mockResolvedValue(0);

    const actor = { id: 'user-1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;
    await service.findAll({} as any, actor);

    expect(prisma.jobApplication.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ requisition: { companyId: 'company-1' } }),
      })
    );
  });

  it('groups applications by stage for the kanban view without duplicating cards', async () => {
    prisma.jobRequisition.findUnique.mockResolvedValue({ id: 'req-1', companyId: 'company-1' });
    prisma.jobApplication.findMany.mockResolvedValue([
      { id: 'app-1', stage: ApplicationStage.APPLIED, candidate: { id: 'c1' } },
      { id: 'app-2', stage: ApplicationStage.APPLIED, candidate: { id: 'c2' } },
      { id: 'app-3', stage: ApplicationStage.SCREENING, candidate: { id: 'c3' } },
    ]);
    prisma.recruitmentStageConfig.findMany.mockResolvedValue([
      { stageCode: ApplicationStage.APPLIED, sequence: 1, isActive: true },
      { stageCode: ApplicationStage.SCREENING, sequence: 2, isActive: true },
      { stageCode: ApplicationStage.TECHNICAL, sequence: 3, isActive: true },
    ]);

    const grouped = await service.findByRequisitionGroupedByStage('req-1');

    // Each application appears exactly once (no double-count) ...
    expect(grouped[ApplicationStage.APPLIED].map((a: any) => a.id)).toEqual(['app-1', 'app-2']);
    expect(grouped[ApplicationStage.SCREENING].map((a: any) => a.id)).toEqual(['app-3']);
    // ... and configured-but-empty stages are still present as empty columns.
    expect(grouped[ApplicationStage.TECHNICAL]).toEqual([]);
    const totalCards = Object.values(grouped).reduce(
      (sum: number, list: any) => sum + list.length,
      0
    );
    expect(totalCards).toBe(3);
  });
});
