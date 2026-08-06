import { NotFoundException } from '@nestjs/common';
import { PredictiveAnalyticsService } from './predictive-analytics.service';

describe('PredictiveAnalyticsService', () => {
  let service: PredictiveAnalyticsService;
  const actor = {
    employeeId: 'manager-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  } as any;

  const prisma = {
    employee: {
      findMany: jest.fn(),
    },
    attritionPrediction: {
      groupBy: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
    },
    department: {
      findMany: jest.fn(),
    },
    resignation: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    jobRequisition: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    workforceForecast: {
      deleteMany: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
    },
    performanceReview: {
      findMany: jest.fn(),
    },
    attendance: {
      findMany: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PredictiveAnalyticsService(prisma as any);
  });

  it('runs attrition prediction and upserts records', async () => {
    const now = Date.now();
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        isActive: true,
        dateOfJoining: new Date(now - 15 * 30 * 24 * 60 * 60 * 1000),
        resignation: null,
        performanceReviews: [
          { finalRating: 2, managerRating: null, selfRating: null, createdAt: new Date() },
        ],
        moodCheckIns: [
          { mood: 'SAD', date: new Date() },
          { mood: 'VERY_SAD', date: new Date() },
        ],
        recognitionsReceived: [],
        goals: [
          {
            status: 'ACTIVE',
            startDate: new Date(now - 60 * 24 * 60 * 60 * 1000),
            endDate: new Date(now + 60 * 24 * 60 * 60 * 1000),
            completedAt: null,
          },
        ],
        attendances: [{ date: new Date(), status: 'ABSENT', isLateArrival: true }],
      },
      {
        id: 'emp-2',
        isActive: true,
        dateOfJoining: new Date(now - 40 * 30 * 24 * 60 * 60 * 1000),
        resignation: null,
        performanceReviews: [
          { finalRating: 4.5, managerRating: null, selfRating: null, createdAt: new Date() },
        ],
        moodCheckIns: [
          { mood: 'HAPPY', date: new Date() },
          { mood: 'VERY_HAPPY', date: new Date() },
        ],
        recognitionsReceived: [{ createdAt: new Date() }],
        goals: [
          {
            status: 'COMPLETED',
            startDate: new Date(now - 90 * 24 * 60 * 60 * 1000),
            endDate: new Date(now - 10 * 24 * 60 * 60 * 1000),
            completedAt: new Date(now - 12 * 24 * 60 * 60 * 1000),
          },
        ],
        attendances: [{ date: new Date(), status: 'PRESENT', isLateArrival: false }],
      },
      {
        id: 'emp-3',
        isActive: false,
        dateOfJoining: new Date(now - 18 * 30 * 24 * 60 * 60 * 1000),
        resignation: {
          submissionDate: new Date(now - 15 * 24 * 60 * 60 * 1000),
          approvedLWD: new Date(now - 7 * 24 * 60 * 60 * 1000),
        },
        performanceReviews: [
          {
            finalRating: 2.5,
            managerRating: null,
            selfRating: null,
            createdAt: new Date(now - 20 * 24 * 60 * 60 * 1000),
          },
        ],
        moodCheckIns: [{ mood: 'SAD', date: new Date(now - 30 * 24 * 60 * 60 * 1000) }],
        recognitionsReceived: [],
        goals: [
          {
            status: 'ACTIVE',
            startDate: new Date(now - 120 * 24 * 60 * 60 * 1000),
            endDate: new Date(now + 10 * 24 * 60 * 60 * 1000),
            completedAt: null,
          },
        ],
        attendances: [
          { date: new Date(now - 10 * 24 * 60 * 60 * 1000), status: 'ABSENT', isLateArrival: true },
        ],
      },
    ]);

    prisma.attritionPrediction.findFirst
      .mockResolvedValueOnce({ id: 'existing-1' })
      .mockResolvedValueOnce(null);
    prisma.attritionPrediction.update.mockResolvedValue({ id: 'existing-1' });
    prisma.attritionPrediction.create.mockResolvedValue({ id: 'new-1' });

    const result = await service.runAttritionPrediction('company-1', actor);

    expect(result.totalAnalyzed).toBe(3);
    expect(prisma.attritionPrediction.update).toHaveBeenCalledTimes(1);
    expect(prisma.attritionPrediction.create).toHaveBeenCalledTimes(1);
    expect(
      result.predictions.high +
        result.predictions.medium +
        result.predictions.low +
        result.predictions.veryLow +
        result.predictions.veryHigh
    ).toBe(2);
  });

  it('returns attrition predictions with filters', async () => {
    prisma.attritionPrediction.findMany.mockResolvedValue([{ id: 'pred-1' }]);

    const result = await service.getAttritionPredictions(
      {
        companyId: 'company-1',
        riskLevel: 'HIGH' as any,
        predictionType: 'ATTRITION_RISK' as any,
        departmentId: 'dept-1',
      },
      actor
    );

    expect(result).toEqual([{ id: 'pred-1' }]);
    expect(prisma.attritionPrediction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          riskLevel: 'HIGH',
          predictionType: 'ATTRITION_RISK',
          employee: { departmentId: 'dept-1' },
        }),
      })
    );
  });

  it('returns attrition summary grouped by risk level', async () => {
    prisma.attritionPrediction.groupBy.mockResolvedValue([
      { riskLevel: 'HIGH', _count: 4 },
      { riskLevel: 'MEDIUM', _count: 6 },
    ]);

    const result = await service.getAttritionSummary('company-1', actor);

    expect(result).toEqual([
      { riskLevel: 'HIGH', count: 4 },
      { riskLevel: 'MEDIUM', count: 6 },
    ]);
  });

  it('throws when acknowledging unknown prediction', async () => {
    prisma.attritionPrediction.findUnique.mockResolvedValue(null);

    await expect(
      service.acknowledgePrediction('missing', { actionTaken: 'Call employee' }, actor)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('acknowledges prediction and stores action metadata', async () => {
    prisma.attritionPrediction.findUnique.mockResolvedValue({
      id: 'pred-1',
      companyId: 'company-1',
    });
    prisma.attritionPrediction.update.mockResolvedValue({
      id: 'pred-1',
      isAcknowledged: true,
      actionTaken: 'Discuss growth path',
    });

    const result = await service.acknowledgePrediction(
      'pred-1',
      {
        actionTaken: 'Discuss growth path',
      },
      actor
    );

    expect(result).toEqual(expect.objectContaining({ isAcknowledged: true }));
  });

  it('runs workforce forecast and stores quarterly projections', async () => {
    prisma.department.findMany.mockResolvedValue([
      { id: 'dept-1', _count: { employees: 20 } },
      { id: 'dept-2', _count: { employees: 10 } },
    ]);
    prisma.employee.findMany.mockResolvedValue([
      { departmentId: 'dept-1', dateOfJoining: new Date('2026-01-01T00:00:00.000Z') },
      { departmentId: 'dept-1', dateOfJoining: new Date('2026-02-01T00:00:00.000Z') },
      { departmentId: 'dept-2', dateOfJoining: new Date('2026-02-15T00:00:00.000Z') },
    ]);
    prisma.resignation.findMany.mockResolvedValue([
      {
        submissionDate: new Date('2026-01-20T00:00:00.000Z'),
        approvedLWD: new Date('2026-02-01T00:00:00.000Z'),
        employee: { departmentId: 'dept-1' },
      },
      {
        submissionDate: new Date('2026-02-20T00:00:00.000Z'),
        approvedLWD: new Date('2026-03-01T00:00:00.000Z'),
        employee: { departmentId: 'dept-2' },
      },
    ]);
    prisma.jobRequisition.findMany.mockResolvedValue([
      { departmentId: 'dept-1', positions: 5 },
      { departmentId: 'dept-2', positions: 2 },
    ]);
    prisma.workforceForecast.deleteMany.mockResolvedValue({ count: 1 });
    prisma.workforceForecast.create.mockResolvedValue({ id: 'wf-1' });

    const result = await service.runWorkforceForecast('company-1', actor);

    expect(result.totalDepartments).toBe(2);
    expect(prisma.workforceForecast.deleteMany).toHaveBeenCalledTimes(1);
    expect(prisma.workforceForecast.create).toHaveBeenCalledTimes(2);
    // Response still surfaces the hiring recommendation to the caller.
    expect(result.forecasts[0].hiringRecommendation).toEqual(
      expect.objectContaining({ action: expect.any(String) })
    );
  });

  it('persists workforce forecasts without the unknown hiringRecommendation argument', async () => {
    // Reproduces BUG B: the service used to pass `hiringRecommendation` straight
    // into prisma.workforceForecast.create, which is not a column on the model
    // and made Prisma throw "Unknown argument `hiringRecommendation`" -> 500.
    const VALID_MODEL_FIELDS = new Set([
      'companyId',
      'departmentId',
      'forecastDate',
      'forecastPeriod',
      'currentHeadcount',
      'projectedAttrition',
      'projectedHiring',
      'projectedHeadcount',
      'demandForecast',
      'supplyGap',
      'assumptions',
      'factors',
      'modelVersion',
    ]);

    prisma.department.findMany.mockResolvedValue([{ id: 'dept-1', _count: { employees: 20 } }]);
    prisma.employee.findMany.mockResolvedValue([
      { departmentId: 'dept-1', dateOfJoining: new Date('2026-01-01T00:00:00.000Z') },
    ]);
    prisma.resignation.findMany.mockResolvedValue([]);
    prisma.jobRequisition.findMany.mockResolvedValue([{ departmentId: 'dept-1', positions: 5 }]);
    prisma.workforceForecast.deleteMany.mockResolvedValue({ count: 0 });
    // Simulate Prisma's runtime validation: reject any data key that is not a
    // real column on the model (mirrors the original "Unknown argument" error).
    prisma.workforceForecast.create.mockImplementation(({ data }: any) => {
      const unknown = Object.keys(data).find(key => !VALID_MODEL_FIELDS.has(key));
      if (unknown) {
        throw new Error(`Unknown argument \`${unknown}\`.`);
      }
      return Promise.resolve({ id: 'wf-1' });
    });

    const result = await service.runWorkforceForecast('company-1', actor);

    expect(prisma.workforceForecast.create).toHaveBeenCalledTimes(1);
    const persisted = prisma.workforceForecast.create.mock.calls[0][0].data;
    expect(persisted).not.toHaveProperty('hiringRecommendation');
    // The recommendation is folded into the model's `assumptions` Json column.
    expect(persisted.assumptions).toEqual(
      expect.objectContaining({
        hiringRecommendation: expect.objectContaining({ action: expect.any(String) }),
      })
    );
    expect(result.forecasts[0].hiringRecommendation).toEqual(
      expect.objectContaining({ action: expect.any(String) })
    );
  });

  it('returns workforce forecasts with optional department filter', async () => {
    prisma.workforceForecast.findMany.mockResolvedValue([{ id: 'wf-1' }]);

    const all = await service.getWorkforceForecasts('company-1', actor);
    const byDept = await service.getWorkforceForecasts('company-1', actor, 'dept-1');

    expect(all).toEqual([{ id: 'wf-1' }]);
    expect(byDept).toEqual([{ id: 'wf-1' }]);
    expect(prisma.workforceForecast.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ where: expect.objectContaining({ departmentId: 'dept-1' }) })
    );
  });

  it('computes performance trajectory trends', async () => {
    prisma.performanceReview.findMany.mockResolvedValue([
      {
        employeeId: 'emp-1',
        finalRating: 4,
        managerRating: null,
        selfRating: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        employee: { id: 'emp-1', firstName: 'A', lastName: 'One', departmentId: 'dept-1' },
      },
      {
        employeeId: 'emp-1',
        finalRating: 3,
        managerRating: null,
        selfRating: null,
        createdAt: new Date('2025-12-01T00:00:00.000Z'),
        employee: { id: 'emp-1', firstName: 'A', lastName: 'One', departmentId: 'dept-1' },
      },
      {
        employeeId: 'emp-2',
        finalRating: 2,
        managerRating: null,
        selfRating: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        employee: { id: 'emp-2', firstName: 'B', lastName: 'Two', departmentId: 'dept-2' },
      },
      {
        employeeId: 'emp-2',
        finalRating: 4,
        managerRating: null,
        selfRating: null,
        createdAt: new Date('2025-12-01T00:00:00.000Z'),
        employee: { id: 'emp-2', firstName: 'B', lastName: 'Two', departmentId: 'dept-2' },
      },
      {
        employeeId: 'emp-3',
        finalRating: null,
        managerRating: null,
        selfRating: null,
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
        employee: { id: 'emp-3', firstName: 'C', lastName: 'Three', departmentId: 'dept-1' },
      },
    ]);

    const result = await service.getPerformanceTrajectory('company-1', actor);

    expect(result.totalWithMultipleReviews).toBe(2);
    expect(result.improving).toBe(1);
    expect(result.declining).toBe(1);
  });

  it('computes absenteeism patterns and peak absence day', async () => {
    prisma.attendance.findMany.mockResolvedValue([
      { date: new Date('2026-02-02T00:00:00.000Z'), employeeId: 'emp-1' },
      { date: new Date('2026-02-03T00:00:00.000Z'), employeeId: 'emp-1' },
      { date: new Date('2026-02-03T00:00:00.000Z'), employeeId: 'emp-2' },
      { date: new Date('2026-02-03T00:00:00.000Z'), employeeId: 'emp-3' },
      { date: new Date('2026-02-03T00:00:00.000Z'), employeeId: 'emp-1' },
      { date: new Date('2026-02-03T00:00:00.000Z'), employeeId: 'emp-1' },
      { date: new Date('2026-02-03T00:00:00.000Z'), employeeId: 'emp-1' },
      { date: new Date('2026-02-04T00:00:00.000Z'), employeeId: 'emp-2' },
      { date: new Date('2026-02-04T00:00:00.000Z'), employeeId: 'emp-2' },
      { date: new Date('2026-02-04T00:00:00.000Z'), employeeId: 'emp-2' },
      { date: new Date('2026-02-04T00:00:00.000Z'), employeeId: 'emp-2' },
      { date: new Date('2026-02-04T00:00:00.000Z'), employeeId: 'emp-2' },
    ]);

    const result = await service.getAbsenteeismPatterns('company-1', actor);

    expect(result.totalAbsences).toBe(12);
    expect(result.peakAbsenceDay).toBe('Tuesday');
    expect(result.frequentAbsenteesCount).toBeGreaterThan(0);
  });

  it('returns early warning alerts for high-risk unacknowledged predictions', async () => {
    prisma.attritionPrediction.findMany.mockResolvedValue([
      {
        id: 'pred-1',
        riskLevel: 'HIGH',
        riskScore: 72,
        confidence: 88,
        factors: { mood: { risk: 'Low mood trend' } },
        recommendations: ['Immediate manager check-in'],
        validUntil: new Date('2026-04-01T00:00:00.000Z'),
        employee: {
          id: 'emp-1',
          firstName: 'Asha',
          lastName: 'Sharma',
          employeeCode: 'EMP001',
          department: { id: 'dept-1', name: 'Engineering' },
          designation: { id: 'des-1', name: 'Senior Engineer' },
          reportingManagerId: 'mgr-1',
        },
      },
    ]);

    const result = await service.getEarlyWarningAlerts('company-1', actor);

    expect(result.totalAlerts).toBe(1);
    expect(result.alerts[0]).toEqual(
      expect.objectContaining({
        predictionId: 'pred-1',
        severity: 'HIGH',
      })
    );
  });

  it('returns performance predictions with high performers and development needs', async () => {
    prisma.performanceReview.findMany.mockResolvedValue([
      {
        employeeId: 'emp-1',
        finalRating: 4.5,
        managerRating: null,
        selfRating: null,
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        employee: {
          id: 'emp-1',
          firstName: 'Asha',
          lastName: 'Sharma',
          employeeCode: 'EMP001',
          department: { id: 'dept-1', name: 'Engineering' },
          designation: { id: 'des-1', name: 'Senior Engineer' },
        },
      },
      {
        employeeId: 'emp-1',
        finalRating: 4.2,
        managerRating: null,
        selfRating: null,
        createdAt: new Date('2025-12-01T00:00:00.000Z'),
        employee: {
          id: 'emp-1',
          firstName: 'Asha',
          lastName: 'Sharma',
          employeeCode: 'EMP001',
          department: { id: 'dept-1', name: 'Engineering' },
          designation: { id: 'des-1', name: 'Senior Engineer' },
        },
      },
      {
        employeeId: 'emp-2',
        finalRating: 2.4,
        managerRating: null,
        selfRating: null,
        createdAt: new Date('2026-03-02T00:00:00.000Z'),
        employee: {
          id: 'emp-2',
          firstName: 'Ravi',
          lastName: 'Verma',
          employeeCode: 'EMP002',
          department: { id: 'dept-2', name: 'Finance' },
          designation: { id: 'des-2', name: 'Analyst' },
        },
      },
    ]);

    const result = await service.getPerformancePredictions('company-1', actor);

    expect(result.totalAnalyzed).toBe(2);
    expect(result.highPerformerIdentification.total).toBe(1);
    expect(result.developmentNeedsPrediction.total).toBe(1);
  });

  it('returns workforce planning insights from forecast rows', async () => {
    prisma.workforceForecast.findMany.mockResolvedValue([
      {
        departmentId: 'dept-1',
        currentHeadcount: 30,
        projectedHeadcount: 27,
        demandForecast: 33,
        projectedAttrition: 4,
        projectedHiring: 1,
        supplyGap: -3,
        department: { id: 'dept-1', name: 'Engineering' },
      },
      {
        departmentId: 'dept-2',
        currentHeadcount: 10,
        projectedHeadcount: 9,
        demandForecast: 11,
        projectedAttrition: 1,
        projectedHiring: 0,
        supplyGap: -1,
        department: { id: 'dept-2', name: 'Finance' },
      },
    ]);

    const result = await service.getWorkforcePlanningInsights('company-1', actor);

    expect(result.period).toBe('Q+1');
    expect(result.demandForecasting.totalDemand).toBe(44);
    expect(result.hiringRecommendations).toHaveLength(2);
    expect(result.hiringRecommendations[0]).toEqual(
      expect.objectContaining({ recommendedHiring: 6 })
    );
  });

  it('generates retention recommendation sets and mood scores', () => {
    const highRisk = (service as any).generateRetentionRecommendations(
      {
        averageMood: { employeeValue: 2.1 },
        recognitionCount90: { employeeValue: 0 },
        latestRating: { employeeValue: 2.5 },
        goalCompletionRate: { employeeValue: 20 },
        tenureMonths: { employeeValue: 14 },
        absenceRate90: { employeeValue: 18 },
      },
      'HIGH'
    );

    const lowRisk = (service as any).generateRetentionRecommendations({}, 'VERY_LOW');

    expect(highRisk.length).toBeGreaterThan(4);
    expect(lowRisk).toEqual([]);
    expect((service as any).moodToScore('VERY_HAPPY')).toBe(5);
    expect((service as any).moodToScore('NEUTRAL')).toBe(3);
    expect((service as any).moodToScore('VERY_SAD')).toBe(1);
    expect((service as any).moodToScore('UNKNOWN')).toBe(3);
  });
});
