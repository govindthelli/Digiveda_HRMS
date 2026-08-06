import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AssessmentStatus } from '@prisma/client';
import { CandidateAssessmentsService } from './candidate-assessments.service';

describe('CandidateAssessmentsService', () => {
  const prisma = {
    jobApplication: {
      findUnique: jest.fn(),
    },
    candidateAssessment: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    integrationConfig: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
  };

  const notificationsService = {
    sendSystemNotification: jest.fn().mockResolvedValue(undefined),
  };

  let service: CandidateAssessmentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CandidateAssessmentsService(prisma as any, notificationsService as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects assessment creation when the candidate does not belong to the job application', async () => {
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidateId: 'candidate-2',
    });

    await expect(
      service.create({
        applicationId: 'app-1',
        candidateId: 'candidate-1',
        assessmentType: 'TECHNICAL',
        title: 'Backend interview',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects assessment creation against a cross-tenant application (no existence leak)', async () => {
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidateId: 'candidate-1',
      requisition: { companyId: 'company-1' },
    });

    const otherCompanyActor = {
      id: 'user-2',
      employee: { id: 'emp-2', companyId: 'company-2' },
    } as any;

    await expect(
      service.create(
        {
          applicationId: 'app-1',
          candidateId: 'candidate-1',
          assessmentType: 'TECHNICAL',
          title: 'Backend interview',
        } as any,
        otherCompanyActor
      )
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidateAssessment.create).not.toHaveBeenCalled();
  });

  it('hides cross-tenant assessments from a scoped actor', async () => {
    prisma.candidateAssessment.findUnique.mockResolvedValue({
      id: 'assessment-1',
      application: {
        candidate: { id: 'candidate-1' },
        requisition: { id: 'req-1', companyId: 'company-1' },
      },
    });

    const otherCompanyActor = {
      id: 'user-2',
      employee: { id: 'emp-2', companyId: 'company-2' },
    } as any;

    await expect(service.findOne('assessment-1', otherCompanyActor)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('scopes benchmark analytics to the actor company', async () => {
    prisma.candidateAssessment.findMany.mockResolvedValue([]);

    const actor = { id: 'user-1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;
    await service.getBenchmarkSummary('TECHNICAL', actor);

    expect(prisma.candidateAssessment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          assessmentType: 'TECHNICAL',
          application: { requisition: { companyId: 'company-1' } },
        }),
      })
    );
  });

  it('invites the candidate and advances scheduled assessments to in-progress', async () => {
    prisma.candidateAssessment.findUnique.mockResolvedValue({
      id: 'assessment-1',
      title: 'Coding Exercise',
      assessmentType: 'TECHNICAL',
      provider: 'HACKERRANK',
      externalId: 'hr-1',
      score: null,
      maxScore: 100,
      passingScore: 70,
      status: AssessmentStatus.SCHEDULED,
      dueAt: null,
      application: {
        candidate: {
          id: 'candidate-1',
          firstName: 'Candidate',
          lastName: 'One',
          email: 'candidate@example.com',
        },
        requisition: {
          id: 'req-1',
          title: 'Backend Engineer',
          requisitionCode: 'REQ-1',
          companyId: 'company-1',
        },
      },
    });
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'integration-1',
      companyId: 'company-1',
      isActive: true,
      syncEnabled: true,
      name: 'HackerRank',
      config: {
        inviteEndpoint: 'https://example.com/assessment-invite',
        launchUrlPath: 'launchUrl',
        externalIdPath: 'externalId',
        apiKey: 'provider-key',
      },
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      text: jest
        .fn()
        .mockResolvedValue(
          JSON.stringify({ launchUrl: 'https://tests.example.com/start', externalId: 'hr-2' })
        ),
    } as any);
    prisma.candidateAssessment.update.mockResolvedValue({
      id: 'assessment-1',
      status: AssessmentStatus.IN_PROGRESS,
    });

    const result = await service.invite('assessment-1', {
      message: 'Please complete the exercise',
    } as any);

    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        emailRecipients: ['candidate@example.com'],
      })
    );
    expect(prisma.candidateAssessment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'assessment-1' },
        data: expect.objectContaining({
          status: AssessmentStatus.IN_PROGRESS,
          externalId: 'hr-2',
          providerResponse: expect.objectContaining({
            integrationId: 'integration-1',
          }),
        }),
      })
    );
    expect(result).toEqual({
      id: 'assessment-1',
      status: AssessmentStatus.IN_PROGRESS,
    });
  });

  it('accepts provider webhooks and imports score plus proctoring status', async () => {
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-1',
      companyId: 'company-1',
      isActive: true,
      category: 'CUSTOM',
      config: {
        webhookSecret: 'secret',
        scorePath: 'result.score',
        maxScorePath: 'result.maxScore',
        passingScorePath: 'result.passingScore',
        proctoringStatusPath: 'result.proctoring',
      },
    });
    prisma.candidateAssessment.findUnique.mockResolvedValue({
      id: 'assessment-1',
      applicationId: 'app-1',
      candidateId: 'candidate-1',
      provider: 'HACKERRANK',
      externalId: 'hr-1',
      score: null,
      maxScore: 100,
      passingScore: 70,
      status: AssessmentStatus.IN_PROGRESS,
      application: {
        candidate: {
          id: 'candidate-1',
          firstName: 'Candidate',
          lastName: 'One',
          email: 'candidate@example.com',
        },
        requisition: {
          id: 'req-1',
          title: 'Backend Engineer',
          requisitionCode: 'REQ-1',
          companyId: 'company-1',
        },
      },
    });
    prisma.candidateAssessment.update.mockResolvedValue({
      id: 'assessment-1',
      status: AssessmentStatus.PASSED,
    });

    const result = await service.handleProviderWebhook(
      'integration-1',
      {
        assessmentId: 'assessment-1',
        result: {
          score: 86,
          maxScore: 100,
          passingScore: 70,
          proctoring: 'CLEAR',
        },
      },
      { 'x-hrms-webhook-secret': 'secret' }
    );

    expect(result.accepted).toBe(true);
    expect(prisma.candidateAssessment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'assessment-1' },
        data: expect.objectContaining({
          score: 86,
          percentage: 86,
          status: AssessmentStatus.PASSED,
          proctoringStatus: 'CLEAR',
          scoreImportedAt: expect.any(Date),
        }),
      })
    );
  });
});
