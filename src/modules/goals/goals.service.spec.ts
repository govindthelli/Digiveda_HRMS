import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GoalsService } from './goals.service';

describe('GoalsService', () => {
  let service: GoalsService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      goal: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        groupBy: jest.fn(),
      },
      goalProgress: {
        create: jest.fn(),
      },
      goalRevision: {
        create: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
      },
      employee: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
    };
    service = new GoalsService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('applies type filter in findAll and returns paginated result', async () => {
    prisma.goal.findMany.mockResolvedValue([{ id: 'goal-1' }]);
    prisma.goal.count.mockResolvedValue(1);

    const result = await service.findAll({
      employeeId: 'emp-1',
      status: 'ACTIVE' as any,
      type: 'INDIVIDUAL' as any,
      year: 2026,
      skip: 0,
      take: 10,
    });

    expect(result.total).toBe(1);
    expect(prisma.goal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: 'emp-1',
          status: 'ACTIVE',
          type: 'INDIVIDUAL',
        }),
      })
    );
  });

  it('throws not found when goal does not exist', async () => {
    prisma.goal.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing-goal')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('injects tenant scope through the employee relation in findAll', async () => {
    prisma.goal.findMany.mockResolvedValue([]);
    prisma.goal.count.mockResolvedValue(0);

    await service.findAll({ companyId: 'company-a' });

    expect(prisma.goal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employee: { companyId: 'company-a' } }),
      })
    );
  });

  it('hides cross-tenant goals in findOne (no existence leak)', async () => {
    prisma.goal.findUnique.mockResolvedValue({
      id: 'goal-1',
      employee: { id: 'emp-1', companyId: 'company-b' },
    });

    await expect(service.findOne('goal-1', 'company-a')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('uses direct report ids while fetching team goals', async () => {
    prisma.employee.findMany.mockResolvedValue([{ id: 'emp-1' }, { id: 'emp-2' }]);
    prisma.goal.findMany.mockResolvedValue([{ id: 'goal-1' }]);

    const result = await service.getTeamGoals('mgr-1');

    expect(result).toEqual([{ id: 'goal-1' }]);
    expect(prisma.goal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { employeeId: { in: ['emp-1', 'emp-2'] } },
      })
    );
  });

  it('SEC-021: scopes team goals to the actor company by id', async () => {
    prisma.employee.findMany.mockResolvedValue([{ id: 'emp-1' }]);
    prisma.goal.findMany.mockResolvedValue([{ id: 'goal-1' }]);

    await service.getTeamGoals('mgr-1', 'company-a');

    expect(prisma.employee.findMany).toHaveBeenCalledWith({
      where: { reportingManagerId: 'mgr-1', companyId: 'company-a' },
      select: { id: true },
    });
    expect(prisma.goal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: { in: ['emp-1'] },
          employee: { companyId: 'company-a' },
        }),
      })
    );
  });

  it('SEC-021: scopes by-id getMyGoals to the actor company', async () => {
    prisma.goal.findMany.mockResolvedValue([]);

    await service.getMyGoals('emp-9', 'company-a');

    expect(prisma.goal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { employeeId: 'emp-9', employee: { companyId: 'company-a' } },
      })
    );
  });

  it('SEC-021: scopes dashboard aggregates to the actor company', async () => {
    prisma.goal.count.mockResolvedValue(0);
    prisma.goal.groupBy.mockResolvedValue([]);
    prisma.goal.findMany.mockResolvedValue([]);

    await service.getDashboardStats(2026, 'company-a');

    expect(prisma.goal.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employee: { companyId: 'company-a' } }),
      })
    );
  });

  it('stores Decimal goal values and normalizes created goal numbers', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1' });
    prisma.goal.create.mockResolvedValue({
      id: 'goal-1',
      targetValue: new Prisma.Decimal('12.5000'),
      currentValue: new Prisma.Decimal('0'),
      employee: { id: 'emp-1' },
      parentGoal: null,
    });

    prisma.goal.findMany.mockResolvedValue([]);

    const result = await service.create('emp-1', {
      title: 'Ship KPI',
      description: 'Increase release quality beyond current baseline',
      type: 'KPI',
      metricType: 'PERCENTAGE',
      targetValue: 12.5,
      unit: '%',
      weight: 40,
      startDate: '2026-01-01T00:00:00.000Z',
      endDate: '2026-12-31T00:00:00.000Z',
    } as any);

    expect(prisma.goal.create.mock.calls[0][0].data.targetValue).toBeInstanceOf(Prisma.Decimal);
    expect(result).toEqual(
      expect.objectContaining({
        id: 'goal-1',
        targetValue: 12.5,
        currentValue: 0,
      })
    );
    expect(prisma.goal.create.mock.calls[0][0].data.weight).toBe(40);
  });

  it('rejects a goal when weight is missing', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1' });

    await expect(
      service.create('emp-1', {
        title: 'Ship KPI',
        description: 'Increase release quality beyond current baseline',
        type: 'KPI',
        metricType: 'PERCENTAGE',
        targetValue: 12.5,
        unit: '%',
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2026-12-31T00:00:00.000Z',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a goal that would put overlapping weights over 100', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1' });
    prisma.goal.findMany.mockResolvedValue([{ weight: 70 }]);

    await expect(
      service.create('emp-1', {
        title: 'Ship KPI',
        description: 'Increase release quality beyond current baseline',
        type: 'KPI',
        metricType: 'PERCENTAGE',
        targetValue: 12.5,
        unit: '%',
        weight: 40,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2026-12-31T00:00:00.000Z',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.goal.create).not.toHaveBeenCalled();
  });

  it('rejects submit until overlapping goals total 100', async () => {
    prisma.goal.findUnique.mockResolvedValue({
      id: 'goal-1',
      employeeId: 'emp-1',
      status: 'DRAFT',
      weight: 40,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      employee: { companyId: 'company-a' },
      progressUpdates: [],
      childGoals: [],
      parentGoal: null,
    });
    prisma.goal.findMany.mockResolvedValue([{ weight: 40 }]);

    await expect(service.submitForApproval('goal-1', 'emp-1')).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.goal.findMany.mockResolvedValue([{ weight: 60 }]);
    prisma.goal.update.mockResolvedValue({ id: 'goal-1', status: 'PENDING_APPROVAL' });
    await expect(service.submitForApproval('goal-1', 'emp-1')).resolves.toEqual(
      expect.objectContaining({ status: 'PENDING_APPROVAL' })
    );
  });

  it('enforces aligned company goals to reference COMPANY goals', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1' });
    prisma.goal.findUnique.mockResolvedValue({ id: 'team-goal', type: 'TEAM' });

    await expect(
      service.create('emp-1', {
        title: 'Aligned KPI',
        description: 'Increase quality outcomes for the quarter',
        type: 'KPI',
        metricType: 'PERCENTAGE',
        targetValue: 90,
        unit: '%',
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2026-12-31T00:00:00.000Z',
        alignedCompanyGoalId: 'team-goal',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a persisted mid-cycle goal revision request', async () => {
    prisma.goal.findUnique.mockResolvedValue({
      id: 'goal-1',
      employeeId: 'emp-1',
      status: 'ACTIVE',
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      targetValue: new Prisma.Decimal('100'),
      currentValue: new Prisma.Decimal('40'),
      progressUpdates: [],
      childGoals: [],
      parentGoal: null,
    });
    prisma.goalRevision.create.mockResolvedValue({ id: 'revision-1', status: 'PENDING' });

    await expect(
      service.requestMidCycleRevision('goal-1', 'emp-1', {
        reason: 'Business target changed',
        targetValue: 120,
      } as any)
    ).resolves.toEqual({ id: 'revision-1', status: 'PENDING' });

    expect(prisma.goalRevision.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        goalId: 'goal-1',
        requestedById: 'emp-1',
        previousValues: { targetValue: 100 },
        proposedValues: { targetValue: 120 },
        status: 'PENDING',
      }),
    });
  });

  it('stores Decimal progress values and normalizes progress responses', async () => {
    prisma.goal.findUnique.mockResolvedValue({
      id: 'goal-1',
      employeeId: 'emp-1',
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2026-12-31T00:00:00.000Z'),
      targetValue: new Prisma.Decimal('200'),
      currentValue: new Prisma.Decimal('50'),
      progressUpdates: [],
      childGoals: [],
      parentGoal: null,
    });
    prisma.goalProgress.create.mockResolvedValue({ id: 'progress-1' });
    prisma.goal.update.mockResolvedValue({
      id: 'goal-1',
      currentValue: new Prisma.Decimal('75.2500'),
      progressUpdates: [
        {
          id: 'progress-1',
          previousValue: new Prisma.Decimal('50'),
          newValue: new Prisma.Decimal('75.2500'),
          percentComplete: new Prisma.Decimal('37.63'),
        },
      ],
    });

    const result = await service.addProgress('goal-1', 'manager-1', {
      newValue: 75.25,
      notes: 'Updated objective progress',
    } as any);

    const progressPayload = prisma.goalProgress.create.mock.calls[0][0].data;
    expect(progressPayload.previousValue).toBeInstanceOf(Prisma.Decimal);
    expect(progressPayload.newValue).toBeInstanceOf(Prisma.Decimal);
    expect(progressPayload.percentComplete).toBeInstanceOf(Prisma.Decimal);
    expect(result).toEqual(
      expect.objectContaining({
        currentValue: 75.25,
        progressUpdates: [
          expect.objectContaining({
            previousValue: 50,
            newValue: 75.25,
            percentComplete: 37.63,
          }),
        ],
      })
    );
  });

  it('builds dashboard stats using byStatus and byType reducers', async () => {
    prisma.goal.count.mockResolvedValue(8);
    prisma.goal.groupBy
      .mockResolvedValueOnce([
        { status: 'ACTIVE', _count: 3 },
        { status: 'COMPLETED', _count: 5 },
      ])
      .mockResolvedValueOnce([
        { type: 'INDIVIDUAL', _count: 6 },
        { type: 'TEAM', _count: 2 },
      ]);
    prisma.goal.findMany.mockResolvedValue([
      {
        targetValue: new Prisma.Decimal('100'),
        currentValue: new Prisma.Decimal('40'),
      },
      {
        targetValue: new Prisma.Decimal('200'),
        currentValue: new Prisma.Decimal('100'),
      },
    ]);

    const result = await service.getDashboardStats(2026);

    expect(result.total).toBe(8);
    expect(result.byStatus).toEqual({ ACTIVE: 3, COMPLETED: 5 });
    expect(result.byType).toEqual({ INDIVIDUAL: 6, TEAM: 2 });
    expect(result.avgProgress).toBe(45);
  });

  it('keeps a goal in progress when the target is met and waits for verification', async () => {
    prisma.goal.findUnique.mockResolvedValue({
      id: 'goal-1',
      employeeId: 'emp-1',
      status: 'IN_PROGRESS',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-12-31'),
      targetValue: new Prisma.Decimal('100'),
      currentValue: new Prisma.Decimal('90'),
      progressUpdates: [],
      childGoals: [],
      parentGoal: null,
      employee: { companyId: 'company-a' },
    });
    prisma.goalProgress.create.mockResolvedValue({ id: 'progress-2' });
    prisma.goal.update.mockResolvedValue({
      id: 'goal-1',
      status: 'IN_PROGRESS',
      completionStatus: 'PENDING_VERIFICATION',
      progressUpdates: [],
    });

    await service.addProgress('goal-1', 'emp-1', { newValue: 100 } as any);
    expect(prisma.goal.update.mock.calls[0][0].data.status).toBe('IN_PROGRESS');
    expect(prisma.goal.update.mock.calls[0][0].data.completionStatus).toBe('PENDING_VERIFICATION');
  });

  it('verifies completion only for a manager who does not own the goal', async () => {
    prisma.goal.findUnique.mockResolvedValue({
      id: 'goal-1',
      employeeId: 'emp-1',
      title: 'Ship',
      status: 'IN_PROGRESS',
      completionStatus: 'PENDING_VERIFICATION',
      employee: { companyId: 'company-a' },
    });
    await expect(
      service.verifyCompletion('goal-1', { employeeId: 'emp-1', roleCodes: ['MANAGER'] }, {
        decision: 'approve',
      })
    ).rejects.toThrow('own request');

    prisma.goal.update.mockResolvedValue({ id: 'goal-1', status: 'COMPLETED' });
    prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-a', userId: 'user-1' });
    await service.verifyCompletion(
      'goal-1',
      { employeeId: 'manager-1', roleCodes: ['HR_ADMIN'], companyId: 'company-a' },
      { decision: 'approve' }
    );
    expect(prisma.goal.update.mock.calls[0][0].data.status).toBe('COMPLETED');
    expect(prisma.goal.update.mock.calls[0][0].data.completionStatus).toBe('VERIFIED');
  });
});
