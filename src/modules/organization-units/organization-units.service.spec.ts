import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { OrganizationUnitType } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { OrganizationUnitsService } from './organization-units.service';

describe('OrganizationUnitsService', () => {
  let service: OrganizationUnitsService;

  const mockPrismaService = {
    organizationUnit: {
      findFirst: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrganizationUnitsService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<OrganizationUnitsService>(OrganizationUnitsService);
    jest.clearAllMocks();
  });

  it('creates organization unit and normalizes code', async () => {
    const dto = {
      companyId: 'company-1',
      unitType: OrganizationUnitType.DEPARTMENT,
      name: 'Engineering',
      code: 'eng',
      headEmployeeId: 'head-1',
    };

    mockPrismaService.employee.findFirst.mockResolvedValue({ id: 'head-1' });
    mockPrismaService.organizationUnit.findFirst.mockResolvedValueOnce(null);
    mockPrismaService.organizationUnit.create.mockResolvedValue({
      id: 'unit-1',
      companyId: 'company-1',
      unitType: OrganizationUnitType.DEPARTMENT,
      name: 'Engineering',
      code: 'ENG',
      description: null,
      parentId: null,
      headEmployeeId: 'head-1',
      budgetAmount: null,
      headcountLimit: null,
      effectiveFrom: null,
      effectiveTo: null,
      customAttributes: null,
      referenceId: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      parent: null,
      _count: { children: 0 },
    });
    mockPrismaService.employee.findMany.mockResolvedValue([
      { id: 'head-1', firstName: 'Ada', lastName: 'Lovelace', employeeCode: 'EMP-1' },
    ]);

    const result = await service.create(dto as any);

    expect(mockPrismaService.organizationUnit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          code: 'ENG',
        }),
      })
    );
    expect(result.code).toBe('ENG');
    expect(result.head?.employeeCode).toBe('EMP-1');
  });

  it('throws conflict when creating duplicate code per company and type', async () => {
    mockPrismaService.organizationUnit.findFirst.mockResolvedValue({ id: 'existing' });

    await expect(
      service.create({
        companyId: 'company-1',
        unitType: OrganizationUnitType.DEPARTMENT,
        name: 'Engineering',
        code: 'ENG',
      } as any)
    ).rejects.toThrow(ConflictException);
  });

  it('builds nested tree structure', async () => {
    mockPrismaService.organizationUnit.findMany.mockResolvedValue([
      {
        id: 'root',
        companyId: 'company-1',
        unitType: OrganizationUnitType.DEPARTMENT,
        name: 'Engineering',
        code: 'ENG',
        description: null,
        parentId: null,
        headEmployeeId: null,
        budgetAmount: null,
        headcountLimit: null,
        effectiveFrom: null,
        effectiveTo: null,
        customAttributes: null,
        referenceId: null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'child',
        companyId: 'company-1',
        unitType: OrganizationUnitType.TEAM,
        name: 'Platform Team',
        code: 'PLAT',
        description: null,
        parentId: 'root',
        headEmployeeId: null,
        budgetAmount: null,
        headcountLimit: null,
        effectiveFrom: null,
        effectiveTo: null,
        customAttributes: null,
        referenceId: null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    mockPrismaService.employee.findMany.mockResolvedValue([]);

    const tree = await service.getTree('company-1');

    expect(tree).toHaveLength(1);
    expect(tree[0].id).toBe('root');
    expect(Array.isArray(tree[0].children)).toBe(true);
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].id).toBe('child');
  });

  it('rejects update when unit is set as its own parent', async () => {
    mockPrismaService.organizationUnit.findUnique.mockResolvedValue({
      id: 'unit-1',
      companyId: 'company-1',
      code: 'ENG',
      unitType: OrganizationUnitType.DEPARTMENT,
    });

    await expect(
      service.update('unit-1', {
        parentId: 'unit-1',
      } as any)
    ).rejects.toThrow(ConflictException);
  });
});
