import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  ClearanceDepartment,
  ClearanceStatus,
  ExitClearanceItemType,
  ExitClearanceItemStatus,
} from '@prisma/client';
import { ExitClearancesService } from './exit-clearances.service';

describe('ExitClearancesService', () => {
  let service: ExitClearancesService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      exitClearance: {
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      exitClearanceItem: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      resignation: {
        findUnique: jest.fn(),
      },
    };
    service = new ExitClearancesService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('applies status, department, and resignation filters in findAll', async () => {
    prisma.exitClearance.findMany.mockResolvedValue([{ id: 'clearance-1' }]);
    prisma.exitClearance.count.mockResolvedValue(1);

    const result = await service.findAll({
      skip: 5,
      take: 10,
      status: ClearanceStatus.PENDING,
      department: ClearanceDepartment.IT,
      resignationId: 'resignation-1',
    });

    expect(result).toEqual({
      data: [{ id: 'clearance-1' }],
      total: 1,
      skip: 5,
      take: 10,
    });
    expect(prisma.exitClearance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: ClearanceStatus.PENDING,
          department: ClearanceDepartment.IT,
          resignationId: 'resignation-1',
        },
      })
    );
    expect(prisma.exitClearance.count).toHaveBeenCalledWith({
      where: {
        status: ClearanceStatus.PENDING,
        department: ClearanceDepartment.IT,
        resignationId: 'resignation-1',
      },
    });
  });

  it('throws not found when clearance is missing', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('scopes findAll by company through the resignation -> employee relation', async () => {
    prisma.exitClearance.findMany.mockResolvedValue([]);
    prisma.exitClearance.count.mockResolvedValue(0);

    await service.findAll({ status: ClearanceStatus.PENDING, companyId: 'company-1' });

    expect(prisma.exitClearance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: ClearanceStatus.PENDING,
          resignation: { employee: { companyId: 'company-1' } },
        },
      })
    );
  });

  it('hides cross-tenant clearances in findOne (NotFound, no existence leak)', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue({
      id: 'clearance-1',
      resignation: { employee: { companyId: 'other-company' } },
    });

    await expect(service.findOne('clearance-1', 'company-1')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('blocks cross-tenant updateStatus before writing', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue({
      id: 'clearance-1',
      resignation: { employee: { companyId: 'other-company' } },
    });

    await expect(
      service.updateStatus(
        'clearance-1',
        { status: ClearanceStatus.CLEARED },
        'manager-1',
        'company-1'
      )
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.exitClearance.update).not.toHaveBeenCalled();
  });

  it('sets cleared metadata when clearance is approved', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue({
      id: 'clearance-1',
      status: ClearanceStatus.PENDING,
    });
    prisma.exitClearance.update.mockResolvedValue({
      id: 'clearance-1',
      status: ClearanceStatus.CLEARED,
    });

    await service.updateStatus(
      'clearance-1',
      {
        status: ClearanceStatus.CLEARED,
        remarks: 'Done',
        pendingItems: [],
      },
      'manager-1'
    );

    expect(prisma.exitClearance.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'clearance-1' },
        data: expect.objectContaining({
          status: ClearanceStatus.CLEARED,
          clearedById: 'manager-1',
          clearedAt: expect.any(Date),
          remarks: 'Done',
          pendingItems: [],
        }),
      })
    );
  });

  it('calculates clearance summary percentages from actual statuses', async () => {
    prisma.resignation.findUnique.mockResolvedValue({
      id: 'resignation-1',
      employee: { companyId: 'company-1' },
    });
    prisma.exitClearance.findMany.mockResolvedValue([
      { status: ClearanceStatus.CLEARED },
      { status: ClearanceStatus.CLEARED },
      { status: ClearanceStatus.PENDING },
      { status: ClearanceStatus.IN_PROGRESS },
    ]);

    const result = await service.getClearanceSummary('resignation-1');

    expect(result).toEqual({
      total: 4,
      cleared: 2,
      pending: 1,
      inProgress: 1,
      isComplete: false,
      percentage: 50,
    });
  });

  it('creates a clearance item after validating the clearance exists', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue({ id: 'clearance-1' });
    prisma.exitClearanceItem.create.mockResolvedValue({ id: 'item-1' });

    await service.addClearanceItem('clearance-1', {
      itemType: ExitClearanceItemType.ASSET_RETURN,
      description: 'Return laptop',
      referenceId: 'asset-123',
      notes: 'Dell XPS',
    });

    expect(prisma.exitClearanceItem.create).toHaveBeenCalledWith({
      data: {
        clearanceId: 'clearance-1',
        itemType: ExitClearanceItemType.ASSET_RETURN,
        description: 'Return laptop',
        referenceId: 'asset-123',
        notes: 'Dell XPS',
      },
    });
  });

  it('throws not found when adding an item to a missing clearance', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue(null);

    await expect(
      service.addClearanceItem('missing', {
        itemType: ExitClearanceItemType.OTHER,
        description: 'X',
      })
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.exitClearanceItem.create).not.toHaveBeenCalled();
  });

  it('records completedById from the authenticated actor (not the request body)', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue({ id: 'clearance-1' });
    prisma.exitClearanceItem.findUnique.mockResolvedValue({
      id: 'item-1',
      clearanceId: 'clearance-1',
    });
    prisma.exitClearanceItem.update.mockResolvedValue({ id: 'item-1' });

    await service.updateClearanceItem(
      'clearance-1',
      'item-1',
      { status: ExitClearanceItemStatus.COMPLETED },
      'authenticated-user-1'
    );

    expect(prisma.exitClearanceItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'item-1' },
        data: expect.objectContaining({
          status: ExitClearanceItemStatus.COMPLETED,
          completedAt: expect.any(Date),
          completedById: 'authenticated-user-1',
        }),
      })
    );
  });

  it('throws not found when item does not belong to the clearance', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue({ id: 'clearance-1' });
    prisma.exitClearanceItem.findUnique.mockResolvedValue({
      id: 'item-1',
      clearanceId: 'other-clearance',
    });

    await expect(
      service.updateClearanceItem('clearance-1', 'item-1', {
        status: ExitClearanceItemStatus.WAIVED,
      })
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.exitClearanceItem.update).not.toHaveBeenCalled();
  });

  // offboarding-security-fixes task 4.5 (Q2, Requirements 2.10, 3.10).
  // Oracle written here from bugfix.md Q2, not imported from production code.
  describe('department authorization for department-scoped roles (Q2)', () => {
    const ALL_DEPARTMENTS = [
      ClearanceDepartment.HR,
      ClearanceDepartment.IT,
      ClearanceDepartment.FINANCE,
      ClearanceDepartment.ADMIN,
      ClearanceDepartment.MANAGER,
    ];
    const OWN_DEPARTMENT: Record<string, ClearanceDepartment> = {
      FINANCE_ADMIN: ClearanceDepartment.FINANCE,
      MANAGER: ClearanceDepartment.MANAGER,
    };
    const cases = Object.keys(OWN_DEPARTMENT).flatMap((roleCode) =>
      ALL_DEPARTMENTS.map((department) => ({
        roleCode,
        department,
        allowed: OWN_DEPARTMENT[roleCode] === department,
      }))
    );

    const mockClearance = (department: ClearanceDepartment) => {
      prisma.exitClearance.findUnique.mockResolvedValue({
        id: 'clearance-1',
        department,
        status: ClearanceStatus.PENDING,
        resignation: { employee: { companyId: 'company-1' } },
      });
      prisma.exitClearance.update.mockResolvedValue({
        id: 'clearance-1',
        department,
        status: ClearanceStatus.CLEARED,
      });
    };

    it.each(cases)(
      'updateStatus: $roleCode on $department clearance -> allowed=$allowed',
      async ({ roleCode, department, allowed }) => {
        mockClearance(department);

        const call = service.updateStatus(
          'clearance-1',
          { status: ClearanceStatus.CLEARED },
          'user-1',
          'company-1',
          roleCode
        );

        if (allowed) {
          await expect(call).resolves.toEqual(
            expect.objectContaining({ id: 'clearance-1', status: ClearanceStatus.CLEARED })
          );
          expect(prisma.exitClearance.update).toHaveBeenCalledWith(
            expect.objectContaining({
              where: { id: 'clearance-1' },
              data: expect.objectContaining({
                status: ClearanceStatus.CLEARED,
                clearedById: 'user-1',
              }),
            })
          );
        } else {
          await expect(call).rejects.toBeInstanceOf(ForbiddenException);
          await expect(call).rejects.toThrow(
            `You are not authorized to action ${department} clearances`
          );
          expect(prisma.exitClearance.update).not.toHaveBeenCalled();
        }
      }
    );

    it.each([' finance_admin ', 'Finance_Admin'])(
      'normalizes the role code %p before matching the FINANCE department',
      async (roleCode) => {
        mockClearance(ClearanceDepartment.FINANCE);

        await expect(
          service.updateStatus(
            'clearance-1',
            { status: ClearanceStatus.CLEARED },
            'user-1',
            'company-1',
            roleCode
          )
        ).resolves.toEqual(expect.objectContaining({ id: 'clearance-1' }));
      }
    );

    it.each(cases)(
      'getPendingClearancesForDepartment: $roleCode on $department queue -> allowed=$allowed',
      async ({ roleCode, department, allowed }) => {
        prisma.exitClearance.findMany.mockResolvedValue([]);

        const call = service.getPendingClearancesForDepartment(department, 'company-1', roleCode);

        if (allowed) {
          await expect(call).resolves.toEqual([]);
        } else {
          await expect(call).rejects.toBeInstanceOf(ForbiddenException);
          expect(prisma.exitClearance.findMany).not.toHaveBeenCalled();
        }
      }
    );
  });

  it('blocks updating an item on a cross-tenant clearance', async () => {
    prisma.exitClearance.findUnique.mockResolvedValue({
      id: 'clearance-1',
      resignation: { employee: { companyId: 'other-company' } },
    });

    await expect(
      service.updateClearanceItem(
        'clearance-1',
        'item-1',
        { status: ExitClearanceItemStatus.COMPLETED },
        'user-1',
        'company-1'
      )
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.exitClearanceItem.update).not.toHaveBeenCalled();
  });
});
