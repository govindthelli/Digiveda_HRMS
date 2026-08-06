import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CompOffStatus } from '@prisma/client';
import { CompensatoryOffService } from './compensatory-off.service';

describe('CompensatoryOffService', () => {
  let service: CompensatoryOffService;
  let prisma: any;
  let notificationsService: any;

  beforeEach(() => {
    prisma = {
      employee: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      compOff: {
        findFirst: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      leaveRequest: {
        findUnique: jest.fn(),
      },
      holiday: {
        findMany: jest.fn(),
      },
    };
    // $transaction executes the callback with the same mock acting as the tx client.
    prisma.$transaction = jest.fn((cb: any) => cb(prisma));

    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue({
        emailSent: 0,
        smsSent: 0,
        errors: [],
      }),
    };

    service = new CompensatoryOffService(prisma, notificationsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // The acting (JWT) employee for the create tests resolves to emp-1 in company-1.
  const employeeUser = { id: 'user-1', role: { code: 'EMPLOYEE' } } as any;

  it('should create comp-off and enforce creation validations', async () => {
    const now = new Date();
    const earned = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const expiry = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000);

    // acting employee resolution
    prisma.employee.findFirst.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });

    prisma.employee.findUnique.mockResolvedValue(null);
    await expect(
      service.create(
        {
          employeeId: 'emp-1',
          earnedDate: earned.toISOString(),
          expiryDate: expiry.toISOString(),
        } as any,
        employeeUser
      )
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      locationId: 'loc-1',
      reportingManagerId: 'mgr-1',
      firstName: 'Emp',
      lastName: 'One',
      workEmail: 'emp@acme.test',
      mobileWork: '+919999999999',
      reportingManager: {
        id: 'mgr-1',
        firstName: 'Mgr',
        lastName: 'One',
        workEmail: 'mgr@acme.test',
        mobileWork: '+918888888888',
      },
    });
    prisma.holiday.findMany.mockResolvedValue([]);
    await expect(
      service.create(
        {
          employeeId: 'emp-1',
          earnedDate: new Date(now.getTime() + 10_000).toISOString(),
          expiryDate: expiry.toISOString(),
        } as any,
        employeeUser
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.create(
        {
          employeeId: 'emp-1',
          earnedDate: earned.toISOString(),
          expiryDate: earned.toISOString(),
        } as any,
        employeeUser
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.compOff.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(
      service.create(
        {
          employeeId: 'emp-1',
          earnedDate: earned.toISOString(),
          expiryDate: expiry.toISOString(),
        } as any,
        employeeUser
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.holiday.findMany.mockResolvedValue([
      {
        id: 'hol-1',
        date: earned,
        locationId: null,
        requiresHolidayWorkApproval: true,
        defaultCompOffValidityDays: 90,
      },
    ]);
    prisma.compOff.findFirst.mockResolvedValue(null);
    prisma.compOff.create.mockResolvedValue({ id: 'co-1', status: CompOffStatus.AVAILABLE });
    const created = await service.create(
      {
        employeeId: 'emp-1',
        earnedDate: earned.toISOString(),
        workReason: 'Weekend support',
        hoursWorked: 9,
        expiryDate: expiry.toISOString(),
      } as any,
      employeeUser
    );
    expect(created.id).toBe('co-1');
    expect(prisma.compOff.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: CompOffStatus.AVAILABLE,
          hoursWorked: 9,
        }),
      })
    );
  });

  it('ignores body approvedById for a plain employee (no self auto-approval)', async () => {
    const now = new Date();
    const earned = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const expiry = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000);

    prisma.employee.findFirst.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      locationId: 'loc-1',
      reportingManagerId: 'mgr-1',
      firstName: 'Emp',
      lastName: 'One',
      workEmail: 'emp@acme.test',
      mobileWork: '+919999999999',
      reportingManager: null,
    });
    // Holiday requires approval, so the only way to auto-approve would be a
    // body-supplied approvedById — which must be stripped for a plain employee.
    prisma.holiday.findMany.mockResolvedValue([
      {
        id: 'hol-1',
        date: earned,
        locationId: null,
        requiresHolidayWorkApproval: true,
        defaultCompOffValidityDays: 90,
      },
    ]);
    prisma.compOff.findFirst.mockResolvedValue(null);
    prisma.compOff.create.mockResolvedValue({ id: 'co-2', status: CompOffStatus.AVAILABLE });

    await service.create(
      {
        employeeId: 'emp-1',
        approvedById: 'attacker-supplied-approver',
        earnedDate: earned.toISOString(),
        workReason: 'Weekend support',
        expiryDate: expiry.toISOString(),
      } as any,
      employeeUser
    );

    const createArgs = prisma.compOff.create.mock.calls[0][0];
    // Not pre-approved: no approvedAt timestamp and no attacker approver.
    expect(createArgs.data.approvedById).toBeUndefined();
    expect(createArgs.data.approvedAt).toBeUndefined();
  });

  it('should query comp-off lists by employee, availability, pending approvals and company', async () => {
    // Tenant-bound HR actor in company-1: target employee/company are reconciled
    // against their own tenant.
    const hrUser = {
      id: 'hr-user-1',
      role: { code: 'HR_ADMIN' },
      companyId: 'company-1',
    } as any;

    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.compOff.findMany.mockResolvedValue([{ id: 'co-1' }]);
    const employeeRows = await service.findByEmployee('emp-1', hrUser, CompOffStatus.AVAILABLE);
    expect(employeeRows).toEqual([{ id: 'co-1' }]);

    const availableRows = await service.findAvailable('emp-1');
    expect(availableRows).toEqual([{ id: 'co-1' }]);

    prisma.employee.findMany.mockResolvedValue([{ id: 'e-1' }, { id: 'e-2' }]);
    prisma.compOff.findMany.mockResolvedValue([{ id: 'pending-1' }]);
    const pending = await service.findPendingApprovals('manager-1');
    expect(pending).toEqual([{ id: 'pending-1' }]);
    expect(prisma.compOff.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: { in: ['e-1', 'e-2'] },
          approvedAt: null,
        }),
      })
    );

    prisma.compOff.findMany.mockResolvedValue([{ id: 'co-2' }]);
    prisma.compOff.count.mockResolvedValue(12);
    const company = await service.findByCompany('company-1', hrUser, CompOffStatus.AVAILABLE, 2, 5);
    expect(company).toEqual({
      data: [{ id: 'co-2' }],
      pagination: { total: 12, page: 2, limit: 5, totalPages: 3 },
    });
    // The query is always relation-scoped to the actor's own tenant.
    expect(prisma.compOff.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employee: { companyId: 'company-1' },
        }),
      })
    );
  });

  it('rejects a tenant user requesting another company in findByCompany', async () => {
    const hrUser = {
      id: 'hr-user-1',
      role: { code: 'HR_ADMIN' },
      companyId: 'company-1',
    } as any;
    await expect(
      service.findByCompany('company-2', hrUser, CompOffStatus.AVAILABLE)
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks reading a cross-tenant employee comp-off list', async () => {
    const hrUser = {
      id: 'hr-user-1',
      role: { code: 'HR_ADMIN' },
      companyId: 'company-1',
    } as any;
    // target employee belongs to another tenant -> reported as not found
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-9', companyId: 'company-2' });
    await expect(
      service.findByEmployee('emp-9', hrUser, CompOffStatus.AVAILABLE)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should find comp-off by id with tenant + ownership checks', async () => {
    const ownerUser = {
      id: 'user-1',
      role: { code: 'EMPLOYEE' },
      employee: { id: 'emp-1', companyId: 'company-1' },
    } as any;
    prisma.employee.findFirst.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });

    prisma.compOff.findUnique.mockResolvedValue(null);
    await expect(service.findById('missing', ownerUser)).rejects.toBeInstanceOf(NotFoundException);

    // owner reads their own comp-off
    prisma.compOff.findUnique.mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-1',
      employee: { companyId: 'company-1', reportingManagerId: 'mgr-1' },
    });
    await expect(service.findById('co-1', ownerUser)).resolves.toMatchObject({ id: 'co-1' });

    // cross-tenant id is reported as not found (no existence leak)
    prisma.compOff.findUnique.mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-9',
      employee: { companyId: 'company-2', reportingManagerId: 'mgr-9' },
    });
    await expect(service.findById('co-1', ownerUser)).rejects.toBeInstanceOf(NotFoundException);

    // same tenant but not owner/manager/HR -> forbidden
    prisma.compOff.findUnique.mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-2',
      employee: { companyId: 'company-1', reportingManagerId: 'mgr-2' },
    });
    await expect(service.findById('co-1', ownerUser)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('should update comp-off with status guards and expiry validation', async () => {
    jest.spyOn(service as any, 'loadCompOffById').mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.UTILIZED,
      earnedDate: new Date('2026-01-10'),
    } as any);
    await expect(service.update('co-1', { workReason: 'x' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.EXPIRED,
      earnedDate: new Date('2026-01-10'),
    } as any);
    await expect(service.update('co-1', { workReason: 'x' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.AVAILABLE,
      earnedDate: new Date('2026-01-10'),
    } as any);
    await expect(
      service.update('co-1', { expiryDate: '2026-01-01' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.compOff.update.mockResolvedValue({ id: 'co-1', workReason: 'Updated' });
    const updated = await service.update('co-1', {
      workReason: 'Updated',
      hoursWorked: 10,
      status: CompOffStatus.AVAILABLE,
    } as any);
    expect(updated.id).toBe('co-1');
  });

  it('should approve or reject comp-off with manager authorization checks', async () => {
    jest.spyOn(service as any, 'loadCompOffById').mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-1',
      status: CompOffStatus.AVAILABLE,
      approvedAt: null,
      earnedDate: new Date('2026-03-01'),
      employee: { companyId: 'company-1' },
    } as any);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      reportingManagerId: 'mgr-emp-1',
      firstName: 'Emp',
      lastName: 'One',
    });
    prisma.employee.findFirst.mockResolvedValue(null);
    await expect(
      service.approve('co-1', 'mgr-user-1', { approved: true } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Same tenant but not the reporting manager / non-HR -> forbidden
    prisma.employee.findFirst.mockResolvedValue({
      id: 'other-mgr',
      companyId: 'company-1',
      user: { role: { code: 'MANAGER' } },
    });
    await expect(
      service.approve('co-1', 'mgr-user-1', { approved: true } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Cross-tenant approver -> forbidden (defense-in-depth)
    prisma.employee.findFirst.mockResolvedValue({
      id: 'mgr-emp-1',
      companyId: 'company-2',
      user: { role: { code: 'HR_ADMIN' } },
    });
    await expect(
      service.approve('co-1', 'mgr-user-1', { approved: true } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.employee.findFirst.mockResolvedValue({
      id: 'mgr-emp-1',
      companyId: 'company-1',
      user: { role: { code: 'MANAGER' } },
    });
    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-1',
      status: CompOffStatus.AVAILABLE,
      approvedAt: new Date(),
      earnedDate: new Date('2026-03-01'),
      employee: { companyId: 'company-1' },
    } as any);
    await expect(
      service.approve('co-1', 'mgr-user-1', { approved: true } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-1',
      status: CompOffStatus.AVAILABLE,
      approvedAt: null,
      earnedDate: new Date('2026-03-01'),
      employee: { companyId: 'company-1' },
    } as any);
    prisma.compOff.update.mockResolvedValue({ id: 'co-1', status: CompOffStatus.CANCELLED });
    const rejected = await service.approve('co-1', 'mgr-user-1', { approved: false } as any);
    expect(rejected.status).toBe(CompOffStatus.CANCELLED);

    prisma.compOff.update.mockResolvedValue({ id: 'co-1', status: CompOffStatus.AVAILABLE });
    const approved = await service.approve('co-1', 'mgr-user-1', { approved: true } as any);
    expect(approved.status).toBe(CompOffStatus.AVAILABLE);
  });

  it('should utilize comp-off with state, expiry, and leave ownership checks', async () => {
    const ownerUser = { id: 'user-1', role: { code: 'EMPLOYEE' } } as any;
    prisma.employee.findFirst.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });

    jest.spyOn(service as any, 'loadCompOffById').mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.CANCELLED,
      expiryDate: new Date('2099-01-01'),
      employeeId: 'emp-1',
      earnedDate: new Date('2026-03-01'),
      employee: { companyId: 'company-1' },
    } as any);
    await expect(
      service.utilize('co-1', { leaveRequestId: 'lr-1' } as any, ownerUser)
    ).rejects.toBeInstanceOf(BadRequestException);

    // Another employee in the same tenant cannot utilize someone else's comp-off.
    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.AVAILABLE,
      expiryDate: new Date('2099-01-01'),
      employeeId: 'emp-2',
      approvedAt: new Date('2025-01-01'),
      earnedDate: new Date('2026-03-01'),
      employee: { companyId: 'company-1' },
    } as any);
    await expect(
      service.utilize('co-1', { leaveRequestId: 'lr-1' } as any, ownerUser)
    ).rejects.toBeInstanceOf(ForbiddenException);

    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.AVAILABLE,
      expiryDate: new Date('2020-01-01'),
      employeeId: 'emp-1',
      approvedAt: new Date('2025-01-01'),
      earnedDate: new Date('2026-03-01'),
      employee: { companyId: 'company-1' },
    } as any);
    await expect(
      service.utilize('co-1', { leaveRequestId: 'lr-1' } as any, ownerUser)
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.compOff.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'co-1' }, data: { status: CompOffStatus.EXPIRED } })
    );

    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.AVAILABLE,
      expiryDate: new Date('2099-01-01'),
      employeeId: 'emp-1',
      approvedAt: new Date('2025-01-01'),
      earnedDate: new Date('2026-03-01'),
      employee: { companyId: 'company-1' },
    } as any);
    prisma.leaveRequest.findUnique.mockResolvedValue(null);
    await expect(
      service.utilize('co-1', { leaveRequestId: 'lr-1' } as any, ownerUser)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'lr-1',
      employeeId: 'emp-2',
      status: 'APPROVED',
      compOffId: null,
    });
    await expect(
      service.utilize('co-1', { leaveRequestId: 'lr-1' } as any, ownerUser)
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'lr-1',
      employeeId: 'emp-1',
      status: 'APPROVED',
      compOffId: null,
    });
    // Status-guarded claim succeeds (1 row flipped AVAILABLE -> UTILIZED).
    prisma.compOff.updateMany.mockResolvedValue({ count: 1 });
    prisma.compOff.update.mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.UTILIZED,
      employee: { workEmail: 'emp@acme.test', mobileWork: '+919999999999' },
    });
    const utilized = await service.utilize('co-1', { leaveRequestId: 'lr-1' } as any, ownerUser);
    expect(utilized.status).toBe(CompOffStatus.UTILIZED);
    // The conditional update guards on AVAILABLE status to prevent double-spend.
    expect(prisma.compOff.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'co-1', status: CompOffStatus.AVAILABLE },
        data: expect.objectContaining({ status: CompOffStatus.UTILIZED }),
      })
    );
  });

  it('aborts utilize when the status-guarded claim loses a race (double-spend guard)', async () => {
    const ownerUser = { id: 'user-1', role: { code: 'EMPLOYEE' } } as any;
    prisma.employee.findFirst.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    jest.spyOn(service as any, 'loadCompOffById').mockResolvedValue({
      id: 'co-1',
      status: CompOffStatus.AVAILABLE,
      expiryDate: new Date('2099-01-01'),
      employeeId: 'emp-1',
      approvedAt: new Date('2025-01-01'),
      earnedDate: new Date('2026-03-01'),
      employee: { companyId: 'company-1' },
    } as any);
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'lr-1',
      employeeId: 'emp-1',
      status: 'APPROVED',
      compOffId: null,
    });
    // A concurrent utilize already consumed it -> 0 rows affected.
    prisma.compOff.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.utilize('co-1', { leaveRequestId: 'lr-1' } as any, ownerUser)
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.compOff.update).not.toHaveBeenCalled();
  });

  it('should cancel own comp-off only when not utilized', async () => {
    jest.spyOn(service as any, 'loadCompOffById').mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-2',
      status: CompOffStatus.AVAILABLE,
    } as any);
    await expect(service.cancel('co-1', 'emp-1')).rejects.toBeInstanceOf(ForbiddenException);

    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-1',
      status: CompOffStatus.UTILIZED,
    } as any);
    await expect(service.cancel('co-1', 'emp-1')).rejects.toBeInstanceOf(BadRequestException);

    (service as any).loadCompOffById.mockResolvedValue({
      id: 'co-1',
      employeeId: 'emp-1',
      status: CompOffStatus.AVAILABLE,
    } as any);
    prisma.compOff.update.mockResolvedValue({ id: 'co-1', status: CompOffStatus.CANCELLED });
    await expect(service.cancel('co-1', 'emp-1')).resolves.toEqual({
      id: 'co-1',
      status: CompOffStatus.CANCELLED,
    });
  });

  it('should process expiry job and compute employee stats', async () => {
    prisma.compOff.findMany.mockResolvedValue([
      {
        id: 'co-exp-1',
        earnedDate: new Date('2026-01-01'),
        expiryDate: new Date('2026-02-01'),
        employee: {
          firstName: 'Emp',
          lastName: 'One',
          workEmail: 'emp@acme.test',
          mobileWork: '+919999999999',
        },
      },
      {
        id: 'co-exp-2',
        earnedDate: new Date('2026-01-05'),
        expiryDate: new Date('2026-02-02'),
        employee: {
          firstName: 'Emp',
          lastName: 'One',
          workEmail: 'emp@acme.test',
          mobileWork: '+919999999999',
        },
      },
    ]);
    prisma.compOff.update.mockResolvedValue({ id: 'co-exp-1' });
    const expired = await service.processExpiredCompOffs();
    expect(expired).toEqual({ expiredCount: 2, notifiedCount: 2 });

    prisma.compOff.count
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(6);
    prisma.compOff.findMany.mockResolvedValue([{ id: 'exp-1' }]);
    // super-admin actor: no tenant restriction is applied to the target lookup
    const superAdminUser = { id: 'sa-user', role: { code: 'SUPER_ADMIN' } } as any;
    const stats = await service.getEmployeeStats('emp-1', superAdminUser);
    expect(stats).toEqual({
      pending: 1,
      available: 3,
      utilized: 2,
      expired: 1,
      total: 6,
      upcomingExpiry: [{ id: 'exp-1' }],
    });
  });
});
