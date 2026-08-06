import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SuccessionService } from './succession.service';

describe('SuccessionService', () => {
  let service: SuccessionService;
  const prismaMock = {
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    successionPlan: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      groupBy: jest.fn(),
      update: jest.fn(),
    },
    successionNomination: {
      groupBy: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
    },
    careerPathPlan: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      groupBy: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock)),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [SuccessionService, { provide: PrismaService, useValue: prismaMock }],
    }).compile();

    service = module.get<SuccessionService>(SuccessionService);
    jest.clearAllMocks();
  });

  it('findSuccessionPlans should apply actor-scoped company filter', async () => {
    prismaMock.successionPlan.findMany.mockResolvedValue([]);

    const result = await service.findSuccessionPlans(
      { companyId: 'company-1' },
      { companyId: 'company-1', employeeId: 'manager-1', roleCode: 'MANAGER' }
    );

    expect(result).toEqual([]);
    expect(prismaMock.successionPlan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('findSuccessionPlans should apply a bounded default page size when none is provided', async () => {
    prismaMock.successionPlan.findMany.mockResolvedValue([]);

    await service.findSuccessionPlans(
      { companyId: 'company-1' },
      { companyId: 'company-1', employeeId: 'hr-1', roleCode: 'HR_ADMIN' }
    );

    expect(prismaMock.successionPlan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100, skip: 0 })
    );
  });

  it('findSuccessionPlans should clamp an oversized limit to the maximum and honour page', async () => {
    prismaMock.successionPlan.findMany.mockResolvedValue([]);

    await service.findSuccessionPlans(
      { companyId: 'company-1', limit: 5000, page: 3 },
      { companyId: 'company-1', employeeId: 'hr-1', roleCode: 'HR_ADMIN' }
    );

    // limit clamped to MAX_LIST_LIMIT (200); page 3 -> skip = (3-1)*200.
    expect(prismaMock.successionPlan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 200, skip: 400 })
    );
  });

  it('findSuccessionPlanById should throw NotFoundException when missing', async () => {
    prismaMock.successionPlan.findUnique.mockResolvedValue(null);

    await expect(
      service.findSuccessionPlanById('plan-1', {
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'HR_ADMIN',
      })
    ).rejects.toThrow(NotFoundException);
  });

  it('updateCareerPath should reject employeeId changes on existing records', async () => {
    prismaMock.careerPathPlan.findUnique.mockResolvedValue({
      id: 'cp-1',
      companyId: 'company-1',
      employeeId: 'employee-1',
      jobFamilyId: null,
      trackId: null,
      targetLevelId: null,
    });
    prismaMock.employee.findFirst.mockResolvedValue({
      id: 'employee-1',
      companyId: 'company-1',
      reportingManagerId: null,
      secondaryManagerId: null,
      hrPartnerId: null,
      skipLevelManagerId: null,
    });

    await expect(
      service.updateCareerPath(
        'cp-1',
        { employeeId: 'employee-2' },
        {
          companyId: 'company-1',
          employeeId: 'employee-1',
          roleCode: 'EMPLOYEE',
        }
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.careerPathPlan.update).not.toHaveBeenCalled();
  });

  it('computeSuccessionGapAnalysis benchmarks the successor against the incumbent skill profile', async () => {
    const successor = {
      id: 'succ-1',
      companyId: 'company-1',
      employeeSkills: [
        {
          skillId: 's1',
          skill: { name: 'Leadership' },
          managerRating: 'INTERMEDIATE',
          selfRating: null,
        },
        { skillId: 's2', skill: { name: 'SQL' }, managerRating: 'ADVANCED', selfRating: null },
      ],
    };
    const incumbent = {
      id: 'inc-1',
      companyId: 'company-1',
      employeeSkills: [
        { skillId: 's1', skill: { name: 'Leadership' }, managerRating: 'EXPERT', selfRating: null },
        { skillId: 's2', skill: { name: 'SQL' }, managerRating: 'ADVANCED', selfRating: null },
      ],
    };
    prismaMock.employee.findFirst.mockResolvedValueOnce(successor).mockResolvedValueOnce(incumbent);

    const result = await (service as any).computeSuccessionGapAnalysis(
      'company-1',
      'succ-1',
      'inc-1'
    );

    // Leadership: EXPERT(5) required vs INTERMEDIATE(3) -> gap 2; SQL: ADVANCED(4) matched.
    // covered=3+4=7, required=5+4=9 -> fitScore=round(7/9*100)=78 -> READY_1_2_YEARS.
    expect(result.gapAnalysis.summary).toMatchObject({
      benchmarkedSkills: 2,
      matchedSkills: 1,
      gaps: 1,
      fitScore: 78,
      readinessBand: 'READY_1_2_YEARS',
    });
    expect(result.readinessScore).toBe(78);
    expect(result.developmentSuggestions).toHaveLength(1);
    expect(result.developmentSuggestions[0]).toMatchObject({
      type: 'CRITICAL_UPSKILL',
      skillName: 'Leadership',
    });
  });

  it('computeSuccessionGapAnalysis returns null when the plan has no benchmarkable incumbent', async () => {
    // No incumbent id -> cannot benchmark, degrade gracefully instead of fabricating a gap.
    await expect(
      (service as any).computeSuccessionGapAnalysis('company-1', 'succ-1', null)
    ).resolves.toBeNull();

    // Incumbent exists but has no rated skills -> still null.
    prismaMock.employee.findFirst
      .mockResolvedValueOnce({ id: 'succ-1', companyId: 'company-1', employeeSkills: [] })
      .mockResolvedValueOnce({ id: 'inc-1', companyId: 'company-1', employeeSkills: [] });
    await expect(
      (service as any).computeSuccessionGapAnalysis('company-1', 'succ-1', 'inc-1')
    ).resolves.toBeNull();
  });

  it('getDashboard should return readiness and status breakdown', async () => {
    prismaMock.successionPlan.count.mockResolvedValue(2);
    prismaMock.successionNomination.groupBy.mockResolvedValue([
      { readiness: 'READY_NOW', _count: { _all: 2 } },
    ]);
    prismaMock.careerPathPlan.groupBy.mockResolvedValue([
      { status: 'ACTIVE', _count: { _all: 3 } },
    ]);
    jest.spyOn(service, 'getPipeline').mockResolvedValue({
      summary: {
        totalCriticalPositions: 2,
        positionsWithoutSuccessor: 0,
        highRiskPositions: 1,
        averageBenchStrength: 70,
      },
      riskVisualization: {
        LOW: 1,
        MEDIUM: 0,
        HIGH: 1,
        CRITICAL: 0,
      },
      benchStrengthMetrics: {
        totalCriticalPositions: 2,
        positionsWithoutSuccessor: 0,
        totalNominatedSuccessors: 3,
        averageSuccessorsPerCriticalPosition: 1.5,
        averageBenchStrength: 70,
        readinessDistribution: {
          READY_NOW: 2,
          READY_1_2_YEARS: 1,
          READY_3_PLUS_YEARS: 0,
        },
      },
      pipeline: [],
    });

    const result = await service.getDashboard('company-1', {
      companyId: 'company-1',
      employeeId: 'hr-1',
      roleCode: 'HR_ADMIN',
    });

    expect(result).toMatchObject({
      activeSuccessionPlans: 2,
      readiness: { READY_NOW: 2 },
      careerPathStatus: { ACTIVE: 3 },
    });
  });

  it('createSuccessionNomination should forbid a manager who does not manage the position incumbent', async () => {
    prismaMock.successionPlan.findUnique.mockResolvedValue({
      id: 'plan-1',
      companyId: 'company-1',
      incumbentEmployeeId: 'incumbent-1',
      nominations: [],
    });
    // Incumbent is NOT managed by the acting manager.
    prismaMock.employee.findFirst.mockResolvedValue({
      id: 'incumbent-1',
      companyId: 'company-1',
      reportingManagerId: 'other-manager',
      secondaryManagerId: null,
      hrPartnerId: null,
      skipLevelManagerId: null,
    });

    await expect(
      service.createSuccessionNomination(
        'plan-1',
        { companyId: 'company-1', successorEmployeeId: 'succ-1' },
        { companyId: 'company-1', employeeId: 'manager-1', roleCode: 'MANAGER' }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prismaMock.successionNomination.upsert).not.toHaveBeenCalled();
  });

  it('createSuccessionNomination should allow a manager who directly manages the incumbent', async () => {
    prismaMock.successionPlan.findUnique.mockResolvedValue({
      id: 'plan-1',
      companyId: 'company-1',
      incumbentEmployeeId: 'incumbent-1',
      nominations: [],
    });
    prismaMock.employee.findFirst
      // assertCanWriteNomination -> incumbent is managed by manager-1
      .mockResolvedValueOnce({
        id: 'incumbent-1',
        companyId: 'company-1',
        reportingManagerId: 'manager-1',
        secondaryManagerId: null,
        hrPartnerId: null,
        skipLevelManagerId: null,
      })
      // validateOptionalEmployeeId(successor)
      .mockResolvedValueOnce({ id: 'succ-1' })
      // validateOptionalEmployeeId(nominatedBy = actor employee)
      .mockResolvedValueOnce({ id: 'manager-1' });
    prismaMock.successionNomination.upsert.mockResolvedValue({ id: 'nom-1' });

    const result = await service.createSuccessionNomination(
      'plan-1',
      { companyId: 'company-1', successorEmployeeId: 'succ-1' },
      { companyId: 'company-1', employeeId: 'manager-1', roleCode: 'MANAGER' }
    );

    expect(result).toEqual({ id: 'nom-1' });
    expect(prismaMock.successionNomination.upsert).toHaveBeenCalled();
  });

  it('createSuccessionNomination should forbid a manager on a position with no incumbent', async () => {
    prismaMock.successionPlan.findUnique.mockResolvedValue({
      id: 'plan-1',
      companyId: 'company-1',
      incumbentEmployeeId: null,
      nominations: [],
    });

    await expect(
      service.createSuccessionNomination(
        'plan-1',
        { companyId: 'company-1', successorEmployeeId: 'succ-1' },
        { companyId: 'company-1', employeeId: 'manager-1', roleCode: 'MANAGER' }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prismaMock.successionNomination.upsert).not.toHaveBeenCalled();
  });
});
