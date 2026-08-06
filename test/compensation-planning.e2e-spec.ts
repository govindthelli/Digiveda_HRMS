import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  CompensationApprovalStatus,
  CompensationPlanningType,
  CompensationRecommendationStatus,
  MarketDataProviderType,
  MarketDataSyncStatus,
} from '@prisma/client';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { CompensationPlanningController } from '../src/modules/compensation-planning/compensation-planning.controller';
import { CompensationPlanningService } from '../src/modules/compensation-planning/compensation-planning.service';

import request from 'supertest';

describe('Compensation Planning (e2e)', () => {
  let app: INestApplication;

  const USER_ID = '4df1d804-82bc-4cf6-a344-7206cd847722';
  const COMPANY_ID = '8de0eb0e-f2ea-4fdb-bf58-f9b9c7a19651';
  const EMPLOYEE_ID = 'df644112-32bc-4d96-b3b0-df752f14bb84';
  const CYCLE_ID = '2e6e8d15-73e1-4ab5-a88a-3d261f7bb7b3';
  const RECOMMENDATION_ID = '8f2c7650-52bd-4cd0-bcac-8e75243ed3a0';
  const APPROVAL_STEP_ID = 'f86a43ef-f9e4-4f74-8df6-9b33e268dc93';
  const PROVIDER_ID = '48fb5134-bc82-4777-a8ad-a1672e4876f5';
  const SYNC_LOG_ID = '8d98c46d-f70d-4426-adad-386c424ef037';
  const BENCHMARK_ID = '37847dfd-0c73-4e17-9aca-d9d85033747a';

  const prismaMock = {
    $queryRaw: jest.fn(),
    $transaction: jest.fn(fn => fn(prismaMock)),
    company: {
      findUnique: jest.fn(),
    },
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    employeeSalary: {
      findMany: jest.fn(),
    },
    compensationCycle: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    compensationRecommendation: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    compensationBenchmark: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    compensationApprovalStep: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    compensationCalibration: {
      create: jest.fn(),
    },
    compensationMarketDataProvider: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    compensationMarketDataSyncLog: {
      create: jest.fn(),
      update: jest.fn(),
    },
    compensationBudgetAllocation: {
      aggregate: jest.fn(),
    },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CompensationPlanningController],
      providers: [
        CompensationPlanningService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: RolesGuard, useValue: { canActivate: () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.use((req: any, _res: any, next: () => void) => {
      req.user = {
        id: USER_ID,
        role: { code: 'HR_ADMIN' },
        employee: { id: EMPLOYEE_ID, companyId: COMPANY_ID },
      };
      next();
    });

    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ currency: 'EUR' });
    prismaMock.employee.findFirst.mockResolvedValue({ id: EMPLOYEE_ID });
    prismaMock.employee.findMany.mockResolvedValue([]);
    prismaMock.employeeSalary.findMany.mockResolvedValue([]);
    prismaMock.compensationCycle.findUnique.mockResolvedValue({
      id: CYCLE_ID,
      companyId: COMPANY_ID,
      planningTypes: [CompensationPlanningType.ANNUAL_MERIT_INCREASE],
      budget: 1000,
      meritBudget: 200,
      promotionBudget: null,
      bonusBudget: null,
      equityBudget: null,
    });
    prismaMock.compensationCycle.update.mockResolvedValue({
      id: CYCLE_ID,
      companyId: COMPANY_ID,
    });
    prismaMock.compensationRecommendation.findFirst.mockResolvedValue({
      id: RECOMMENDATION_ID,
      cycleId: CYCLE_ID,
      companyId: COMPANY_ID,
      employeeId: '16bc4363-30e9-4b6b-9261-2c2a7557a4f9',
      planType: CompensationPlanningType.ANNUAL_MERIT_INCREASE,
      currentAnnualCtc: 1000,
      recommendedAnnualCtc: 1100,
      recommendedIncreasePercent: null,
      recommendedIncreaseAmount: null,
      recommendedBonusAmount: 0,
      recommendedEquityValue: 0,
      submittedAt: new Date('2026-01-01'),
      status: CompensationRecommendationStatus.SUBMITTED,
    });
    prismaMock.compensationRecommendation.findMany.mockResolvedValue([]);
    prismaMock.compensationRecommendation.update.mockResolvedValue({
      id: RECOMMENDATION_ID,
      status: CompensationRecommendationStatus.APPROVED,
    });
    prismaMock.compensationRecommendation.count.mockResolvedValue(1);
    prismaMock.compensationBenchmark.create.mockResolvedValue({
      id: BENCHMARK_ID,
      companyId: COMPANY_ID,
      role: 'Engineer',
      location: 'Mumbai',
      currency: 'EUR',
    });
    prismaMock.compensationBenchmark.findFirst.mockResolvedValue(null);
    prismaMock.compensationBenchmark.findMany.mockResolvedValue([]);
    prismaMock.compensationBenchmark.update.mockResolvedValue({
      id: BENCHMARK_ID,
      companyId: COMPANY_ID,
    });
    prismaMock.compensationApprovalStep.create.mockResolvedValue({
      id: APPROVAL_STEP_ID,
      cycleId: CYCLE_ID,
      recommendationId: RECOMMENDATION_ID,
      approvalLevel: 1,
      approverEmployeeId: EMPLOYEE_ID,
      status: CompensationApprovalStatus.PENDING,
      isMandatory: true,
    });
    prismaMock.compensationApprovalStep.findFirst.mockResolvedValue({
      id: APPROVAL_STEP_ID,
      cycleId: CYCLE_ID,
      recommendationId: RECOMMENDATION_ID,
      approvalLevel: 1,
      approverEmployeeId: EMPLOYEE_ID,
      delegatedFromEmployeeId: null,
      status: CompensationApprovalStatus.PENDING,
      isMandatory: true,
    });
    prismaMock.compensationApprovalStep.findMany.mockResolvedValue([]);
    prismaMock.compensationApprovalStep.update.mockResolvedValue({
      id: APPROVAL_STEP_ID,
      cycleId: CYCLE_ID,
      recommendationId: RECOMMENDATION_ID,
      approvalLevel: 1,
      approverEmployeeId: EMPLOYEE_ID,
      status: CompensationApprovalStatus.APPROVED,
      isMandatory: true,
    });
    prismaMock.compensationMarketDataProvider.findUnique.mockResolvedValue({
      id: PROVIDER_ID,
      companyId: COMPANY_ID,
      name: 'Mercer',
      providerType: MarketDataProviderType.MANUAL_UPLOAD,
      apiEndpoint: null,
      authConfig: null,
      mappingConfig: null,
      isActive: true,
    });
    prismaMock.compensationMarketDataProvider.update.mockResolvedValue({
      id: PROVIDER_ID,
      companyId: COMPANY_ID,
    });
    prismaMock.compensationMarketDataSyncLog.create.mockResolvedValue({
      id: SYNC_LOG_ID,
      companyId: COMPANY_ID,
      providerId: PROVIDER_ID,
      status: MarketDataSyncStatus.STARTED,
    });
    prismaMock.compensationMarketDataSyncLog.update.mockResolvedValue({
      id: SYNC_LOG_ID,
      companyId: COMPANY_ID,
      providerId: PROVIDER_ID,
      status: MarketDataSyncStatus.COMPLETED,
      recordsProcessed: 0,
      recordsImported: 0,
      recordsFailed: 0,
    });
    prismaMock.compensationBudgetAllocation.aggregate.mockResolvedValue({
      _sum: { allocatedAmount: 0 },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('POST /compensation-planning/benchmarks uses the company default currency when the payload omits currency', async () => {
    const response = await request(app.getHttpServer())
      .post('/compensation-planning/benchmarks')
      .send({
        role: 'Engineer',
        location: 'Mumbai',
        effectiveDate: '2026-01-01',
      })
      .expect(201);

    expect(response.body.currency).toBe('EUR');
    expect(prismaMock.compensationBenchmark.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: COMPANY_ID,
          currency: 'EUR',
        }),
      })
    );
  });

  it('POST /compensation-planning/cycles/:cycleId/recommendations/:recommendationId/calibrations rejects over-budget calibrations', async () => {
    const response = await request(app.getHttpServer())
      .post(
        `/compensation-planning/cycles/${CYCLE_ID}/recommendations/${RECOMMENDATION_ID}/calibrations`
      )
      .send({
        calibratedAmount: 1300,
        notes: 'Bring to external midpoint',
      })
      .expect(400);

    expect(response.body.message).toContain('Recommendation exceeds available');
  });

  it('GET /compensation-planning/equity-analysis returns matchedEmployees based on actual benchmark matches', async () => {
    prismaMock.employee.findMany.mockResolvedValue([
      {
        id: '16bc4363-30e9-4b6b-9261-2c2a7557a4f9',
        gender: 'FEMALE',
        designationId: 'a90d97ba-af29-4136-a34f-36eedfc0c698',
        gradeId: null,
        departmentId: null,
        locationId: 'dd8a18af-d9a1-4888-bf97-603b40026d78',
        department: null,
        designation: { name: 'Engineer' },
        location: { name: 'Mumbai' },
      },
    ]);
    prismaMock.employeeSalary.findMany.mockResolvedValue([
      {
        employeeId: '16bc4363-30e9-4b6b-9261-2c2a7557a4f9',
        annualCTC: 1000000,
      },
    ]);
    prismaMock.compensationBenchmark.findMany.mockResolvedValue([
      {
        id: BENCHMARK_ID,
        role: 'Designer',
        location: 'Remote',
        marketMedian: 1200000,
        effectiveDate: new Date('2026-01-01'),
        jobMatches: [],
      },
    ]);

    const response = await request(app.getHttpServer())
      .get('/compensation-planning/equity-analysis')
      .expect(200);

    expect(response.body).toMatchObject({
      matchedEmployees: 0,
      groups: 0,
    });
  });

  it('PATCH /compensation-planning/cycles/:cycleId/recommendations/:recommendationId/approval-steps/:approvalStepId finalizes an approved workflow', async () => {
    const approvedStep = {
      id: APPROVAL_STEP_ID,
      cycleId: CYCLE_ID,
      recommendationId: RECOMMENDATION_ID,
      approvalLevel: 1,
      approverEmployeeId: EMPLOYEE_ID,
      delegatedFromEmployeeId: null,
      status: CompensationApprovalStatus.APPROVED,
      isMandatory: true,
    };

    prismaMock.compensationApprovalStep.findMany
      .mockResolvedValueOnce([
        {
          ...approvedStep,
          status: CompensationApprovalStatus.PENDING,
        },
      ])
      .mockResolvedValueOnce([approvedStep]);
    prismaMock.compensationApprovalStep.update.mockResolvedValue(approvedStep);
    prismaMock.compensationRecommendation.count.mockResolvedValue(0);

    const response = await request(app.getHttpServer())
      .patch(
        `/compensation-planning/cycles/${CYCLE_ID}/recommendations/${RECOMMENDATION_ID}/approval-steps/${APPROVAL_STEP_ID}`
      )
      .send({
        status: CompensationApprovalStatus.APPROVED,
        comments: 'Approved after calibration review',
      })
      .expect(200);

    expect(response.body).toMatchObject({
      id: APPROVAL_STEP_ID,
      status: CompensationApprovalStatus.APPROVED,
    });
    expect(prismaMock.compensationApprovalStep.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: APPROVAL_STEP_ID },
        data: expect.objectContaining({
          status: CompensationApprovalStatus.APPROVED,
          comments: 'Approved after calibration review',
          actedAt: expect.any(Date),
        }),
      })
    );
    expect(prismaMock.compensationRecommendation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: RECOMMENDATION_ID },
        data: expect.objectContaining({
          status: CompensationRecommendationStatus.APPROVED,
          approvedAt: expect.any(Date),
        }),
      })
    );
    expect(prismaMock.compensationCycle.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CYCLE_ID },
        data: expect.objectContaining({
          approvalCompletedAt: expect.any(Date),
        }),
      })
    );
  });

  it('PATCH /compensation-planning/cycles/:cycleId/recommendations/:recommendationId/approval-steps/:approvalStepId blocks higher-level approval before mandatory lower levels', async () => {
    const levelTwoStep = {
      id: APPROVAL_STEP_ID,
      cycleId: CYCLE_ID,
      recommendationId: RECOMMENDATION_ID,
      approvalLevel: 2,
      approverEmployeeId: EMPLOYEE_ID,
      delegatedFromEmployeeId: null,
      status: CompensationApprovalStatus.PENDING,
      isMandatory: true,
    };

    prismaMock.compensationApprovalStep.findFirst.mockResolvedValue(levelTwoStep);
    prismaMock.compensationApprovalStep.findMany.mockResolvedValue([
      {
        id: 'b984f37e-e08d-43e1-afc5-d255dd1c7db0',
        cycleId: CYCLE_ID,
        recommendationId: RECOMMENDATION_ID,
        approvalLevel: 1,
        approverEmployeeId: 'eabff52b-f09c-4b7a-b5e3-e087387c7688',
        delegatedFromEmployeeId: null,
        status: CompensationApprovalStatus.PENDING,
        isMandatory: true,
      },
      levelTwoStep,
    ]);

    const response = await request(app.getHttpServer())
      .patch(
        `/compensation-planning/cycles/${CYCLE_ID}/recommendations/${RECOMMENDATION_ID}/approval-steps/${APPROVAL_STEP_ID}`
      )
      .send({ status: CompensationApprovalStatus.APPROVED })
      .expect(400);

    expect(response.body.message).toContain('Mandatory lower-level approval steps');
    expect(prismaMock.compensationApprovalStep.update).not.toHaveBeenCalled();
    expect(prismaMock.compensationRecommendation.update).not.toHaveBeenCalled();
  });

  it('POST /compensation-planning/providers/:providerId/sync imports benchmarks, updates existing rows, and completes the sync log', async () => {
    const existingBenchmark = {
      id: BENCHMARK_ID,
      companyId: COMPANY_ID,
      providerId: PROVIDER_ID,
      role: 'Engineer',
      location: 'Mumbai',
      level: 'Senior',
      currency: 'USD',
      source: 'Prior survey',
    };
    const completedLog = {
      id: SYNC_LOG_ID,
      companyId: COMPANY_ID,
      providerId: PROVIDER_ID,
      status: MarketDataSyncStatus.COMPLETED,
      recordsProcessed: 3,
      recordsImported: 2,
      recordsFailed: 1,
    };

    prismaMock.compensationBenchmark.findFirst
      .mockResolvedValueOnce(existingBenchmark)
      .mockResolvedValueOnce(null);
    prismaMock.compensationMarketDataSyncLog.update.mockResolvedValue(completedLog);

    const response = await request(app.getHttpServer())
      .post(`/compensation-planning/providers/${PROVIDER_ID}/sync`)
      .send({
        effectiveDate: '2026-04-01',
        source: 'Mercer FY26 upload',
        benchmarks: [
          {
            role: 'Engineer',
            location: 'Mumbai',
            level: 'Senior',
            marketMedian: 180000,
            marketP25: 150000,
            marketP75: 210000,
          },
          {
            role: 'Designer',
            location: 'Remote',
            currency: 'gbp',
            marketMedian: 160000,
          },
          {
            role: '',
            location: 'Missing role row',
            marketMedian: 100000,
          },
        ],
      })
      .expect(201);

    expect(response.body).toMatchObject({
      id: SYNC_LOG_ID,
      status: MarketDataSyncStatus.COMPLETED,
      recordsProcessed: 3,
      recordsImported: 2,
      recordsFailed: 1,
    });
    expect(prismaMock.compensationMarketDataSyncLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: COMPANY_ID,
          providerId: PROVIDER_ID,
          status: MarketDataSyncStatus.STARTED,
          recordsProcessed: 3,
        }),
      })
    );
    expect(prismaMock.compensationBenchmark.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: BENCHMARK_ID },
        data: expect.objectContaining({
          currency: 'USD',
          marketMedian: 180000,
          source: 'Mercer FY26 upload',
          sourceType: MarketDataProviderType.MANUAL_UPLOAD,
        }),
      })
    );
    expect(prismaMock.compensationBenchmark.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: COMPANY_ID,
          providerId: PROVIDER_ID,
          role: 'Designer',
          location: 'Remote',
          currency: 'GBP',
          marketMedian: 160000,
          sourceType: MarketDataProviderType.MANUAL_UPLOAD,
          effectiveDate: expect.any(Date),
        }),
      })
    );
    expect(prismaMock.compensationMarketDataSyncLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: SYNC_LOG_ID },
        data: expect.objectContaining({
          status: MarketDataSyncStatus.COMPLETED,
          recordsImported: 2,
          recordsFailed: 1,
          completedAt: expect.any(Date),
          details: expect.objectContaining({
            source: 'Mercer FY26 upload',
            failures: [
              expect.objectContaining({
                location: 'Missing role row',
                reason: 'role and location are required',
              }),
            ],
          }),
        }),
      })
    );
    expect(prismaMock.compensationMarketDataProvider.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: PROVIDER_ID },
        data: expect.objectContaining({ lastSyncAt: expect.any(Date) }),
      })
    );
  });
});
