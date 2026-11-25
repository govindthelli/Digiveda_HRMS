import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { ThreeSixtyFeedbackService } from './three-sixty-feedback.service';

describe('ThreeSixtyFeedbackService', () => {
  let service: ThreeSixtyFeedbackService;

  const prisma = {
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    threeSixtyFeedbackCycle: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    threeSixtyFeedbackRequest: {
      create: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    threeSixtyFeedbackResponse: {
      createMany: jest.fn(),
    },
    threeSixtyQuestionBankItem: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    threeSixtyGapAnalysis: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ThreeSixtyFeedbackService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<ThreeSixtyFeedbackService>(ThreeSixtyFeedbackService);
  });

  describe('cycle management', () => {
    it('creates cycle with defaults and explicit values', async () => {
      prisma.threeSixtyQuestionBankItem.findMany.mockResolvedValue([]);
      prisma.threeSixtyFeedbackCycle.create
        .mockResolvedValueOnce({ id: 'c1' })
        .mockResolvedValueOnce({ id: 'c2' });

      await expect(
        service.createCycle({
          name: 'FY26',
          year: 2026,
          startDate: '2026-01-01',
          endDate: '2026-03-31',
        } as any)
      ).resolves.toEqual({ id: 'c1' });

      const firstCallData = prisma.threeSixtyFeedbackCycle.create.mock.calls[0][0].data;
      expect(firstCallData.isAnonymous).toBe(true);
      expect(firstCallData.minResponses).toBe(3);
      expect(firstCallData.questionnaire).toEqual([]);

      await expect(
        service.createCycle({
          name: 'FY26 Q2',
          year: 2026,
          startDate: '2026-04-01',
          endDate: '2026-06-30',
          isAnonymous: false,
          minResponses: 5,
          questionnaire: [{ id: 'q1' }],
        } as any)
      ).resolves.toEqual({ id: 'c2' });

      const secondCallData = prisma.threeSixtyFeedbackCycle.create.mock.calls[1][0].data;
      expect(secondCallData.isAnonymous).toBe(false);
      expect(secondCallData.minResponses).toBe(5);
      expect(secondCallData.questionnaire).toEqual([{ id: 'q1' }]);
    });

    it('creates cycles from managed question bank item ids', async () => {
      prisma.threeSixtyQuestionBankItem.findMany.mockResolvedValue([
        {
          id: 'qb-1',
          questionText: 'Shows leadership',
          competencyCode: 'LEADERSHIP',
          competencyName: 'Leadership',
          category: 'Core',
          scale: { min: 1, max: 5 },
        },
      ]);
      prisma.threeSixtyFeedbackCycle.create.mockResolvedValue({ id: 'c-bank' });

      await expect(
        service.createCycle({
          name: 'FY26 Bank',
          year: 2026,
          startDate: '2026-01-01',
          endDate: '2026-03-31',
          questionBankItemIds: ['qb-1'],
        } as any)
      ).resolves.toEqual({ id: 'c-bank' });

      expect(prisma.threeSixtyFeedbackCycle.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          questionnaire: [expect.objectContaining({ id: 'qb-1', competencyCode: 'LEADERSHIP' })],
        }),
      });
    });

    it('lists cycles with optional year and fetches one cycle', async () => {
      prisma.threeSixtyFeedbackCycle.findMany.mockResolvedValue([{ id: 'c1' }]);
      prisma.threeSixtyFeedbackCycle.findUnique
        .mockResolvedValueOnce({ id: 'c1' })
        .mockResolvedValueOnce(null);

      await expect(service.findAllCycles(2026)).resolves.toEqual([{ id: 'c1' }]);
      expect(prisma.threeSixtyFeedbackCycle.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { year: 2026 } })
      );

      await expect(service.findCycle('c1')).resolves.toEqual({
        id: 'c1',
        requests: [],
        progress: {
          total: 0,
          completed: 0,
          declined: 0,
          pendingApproval: 0,
          pending: 0,
        },
      });
      await expect(service.findCycle('missing')).rejects.toThrow(
        new NotFoundException('360 feedback cycle not found')
      );
    });

    it('scopes cycle listing to the caller company by the cycle companyId', async () => {
      prisma.threeSixtyFeedbackCycle.findMany.mockResolvedValue([]);

      await service.findAllCycles(undefined, 'company-a');

      const where = prisma.threeSixtyFeedbackCycle.findMany.mock.calls[0][0].where;
      expect(where).toEqual({ companyId: 'company-a' });
      // Regression: scoping through `requests` hid every freshly created cycle,
      // which starts with none, from the HR admin who had just created it.
      expect(where.requests).toBeUndefined();
    });
  });

  describe('participant approval', () => {
    it('rejects approval by a manager who does not manage the subject', async () => {
      prisma.threeSixtyFeedbackRequest.findUnique.mockResolvedValue({
        id: 'r1',
        subjectEmployeeId: 'subject-1',
        isDeclined: false,
      });
      prisma.employee.findUnique.mockResolvedValue({
        reportingManagerId: 'mgr-1',
        skipLevelManagerId: 'skip-1',
      });

      await expect(
        service.approveParticipant('r1', 'unrelated-mgr', undefined, { actorIsHrAdmin: false })
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.threeSixtyFeedbackRequest.update).not.toHaveBeenCalled();
    });

    it('allows approval by the subject reporting manager', async () => {
      prisma.threeSixtyFeedbackRequest.findUnique.mockResolvedValue({
        id: 'r1',
        subjectEmployeeId: 'subject-1',
        isDeclined: false,
        declineReason: null,
      });
      prisma.employee.findUnique.mockResolvedValue({
        reportingManagerId: 'mgr-1',
        skipLevelManagerId: null,
      });
      prisma.threeSixtyFeedbackRequest.update.mockResolvedValue({
        id: 'r1',
        approvedById: 'mgr-1',
      });

      await expect(
        service.approveParticipant('r1', 'mgr-1', undefined, { actorIsHrAdmin: false })
      ).resolves.toEqual({ id: 'r1', approvedById: 'mgr-1' });
    });

    it('hides cross-tenant requests from an HR admin of another company (no existence leak)', async () => {
      prisma.threeSixtyFeedbackRequest.findUnique.mockResolvedValue({
        id: 'r1',
        subjectEmployeeId: 'subject-1',
        isDeclined: false,
        declineReason: null,
      });
      prisma.employee.findUnique.mockResolvedValue({
        companyId: 'company-b',
        reportingManagerId: null,
        skipLevelManagerId: null,
      });

      await expect(
        service.approveParticipant('r1', 'hr-1', undefined, {
          actorIsHrAdmin: true,
          companyId: 'company-a',
        })
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.threeSixtyFeedbackRequest.update).not.toHaveBeenCalled();
    });

    it('allows HR admins to approve any participant', async () => {
      prisma.threeSixtyFeedbackRequest.findUnique.mockResolvedValue({
        id: 'r1',
        subjectEmployeeId: 'subject-1',
        isDeclined: false,
        declineReason: null,
      });
      prisma.threeSixtyFeedbackRequest.update.mockResolvedValue({ id: 'r1', approvedById: 'hr-1' });

      await expect(
        service.approveParticipant('r1', 'hr-1', undefined, { actorIsHrAdmin: true })
      ).resolves.toEqual({ id: 'r1', approvedById: 'hr-1' });
      // HR path must not need the subject's reporting line.
      expect(prisma.employee.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('request flow', () => {
    it('creates single and bulk requests and fetches pending requests', async () => {
      prisma.threeSixtyFeedbackCycle.findUnique.mockResolvedValue({ id: 'c1', isCompleted: false });
      prisma.employee.findUnique.mockResolvedValue({ id: 'e1' });
      prisma.threeSixtyFeedbackRequest.create.mockResolvedValue({ id: 'r1' });
      prisma.threeSixtyFeedbackRequest.createMany.mockResolvedValue({ count: 2 });
      prisma.threeSixtyFeedbackRequest.findMany.mockResolvedValue([{ id: 'r1' }]);

      await expect(
        service.createRequest('c1', {
          subjectEmployeeId: 'e1',
          reviewerEmployeeId: 'e2',
          reviewerType: 'PEER',
        } as any)
      ).resolves.toEqual({ id: 'r1' });

      await expect(
        service.createBulkRequests('c1', [
          {
            subjectEmployeeId: 'e1',
            reviewerEmployeeId: 'e2',
            reviewerType: 'PEER',
          },
          {
            subjectEmployeeId: 'e1',
            reviewerEmployeeId: 'e3',
            reviewerType: 'MANAGER',
          },
        ] as any)
      ).resolves.toEqual({ created: 2 });

      expect(prisma.threeSixtyFeedbackRequest.createMany).toHaveBeenCalledWith({
        data: [
          {
            cycleId: 'c1',
            subjectEmployeeId: 'e1',
            reviewerEmployeeId: 'e2',
            reviewerType: 'PEER',
            nominatedById: undefined,
            approvedById: 'e1',
          },
          {
            cycleId: 'c1',
            subjectEmployeeId: 'e1',
            reviewerEmployeeId: 'e3',
            reviewerType: 'MANAGER',
            nominatedById: undefined,
            approvedById: 'e1',
          },
        ],
        skipDuplicates: true,
      });

      prisma.employee.findMany.mockResolvedValue([]);
      await expect(service.getPendingRequests('e2')).resolves.toEqual([
        { id: 'r1', subjectEmployee: null, reviewerEmployee: null },
      ]);
    });

    it('enrolls subjects with self and manager reviewer requests', async () => {
      prisma.threeSixtyFeedbackCycle.findUnique.mockResolvedValue({ id: 'c1', isCompleted: false });
      prisma.employee.findMany.mockResolvedValue([{ id: 'e1', reportingManagerId: 'mgr-1' }]);
      prisma.threeSixtyFeedbackRequest.createMany.mockResolvedValue({ count: 2 });

      await expect(
        service.enrollSubjects('c1', { subjectEmployeeIds: ['e1'] } as any)
      ).resolves.toEqual({ created: 2, requested: 2 });

      expect(prisma.threeSixtyFeedbackRequest.createMany).toHaveBeenCalledWith({
        data: [
          {
            cycleId: 'c1',
            subjectEmployeeId: 'e1',
            reviewerEmployeeId: 'e1',
            reviewerType: 'SELF',
            approvedById: 'e1',
          },
          {
            cycleId: 'c1',
            subjectEmployeeId: 'e1',
            reviewerEmployeeId: 'mgr-1',
            reviewerType: 'MANAGER',
            approvedById: 'e1',
          },
        ],
        skipDuplicates: true,
      });
    });

    it('lists the subject participation grouped by cycle', async () => {
      prisma.threeSixtyFeedbackRequest.findMany.mockResolvedValue([
        {
          cycleId: 'c1',
          reviewerType: 'SELF',
          isCompleted: true,
          isDeclined: false,
          subjectEmployeeId: 'e1',
          reviewerEmployeeId: 'e1',
          cycle: { id: 'c1', name: 'FY26 360', minResponses: 2, isAnonymous: true, isCompleted: false },
        },
        {
          cycleId: 'c1',
          reviewerType: 'MANAGER',
          isCompleted: false,
          isDeclined: false,
          subjectEmployeeId: 'e1',
          reviewerEmployeeId: 'mgr-1',
          cycle: { id: 'c1', name: 'FY26 360', minResponses: 2, isAnonymous: true, isCompleted: false },
        },
      ]);
      prisma.employee.findMany.mockResolvedValue([
        { id: 'e1', firstName: 'Sneha', lastName: 'Kulkarni', employeeCode: 'EMP-0011', workEmail: null, reportingManagerId: 'mgr-1' },
        { id: 'mgr-1', firstName: 'Priya', lastName: 'Nair', employeeCode: 'EMP-0006', workEmail: null, reportingManagerId: null },
      ]);

      const result = await service.getMyParticipation('e1');
      expect(result.cycles).toHaveLength(1);
      expect(result.cycles[0]).toEqual(
        expect.objectContaining({
          cycleId: 'c1',
          name: 'FY26 360',
          isAnonymous: true,
          meetsMinimum: false,
          progress: expect.objectContaining({ total: 2, completed: 1, pending: 1 }),
        })
      );
      expect(result.cycles[0].requests[1].redactReviewer).toBe(true);
      expect(result.cycles[0].requests[1].reviewerEmployee).toBeNull();
    });

    it('blocks an unrelated employee from nominating for someone else', async () => {
      prisma.employee.findUnique.mockResolvedValue({
        reportingManagerId: 'mgr-1',
        skipLevelManagerId: null,
      });

      await expect(
        service.nominateParticipant(
          'c1',
          'e9',
          { subjectEmployeeId: 'e1', reviewerEmployeeId: 'e2', reviewerType: 'PEER' } as any
        )
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.threeSixtyFeedbackRequest.create).not.toHaveBeenCalled();
    });

    it('SEC-024: enroll rejects a subject outside the actor company', async () => {
      prisma.threeSixtyFeedbackCycle.findUnique.mockResolvedValue({ id: 'c1', isCompleted: false });
      prisma.threeSixtyFeedbackCycle.findFirst.mockResolvedValue({ id: 'c1' });
      prisma.employee.findMany.mockResolvedValue([]);

      await expect(
        service.enrollSubjects('c1', { subjectEmployeeIds: ['e9'] } as any, 'company-a')
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.threeSixtyFeedbackRequest.createMany).not.toHaveBeenCalled();
    });

    it('SEC-024: rejects a cross-tenant subject in createRequest', async () => {
      prisma.threeSixtyFeedbackCycle.findUnique.mockResolvedValue({ id: 'c1', isCompleted: false });
      prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-b' });

      await expect(
        service.createRequest(
          'c1',
          { subjectEmployeeId: 'e9', reviewerEmployeeId: 'e8', reviewerType: 'PEER' } as any,
          'company-a'
        )
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.threeSixtyFeedbackRequest.create).not.toHaveBeenCalled();
    });

    it('SEC-024: rejects a cross-tenant employee in createBulkRequests', async () => {
      prisma.threeSixtyFeedbackCycle.findUnique.mockResolvedValue({ id: 'c1', isCompleted: false });
      prisma.employee.findMany.mockResolvedValue([{ id: 'e1' }]);

      await expect(
        service.createBulkRequests(
          'c1',
          [{ subjectEmployeeId: 'e1', reviewerEmployeeId: 'foreign', reviewerType: 'PEER' }] as any,
          'company-a'
        )
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.threeSixtyFeedbackRequest.createMany).not.toHaveBeenCalled();
    });

    it('SEC-024: rejects reading a cross-tenant reviewer queue in getPendingRequests', async () => {
      prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-b' });

      await expect(service.getPendingRequests('e9', 'company-a')).rejects.toBeInstanceOf(
        NotFoundException
      );
      expect(prisma.threeSixtyFeedbackRequest.findMany).not.toHaveBeenCalled();
    });

    it('submits responses and marks request completed', async () => {
      prisma.threeSixtyFeedbackRequest.findUnique.mockResolvedValue({
        id: 'r1',
        isCompleted: false,
        isDeclined: false,
        nominatedById: null,
        approvedById: 'e1',
        cycle: { id: 'c1', isCompleted: false },
      });
      prisma.threeSixtyFeedbackResponse.createMany.mockResolvedValue({ count: 2 });
      prisma.threeSixtyFeedbackRequest.update.mockResolvedValue({ id: 'r1', isCompleted: true });

      await expect(
        service.submitResponses('r1', [
          { questionId: 'q1', questionText: 'Leadership', rating: 4, comment: 'Strong' },
          { questionId: 'q2', questionText: 'Communication', rating: 5, comment: 'Great' },
        ] as any)
      ).resolves.toEqual({ submitted: 2 });

      expect(prisma.threeSixtyFeedbackRequest.update).toHaveBeenCalledWith({
        where: { id: 'r1' },
        data: {
          isCompleted: true,
          completedAt: expect.any(Date),
        },
      });
    });

    it('throws when submitting responses for missing request', async () => {
      prisma.threeSixtyFeedbackRequest.findUnique.mockResolvedValue(null);

      await expect(service.submitResponses('missing', [] as any)).rejects.toThrow(
        new NotFoundException('Feedback request not found')
      );
    });

    it('declines request with optional reason', async () => {
      prisma.threeSixtyFeedbackRequest.findUnique.mockResolvedValue({
        id: 'r1',
        reviewerEmployeeId: 'e2',
        cycle: { isCompleted: false },
      });
      prisma.threeSixtyFeedbackRequest.update.mockResolvedValue({ id: 'r1', isDeclined: true });

      await expect(service.declineRequest('r1', 'Conflict', 'e2')).resolves.toEqual({
        id: 'r1',
        isDeclined: true,
      });
    });
  });

  describe('report generation', () => {
    it('aggregates ratings, comments and averages by reviewer type', async () => {
      prisma.threeSixtyFeedbackCycle.findUnique.mockResolvedValue({
        questionnaire: [
          { id: 'q1', competencyCode: 'LEADERSHIP' },
          { id: 'q2', competencyCode: 'COMMUNICATION' },
        ],
        minResponses: 2,
      });
      prisma.threeSixtyFeedbackRequest.findMany.mockResolvedValue([
        {
          reviewerType: 'PEER',
          isCompleted: true,
          responses: [
            { questionId: 'q1', questionText: 'Leadership', rating: 4, comment: 'Good' },
            { questionId: 'q2', questionText: 'Communication', rating: 5, comment: null },
          ],
        },
        {
          reviewerType: 'MANAGER',
          isCompleted: true,
          responses: [
            { questionId: 'q1', questionText: 'Leadership', rating: 2, comment: 'Needs work' },
            {
              questionId: 'q2',
              questionText: 'Communication',
              rating: null,
              comment: 'Observe more',
            },
          ],
        },
      ]);

      await expect(service.getEmployeeReport('c1', 'e1')).resolves.toEqual({
        employeeId: 'e1',
        cycleId: 'c1',
        totalReviewers: 2,
        completedResponses: 2,
        pendingResponses: 0,
        declinedResponses: 0,
        minResponses: 2,
        meetsMinimum: true,
        questions: expect.arrayContaining([
          expect.objectContaining({
            questionId: 'q1',
            competencyCode: 'LEADERSHIP',
            averageRating: 3,
            totalResponses: 2,
            comments: ['Good', 'Needs work'],
            ratingsByType: { PEER: 4, MANAGER: 2 },
          }),
          expect.objectContaining({
            questionId: 'q2',
            competencyCode: 'COMMUNICATION',
            averageRating: 5,
            totalResponses: 1,
            comments: ['Observe more'],
            ratingsByType: { PEER: 5, MANAGER: null },
          }),
        ]),
        gapAnalysis: [],
      });
    });

    it('SEC-024: hides a cross-tenant subject report (no existence leak)', async () => {
      prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-b' });

      await expect(service.getEmployeeReport('c1', 'e9', 'company-a')).rejects.toBeInstanceOf(
        NotFoundException
      );
      expect(prisma.threeSixtyFeedbackRequest.findMany).not.toHaveBeenCalled();
    });

    it('generates and persists competency gap analysis', async () => {
      jest.spyOn(service, 'getEmployeeReport').mockResolvedValue({
        employeeId: 'e1',
        cycleId: 'c1',
        totalReviewers: 3,
        meetsMinimum: true,
        minResponses: 3,
        questions: [
          {
            questionId: 'q1',
            questionText: 'Leadership',
            averageRating: 2,
            totalResponses: 3,
            comments: [],
            competencyCode: 'LEADERSHIP',
            ratingsByType: {},
          },
          {
            questionId: 'q2',
            questionText: 'Communication',
            averageRating: 4,
            totalResponses: 3,
            comments: [],
            competencyCode: 'COMMUNICATION',
            ratingsByType: {},
          },
        ],
        gapAnalysis: [],
      } as any);
      prisma.threeSixtyGapAnalysis.upsert.mockResolvedValue({ id: 'gap-1' });

      await expect(
        service.generateGapAnalysis('c1', 'e1', 'mgr-1', { threshold: 3 })
      ).resolves.toEqual({ id: 'gap-1' });

      expect(prisma.threeSixtyGapAnalysis.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { cycleId_employeeId: { cycleId: 'c1', employeeId: 'e1' } },
          create: expect.objectContaining({
            competencyGaps: [
              expect.objectContaining({ competencyCode: 'LEADERSHIP', averageRating: 2 }),
            ],
          }),
        })
      );
    });
  });
});
