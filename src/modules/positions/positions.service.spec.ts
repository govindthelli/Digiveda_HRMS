import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { PositionsService } from './positions.service';
import { PrismaService } from '../../common/prisma';
import { AdminConfigService } from '../admin-config/admin-config.service';

describe('PositionsService', () => {
  let service: PositionsService;

  const mockPrismaService = {
    position: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    positionHistory: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
    department: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    location: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    grade: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    designation: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    jobRequisition: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };

  const mockAdminConfigService = {
    getNumberingSchemes: jest.fn().mockResolvedValue({}),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PositionsService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AdminConfigService, useValue: mockAdminConfigService },
      ],
    }).compile();

    service = module.get<PositionsService>(PositionsService);
    jest.clearAllMocks();
    mockAdminConfigService.getNumberingSchemes.mockResolvedValue({});
  });

  it('rejects create when filledCount exceeds headcount', async () => {
    await expect(
      service.create({
        companyId: 'company-1',
        code: 'pos-1',
        title: 'Software Engineer',
        headcount: 1,
        filledCount: 2,
      } as any)
    ).rejects.toThrow(BadRequestException);
  });

  it('creates position with normalized code and logs history', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 'position-1', code: 'POS-001' } as any);
    mockPrismaService.position.findFirst.mockResolvedValue(null);
    mockPrismaService.position.create.mockResolvedValue({
      id: 'position-1',
      companyId: 'company-1',
      code: 'POS-001',
      title: 'Software Engineer',
      description: null,
      departmentId: null,
      locationId: null,
      gradeId: null,
      designationId: null,
      reportsToPositionId: null,
      currentEmployeeId: null,
      headcount: 1,
      filledCount: 0,
      budgetMin: null,
      budgetMax: null,
      status: 'DRAFT',
      workflowStatus: 'DRAFT',
      workflowRemarks: null,
      requisitionId: null,
      createdByEmployeeId: null,
      approvedByEmployeeId: null,
      approvedAt: null,
      effectiveFrom: null,
      effectiveTo: null,
      customAttributes: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mockPrismaService.positionHistory.create.mockResolvedValue({
      id: 'history-1',
    });

    const result = await service.create({
      companyId: 'company-1',
      code: 'pos-001',
      title: 'Software Engineer',
    } as any);

    expect(mockPrismaService.position.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          code: 'POS-001',
        }),
      })
    );
    expect(mockPrismaService.positionHistory.create).toHaveBeenCalled();
    expect(result.id).toBe('position-1');
  });

  it('rejects FILLED status in workflow update when no employee is assigned', async () => {
    mockPrismaService.position.findUnique.mockResolvedValue({
      id: 'position-1',
      companyId: 'company-1',
      currentEmployeeId: null,
      workflowStatus: 'PENDING_APPROVAL',
      status: 'OPEN',
      workflowRemarks: null,
    });

    await expect(service.updateWorkflow('position-1', { status: 'FILLED' } as any)).rejects.toThrow(
      BadRequestException
    );
  });

  it('rejects requisition creation when position lacks department/location', async () => {
    mockPrismaService.position.findUnique.mockResolvedValue({
      id: 'position-1',
      companyId: 'company-1',
      departmentId: null,
      locationId: null,
      code: 'POS-001',
      title: 'Software Engineer',
    });

    await expect(
      service.createRequisitionFromPosition('position-1', {} as any, 'emp-1')
    ).rejects.toThrow(BadRequestException);
  });
});
