import { BadRequestException } from '@nestjs/common';
import { ManpowerPlanStatus, RequisitionStatus } from '@prisma/client';
import { ManpowerPlanningService } from './manpower-planning.service';

describe('ManpowerPlanningService', () => {
  let service: ManpowerPlanningService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      company: {
        findUnique: jest.fn(),
      },
      department: {
        findMany: jest.fn(),
      },
      manpowerPlan: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      manpowerPlanDepartment: {
        findFirst: jest.fn(),
        update: jest.fn(),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
      employee: {
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      position: {
        findMany: jest.fn(),
      },
      jobRequisition: {
        findMany: jest.fn(),
      },
      $transaction: jest.fn(async (callback: (tx: any) => Promise<any>) => callback(prisma)),
    };

    service = new ManpowerPlanningService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates a manpower plan after validating the company and departments', async () => {
    prisma.company.findUnique.mockResolvedValue({ id: 'company-1' });
    prisma.department.findMany.mockResolvedValue([{ id: 'dept-1' }, { id: 'dept-2' }]);
    prisma.manpowerPlan.create.mockResolvedValue({
      id: 'plan-1',
      departments: [{ id: 'row-1' }, { id: 'row-2' }],
    });

    const result = await service.create('emp-creator', {
      companyId: 'company-1',
      fiscalYear: 2026,
      title: 'FY26 Hiring Plan',
      description: 'Engineering growth',
      totalBudget: 2500000,
      departments: [
        {
          departmentId: 'dept-1',
          plannedHeadcount: 4,
          approvedHeadcount: 3,
          allocatedBudget: 1000000,
        },
        {
          departmentId: 'dept-2',
          plannedHeadcount: 2,
          forecastedAttrition: 1,
          notes: 'Backfill only',
        },
      ],
    });

    expect(result).toEqual({
      id: 'plan-1',
      departments: [{ id: 'row-1' }, { id: 'row-2' }],
    });
    expect(prisma.manpowerPlan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          createdByEmployeeId: 'emp-creator',
          planningData: expect.objectContaining({
            departmentCount: 2,
          }),
          departments: {
            create: [
              expect.objectContaining({
                departmentId: 'dept-1',
                plannedHeadcount: 4,
                approvedHeadcount: 3,
                allocatedBudget: 1000000,
              }),
              expect.objectContaining({
                departmentId: 'dept-2',
                plannedHeadcount: 2,
                forecastedAttrition: 1,
                notes: 'Backfill only',
              }),
            ],
          },
        }),
        include: {
          departments: true,
        },
      })
    );
  });

  it('blocks updates once a manpower plan is beyond draft or rejected states', async () => {
    prisma.manpowerPlan.findUnique.mockResolvedValue({
      id: 'plan-1',
      companyId: 'company-1',
      status: ManpowerPlanStatus.APPROVED,
      departments: [],
      planningData: null,
    });

    await expect(
      service.update('plan-1', {
        title: 'Revised title',
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('flags requisitions that exceed approved headcount and remaining budget', async () => {
    prisma.manpowerPlan.findFirst.mockResolvedValue({
      id: 'plan-1',
      companyId: 'company-1',
      fiscalYear: 2026,
      status: ManpowerPlanStatus.APPROVED,
    });
    prisma.manpowerPlanDepartment.findFirst.mockResolvedValue({
      planId: 'plan-1',
      departmentId: 'dept-1',
      plannedHeadcount: 5,
      approvedHeadcount: 5,
      allocatedBudget: 10000,
    });
    prisma.employee.count.mockResolvedValue(4);
    prisma.jobRequisition.findMany.mockResolvedValue([
      {
        positions: 1,
        maxSalary: 6000,
        status: RequisitionStatus.APPROVED,
      },
    ]);

    const result = await service.validateRequisitionAgainstPlan({
      companyId: 'company-1',
      departmentId: 'dept-1',
      positions: 2,
      maxSalary: 3000,
      targetJoinDate: '2026-07-01',
    });

    expect(result).toMatchObject({
      isValid: false,
      headcountValid: false,
      budgetValid: false,
      planId: 'plan-1',
      fiscalYear: 2026,
      approvedHeadcount: 5,
      currentHeadcount: 4,
      committedHeadcount: 1,
      availableHeadcount: 0,
      allocatedBudget: 10000,
      committedBudget: 6000,
      remainingBudget: 4000,
      requiredBudget: 6000,
    });
    expect(result.message).toContain('Requested positions exceed available headcount budget');
    expect(result.message).toContain('Requested salary budget exceeds remaining department budget');
  });
});
