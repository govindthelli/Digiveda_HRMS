import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AssetsService } from './assets.service';

describe('AssetsService', () => {
  let service: AssetsService;
  const prisma = {
    $transaction: jest.fn(),
    employee: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    asset: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    assetAllocation: {
      create: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    assetRequest: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
    },
    assetRequestActivity: {
      create: jest.fn(),
    },
    assetMaintenanceRequest: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
    },
    location: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    assetLifecycleEvent: {
      create: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AssetsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<AssetsService>(AssetsService);
  });

  it('creates asset with generated code and logs registration event', async () => {
    prisma.asset.create.mockResolvedValue({
      id: 'a1',
      assetCode: 'AST-20260101-ABCDEFGH',
      assetType: 'LAPTOP',
      status: 'AVAILABLE',
    });
    prisma.assetLifecycleEvent.create.mockResolvedValue({ id: 'evt-1' });

    await expect(
      service.createAsset(
        {
          name: 'Laptop',
          assetType: 'LAPTOP',
          purchaseDate: '2026-01-01',
          warrantyExpiry: '2027-01-01',
          depreciationMethod: 'SLM',
          depreciationRate: 20,
          salvageValue: 100,
          usefulLifeMonths: 36,
          depreciationStartDate: '2026-02-01',
        } as any,
        'emp-1'
      )
    ).resolves.toEqual({
      id: 'a1',
      assetCode: 'AST-20260101-ABCDEFGH',
      assetType: 'LAPTOP',
      status: 'AVAILABLE',
    });

    const createCall = prisma.asset.create.mock.calls[0][0];
    expect(createCall.data.assetCode).toMatch(/^AST-\d{8}-[A-Z0-9]{8}$/);
    expect(createCall.data.status).toBe('AVAILABLE');
    expect(createCall.data.purchaseDate).toEqual(new Date('2026-01-01'));
    expect(createCall.data.warrantyExpiry).toEqual(new Date('2027-01-01'));
    expect(createCall.data.depreciationMethod).toBe('SLM');
    expect(createCall.data.depreciationRate).toBe(20);
    expect(createCall.data.salvageValue).toBe(100);
    expect(createCall.data.usefulLifeMonths).toBe(36);
    expect(createCall.data.depreciationStartDate).toEqual(new Date('2026-02-01'));
    expect(prisma.assetLifecycleEvent.create).toHaveBeenCalled();
  });

  it('finds assets with filters and pagination', async () => {
    prisma.asset.findMany.mockResolvedValue([{ id: 'a1' }]);
    prisma.asset.count.mockResolvedValue(1);

    await expect(
      service.findAllAssets({
        type: 'LAPTOP',
        status: 'AVAILABLE',
        search: 'lap',
        skip: 5,
        take: 10,
      })
    ).resolves.toEqual({
      data: [{ id: 'a1' }],
      total: 1,
    });

    expect(prisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          assetType: 'LAPTOP',
          status: 'AVAILABLE',
          OR: expect.any(Array),
        }),
        skip: 5,
        take: 10,
      })
    );
  });

  it('scopes admin asset listing to the actor company (SEC-030)', async () => {
    prisma.location.findMany.mockResolvedValue([{ id: 'loc-1' }]);
    prisma.asset.findMany.mockResolvedValue([{ id: 'a1' }]);
    prisma.asset.count.mockResolvedValue(1);

    await service.findAllAssets(
      { take: 10 },
      {
        employeeId: 'admin-emp',
        roleCode: 'HR_ADMIN',
        companyId: 'company-1',
      }
    );

    expect(prisma.location.findMany).toHaveBeenCalledWith({
      where: { companyId: 'company-1' },
      select: { id: true },
    });
    const where = prisma.asset.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('company-1');
    expect(JSON.stringify(where)).toContain('loc-1');
  });

  it('does not scope a super-admin (no company) asset listing (SEC-030)', async () => {
    prisma.asset.findMany.mockResolvedValue([{ id: 'a1' }]);
    prisma.asset.count.mockResolvedValue(1);

    await service.findAllAssets(
      { take: 10 },
      {
        employeeId: 'sa-emp',
        roleCode: 'SUPER_ADMIN',
      }
    );

    expect(prisma.location.findMany).not.toHaveBeenCalled();
  });

  it('fetches single asset and throws for missing asset', async () => {
    prisma.asset.findUnique.mockResolvedValueOnce({ id: 'a1' }).mockResolvedValueOnce(null);

    await expect(service.findOneAsset('a1')).resolves.toEqual({ id: 'a1' });
    await expect(service.findOneAsset('missing')).rejects.toThrow(
      new NotFoundException('Asset not found')
    );
  });

  it('404s when an admin reads an asset outside their company (SEC-030)', async () => {
    prisma.asset.findUnique.mockResolvedValue({ id: 'a1', allocations: [] });
    prisma.location.findMany.mockResolvedValue([]);
    prisma.asset.count.mockResolvedValue(0); // asset not attributable to actor company

    await expect(
      service.findOneAsset('a1', {
        employeeId: 'admin-emp',
        roleCode: 'HR_ADMIN',
        companyId: 'company-1',
      })
    ).rejects.toThrow(new NotFoundException('Asset not found'));
  });

  it('updates asset and logs lifecycle/status transitions', async () => {
    prisma.asset.findUnique.mockResolvedValue({ id: 'a1', status: 'AVAILABLE' });
    prisma.asset.update.mockResolvedValue({ id: 'a1', status: 'ALLOCATED' });
    prisma.assetLifecycleEvent.create.mockResolvedValue({ id: 'evt-1' });

    await expect(
      service.updateAsset(
        'a1',
        {
          status: 'ALLOCATED',
          purchaseDate: '2026-02-01',
          depreciationStartDate: '2026-03-01',
        } as any,
        'emp-1'
      )
    ).resolves.toEqual({ id: 'a1', status: 'ALLOCATED' });

    expect(prisma.asset.update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: expect.objectContaining({
        status: 'ALLOCATED',
        purchaseDate: new Date('2026-02-01'),
        depreciationStartDate: new Date('2026-03-01'),
      }),
    });
    expect(prisma.assetLifecycleEvent.create).toHaveBeenCalledTimes(2);
  });

  it('retires asset and logs retired lifecycle event', async () => {
    prisma.asset.findUnique.mockResolvedValue({ id: 'a1', status: 'AVAILABLE' });
    prisma.asset.update.mockResolvedValue({ id: 'a1', status: 'RETIRED' });
    prisma.assetLifecycleEvent.create.mockResolvedValue({ id: 'evt-1' });

    await expect(service.deleteAsset('a1', 'emp-1')).resolves.toEqual({
      id: 'a1',
      status: 'RETIRED',
    });
    expect(prisma.asset.update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: { status: 'RETIRED' },
    });
  });

  it('returns dashboard stats and expiring warranty list', async () => {
    prisma.asset.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(2);
    prisma.asset.groupBy.mockResolvedValueOnce([
      { assetType: 'LAPTOP', _count: { id: 7 } },
      { assetType: 'MONITOR', _count: { id: 3 } },
    ]);
    prisma.assetRequest.count.mockResolvedValueOnce(4);
    prisma.assetMaintenanceRequest.count.mockResolvedValueOnce(2);

    await expect(service.getDashboardStats()).resolves.toEqual({
      total: 10,
      allocated: 3,
      available: 5,
      inMaintenance: 2,
      openRequests: 4,
      activeMaintenance: 2,
      byType: [
        { type: 'LAPTOP', count: 7 },
        { type: 'MONITOR', count: 3 },
      ],
    });

    prisma.asset.findMany.mockResolvedValueOnce([{ id: 'a1' }]);
    await expect(service.getExpiringWarranty(15)).resolves.toEqual([{ id: 'a1' }]);
  });

  describe('allocations', () => {
    it('allocates available asset in transaction and updates status', async () => {
      prisma.asset.findUnique.mockResolvedValue({ id: 'a1', status: 'AVAILABLE', allocations: [] });
      prisma.employee.findUnique.mockResolvedValue({ id: 'e1' });
      prisma.$transaction.mockImplementation(async (cb: any) =>
        cb({
          assetAllocation: {
            create: jest.fn().mockResolvedValue({ id: 'alloc-1' }),
          },
          asset: {
            update: jest.fn().mockResolvedValue({}),
          },
          assetLifecycleEvent: {
            create: jest.fn().mockResolvedValue({}),
          },
        })
      );

      await expect(
        service.allocateAsset({ assetId: 'a1', employeeId: 'e1' } as any, 'admin-1')
      ).resolves.toEqual({ id: 'alloc-1' });
    });

    it('rejects allocation when asset is not available', async () => {
      prisma.asset.findUnique.mockResolvedValue({
        id: 'a1',
        status: 'ALLOCATED',
        allocations: [{ id: 'alloc-1' }],
      });
      prisma.employee.findUnique.mockResolvedValue({ id: 'e1' });
      await expect(
        service.allocateAsset({ assetId: 'a1', employeeId: 'e1' } as any, 'admin-1')
      ).rejects.toThrow(new BadRequestException('Only available assets can be allocated'));
    });

    it('rejects allocating to an employee of another company (SEC-M34)', async () => {
      prisma.asset.findUnique.mockResolvedValue({ id: 'a1', status: 'AVAILABLE', allocations: [] });
      prisma.employee.findUnique.mockResolvedValue({ id: 'e1', companyId: 'company-OTHER' });

      await expect(
        service.allocateAsset({ assetId: 'a1', employeeId: 'e1' } as any, 'admin-1', {
          employeeId: 'admin-emp',
          roleCode: 'HR_ADMIN',
          companyId: 'company-1',
        })
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects allocating an asset already attributed to a different company (SEC-M34)', async () => {
      prisma.asset.findUnique
        // first load in allocateAsset
        .mockResolvedValueOnce({ id: 'a1', status: 'AVAILABLE', allocations: [] })
        // assetHasCompanyAttribution load
        .mockResolvedValueOnce({ id: 'a1', locationId: 'loc-x', _count: { allocations: 0 } });
      prisma.employee.findUnique.mockResolvedValue({ id: 'e1', companyId: 'company-1' });
      prisma.location.findMany.mockResolvedValue([{ id: 'loc-1' }]);
      prisma.asset.count.mockResolvedValue(0); // asset not in target company scope
      prisma.location.findUnique.mockResolvedValue({ id: 'loc-x' }); // foreign location exists

      await expect(
        service.allocateAsset({ assetId: 'a1', employeeId: 'e1' } as any, 'admin-1', {
          employeeId: 'admin-emp',
          roleCode: 'HR_ADMIN',
          companyId: 'company-1',
        })
      ).rejects.toThrow(new BadRequestException('Asset belongs to a different company'));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('allows allocating an unattributed asset, binding it to the company (SEC-M34)', async () => {
      prisma.asset.findUnique
        .mockResolvedValueOnce({ id: 'a1', status: 'AVAILABLE', allocations: [] })
        .mockResolvedValueOnce({ id: 'a1', locationId: null, _count: { allocations: 0 } });
      prisma.employee.findUnique.mockResolvedValue({ id: 'e1', companyId: 'company-1' });
      prisma.location.findMany.mockResolvedValue([]);
      prisma.asset.count.mockResolvedValue(0);
      prisma.$transaction.mockImplementation(async (cb: any) =>
        cb({
          assetAllocation: { create: jest.fn().mockResolvedValue({ id: 'alloc-1' }) },
          asset: { update: jest.fn().mockResolvedValue({}) },
          assetLifecycleEvent: { create: jest.fn().mockResolvedValue({}) },
        })
      );

      await expect(
        service.allocateAsset({ assetId: 'a1', employeeId: 'e1' } as any, 'admin-1', {
          employeeId: 'admin-emp',
          roleCode: 'HR_ADMIN',
          companyId: 'company-1',
        })
      ).resolves.toEqual({ id: 'alloc-1' });
    });

    it('acknowledges active allocation', async () => {
      prisma.assetAllocation.findUnique.mockResolvedValue({
        id: 'alloc-1',
        assetId: 'a1',
        employeeId: 'e1',
        isActive: true,
      });
      prisma.assetAllocation.update.mockResolvedValue({ id: 'alloc-1', acknowledgement: true });
      prisma.assetLifecycleEvent.create.mockResolvedValue({ id: 'evt-1' });

      await expect(
        service.acknowledgeAllocation('alloc-1', { acknowledgement: true } as any, {
          employeeId: 'e1',
        })
      ).resolves.toEqual({ id: 'alloc-1', acknowledgement: true });
    });

    it('blocks acknowledgement when actor does not own the allocation', async () => {
      prisma.assetAllocation.findUnique.mockResolvedValue({
        id: 'alloc-1',
        assetId: 'a1',
        employeeId: 'e2',
        isActive: true,
      });

      await expect(
        service.acknowledgeAllocation('alloc-1', { acknowledgement: true } as any, {
          employeeId: 'e1',
        })
      ).rejects.toThrow(new ForbiddenException('You do not have access to this allocation'));
    });

    it('returns active allocation and updates asset status', async () => {
      prisma.assetAllocation.findUnique.mockResolvedValue({
        id: 'alloc-1',
        assetId: 'a1',
        employeeId: 'e1',
        isActive: true,
        asset: { condition: 'GOOD' },
      });
      prisma.$transaction.mockImplementation(async (cb: any) =>
        cb({
          assetAllocation: {
            update: jest.fn().mockResolvedValue({ id: 'alloc-1', isActive: false }),
          },
          asset: {
            update: jest.fn().mockResolvedValue({}),
          },
          assetRequest: {
            findFirst: jest.fn().mockResolvedValue(null),
            update: jest.fn(),
          },
          assetRequestActivity: {
            create: jest.fn(),
          },
          assetLifecycleEvent: {
            create: jest.fn().mockResolvedValue({}),
          },
        })
      );

      await expect(
        service.returnAsset('alloc-1', { returnCondition: 'GOOD' } as any, {
          employeeId: 'admin-1',
          roleCode: 'HR_ADMIN',
        })
      ).resolves.toEqual({ id: 'alloc-1', isActive: false });
    });
  });

  describe('asset requests', () => {
    it('creates and queries asset requests', async () => {
      prisma.assetRequest.create.mockResolvedValue({
        id: 'req-1',
        assetType: 'LAPTOP',
        urgency: 'NORMAL',
      });
      prisma.assetRequestActivity.create.mockResolvedValue({ id: 'act-1' });
      prisma.assetRequest.findMany
        .mockResolvedValueOnce([{ id: 'req-1' }])
        .mockResolvedValueOnce([{ id: 'req-2' }])
        .mockResolvedValueOnce([{ id: 'req-3' }]);
      prisma.assetRequest.count.mockResolvedValue(1);

      await expect(
        service.createAssetRequest(
          { assetType: 'LAPTOP', justification: 'Need laptop' } as any,
          'e1'
        )
      ).resolves.toEqual({ id: 'req-1', assetType: 'LAPTOP', urgency: 'NORMAL' });

      await expect(
        service.findAllAssetRequests({
          status: 'PENDING',
          assetType: 'LAPTOP',
          skip: 0,
          take: 10,
        })
      ).resolves.toEqual({ data: [{ id: 'req-1' }], total: 1 });
      await expect(service.getMyAssetRequests('e1')).resolves.toEqual([{ id: 'req-2' }]);
      await expect(service.getPendingRequests()).resolves.toEqual([{ id: 'req-3' }]);
    });

    it('scopes request listing to the actor employee', async () => {
      prisma.assetRequest.findMany.mockResolvedValue([{ id: 'req-1' }]);
      prisma.assetRequest.count.mockResolvedValue(1);

      await service.findAllAssetRequests({ status: 'PENDING' }, { employeeId: 'e1' });

      expect(prisma.assetRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: expect.arrayContaining([
              expect.objectContaining({ status: 'PENDING' }),
              expect.objectContaining({ employeeId: 'e1' }),
            ]),
          }),
        })
      );
    });

    it('approves pending request and rejects invalid transitions', async () => {
      prisma.assetRequest.findUnique
        .mockResolvedValueOnce({ id: 'req-1', status: 'PENDING' })
        .mockResolvedValueOnce({ id: 'req-1', status: 'APPROVED' });
      prisma.assetRequest.update.mockResolvedValue({ id: 'req-1', status: 'APPROVED' });
      prisma.assetRequestActivity.create.mockResolvedValue({ id: 'act-1' });

      await expect(
        service.approveAssetRequest(
          'req-1',
          { status: 'APPROVED', approverComments: 'ok' } as any,
          'admin-1'
        )
      ).resolves.toEqual({ id: 'req-1', status: 'APPROVED' });

      await expect(
        service.approveAssetRequest('req-1', { status: 'REJECTED' } as any, 'admin-1')
      ).rejects.toThrow(
        new BadRequestException('Only pending asset requests can be approved/rejected')
      );
    });

    it('fulfills approved request by allocating matching available asset', async () => {
      prisma.assetRequest.findUnique.mockResolvedValue({
        id: 'req-1',
        status: 'APPROVED',
        assetType: 'LAPTOP',
        employeeId: 'e1',
        employee: { id: 'e1', companyId: 'company-1' },
      });
      prisma.asset.findUnique.mockResolvedValue({
        id: 'a1',
        assetType: 'LAPTOP',
        status: 'AVAILABLE',
        allocations: [],
      });
      prisma.location.findMany.mockResolvedValue([]);
      prisma.asset.count.mockResolvedValue(1);
      prisma.$transaction.mockImplementation(async (cb: any) =>
        cb({
          assetAllocation: { create: jest.fn().mockResolvedValue({ id: 'alloc-1' }) },
          asset: { update: jest.fn().mockResolvedValue({}) },
          assetRequest: {
            update: jest.fn().mockResolvedValue({ id: 'req-1', status: 'FULFILLED' }),
          },
          assetLifecycleEvent: { createMany: jest.fn().mockResolvedValue({}) },
          assetRequestActivity: { create: jest.fn().mockResolvedValue({ id: 'act-1' }) },
        })
      );

      await expect(
        service.fulfillAssetRequest('req-1', { fulfilledAssetId: 'a1' } as any, 'admin-1')
      ).resolves.toEqual({ id: 'req-1', status: 'FULFILLED' });
    });
  });

  describe('maintenance workflow', () => {
    it('creates maintenance request when asset is eligible', async () => {
      prisma.asset.findUnique.mockResolvedValue({
        id: 'a1',
        status: 'ALLOCATED',
        condition: 'GOOD',
      });
      prisma.assetMaintenanceRequest.count.mockResolvedValue(0);
      prisma.assetMaintenanceRequest.create.mockResolvedValue({
        id: 'm1',
        assetId: 'a1',
        priority: 'HIGH',
        issueType: 'REPAIR',
      });
      prisma.assetLifecycleEvent.create.mockResolvedValue({ id: 'evt-1' });

      await expect(
        service.createMaintenanceRequest(
          {
            assetId: 'a1',
            description: 'Keyboard not working',
            priority: 'HIGH',
            issueType: 'REPAIR',
          } as any,
          'e1'
        )
      ).resolves.toEqual({ id: 'm1', assetId: 'a1', priority: 'HIGH', issueType: 'REPAIR' });
    });

    it('starts and completes maintenance with asset status updates', async () => {
      prisma.assetMaintenanceRequest.findUnique
        .mockResolvedValueOnce({
          id: 'm1',
          assetId: 'a1',
          status: 'APPROVED',
          approverId: 'admin-1',
        })
        .mockResolvedValueOnce({
          id: 'm1',
          assetId: 'a1',
          status: 'IN_PROGRESS',
          approverId: 'admin-1',
        });

      prisma.$transaction
        .mockImplementationOnce(async (cb: any) =>
          cb({
            assetMaintenanceRequest: {
              update: jest
                .fn()
                .mockResolvedValue({ id: 'm1', assetId: 'a1', status: 'IN_PROGRESS' }),
            },
            asset: {
              update: jest.fn().mockResolvedValue({}),
              updateMany: jest.fn().mockResolvedValue({}),
            },
            assetMaintenanceRequest: {
              update: jest
                .fn()
                .mockResolvedValue({ id: 'm1', assetId: 'a1', status: 'IN_PROGRESS' }),
            },
            assetLifecycleEvent: { create: jest.fn().mockResolvedValue({}) },
          })
        )
        .mockImplementationOnce(async (cb: any) =>
          cb({
            assetMaintenanceRequest: {
              update: jest.fn().mockResolvedValue({ id: 'm1', assetId: 'a1', status: 'COMPLETED' }),
            },
            asset: {
              update: jest.fn().mockResolvedValue({}),
              updateMany: jest.fn().mockResolvedValue({}),
            },
            assetMaintenanceRequest: {
              update: jest.fn().mockResolvedValue({ id: 'm1', assetId: 'a1', status: 'COMPLETED' }),
            },
            assetLifecycleEvent: { create: jest.fn().mockResolvedValue({}) },
          })
        );

      await expect(
        service.updateMaintenanceRequestStatus('m1', { status: 'IN_PROGRESS' } as any, 'admin-1')
      ).resolves.toEqual({ id: 'm1', assetId: 'a1', status: 'IN_PROGRESS' });

      await expect(
        service.updateMaintenanceRequestStatus(
          'm1',
          { status: 'COMPLETED', resultingAssetStatus: 'AVAILABLE', conditionAfter: 'GOOD' } as any,
          'admin-1'
        )
      ).resolves.toEqual({ id: 'm1', assetId: 'a1', status: 'COMPLETED' });
    });

    it('blocks self-approval/rejection of a maintenance request (separation of duties)', async () => {
      prisma.assetMaintenanceRequest.findUnique.mockResolvedValue({
        id: 'm1',
        assetId: 'a1',
        status: 'OPEN',
        requesterId: 'admin-1',
        approverId: null,
      });

      await expect(
        service.updateMaintenanceRequestStatus('m1', { status: 'APPROVED' } as any, 'admin-1')
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.updateMaintenanceRequestStatus(
          'm1',
          { status: 'REJECTED', rejectReason: 'no budget' } as any,
          'admin-1'
        )
      ).rejects.toThrow(ForbiddenException);

      // The blocked transitions must never reach the write transaction.
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('allows a different approver to approve a maintenance request', async () => {
      prisma.assetMaintenanceRequest.findUnique.mockResolvedValue({
        id: 'm1',
        assetId: 'a1',
        status: 'OPEN',
        requesterId: 'e1',
        approverId: null,
      });
      prisma.$transaction.mockImplementation(async (cb: any) =>
        cb({
          assetMaintenanceRequest: {
            update: jest.fn().mockResolvedValue({ id: 'm1', assetId: 'a1', status: 'APPROVED' }),
          },
          asset: {
            update: jest.fn().mockResolvedValue({}),
            updateMany: jest.fn().mockResolvedValue({}),
          },
          assetLifecycleEvent: { create: jest.fn().mockResolvedValue({}) },
        })
      );

      await expect(
        service.updateMaintenanceRequestStatus('m1', { status: 'APPROVED' } as any, 'admin-1')
      ).resolves.toEqual({ id: 'm1', assetId: 'a1', status: 'APPROVED' });
    });
  });

  describe('employee allocation scoping', () => {
    it('lets a manager view a direct reportee allocations', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'report-1' });
      prisma.assetAllocation.findMany.mockResolvedValue([{ id: 'alloc-1' }]);

      await expect(
        service.getEmployeeAllocations('report-1', {
          employeeId: 'mgr-1',
          roleCode: 'MANAGER',
        })
      ).resolves.toEqual([{ id: 'alloc-1' }]);

      expect(prisma.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'report-1',
            OR: [{ reportingManagerId: 'mgr-1' }, { secondaryManagerId: 'mgr-1' }],
          }),
        })
      );
    });

    it('blocks a manager from viewing a non-reportee allocations', async () => {
      prisma.employee.findFirst.mockResolvedValue(null);

      await expect(
        service.getEmployeeAllocations('stranger-1', {
          employeeId: 'mgr-1',
          roleCode: 'MANAGER',
        })
      ).rejects.toThrow(
        new ForbiddenException('You do not have access to this employee asset data')
      );
      expect(prisma.assetAllocation.findMany).not.toHaveBeenCalled();
    });

    it('blocks a plain employee from viewing another employee allocations', async () => {
      await expect(
        service.getEmployeeAllocations('e2', {
          employeeId: 'e1',
          roleCode: 'EMPLOYEE',
        })
      ).rejects.toThrow(
        new ForbiddenException('You do not have access to this employee asset data')
      );
      expect(prisma.employee.findFirst).not.toHaveBeenCalled();
      expect(prisma.assetAllocation.findMany).not.toHaveBeenCalled();
    });
  });

  it('returns asset history records', async () => {
    prisma.asset.findUnique.mockResolvedValue({ id: 'a1' });
    prisma.assetLifecycleEvent.findMany.mockResolvedValue([{ id: 'evt-1' }]);
    await expect(service.getAssetHistory('a1', 20)).resolves.toEqual([{ id: 'evt-1' }]);
  });
});
