import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  MilestoneType,
  OnboardingLearningModuleStatus,
  OnboardingMeetGreetStatus,
  OnboardingNdaStatus,
  OnboardingOfficeTourStatus,
  OnboardingStatus,
  PreBoardingPortalTokenStatus,
  ProvisioningAccountType,
  ProvisioningRequestStatus,
  TaskStatus,
} from '@prisma/client';
import { OnboardingService } from './onboarding.service';

describe('OnboardingService', () => {
  const prisma = {
    onboarding: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    preBoardingPortalToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    onboardingNdaWorkflow: {
      findUnique: jest.fn(),
      update: jest.fn(),
      upsert: jest.fn(),
    },
    onboardingProvisioningRequest: {
      upsert: jest.fn(),
    },
    onboardingOfficeTour: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    onboardingLearningModule: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
    },
    onboardingMeetGreet: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    onboardingTask: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    buddyAssignment: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
  };
  const templatesService = {
    findOne: jest.fn(),
    findBestMatch: jest.fn(),
  };
  const notificationsService = {
    sendSystemNotification: jest.fn(),
  };

  let service: OnboardingService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OnboardingService(
      prisma as any,
      templatesService as any,
      notificationsService as any
    );
  });

  it('rejects onboarding start for an actor outside the employee company', async () => {
    prisma.onboarding.findUnique.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      firstName: 'A',
      lastName: 'B',
      employeeCode: 'EMP001',
      departmentId: null,
      designationId: null,
      companyId: 'company-a',
    });
    templatesService.findBestMatch.mockResolvedValue(null);

    await expect(
      service.startOnboarding(
        { employeeId: 'emp-1' },
        { companyId: 'company-b', roleCode: 'HR_ADMIN', employeeId: 'hr-1' }
      )
    ).rejects.toThrow(
      new ForbiddenException('You do not have access to onboarding records outside your company')
    );
  });

  it('lets the onboarding owner complete their own milestone even without a resolvable actor company (self-service)', async () => {
    // Regression: an employee completing their own 30-60-90 check-in must not be
    // blocked by the cross-company guard. A self-service request carries the owning
    // employeeId but may have no resolvable actor.companyId (company lives on the
    // employee record). Previously this threw "outside your company" (403).
    prisma.onboarding.findUnique.mockResolvedValue({
      id: 'onb-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-a' },
      startDate: new Date('2026-01-01'),
    });
    (prisma as any).onboardingMilestone = {
      upsert: jest.fn().mockResolvedValue({ id: 'ms-1', status: 'COMPLETED' }),
    };

    await expect(
      service.upsertMilestone(
        'onb-1',
        { milestoneType: 'DAY_30', status: 'COMPLETED', checkInNotes: 'done' } as any,
        { roleCode: 'EMPLOYEE', employeeId: 'emp-1' } as any
      )
    ).resolves.toEqual({ id: 'ms-1', status: 'COMPLETED' });
  });

  it('still blocks a non-owner in a different company from a self-or-privileged onboarding action', async () => {
    prisma.onboarding.findUnique.mockResolvedValue({
      id: 'onb-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-a' },
      startDate: new Date('2026-01-01'),
    });

    await expect(
      service.upsertMilestone(
        'onb-1',
        { milestoneType: 'DAY_30', status: 'COMPLETED' } as any,
        { roleCode: 'EMPLOYEE', employeeId: 'other-emp', companyId: 'company-b' } as any
      )
    ).rejects.toThrow(ForbiddenException);
  });

  it('derives task completedById from the authenticated actor, ignoring the body', async () => {
    prisma.onboarding.findUnique.mockResolvedValue({
      id: 'onb-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-a' },
    });
    prisma.onboardingTask.findFirst.mockResolvedValue({ id: 'task-1', onboardingId: 'onb-1' });
    prisma.onboardingTask.update.mockResolvedValue({ id: 'task-1' });
    // Empty task list short-circuits updateCompletionPercentage.
    prisma.onboardingTask.findMany.mockResolvedValue([]);

    await service.updateTask(
      'onb-1',
      'task-1',
      { status: TaskStatus.COMPLETED, completedById: 'spoofed-employee' } as any,
      { roleCode: 'HR_ADMIN', employeeId: 'hr-1', companyId: 'company-a' }
    );

    const updateArg = prisma.onboardingTask.update.mock.calls[0][0];
    expect(updateArg.data.completedById).toBe('hr-1');
    expect(updateArg.data.completedById).not.toBe('spoofed-employee');
    expect(updateArg.data.completedAt).toBeInstanceOf(Date);
  });

  it('creates onboarding with default milestones and template-driven records', async () => {
    const startDate = '2026-03-01T00:00:00.000Z';
    prisma.onboarding.findUnique.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      firstName: 'A',
      lastName: 'B',
      employeeCode: 'EMP001',
      departmentId: 'dept-1',
      designationId: 'desig-1',
      companyId: 'company-a',
    });
    templatesService.findBestMatch.mockResolvedValue({
      id: 'template-1',
      durationDays: 30,
      tasks: [
        {
          title: 'Complete HR forms',
          description: 'Submit mandatory forms',
          category: 'DOCUMENT',
          assigneeType: 'EMPLOYEE',
          dueDay: 2,
        },
      ],
      requiredDocuments: [
        {
          documentType: 'ID',
          documentName: 'Government ID',
          isRequired: true,
        },
      ],
      policyDocuments: [
        {
          policyName: 'Code of Conduct',
          policyVersion: 'v1',
        },
      ],
      name: 'New Hire Journey',
      welcomePageContent: 'Welcome aboard',
    });
    prisma.onboarding.create.mockResolvedValue({
      id: 'onboarding-1',
      employee: { id: 'emp-1', firstName: 'A', lastName: 'B', employeeCode: 'EMP001' },
    });
    jest.spyOn(service, 'sendWelcomeMessage').mockResolvedValue({
      delivered: true,
    } as any);
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 'onboarding-1' } as any);

    const result = await service.startOnboarding(
      { employeeId: 'emp-1', startDate },
      { companyId: 'company-a', roleCode: 'HR_ADMIN', employeeId: 'hr-1' }
    );

    expect(prisma.onboarding.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        employeeId: 'emp-1',
        status: OnboardingStatus.IN_PROGRESS,
        tasks: {
          create: [
            expect.objectContaining({
              title: 'Complete HR forms',
              status: TaskStatus.PENDING,
              dueDate: new Date('2026-03-02T00:00:00.000Z'),
            }),
          ],
        },
        documents: {
          create: [
            expect.objectContaining({
              documentType: 'ID',
              documentName: 'Government ID',
              isSubmitted: false,
            }),
          ],
        },
        policyAcknowledgments: {
          create: [
            expect.objectContaining({
              policyName: 'Code of Conduct',
              policyVersion: 'v1',
              isAcknowledged: false,
            }),
          ],
        },
        milestones: {
          create: [
            expect.objectContaining({ milestoneType: MilestoneType.DAY_30 }),
            expect.objectContaining({ milestoneType: MilestoneType.DAY_60 }),
            expect.objectContaining({ milestoneType: MilestoneType.DAY_90 }),
          ],
        },
      }),
      include: expect.any(Object),
    });
    expect(service.sendWelcomeMessage).toHaveBeenCalledWith(
      'onboarding-1',
      expect.objectContaining({
        channel: 'EMAIL',
        subject: 'Welcome to New Hire Journey',
        message: 'Welcome aboard',
      }),
      expect.objectContaining({
        companyId: 'company-a',
        roleCode: 'HR_ADMIN',
        employeeId: 'hr-1',
      })
    );
    expect(result).toEqual({ id: 'onboarding-1' });
  });

  it('rejects assigning an employee as their own buddy', async () => {
    await expect(service.assignBuddy('emp-1', 'emp-1')).rejects.toThrow(
      new BadRequestException('Employee and buddy cannot be the same person')
    );
    expect(prisma.employee.findUnique).not.toHaveBeenCalled();
  });

  it('creates public pre-boarding tokens without persisting raw token material', async () => {
    prisma.onboarding.findUnique.mockResolvedValue({
      id: 'onboarding-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-a' },
    });
    prisma.preBoardingPortalToken.create.mockResolvedValue({
      id: 'token-1',
      onboardingId: 'onboarding-1',
      status: PreBoardingPortalTokenStatus.ACTIVE,
      // Far-future, date-stable expiry. (A near-future literal made this test fail once the
      // wall clock passed it — the service correctly rejects a past expiresAt.)
      expiresAt: new Date('2099-06-15T00:00:00.000Z'),
      createdById: 'hr-1',
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
    });

    const result = await service.createPreBoardingPortalToken(
      'onboarding-1',
      { expiresAt: '2099-06-15T00:00:00.000Z' },
      { companyId: 'company-a', roleCode: 'HR_ADMIN', employeeId: 'hr-1' }
    );

    const createCall = prisma.preBoardingPortalToken.create.mock.calls[0][0];
    expect(result.token).toEqual(expect.any(String));
    expect(result.portalPath).toBe(`/preboarding/${result.token}`);
    expect(createCall.data.tokenHash).toHaveLength(64);
    expect(createCall.data.tokenHash).not.toBe(result.token);
    expect(JSON.stringify(createCall)).not.toContain(result.token);
  });

  it('serves an active public pre-boarding portal and records link access', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    prisma.preBoardingPortalToken.findUnique.mockResolvedValue({
      id: 'token-1',
      status: PreBoardingPortalTokenStatus.ACTIVE,
      expiresAt,
      onboarding: {
        id: 'onboarding-1',
        status: OnboardingStatus.IN_PROGRESS,
        startDate: new Date('2026-03-01T00:00:00.000Z'),
        expectedEndDate: new Date('2026-03-31T00:00:00.000Z'),
        completionPercentage: 25,
        employee: { firstName: 'A', lastName: 'B', employeeCode: 'EMP001' },
        template: { name: 'New Hire' },
        documents: [],
        policyAcknowledgments: [],
        forms: [],
        ndaWorkflow: {
          id: 'nda-1',
          title: 'NDA',
          status: OnboardingNdaStatus.PENDING,
        },
        safetyTrainings: [],
        welcomeKits: [],
        provisioningRequests: [],
      },
    });
    prisma.preBoardingPortalToken.update.mockResolvedValue({ id: 'token-1' });

    const result = await service.getPublicPreBoardingPortal('raw-token');

    expect(result).toEqual(
      expect.objectContaining({
        tokenId: 'token-1',
        onboardingId: 'onboarding-1',
        ndaWorkflow: expect.objectContaining({ status: OnboardingNdaStatus.PENDING }),
      })
    );
    expect(JSON.stringify(result)).not.toContain('tokenHash');
    expect(prisma.preBoardingPortalToken.update).toHaveBeenCalledWith({
      where: { id: 'token-1' },
      data: { lastAccessedAt: expect.any(Date) },
    });
  });

  it('queues explicit system provisioning automation requests', async () => {
    prisma.onboarding.findUnique.mockResolvedValue({
      id: 'onboarding-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-a' },
    });
    prisma.onboardingProvisioningRequest.upsert.mockResolvedValue({
      id: 'provisioning-1',
      status: ProvisioningRequestStatus.IN_PROGRESS,
    });

    const result = await service.runProvisioningAutomation(
      'onboarding-1',
      {
        requests: [
          {
            accountType: ProvisioningAccountType.EMAIL,
            systemName: 'Google Workspace',
            accessLevel: 'employee',
          },
        ],
      },
      { companyId: 'company-a', roleCode: 'HR_ADMIN', employeeId: 'hr-1' }
    );

    expect(result.queued).toBe(1);
    expect(prisma.onboardingProvisioningRequest.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          accountType: ProvisioningAccountType.EMAIL,
          systemName: 'Google Workspace',
          status: ProvisioningRequestStatus.IN_PROGRESS,
          requestedById: 'hr-1',
        }),
      })
    );
  });

  it('completes an office tour with completer name and timestamp', async () => {
    prisma.onboarding.findUnique.mockResolvedValue({
      id: 'onboarding-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-a' },
    });
    prisma.onboardingOfficeTour.findFirst.mockResolvedValue({
      id: 'tour-1',
      onboardingId: 'onboarding-1',
      status: OnboardingOfficeTourStatus.SCHEDULED,
    });
    prisma.onboardingOfficeTour.update.mockResolvedValue({
      id: 'tour-1',
      status: OnboardingOfficeTourStatus.COMPLETED,
    });

    const result = await service.completeOfficeTour(
      'onboarding-1',
      'tour-1',
      { completedByName: 'Jamie HR' },
      { companyId: 'company-a', roleCode: 'HR_ADMIN', employeeId: 'hr-1' }
    );

    expect(prisma.onboardingOfficeTour.update).toHaveBeenCalledWith({
      where: { id: 'tour-1' },
      data: expect.objectContaining({
        status: OnboardingOfficeTourStatus.COMPLETED,
        completedAt: expect.any(Date),
        completedByName: 'Jamie HR',
      }),
    });
    expect(result.status).toBe(OnboardingOfficeTourStatus.COMPLETED);
  });

  it('upserts a learning module by natural key (onboardingId + moduleCode)', async () => {
    prisma.onboarding.findUnique.mockResolvedValue({
      id: 'onboarding-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-a' },
    });
    prisma.onboardingLearningModule.upsert.mockResolvedValue({
      id: 'module-1',
      moduleCode: 'SEC-101',
      status: OnboardingLearningModuleStatus.ASSIGNED,
    });

    await service.createLearningModule(
      'onboarding-1',
      { moduleCode: 'SEC-101', title: 'Security Basics' },
      { companyId: 'company-a', roleCode: 'HR_ADMIN', employeeId: 'hr-1' }
    );

    expect(prisma.onboardingLearningModule.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          onboardingId_moduleCode: { onboardingId: 'onboarding-1', moduleCode: 'SEC-101' },
        },
        create: expect.objectContaining({
          onboardingId: 'onboarding-1',
          moduleCode: 'SEC-101',
          title: 'Security Basics',
          status: OnboardingLearningModuleStatus.ASSIGNED,
        }),
      })
    );
  });

  it('completes a meet & greet session', async () => {
    prisma.onboarding.findUnique.mockResolvedValue({
      id: 'onboarding-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-a' },
    });
    prisma.onboardingMeetGreet.findFirst.mockResolvedValue({
      id: 'meet-1',
      onboardingId: 'onboarding-1',
      status: OnboardingMeetGreetStatus.SCHEDULED,
    });
    prisma.onboardingMeetGreet.update.mockResolvedValue({
      id: 'meet-1',
      status: OnboardingMeetGreetStatus.COMPLETED,
    });

    const result = await service.completeMeetGreet(
      'onboarding-1',
      'meet-1',
      { notes: 'Great intro' },
      { companyId: 'company-a', roleCode: 'HR_ADMIN', employeeId: 'hr-1' }
    );

    expect(prisma.onboardingMeetGreet.update).toHaveBeenCalledWith({
      where: { id: 'meet-1' },
      data: expect.objectContaining({
        status: OnboardingMeetGreetStatus.COMPLETED,
        completedAt: expect.any(Date),
        notes: 'Great intro',
      }),
    });
    expect(result.status).toBe(OnboardingMeetGreetStatus.COMPLETED);
  });
});
