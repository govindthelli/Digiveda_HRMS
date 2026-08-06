import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CompensationPlanningType, MarketDataProviderType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CompensationPlanningService } from './compensation-planning.service';

describe('CompensationPlanningService', () => {
  let service: CompensationPlanningService;
  const adminActor = {
    companyId: 'company-1',
    employeeId: 'admin-1',
    roleCode: 'HR_ADMIN',
  };

  const prismaMock = {
    $transaction: jest.fn(fn => fn(prismaMock)),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'cycle-1' }]),
    company: {
      findUnique: jest.fn(),
    },
    compensationCycle: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
    },
    compensationBenchmark: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    compensationMarketDataProvider: {
      findUnique: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    compensationMarketDataSyncLog: {
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
    },
    compensationBudgetAllocation: {
      aggregate: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    compensationRecommendation: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    employeeSalary: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    department: {
      findFirst: jest.fn(),
    },
    location: {
      findFirst: jest.fn(),
    },
    designation: {
      findFirst: jest.fn(),
    },
    grade: {
      findFirst: jest.fn(),
    },
    compensationJobMatch: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    compensationWhatIfScenario: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    compensationApprovalStep: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    compensationCalibration: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [CompensationPlanningService, { provide: PrismaService, useValue: prismaMock }],
    }).compile();

    service = module.get<CompensationPlanningService>(CompensationPlanningService);
    jest.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ currency: 'USD' });
  });

  it('findCycles should query by company id', async () => {
    prismaMock.compensationCycle.findMany.mockResolvedValue([]);

    const result = await service.findCycles('company-1');

    expect(result).toEqual([]);
    expect(prismaMock.compensationCycle.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('updateCycle should throw when cycle is not found', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue(null);

    await expect(service.updateCycle('cycle-1', { name: 'FY26' })).rejects.toThrow(
      NotFoundException
    );
  });

  it('findBenchmarks should query by company id', async () => {
    prismaMock.compensationBenchmark.findMany.mockResolvedValue([]);

    const result = await service.findBenchmarks('company-1');

    expect(result).toEqual([]);
    expect(prismaMock.compensationBenchmark.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('getDashboard should aggregate totals', async () => {
    prismaMock.compensationCycle.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
    prismaMock.compensationCycle.aggregate.mockResolvedValue({ _sum: { budget: 1000 } });
    prismaMock.compensationBenchmark.count.mockResolvedValue(8);

    const result = await service.getDashboard('company-1');

    expect(result).toEqual({
      totalCycles: 3,
      activeCycles: 1,
      totalBudget: 1000,
      benchmarkCount: 8,
    });
  });

  it('createMarketDataProvider should persist provider', async () => {
    prismaMock.compensationMarketDataProvider.create.mockResolvedValue({ id: 'provider-1' });

    const result = await service.createMarketDataProvider(
      {
        companyId: 'company-1',
        name: 'Mercer',
        providerType: MarketDataProviderType.MANUAL_UPLOAD,
      },
      adminActor
    );

    expect(result).toEqual({ id: 'provider-1' });
    expect(prismaMock.compensationMarketDataProvider.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          name: 'Mercer',
          providerType: MarketDataProviderType.MANUAL_UPLOAD,
        }),
      })
    );
  });

  it('runMarketDataSync should reject empty benchmark payload', async () => {
    prismaMock.compensationMarketDataProvider.findUnique.mockResolvedValue({
      id: 'provider-1',
      companyId: 'company-1',
    });

    await expect(
      service.runMarketDataSync(
        'provider-1',
        {
          companyId: 'company-1',
          benchmarks: [],
        },
        adminActor
      )
    ).rejects.toThrow(BadRequestException);
  });

  it('createAllocation should reject unsupported planning type', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: 'cycle-1',
      companyId: 'company-1',
      planningTypes: [CompensationPlanningType.BONUS_PLANNING],
      budget: 10000,
      meritBudget: null,
      promotionBudget: null,
      bonusBudget: 10000,
      equityBudget: null,
    });

    await expect(
      service.createAllocation(
        'cycle-1',
        {
          companyId: 'company-1',
          planType: CompensationPlanningType.ANNUAL_MERIT_INCREASE,
          allocatedAmount: 500,
        },
        adminActor
      )
    ).rejects.toThrow(BadRequestException);
  });

  it('createAllocation should reject when utilized exceeds allocated', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: 'cycle-1',
      companyId: 'company-1',
      planningTypes: [CompensationPlanningType.ANNUAL_MERIT_INCREASE],
      budget: 10000,
      meritBudget: null,
      promotionBudget: null,
      bonusBudget: null,
      equityBudget: null,
    });
    prismaMock.compensationBudgetAllocation.findMany.mockResolvedValue([]);

    await expect(
      service.createAllocation(
        'cycle-1',
        {
          companyId: 'company-1',
          planType: CompensationPlanningType.ANNUAL_MERIT_INCREASE,
          allocatedAmount: 500,
          utilizedAmount: 700,
        },
        adminActor
      )
    ).rejects.toThrow(BadRequestException);
  });

  it('createBenchmark should reject provider from another company', async () => {
    prismaMock.compensationMarketDataProvider.findUnique.mockResolvedValue({
      id: 'provider-1',
      companyId: 'company-2',
    });

    await expect(
      service.createBenchmark(
        {
          companyId: 'company-1',
          role: 'Engineer',
          location: 'Mumbai',
          providerId: 'provider-1',
          effectiveDate: '2026-01-01',
        },
        adminActor
      )
    ).rejects.toThrow(BadRequestException);
  });

  it('createBenchmark should use company default currency when dto currency is missing', async () => {
    prismaMock.compensationBenchmark.create.mockResolvedValue({
      id: 'benchmark-1',
      currency: 'USD',
    });

    await service.createBenchmark(
      {
        companyId: 'company-1',
        role: 'Engineer',
        location: 'Mumbai',
        effectiveDate: '2026-01-01',
      },
      adminActor
    );

    expect(prismaMock.company.findUnique).toHaveBeenCalledWith({
      where: { id: 'company-1' },
      select: { currency: true },
    });
    expect(prismaMock.compensationBenchmark.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          currency: 'USD',
        }),
      })
    );
  });

  it('createBenchmark should reject when benchmark currency and company default currency are both absent', async () => {
    prismaMock.company.findUnique.mockResolvedValue({ currency: null });

    await expect(
      service.createBenchmark(
        {
          companyId: 'company-1',
          role: 'Engineer',
          location: 'Mumbai',
          effectiveDate: '2026-01-01',
        },
        adminActor
      )
    ).rejects.toThrow(BadRequestException);
  });

  it('getPayRatioAnalysis should return zeros for empty dataset', async () => {
    prismaMock.employee.findMany.mockResolvedValue([]);
    prismaMock.employeeSalary.findMany.mockResolvedValue([]);

    const result = await service.getPayRatioAnalysis('company-1', undefined, adminActor);

    expect(result).toEqual(
      expect.objectContaining({
        employeeCount: 0,
        minCompensation: 0,
        medianCompensation: 0,
        maxCompensation: 0,
      })
    );
  });

  it('getPercentilePositioning should return zero matches when no benchmarks exist', async () => {
    prismaMock.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        gender: 'MALE',
        departmentId: null,
        department: null,
        designation: { name: 'Engineer' },
        location: { name: 'Mumbai' },
      },
    ]);
    prismaMock.employeeSalary.findMany.mockResolvedValue([
      {
        employeeId: 'emp-1',
        annualCTC: 1000000,
      },
    ]);
    prismaMock.compensationBenchmark.findMany.mockResolvedValue([]);

    const result = await service.getPercentilePositioning('company-1', undefined, adminActor);

    expect(result.totalEmployeesEvaluated).toBe(1);
    expect(result.matchedEmployees).toBe(0);
  });

  it('getBenchmarkEquityAnalysis should report zero matched employees when no benchmark matches the dataset', async () => {
    prismaMock.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        gender: 'MALE',
        departmentId: null,
        designationId: 'designation-1',
        gradeId: null,
        locationId: 'location-1',
        department: null,
        designation: { name: 'Engineer' },
        location: { name: 'Mumbai' },
      },
    ]);
    prismaMock.employeeSalary.findMany.mockResolvedValue([
      {
        employeeId: 'emp-1',
        annualCTC: 1000000,
      },
    ]);
    prismaMock.compensationBenchmark.findMany.mockResolvedValue([
      {
        id: 'benchmark-1',
        role: 'Designer',
        location: 'Remote',
        marketMedian: 1200000,
        effectiveDate: new Date('2026-01-01'),
        jobMatches: [],
      },
    ]);

    const result = await service.getBenchmarkEquityAnalysis('company-1', undefined, adminActor);

    expect(result.matchedEmployees).toBe(0);
    expect(result.groups).toBe(0);
  });

  it('runMarketDataSync should reject inactive provider', async () => {
    prismaMock.compensationMarketDataProvider.findUnique.mockResolvedValue({
      id: 'provider-1',
      companyId: 'company-1',
      isActive: false,
    });

    await expect(
      service.runMarketDataSync(
        'provider-1',
        {
          companyId: 'company-1',
          benchmarks: [{ role: 'Engineer', location: 'Mumbai' }],
        },
        adminActor
      )
    ).rejects.toThrow(BadRequestException);
  });

  it('createCalibration should reject calibrated recommendations that exceed the remaining budget', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: 'cycle-1',
      companyId: 'company-1',
      planningTypes: [CompensationPlanningType.ANNUAL_MERIT_INCREASE],
      budget: 1000,
      meritBudget: 200,
      promotionBudget: null,
      bonusBudget: null,
      equityBudget: null,
    });
    prismaMock.compensationRecommendation.findFirst.mockResolvedValue({
      id: 'rec-1',
      cycleId: 'cycle-1',
      companyId: 'company-1',
      employeeId: 'emp-1',
      planType: CompensationPlanningType.ANNUAL_MERIT_INCREASE,
      currentAnnualCtc: 1000,
      recommendedAnnualCtc: 1100,
      recommendedIncreasePercent: null,
      recommendedIncreaseAmount: null,
      recommendedBonusAmount: 0,
      recommendedEquityValue: 0,
      submittedAt: new Date('2026-01-01'),
      status: 'SUBMITTED',
    });
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'admin-1' });
    prismaMock.compensationRecommendation.findMany.mockResolvedValue([]);

    await expect(
      service.createCalibration(
        'cycle-1',
        'rec-1',
        {
          companyId: 'company-1',
          calibratedByEmployeeId: 'admin-1',
          calibratedAmount: 1300,
        },
        adminActor
      )
    ).rejects.toThrow(BadRequestException);
  });

  it('findRecommendations should reject manager access outside reportee scope', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: 'cycle-1',
      companyId: 'company-1',
    });
    prismaMock.employee.findMany.mockResolvedValue([]);

    await expect(
      service.findRecommendations(
        'cycle-1',
        { employeeId: 'emp-2' },
        { companyId: 'company-1', employeeId: 'mgr-1', roleCode: 'MANAGER' }
      )
    ).rejects.toThrow(ForbiddenException);
  });

  it('createAllocation should validate budget and write atomically under a cycle row lock', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: 'cycle-1',
      companyId: 'company-1',
      planningTypes: [CompensationPlanningType.ANNUAL_MERIT_INCREASE],
      budget: 10000,
      meritBudget: null,
      promotionBudget: null,
      bonusBudget: null,
      equityBudget: null,
    });
    prismaMock.compensationBudgetAllocation.findMany.mockResolvedValue([]);
    prismaMock.compensationBudgetAllocation.create.mockResolvedValue({ id: 'alloc-1' });
    prismaMock.compensationBudgetAllocation.aggregate.mockResolvedValue({
      _sum: { allocatedAmount: 500 },
    });
    prismaMock.compensationRecommendation.findMany.mockResolvedValue([]);
    prismaMock.compensationCycle.update.mockResolvedValue({ id: 'cycle-1' });

    const result = await service.createAllocation(
      'cycle-1',
      {
        companyId: 'company-1',
        planType: CompensationPlanningType.ANNUAL_MERIT_INCREASE,
        allocatedAmount: 500,
      },
      adminActor
    );

    expect(result).toEqual({ id: 'alloc-1' });
    // The validate-then-write sequence must run inside a transaction...
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    // ...and serialize on the cycle row via SELECT ... FOR UPDATE.
    expect(prismaMock.$queryRaw).toHaveBeenCalled();
    expect(prismaMock.compensationBudgetAllocation.create).toHaveBeenCalled();
    expect(prismaMock.compensationCycle.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cycle-1' },
        data: expect.objectContaining({ budgetAllocated: 500 }),
      })
    );
  });

  it('createAllocation should reject when the new allocation exceeds the cycle budget', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: 'cycle-1',
      companyId: 'company-1',
      planningTypes: [CompensationPlanningType.ANNUAL_MERIT_INCREASE],
      budget: 1000,
      meritBudget: null,
      promotionBudget: null,
      bonusBudget: null,
      equityBudget: null,
    });
    // Existing allocations already consume the full budget; the new one overspends.
    prismaMock.compensationBudgetAllocation.findMany.mockResolvedValue([
      { planType: CompensationPlanningType.ANNUAL_MERIT_INCREASE, allocatedAmount: 1000 },
    ]);

    await expect(
      service.createAllocation(
        'cycle-1',
        {
          companyId: 'company-1',
          planType: CompensationPlanningType.ANNUAL_MERIT_INCREASE,
          allocatedAmount: 1,
        },
        adminActor
      )
    ).rejects.toThrow(BadRequestException);
    // The lock is acquired before validation so concurrent writers serialize.
    expect(prismaMock.$queryRaw).toHaveBeenCalled();
    expect(prismaMock.compensationBudgetAllocation.create).not.toHaveBeenCalled();
  });

  it('updateApprovalStep should only allow the assigned approver to act on status changes', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: 'cycle-1',
      companyId: 'company-1',
    });
    prismaMock.compensationRecommendation.findFirst.mockResolvedValue({
      id: 'rec-1',
      cycleId: 'cycle-1',
      companyId: 'company-1',
      employeeId: 'emp-1',
      managerEmployeeId: 'mgr-1',
      submittedAt: new Date('2026-01-01'),
      status: 'SUBMITTED',
    });
    prismaMock.compensationApprovalStep.findFirst.mockResolvedValue({
      id: 'step-1',
      cycleId: 'cycle-1',
      recommendationId: 'rec-1',
      approvalLevel: 1,
      approverEmployeeId: 'approver-1',
      delegatedFromEmployeeId: null,
      isMandatory: true,
      status: 'PENDING',
    });

    await expect(
      service.updateApprovalStep(
        'cycle-1',
        'rec-1',
        'step-1',
        { status: 'APPROVED' as any },
        { companyId: 'company-1', employeeId: 'hr-1', roleCode: 'HR_ADMIN' }
      )
    ).rejects.toThrow(ForbiddenException);
  });

  it('updateApprovalStep should run the approval cascade inside a single transaction', async () => {
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: 'cycle-1',
      companyId: 'company-1',
    });
    prismaMock.compensationRecommendation.findFirst.mockResolvedValue({
      id: 'rec-1',
      cycleId: 'cycle-1',
      companyId: 'company-1',
      employeeId: 'emp-1',
      managerEmployeeId: 'mgr-1',
      submittedAt: new Date('2026-01-01'),
      status: 'SUBMITTED',
    });
    prismaMock.compensationApprovalStep.findFirst.mockResolvedValue({
      id: 'step-1',
      cycleId: 'cycle-1',
      recommendationId: 'rec-1',
      approvalLevel: 1,
      approverEmployeeId: 'approver-1',
      delegatedFromEmployeeId: null,
      isMandatory: true,
      status: 'PENDING',
    });
    prismaMock.employee.findFirst.mockResolvedValue({ id: 'approver-1' });
    prismaMock.compensationApprovalStep.update.mockResolvedValue({
      id: 'step-1',
      status: 'APPROVED',
    });
    // allSteps (pre-update) then refreshedSteps (post-update, now approved).
    prismaMock.compensationApprovalStep.findMany
      .mockResolvedValueOnce([
        {
          id: 'step-1',
          approvalLevel: 1,
          isMandatory: true,
          status: 'PENDING',
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'step-1',
          approvalLevel: 1,
          isMandatory: true,
          status: 'APPROVED',
        },
      ]);
    prismaMock.compensationRecommendation.update.mockResolvedValue({ id: 'rec-1' });
    prismaMock.compensationRecommendation.count.mockResolvedValue(0);
    prismaMock.compensationBudgetAllocation.aggregate.mockResolvedValue({
      _sum: { allocatedAmount: 0 },
    });
    prismaMock.compensationRecommendation.findMany.mockResolvedValue([]);
    prismaMock.compensationCycle.update.mockResolvedValue({ id: 'cycle-1' });

    const result = await service.updateApprovalStep(
      'cycle-1',
      'rec-1',
      'step-1',
      { status: 'APPROVED' as any },
      { companyId: 'company-1', employeeId: 'approver-1', roleCode: 'HR_ADMIN' }
    );

    expect(result).toEqual({ id: 'step-1', status: 'APPROVED' });
    // The whole step/recommendation/cycle cascade must be one transaction.
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.compensationApprovalStep.update).toHaveBeenCalled();
    // Recommendation finalized to APPROVED and the cycle completion timestamp set.
    expect(prismaMock.compensationRecommendation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'APPROVED' }),
      })
    );
    expect(prismaMock.compensationCycle.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ approvalCompletedAt: expect.any(Date) }),
      })
    );
  });
});
