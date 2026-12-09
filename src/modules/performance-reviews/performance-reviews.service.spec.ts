import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { PerformanceReviewsService } from './performance-reviews.service';

describe('PerformanceReviewsService', () => {
  let service: PerformanceReviewsService;

  const prisma = {
    reviewCycle: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
    },
    goal: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    reviewFormTemplate: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    threeSixtyFeedbackCycle: {
      findUnique: jest.fn(),
    },
    employee: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    performanceReview: {
      createMany: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      groupBy: jest.fn(),
      aggregate: jest.fn(),
    },
    reviewCompetency: {
      count: jest.fn(),
      createMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    reviewEvidenceAttachment: {
      create: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PerformanceReviewsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<PerformanceReviewsService>(PerformanceReviewsService);
  });

  describe('cycles', () => {
    it('creates cycle with date normalization and defaults', async () => {
      prisma.reviewCycle.create.mockResolvedValue({ id: 'cycle-1' });

      await expect(
        service.createCycle({
          name: 'FY26 Annual',
          type: 'ANNUAL',
          year: 2026,
          periodStart: '2026-01-01',
          periodEnd: '2026-12-31',
        } as any)
      ).resolves.toEqual({ id: 'cycle-1' });

      const createData = prisma.reviewCycle.create.mock.calls[0][0].data;
      expect(createData.periodStart).toEqual(new Date('2026-01-01'));
      expect(createData.periodEnd).toEqual(new Date('2026-12-31'));
      expect(createData.includeSelfAssessment).toBe(true);
      expect(createData.includeManagerAssessment).toBe(true);
      expect(createData.includePeerReview).toBe(false);
      expect(createData.competencies).toEqual([]);
      expect(createData.isActive).toBe(false);
    });

    it('requires and stores a real 360 cycle link when 360 feedback is enabled', async () => {
      await expect(
        service.createCycle({
          name: 'FY26 Annual',
          type: 'ANNUAL',
          year: 2026,
          periodStart: '2026-01-01',
          periodEnd: '2026-12-31',
          include360Feedback: true,
        } as any)
      ).rejects.toThrow('threeSixtyCycleId is required');

      prisma.threeSixtyFeedbackCycle.findUnique.mockResolvedValue({ id: '360-1' });
      prisma.reviewCycle.create.mockResolvedValue({ id: 'cycle-360' });

      await expect(
        service.createCycle({
          name: 'FY26 Annual',
          type: 'ANNUAL',
          year: 2026,
          periodStart: '2026-01-01',
          periodEnd: '2026-12-31',
          include360Feedback: true,
          threeSixtyCycleId: '360-1',
        } as any)
      ).resolves.toEqual({ id: 'cycle-360' });
      const lastCreateCall =
        prisma.reviewCycle.create.mock.calls[prisma.reviewCycle.create.mock.calls.length - 1];
      expect(lastCreateCall[0].data).toEqual(
        expect.objectContaining({
          include360Feedback: true,
          threeSixtyCycleId: '360-1',
        })
      );
    });

    it('finds cycles with optional year filter and reads single cycle', async () => {
      prisma.reviewCycle.findMany.mockResolvedValue([{ id: 'cycle-1' }]);
      prisma.reviewCycle.findUnique
        .mockResolvedValueOnce({ id: 'cycle-1' })
        .mockResolvedValueOnce(null);

      await expect(service.findAllCycles(2026)).resolves.toEqual([{ id: 'cycle-1' }]);
      expect(prisma.reviewCycle.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { year: 2026 } })
      );

      await expect(service.findCycle('cycle-1')).resolves.toEqual({ id: 'cycle-1' });
      await expect(service.findCycle('missing')).rejects.toThrow(
        new NotFoundException('Review cycle not found')
      );
    });

    it('initiates reviews and skips employees with no reporting manager', async () => {
      jest.spyOn(service, 'findCycle').mockResolvedValue({
        id: 'cycle-1',
        isActive: true,
        competencies: [{ competencyName: 'Ownership' }],
      } as any);
      prisma.employee.findMany.mockResolvedValue([
        { id: 'e1', reportingManagerId: 'm1', companyId: 'company-a' },
        { id: 'e2', reportingManagerId: null, companyId: 'company-a' },
      ]);
      prisma.performanceReview.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'r1', employeeId: 'e1', competencyRatings: [] }]);
      prisma.performanceReview.createMany.mockResolvedValue({ count: 1 });
      prisma.reviewCompetency.count.mockResolvedValue(0);
      prisma.reviewCompetency.createMany.mockResolvedValue({ count: 1 });

      // e2 has no reporting manager and must be skipped rather than self-managed.
      await expect(service.initiateReviews('cycle-1', ['e1', 'e2'])).resolves.toEqual({
        created: 1,
        skipped: 1,
        skippedEmployeeIds: ['e2'],
      });
      expect(prisma.performanceReview.createMany).toHaveBeenCalledWith({
        data: [
          {
            reviewCycleId: 'cycle-1',
            employeeId: 'e1',
            managerId: 'm1',
            companyId: 'company-a',
            status: 'NOT_STARTED',
          },
        ],
        skipDuplicates: true,
      });
      expect(prisma.reviewCompetency.createMany).toHaveBeenCalledTimes(1);
    });

    it('SEC-022: scopes findAllCycles to the actor company via reviews relation', async () => {
      prisma.reviewCycle.findMany.mockResolvedValue([]);

      await service.findAllCycles(2026, 'company-a');

      expect(prisma.reviewCycle.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            year: 2026,
            OR: [
              { companyId: 'company-a' },
              { companyId: null, reviews: { some: { employee: { companyId: 'company-a' } } } },
            ],
          }),
        })
      );
    });

    it('SEC-022: initiateReviews only enrolls company-resolved employee ids', async () => {
      jest.spyOn(service, 'findCycle').mockResolvedValue({
        id: 'cycle-1',
        isActive: true,
        competencies: [],
      } as any);
      // Only e1 resolves within company-a; the foreign id is dropped.
      prisma.employee.findMany.mockResolvedValue([
        { id: 'e1', reportingManagerId: 'm1', companyId: 'company-a' },
      ]);
      prisma.performanceReview.findMany.mockResolvedValue([]);
      prisma.performanceReview.createMany.mockResolvedValue({ count: 1 });

      await expect(
        service.initiateReviews('cycle-1', ['e1', 'foreign'], 'company-a')
      ).resolves.toEqual({ created: 1, skipped: 0, skippedEmployeeIds: [] });

      expect(prisma.employee.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['e1', 'foreign'] }, companyId: 'company-a' },
        select: { id: true, reportingManagerId: true, companyId: true },
      });
      expect(prisma.performanceReview.createMany).toHaveBeenCalledWith({
        data: [
          {
            reviewCycleId: 'cycle-1',
            employeeId: 'e1',
            managerId: 'm1',
            companyId: 'company-a',
            status: 'NOT_STARTED',
          },
        ],
        skipDuplicates: true,
      });
    });

    it('SEC-022: hides a cycle that carries a foreign-company review (no existence leak)', async () => {
      prisma.reviewCycle.findUnique.mockResolvedValue({ id: 'cycle-1', reviews: [] });
      prisma.performanceReview.findFirst.mockResolvedValue({ id: 'foreign-review' });

      await expect(service.findCycle('cycle-1', 'company-a')).rejects.toThrow(
        new NotFoundException('Review cycle not found')
      );
    });
  });

  describe('review workflow', () => {
    it('finds all reviews with filters and pagination', async () => {
      prisma.performanceReview.findMany.mockResolvedValue([{ id: 'r1' }]);
      prisma.performanceReview.count.mockResolvedValue(1);

      await expect(
        service.findAllReviews({
          cycleId: 'cycle-1',
          employeeId: 'e1',
          managerId: 'm1',
          status: 'SELF_ASSESSMENT' as any,
          skip: 5,
          take: 10,
        })
      ).resolves.toEqual({
        data: [{ id: 'r1' }],
        total: 1,
        skip: 5,
        take: 10,
      });
    });

    it('finds one review or throws when missing', async () => {
      prisma.performanceReview.findUnique
        .mockResolvedValueOnce({ id: 'r1' })
        .mockResolvedValueOnce(null);

      await expect(service.findReview('r1')).resolves.toEqual({
        id: 'r1',
        computedWeightedScore: null,
      });
      await expect(service.findReview('missing')).rejects.toThrow(
        new NotFoundException('Review not found')
      );
    });

    it('allows the reviewee or assigned manager to read a review', async () => {
      prisma.performanceReview.findUnique.mockResolvedValue({
        id: 'r1',
        employeeId: 'e1',
        managerId: 'm1',
        employee: { companyId: 'c1' },
      });

      await expect(
        service.findReview('r1', 'c1', { employeeId: 'e1', isHrAdmin: false })
      ).resolves.toEqual(expect.objectContaining({ id: 'r1' }));
      await expect(
        service.findReview('r1', 'c1', { employeeId: 'm1', isHrAdmin: false })
      ).resolves.toEqual(expect.objectContaining({ id: 'r1' }));
    });

    it('denies review reads to actors who are not owner, manager, or HR', async () => {
      prisma.performanceReview.findUnique.mockResolvedValueOnce({
        id: 'r1',
        employeeId: 'e1',
        managerId: 'm1',
        employee: { companyId: 'c1' },
      });

      await expect(
        service.findReview('r1', 'c1', { employeeId: 'other', isHrAdmin: false })
      ).rejects.toThrow(new ForbiddenException('You do not have access to this performance review'));
    });

    it('computes a weighted score from per-competency weightage configuration', async () => {
      prisma.performanceReview.findUnique.mockResolvedValueOnce({
        id: 'r1',
        reviewCycle: {
          ratingScale: {
            min: 1,
            max: 5,
            weightageConfiguration: { competencies: { LEAD: 3, EXEC: 1 } },
          },
        },
        competencyRatings: [
          { competencyCode: 'LEAD', finalRating: 4 },
          { competencyCode: 'EXEC', finalRating: 2 },
        ],
      });

      const result = await service.findReview('r1');
      // (3*4 + 1*2) / (3+1) = 3.5
      expect(result.computedWeightedScore).toEqual(
        expect.objectContaining({ weightedScore: 3.5, method: 'COMPETENCY' })
      );
    });

    it('reports forced-distribution deviation against the configured target', async () => {
      prisma.reviewCycle.findUnique.mockResolvedValueOnce({
        ratingScale: { forcedDistribution: { targets: { '5': 10 }, tolerance: 5 } },
      });
      prisma.performanceReview.findMany.mockResolvedValueOnce([
        { finalRating: 5 },
        { finalRating: 5 },
        { finalRating: 3 },
        { finalRating: 3 },
      ]);

      const result = await service.getForcedDistribution('cycle-1');
      expect(result.percentages['5']).toBe(50);
      expect(result.hasTarget).toBe(true);
      expect(result.overAllocatedBuckets).toContain('5'); // 50% actual vs 10% target > 5% tolerance
      expect(result.withinTolerance).toBe(false);
    });

    it('submits self assessment', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        employeeId: 'e1',
        status: 'NOT_STARTED',
        reviewCycle: { isActive: true, isCompleted: false, includeSelfAssessment: true },
        goalsReviewed: [],
      } as any);
      prisma.performanceReview.update.mockResolvedValue({ id: 'r1', status: 'SELF_ASSESSMENT' });

      await expect(
        service.submitSelfAssessment(
          'r1',
          {
            selfAssessment: 'Good year',
            selfRating: 4,
          } as any,
          'e1'
        )
      ).resolves.toEqual({ id: 'r1', status: 'SELF_ASSESSMENT' });

      const updateData = prisma.performanceReview.update.mock.calls[0][0].data;
      expect(updateData.selfCompetencyRatings).toEqual([]);
      expect(updateData.selfSubmittedAt).toBeInstanceOf(Date);
      expect(updateData.status).toBe('SELF_ASSESSMENT');
    });

    it('persists review evidence attachments outside the goalsReviewed JSON field', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        employeeId: 'e1',
        status: 'NOT_STARTED',
        reviewCycle: { isActive: true, isCompleted: false, includeSelfAssessment: true },
        goalsReviewed: [],
      } as any);
      prisma.performanceReview.update.mockResolvedValue({ id: 'r1', status: 'SELF_ASSESSMENT' });
      prisma.reviewEvidenceAttachment.createMany.mockResolvedValue({ count: 1 });

      await service.submitSelfAssessment(
        'r1',
        {
          selfAssessment: 'Good year',
          selfRating: 4,
          evidenceAttachments: [
            { fileName: 'proof.pdf', fileUrl: 'https://example.test/proof.pdf' },
          ],
        } as any,
        'e1'
      );

      expect(prisma.reviewEvidenceAttachment.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            reviewId: 'r1',
            stage: 'SELF_ASSESSMENT',
            fileName: 'proof.pdf',
            uploadedById: 'e1',
          }),
        ],
      });
    });

    it('submits manager assessment with defaults', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        managerId: 'm1',
        status: 'SELF_ASSESSMENT',
        reviewCycle: {
          isActive: true,
          isCompleted: false,
          includeSelfAssessment: true,
          includeManagerAssessment: true,
        },
        goalsReviewed: [],
      } as any);
      prisma.performanceReview.update.mockResolvedValue({ id: 'r1', status: 'MANAGER_ASSESSMENT' });

      await expect(
        service.submitManagerAssessment(
          'r1',
          {
            managerAssessment: 'Strong contributor',
            managerRating: 5,
          } as any,
          'm1'
        )
      ).resolves.toEqual({ id: 'r1', status: 'MANAGER_ASSESSMENT' });

      const updateData = prisma.performanceReview.update.mock.calls[0][0].data;
      expect(updateData.managerCompetencyRatings).toEqual([]);
      expect(updateData.developmentAreas).toEqual([]);
      expect(updateData.strengths).toEqual([]);
      expect(updateData.promotionRecommendation).toBe(false);
      expect(updateData.pipRecommendation).toBe(false);
      expect(updateData.managerSubmittedAt).toBeInstanceOf(Date);
      expect(updateData.status).toBe('MANAGER_ASSESSMENT');
    });

    it('finalizes and acknowledges review', async () => {
      let reviewStatus = 'MANAGER_ASSESSMENT';
      jest.spyOn(service, 'findReview').mockImplementation(async () => ({
        id: 'r1',
        employeeId: 'e1',
        status: reviewStatus,
        reviewCycle: {
          isActive: true,
          isCompleted: false,
          includeSelfAssessment: true,
          includeManagerAssessment: true,
          ratingScale: { min: 1, max: 5 },
        },
      } as any));
      prisma.performanceReview.update
        .mockResolvedValueOnce({ id: 'r1', status: 'COMPLETED' })
        .mockResolvedValueOnce({ id: 'r1', status: 'ACKNOWLEDGED' });

      await expect(
        service.finalizeReview('r1', { finalRating: 4.5, overallComments: 'Excellent' } as any, {
          isHrAdmin: true,
        })
      ).resolves.toEqual({ id: 'r1', status: 'COMPLETED' });
      const finalizedData = prisma.performanceReview.update.mock.calls[0][0].data;
      expect(finalizedData.managerFinalizedAt).toBeInstanceOf(Date);

      reviewStatus = 'COMPLETED';
      await expect(service.acknowledgeReview('r1', 'e1')).resolves.toEqual({
        id: 'r1',
        status: 'ACKNOWLEDGED',
      });
      const ackData = prisma.performanceReview.update.mock.calls[1][0].data;
      expect(ackData.employeeAcknowledgedAt).toBeInstanceOf(Date);
      expect(ackData.status).toBe('ACKNOWLEDGED');
    });

    it('returns my reviews and dashboard stats', async () => {
      prisma.performanceReview.findMany.mockResolvedValue([{ id: 'r1' }]);
      prisma.performanceReview.count.mockResolvedValue(20);
      prisma.performanceReview.groupBy.mockResolvedValue([
        { status: 'NOT_STARTED', _count: 5 },
        { status: 'COMPLETED', _count: 15 },
      ]);
      prisma.performanceReview.aggregate.mockResolvedValue({ _avg: { finalRating: 4.2 } });
      prisma.reviewCycle.count.mockResolvedValue(1);

      await expect(service.getMyReviews('e1', 'e1')).resolves.toEqual([{ id: 'r1' }]);
      await expect(service.getDashboardStats('cycle-1')).resolves.toEqual({
        total: 20,
        byStatus: {
          NOT_STARTED: 5,
          COMPLETED: 15,
        },
        averageRating: 4.2,
        activeCycles: 1,
        completedReviews: 15,
        avgRating: 4.2,
      });

      expect(prisma.performanceReview.aggregate).toHaveBeenCalledWith({
        where: {
          reviewCycleId: 'cycle-1',
          finalRating: { not: null },
        },
        _avg: { finalRating: true },
      });
    });

    it('enforces self and manager review ownership', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        employeeId: 'emp-1',
        managerId: 'mgr-1',
        goalsReviewed: [],
      } as any);

      await expect(
        service.submitSelfAssessment(
          'r1',
          { selfAssessment: 'Nope', selfRating: 3 } as any,
          'emp-2'
        )
      ).rejects.toBeInstanceOf(ForbiddenException);

      await expect(
        service.submitManagerAssessment(
          'r1',
          { managerAssessment: 'Nope', managerRating: 3 } as any,
          'mgr-2'
        )
      ).rejects.toBeInstanceOf(ForbiddenException);

      await expect(service.acknowledgeReview('r1', 'emp-2')).rejects.toBeInstanceOf(
        ForbiddenException
      );
      await expect(service.getMyReviews('emp-1', 'emp-2')).rejects.toBeInstanceOf(
        ForbiddenException
      );
    });

    it('rejects finalize/calibrate by a manager who does not own the review', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        employeeId: 'emp-1',
        managerId: 'mgr-1',
        reviewCycle: { ratingScale: { min: 1, max: 5 } },
        goalsReviewed: [],
      } as any);

      await expect(
        service.finalizeReview('r1', { finalRating: 4, overallComments: 'x' } as any, {
          employeeId: 'mgr-2',
        })
      ).rejects.toBeInstanceOf(ForbiddenException);

      await expect(
        service.calibrateReview('r1', { calibratedRating: 4 } as any, { employeeId: 'mgr-2' })
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows the assigned manager to finalize their own review', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        employeeId: 'emp-1',
        managerId: 'mgr-1',
        status: 'MANAGER_ASSESSMENT',
        reviewCycle: {
          isActive: true,
          isCompleted: false,
          includeSelfAssessment: true,
          includeManagerAssessment: true,
          ratingScale: { min: 1, max: 5 },
        },
        goalsReviewed: [],
      } as any);
      prisma.performanceReview.update.mockResolvedValue({ id: 'r1', status: 'COMPLETED' });

      await expect(
        service.finalizeReview('r1', { finalRating: 4, overallComments: 'x' } as any, {
          employeeId: 'mgr-1',
        })
      ).resolves.toEqual({ id: 'r1', status: 'COMPLETED' });
    });

    it('rejects peer review from the reviewee and from cross-tenant actors', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        employeeId: 'emp-1',
        managerId: 'mgr-1',
        goalsReviewed: [],
      } as any);

      await expect(
        service.submitPeerReview('r1', { rating: 4 } as any, { employeeId: 'emp-1' })
      ).rejects.toBeInstanceOf(ForbiddenException);

      prisma.employee.findUnique
        .mockResolvedValueOnce({ companyId: 'company-b' }) // actor
        .mockResolvedValueOnce({ companyId: 'company-a' }); // reviewee
      await expect(
        service.submitPeerReview('r1', { rating: 4 } as any, { employeeId: 'peer-1' })
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('cycle workflow', () => {
    it('rejects initiate on an inactive cycle', async () => {
      jest.spyOn(service, 'findCycle').mockResolvedValue({ id: 'cycle-1', isActive: false } as any);
      await expect(service.initiateReviews('cycle-1', ['e1'])).rejects.toThrow(
        'Activate the review cycle'
      );
    });

    it('rejects self assessment outside the window', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        employeeId: 'e1',
        status: 'NOT_STARTED',
        reviewCycle: {
          isActive: true,
          isCompleted: false,
          includeSelfAssessment: true,
          selfAssessmentStart: new Date('2099-01-01'),
          selfAssessmentEnd: new Date('2099-01-31'),
        },
      } as any);
      await expect(
        service.submitSelfAssessment('r1', { selfRating: 4 } as any, 'e1')
      ).rejects.toThrow('window is closed');
    });

    it('rejects manager assessment before self when self is required', async () => {
      jest.spyOn(service, 'findReview').mockResolvedValue({
        id: 'r1',
        employeeId: 'e1',
        managerId: 'm1',
        status: 'NOT_STARTED',
        reviewCycle: {
          isActive: true,
          isCompleted: false,
          includeSelfAssessment: true,
          includeManagerAssessment: true,
        },
      } as any);
      await expect(
        service.submitManagerAssessment('r1', { managerRating: 4 } as any, 'm1')
      ).rejects.toThrow('not available');
    });

    it('rejects publish before the publication date unless HR overrides', async () => {
      jest.spyOn(service, 'findCycle').mockResolvedValue({
        id: 'cycle-1',
        companyId: 'company-a',
        name: 'FY26',
        resultsPublicationDate: new Date('2099-01-01'),
      } as any);
      await expect(service.publishCycle('cycle-1', {}, 'company-a', { isHr: true })).rejects.toThrow(
        'publication date'
      );
      prisma.reviewCycle.update.mockResolvedValue({ id: 'cycle-1' });
      prisma.performanceReview.findMany.mockResolvedValue([]);
      await expect(
        service.publishCycle(
          'cycle-1',
          { override: true, reason: 'Board asked to release early' },
          'company-a',
          { isHr: true }
        )
      ).resolves.toEqual({ id: 'cycle-1' });
    });

    it('hides the final rating from the employee before results are published', async () => {
      prisma.performanceReview.findMany.mockResolvedValue([
        {
          id: 'r1',
          employeeId: 'e1',
          managerId: 'm1',
          finalRating: 4,
          managerAssessment: 'secret',
          status: 'COMPLETED',
          reviewCycle: { resultsPublishedAt: null },
        },
      ]);
      const rows = await service.getMyReviews('e1', 'e1');
      expect(rows[0].finalRating).toBeNull();
      expect(rows[0].managerAssessment).toBeNull();
    });
  });
});
