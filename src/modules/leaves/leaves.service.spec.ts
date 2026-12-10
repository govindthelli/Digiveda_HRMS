import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import * as handlebars from 'handlebars';
import { LeavesService } from './leaves.service';
import { EmailService } from '../email/email.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('LeavesService', () => {
  let service: LeavesService;
  let prisma: any;
  let tx: any;
  let adminConfigService: any;
  let notificationsService: any;
  let webhooksService: any;
  const plusDays = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
  };

  beforeEach(() => {
    tx = {
      leaveRequest: {
        update: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
      },
      leaveBalance: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
      leaveBalanceLedger: { create: jest.fn(), createMany: jest.fn() },
      leaveApprovalStep: {
        createMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn(),
      },
      leaveType: { findUnique: jest.fn() },
      employee: { findUnique: jest.fn() },
      auditLog: { create: jest.fn(), findFirst: jest.fn() },
      leaveEncashment: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
        findMany: jest.fn(),
      },
    };

    prisma = {
      leaveType: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
      },
      leaveBalance: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      leaveBalanceLedger: {
        create: jest.fn(),
        createMany: jest.fn(),
      },
      leaveApprovalStep: {
        createMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn(),
      },
      leaveEncashment: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
        findMany: jest.fn(),
      },
      leaveRequest: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      holiday: {
        findMany: jest.fn(),
      },
      employeeShift: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      attendance: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      $transaction: jest.fn(async (arg: any) => {
        if (typeof arg === 'function') {
          return arg(tx);
        }
        if (Array.isArray(arg)) {
          return Promise.all(arg);
        }
        return arg;
      }),
    };

    adminConfigService = {
      resolveWorkflowRules: jest.fn().mockResolvedValue({
        approvalWorkflow: {},
        escalationRule: {},
        autoApprovalRule: {},
        delegationRule: {},
      }),
    };
    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue({ emailSent: 0, smsSent: 0, errors: [] }),
    };
    webhooksService = {
      emitEvent: jest.fn().mockResolvedValue({ success: true, data: { triggered: 0 } }),
    };

    service = new LeavesService(prisma, adminConfigService, notificationsService, webhooksService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should manage leave type CRUD', async () => {
    prisma.leaveType.create.mockResolvedValue({ id: 'lt-1' });
    prisma.leaveType.findMany.mockResolvedValue([{ id: 'lt-1' }]);
    prisma.leaveType.findUnique
      .mockResolvedValueOnce({ id: 'lt-1' })
      .mockResolvedValueOnce({ id: 'lt-1' })
      .mockResolvedValueOnce({ id: 'lt-1' });
    prisma.leaveType.update
      .mockResolvedValueOnce({ id: 'lt-1', name: 'Updated' })
      .mockResolvedValueOnce({ id: 'lt-1', isActive: false });

    const created = await service.createLeaveType({
      name: 'Casual Leave',
      code: 'CL',
      annualQuota: 12,
      companyId: 'company-1',
    } as any);
    const all = await service.findAllLeaveTypes('company-1');
    const updated = await service.updateLeaveType('lt-1', { name: 'Updated' } as any);
    const deleted = await service.deleteLeaveType('lt-1');

    expect(created.id).toBe('lt-1');
    expect(all).toHaveLength(1);
    expect(updated.name).toBe('Updated');
    expect(deleted.isActive).toBe(false);
  });

  it('should throw when leave type is missing', async () => {
    prisma.leaveType.findUnique.mockResolvedValue(null);
    await expect(service.findLeaveTypeById('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should validate apply leave date range and advance notice', async () => {
    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-1',
      minAdvanceNoticeDays: 5,
      maxConsecutiveDays: 10,
      allowNegativeBalance: false,
      requiresDocument: false,
      annualQuota: 12,
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      locationId: 'loc-1',
    });

    await expect(
      service.applyLeave('emp-1', {
        leaveTypeId: 'lt-1',
        fromDate: plusDays(10),
        toDate: plusDays(9),
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.applyLeave('emp-1', {
        leaveTypeId: 'lt-1',
        fromDate: plusDays(1),
        toDate: plusDays(2),
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should fail apply leave when employee does not exist', async () => {
    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-1',
      minAdvanceNoticeDays: 0,
      maxConsecutiveDays: 10,
      allowNegativeBalance: false,
      requiresDocument: false,
      annualQuota: 12,
    });
    prisma.employee.findUnique.mockResolvedValue(null);

    await expect(
      service.applyLeave('missing-emp', {
        leaveTypeId: 'lt-1',
        fromDate: plusDays(10),
        toDate: plusDays(11),
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should validate balance, overlap and document requirement on apply leave', async () => {
    const workingFrom = '2026-03-09';
    const workingTo = '2026-03-11';

    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-1',
      minAdvanceNoticeDays: 0,
      maxConsecutiveDays: 10,
      allowNegativeBalance: false,
      requiresDocument: true,
      documentRequiredDays: 2,
      annualQuota: 12,
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      locationId: 'loc-1',
    });
    prisma.holiday.findMany.mockResolvedValue([]);
    prisma.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      currentBalance: 1,
      used: 0,
    });
    prisma.leaveRequest.findFirst.mockResolvedValue(null);

    await expect(
      service.applyLeave('emp-1', {
        leaveTypeId: 'lt-1',
        fromDate: workingFrom,
        toDate: workingTo,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      currentBalance: 10,
      used: 0,
    });
    prisma.leaveRequest.findFirst.mockResolvedValue({ id: 'existing-leave' });

    await expect(
      service.applyLeave('emp-1', {
        leaveTypeId: 'lt-1',
        fromDate: workingFrom,
        toDate: workingTo,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.leaveRequest.findFirst.mockResolvedValue(null);

    await expect(
      service.applyLeave('emp-1', {
        leaveTypeId: 'lt-1',
        fromDate: workingFrom,
        toDate: workingTo,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should apply leave successfully', async () => {
    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-1',
      minAdvanceNoticeDays: 0,
      maxConsecutiveDays: 10,
      allowNegativeBalance: true,
      maxNegativeDays: 2,
      requiresDocument: false,
      annualQuota: 12,
      managerApprovalRequired: true,
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      locationId: 'loc-1',
      reportingManagerId: 'mgr-1',
    });
    prisma.holiday.findMany.mockResolvedValue([]);
    prisma.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      currentBalance: 2,
      used: 0,
    });
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    tx.leaveRequest.create.mockResolvedValue({
      id: 'leave-1',
      status: 'PENDING',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-1',
      totalDays: 2,
      fromDate: new Date(plusDays(10)),
      toDate: new Date(plusDays(11)),
      employee: { firstName: 'Emp', lastName: 'One', employeeCode: 'E001' },
      leaveType: { id: 'lt-1', name: 'Leave', code: 'LV' },
    });

    const result = await service.applyLeave('emp-1', {
      leaveTypeId: 'lt-1',
      fromDate: plusDays(10),
      toDate: plusDays(11),
      reason: 'Personal work',
    } as any);

    expect(result).toMatchObject({ id: 'leave-1', status: 'PENDING' });
  });

  it('should enforce max consecutive days and max negative balance', async () => {
    const twoWorkingDayFrom = '2026-03-09';
    const twoWorkingDayTo = '2026-03-10';

    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-1',
      minAdvanceNoticeDays: 0,
      maxConsecutiveDays: 1,
      allowNegativeBalance: true,
      maxNegativeDays: 1,
      requiresDocument: false,
      annualQuota: 12,
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      locationId: 'loc-1',
    });
    prisma.holiday.findMany.mockResolvedValue([]);
    prisma.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      currentBalance: 1,
      used: 0,
    });
    prisma.leaveRequest.findFirst.mockResolvedValue(null);

    await expect(
      service.applyLeave('emp-1', {
        leaveTypeId: 'lt-1',
        fromDate: twoWorkingDayFrom,
        toDate: twoWorkingDayTo,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-1',
      minAdvanceNoticeDays: 0,
      maxConsecutiveDays: 10,
      allowNegativeBalance: true,
      maxNegativeDays: 0,
      requiresDocument: false,
      annualQuota: 12,
    });

    await expect(
      service.applyLeave('emp-1', {
        leaveTypeId: 'lt-1',
        fromDate: twoWorkingDayFrom,
        toDate: twoWorkingDayTo,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should fail apply leave when no working days are available', async () => {
    prisma.leaveType.findUnique.mockResolvedValue({
      id: 'lt-1',
      minAdvanceNoticeDays: 0,
      maxConsecutiveDays: 10,
      allowNegativeBalance: true,
      maxNegativeDays: 2,
      requiresDocument: false,
      annualQuota: 12,
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      locationId: 'loc-1',
    });
    jest.spyOn(service as any, 'calculateLeaveDays').mockResolvedValue(0);

    await expect(
      service.applyLeave('emp-1', {
        leaveTypeId: 'lt-1',
        fromDate: plusDays(10),
        toDate: plusDays(11),
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should validate and approve leave requests', async () => {
    prisma.leaveRequest.findUnique.mockResolvedValue(null);
    await expect(
      service.approveLeave('leave-1', 'user-1', { status: 'APPROVED' } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      status: 'APPROVED',
      employee: { reportingManagerId: 'mgr-1' },
      approvalSteps: [],
    });
    await expect(
      service.approveLeave('leave-1', 'user-1', { status: 'APPROVED' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      status: 'PENDING',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-1',
      totalDays: 2,
      employee: { reportingManagerId: 'mgr-1' },
      leaveType: {},
      approvalSteps: [],
    });
    prisma.employee.findFirst.mockResolvedValue(null);
    await expect(
      service.approveLeave('leave-1', 'user-1', { status: 'APPROVED' } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.employee.findFirst.mockResolvedValue({ id: 'mgr-2' });
    await expect(
      service.approveLeave('leave-1', 'user-1', { status: 'APPROVED' } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.employee.findFirst.mockResolvedValue({
      id: 'mgr-1',
      companyId: undefined,
      user: { role: { code: 'MANAGER' } },
    });
    // Status-guarded transition wins the race (count 1), then the row is re-read.
    tx.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
    tx.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      status: 'APPROVED',
      leaveType: { name: 'Annual Leave' },
      employee: { firstName: 'Emp', lastName: 'One' },
      fromDate: new Date('2026-03-10'),
      toDate: new Date('2026-03-11'),
    });
    tx.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      used: 1,
      currentBalance: 10,
    });
    tx.leaveBalance.update.mockResolvedValue({ id: 'balance-1' });

    const approved = await service.approveLeave('leave-1', 'user-1', {
      status: 'APPROVED',
      comments: 'Approved',
    } as any);
    expect(approved.status).toBe('APPROVED');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'LEAVE_APPROVED',
          module: 'LEAVES',
          entityId: 'leave-1',
        }),
      })
    );
  });

  it('should return balances and create missing balance records', async () => {
    prisma.employee.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'emp-1', companyId: 'company-1' });
    prisma.leaveType.findMany.mockResolvedValue([{ id: 'lt-1', annualQuota: 12 }]);
    prisma.leaveBalance.findUnique
      .mockResolvedValueOnce({ id: 'balance-1', currentBalance: 8, used: 4 })
      .mockResolvedValueOnce(null);
    prisma.leaveType.findUnique.mockResolvedValue({ id: 'lt-2', annualQuota: 15 });
    prisma.employee.findUnique.mockResolvedValueOnce({ id: 'emp-1' });
    prisma.leaveBalance.create.mockResolvedValue({
      id: 'balance-2',
      currentBalance: 15,
      used: 0,
    });

    await expect(service.getLeaveBalances('missing')).rejects.toBeInstanceOf(NotFoundException);

    const balances = await service.getLeaveBalances('emp-1', 2026);
    expect(balances).toHaveLength(1);

    const createdBalance = await service.getOrCreateBalance('emp-1', 'lt-2', 2026);
    expect(createdBalance.id).toBe('balance-2');
  });

  it('should fail creating balance when leave type is missing', async () => {
    prisma.leaveBalance.findUnique.mockResolvedValue(null);
    prisma.leaveType.findUnique.mockResolvedValue(null);

    await expect(
      service.getOrCreateBalance('emp-1', 'missing-leave-type', 2026)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should fetch my leaves and pending approvals', async () => {
    prisma.leaveRequest.findMany
      .mockResolvedValueOnce([{ id: 'leave-1' }])
      .mockResolvedValueOnce([
        {
          id: 'leave-1',
          employeeId: 'emp-2',
          leaveTypeId: 'lt-1',
          fromDate: new Date('2026-11-01T00:00:00.000Z'),
        },
      ]);
    prisma.leaveBalance.findMany.mockResolvedValue([]);
    prisma.employee.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'mgr-1' });

    const myLeaves = await service.getMyLeaves('emp-1');
    expect(myLeaves).toEqual([{ id: 'leave-1' }]);

    await expect(service.getPendingApprovals('user-1')).rejects.toBeInstanceOf(NotFoundException);

    const pending = await service.getPendingApprovals('user-1');
    expect(pending).toEqual([
      {
        id: 'leave-1',
        employeeId: 'emp-2',
        leaveTypeId: 'lt-1',
        fromDate: new Date('2026-11-01T00:00:00.000Z'),
        availableDays: null,
      },
    ]);
  });

  it('should cancel leave and restore balance when needed', async () => {
    prisma.leaveRequest.findUnique.mockResolvedValue(null);
    await expect(service.cancelLeave('leave-1', 'emp-1')).rejects.toBeInstanceOf(NotFoundException);

    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      employeeId: 'emp-2',
      status: 'PENDING',
    });
    await expect(service.cancelLeave('leave-1', 'emp-1')).rejects.toBeInstanceOf(
      ForbiddenException
    );

    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      employeeId: 'emp-1',
      status: 'REJECTED',
    });
    await expect(service.cancelLeave('leave-1', 'emp-1')).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-1',
      totalDays: 2,
      status: 'APPROVED',
    });
    tx.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      used: 5,
      currentBalance: 2,
    });
    tx.leaveBalance.update.mockResolvedValue({ id: 'balance-1' });
    // Status-guarded transition wins the race (count 1), then the row is re-read.
    tx.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
    tx.leaveRequest.findUnique.mockResolvedValue({ id: 'leave-1', status: 'CANCELLED' });

    const cancelled = await service.cancelLeave('leave-1', 'emp-1');
    expect(cancelled.status).toBe('CANCELLED');
    expect(tx.leaveBalance.update).toHaveBeenCalled();
    expect(tx.leaveRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'leave-1', status: { in: ['PENDING', 'APPROVED'] } },
      })
    );
  });

  it('should not double-restore balance when leave already cancelled inside txn', async () => {
    // Two concurrent cancels: the second loses the status-guarded race.
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-1',
      totalDays: 2,
      status: 'APPROVED',
    });
    tx.leaveRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.cancelLeave('leave-1', 'emp-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
    // Balance must NOT have been restored when the guarded transition flipped nothing.
    expect(tx.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('should not double-deduct balance when leave already processed inside txn', async () => {
    // Two concurrent approvals: the second loses the status-guarded race.
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      status: 'PENDING',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-1',
      totalDays: 2,
      employee: { reportingManagerId: 'mgr-1', companyId: undefined },
      leaveType: {},
      approvalSteps: [],
    });
    prisma.employee.findFirst.mockResolvedValue({
      id: 'mgr-1',
      companyId: undefined,
      user: { role: { code: 'MANAGER' } },
    });
    tx.leaveRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.approveLeave('leave-1', 'user-1', { status: 'APPROVED' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
    // Balance must NOT have been deducted when the guarded transition flipped nothing.
    expect(tx.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('should execute private leave balance deduction helper', async () => {
    prisma.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      used: 2,
      adjusted: 0,
      accrued: 10,
      lapsed: 0,
      encashed: 0,
      carryForwarded: 0,
      currentBalance: 10,
    } as any);
    prisma.leaveBalance.update.mockResolvedValue({ id: 'balance-1' });
    prisma.leaveBalanceLedger.create.mockResolvedValue({ id: 'ledger-1' });

    await (service as any).deductLeaveBalance('emp-1', 'lt-1', 1.5);

    expect(prisma.leaveBalance.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'balance-1' },
        data: expect.objectContaining({
          used: 3.5,
          currentBalance: 8.5,
        }),
      })
    );
  });

  it('rejects cross-tenant leave approval by an HR approver in another company', async () => {
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave-1',
      status: 'PENDING',
      employeeId: 'emp-1',
      leaveTypeId: 'lt-1',
      totalDays: 2,
      employee: { reportingManagerId: 'mgr-1', companyId: 'company-A' },
      leaveType: {},
      approvalSteps: [],
    });
    // HR approver belongs to a different company than the leave request owner.
    prisma.employee.findFirst.mockResolvedValue({
      id: 'hr-1',
      companyId: 'company-B',
      user: { role: { code: 'HR_ADMIN' } },
    });

    await expect(
      service.approveLeave('leave-1', 'user-1', { status: 'APPROVED' } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('applyBalanceDelta refuses to drive a no-negative leave type below zero', async () => {
    tx.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      used: 1,
      adjusted: 0,
      accrued: 2,
      lapsed: 0,
      encashed: 0,
      carryForwarded: 0,
      currentBalance: 2,
    });
    // Leave type does not allow a negative balance.
    tx.leaveType.findUnique.mockResolvedValue({ allowNegativeBalance: false, maxNegativeDays: 0 });

    await expect(
      (service as any).applyBalanceDelta(tx, 'emp-1', 'lt-1', 2026, -3, 'UTILIZATION', 'over-draw')
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('applyBalanceDelta refuses an encashment that would go negative', async () => {
    tx.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-1',
      used: 0,
      adjusted: 0,
      accrued: 1,
      lapsed: 0,
      encashed: 0,
      carryForwarded: 0,
      currentBalance: 1,
    });
    tx.leaveType.findUnique.mockResolvedValue({ allowNegativeBalance: true, maxNegativeDays: 5 });

    // Encashment never honours allowNegativeBalance.
    await expect(
      (service as any).applyBalanceDelta(tx, 'emp-1', 'lt-1', 2026, -3, 'ENCASHMENT', 'encash')
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('payLeaveEncashment is idempotent: a second PAID call is rejected', async () => {
    prisma.employee.findFirst.mockResolvedValue({
      id: 'fin-1',
      companyId: 'company-1',
      user: { role: { code: 'FINANCE_ADMIN' } },
    });

    // Already-paid request can no longer be paid again.
    prisma.leaveEncashment.findUnique.mockResolvedValue({
      id: 'enc-1',
      status: 'PAID',
      comments: 'x',
      employee: { companyId: 'company-1' },
    });
    await expect(service.payLeaveEncashment('enc-1', 'user-1', {} as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    // APPROVED request: guarded updateMany that affects 0 rows (lost race) is rejected.
    prisma.leaveEncashment.findUnique.mockResolvedValue({
      id: 'enc-1',
      status: 'APPROVED',
      comments: 'x',
      employee: { companyId: 'company-1' },
    });
    prisma.leaveEncashment.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.payLeaveEncashment('enc-1', 'user-1', {} as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  describe('tenant scoping (SEC-013 / SEC-014 / SEC-M18)', () => {
    const hrUser = (companyId: string) =>
      ({
        id: 'user-hr',
        email: 'hr@x.com',
        role: { code: 'HR_ADMIN' },
        companyId,
        employee: { id: 'hr-emp', companyId },
      }) as any;

    it('getEmployeeLeaves rejects a cross-tenant target employee (SEC-014)', async () => {
      prisma.employee.findUnique.mockResolvedValue({
        id: 'emp-B',
        companyId: 'company-B',
        reportingManagerId: null,
      });

      await expect(
        service.getEmployeeLeaves('emp-B', undefined, hrUser('company-A'))
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.leaveRequest.findMany).not.toHaveBeenCalled();
    });

    it('getEmployeeLeaves lets a plain MANAGER read only direct reports (SEC-014)', async () => {
      const managerUser = {
        id: 'user-mgr',
        email: 'mgr@x.com',
        role: { code: 'MANAGER' },
        companyId: 'company-A',
        employee: { id: 'mgr-emp', companyId: 'company-A' },
      } as any;

      // Same tenant but NOT a direct report.
      prisma.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-A',
        reportingManagerId: 'someone-else',
      });
      prisma.employee.findFirst.mockResolvedValue({ id: 'mgr-emp' });

      await expect(
        service.getEmployeeLeaves('emp-1', undefined, managerUser)
      ).rejects.toBeInstanceOf(ForbiddenException);

      // Now a direct report → allowed.
      prisma.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-A',
        reportingManagerId: 'mgr-emp',
      });
      prisma.leaveRequest.findMany.mockResolvedValue([{ id: 'lr-1' }]);
      const result = await service.getEmployeeLeaves('emp-1', undefined, managerUser);
      expect(result).toEqual([{ id: 'lr-1' }]);
    });

    it('getLeaveBalanceReport forces the actor company even when companyId is omitted (SEC-013)', async () => {
      prisma.leaveBalance.findMany.mockResolvedValue([]);

      await service.getLeaveBalanceReport({ year: 2026 } as any, hrUser('company-A'));

      expect(prisma.leaveBalance.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            employee: expect.objectContaining({ companyId: 'company-A' }),
          }),
        })
      );
    });

    it('getLeaveBalanceReport rejects a mismatching explicit companyId (SEC-013)', async () => {
      await expect(
        service.getLeaveBalanceReport({ companyId: 'company-B' } as any, hrUser('company-A'))
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('getOrganizationCalendar reconciles companyId to the actor (SEC-M18)', async () => {
      await expect(
        service.getOrganizationCalendar({ companyId: 'company-B' } as any, hrUser('company-A'))
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('getCompanyEncashments rejects a foreign company path param', async () => {
      await expect(
        service.getCompanyEncashments('company-B', undefined, hrUser('company-A'))
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  it('should return 0.5 day for half-day leave calculation', async () => {
    const days = await (service as any).calculateLeaveDays(
      new Date('2026-03-02T00:00:00.000Z'),
      new Date('2026-03-02T00:00:00.000Z'),
      'company-1',
      'loc-1',
      true
    );
    expect(days).toBe(0.5);
  });

  it('should exclude weekends and holidays in leave day calculation', async () => {
    prisma.holiday.findMany.mockResolvedValue([{ date: new Date('2026-03-03T00:00:00.000Z') }]);

    const days = await (service as any).calculateLeaveDays(
      new Date('2026-03-02T00:00:00.000Z'),
      new Date('2026-03-06T00:00:00.000Z'),
      'company-1',
      'loc-1',
      false
    );

    expect(days).toBe(4);
  });

  it('should exclude the shift weekly off instead of assuming Saturday and Sunday', async () => {
    prisma.holiday.findMany.mockResolvedValue([]);
    prisma.employeeShift.findFirst.mockResolvedValue({
      shift: { weekendRule: { days: ['FRIDAY'] } },
    });

    const days = await (service as any).calculateLeaveDays(
      new Date('2026-03-05T00:00:00.000Z'),
      new Date('2026-03-06T00:00:00.000Z'),
      'company-1',
      'loc-1',
      false,
      'emp-1'
    );

    expect(days).toBe(1);
  });

  describe('leave attendance sync', () => {
    const approvedLeave = (overrides: Record<string, unknown> = {}) => ({
      id: 'lr-1',
      employeeId: 'emp-1',
      fromDate: new Date('2026-06-15T00:00:00.000Z'), // Monday
      toDate: new Date('2026-06-16T00:00:00.000Z'), // Tuesday
      isHalfDay: false,
      isQuarterDay: false,
      isHourly: false,
      status: 'APPROVED',
      employee: { companyId: 'company-1', locationId: 'loc-1' },
      ...overrides,
    });

    it('marks ON_LEAVE attendance for each working day of an approved full-day leave', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(approvedLeave());
      prisma.holiday.findMany.mockResolvedValue([]);
      prisma.attendance.findMany.mockResolvedValue([]);

      await service.syncLeaveAttendance('lr-1');

      expect(prisma.attendance.create).toHaveBeenCalledTimes(2);
      expect(prisma.attendance.create).toHaveBeenCalledWith({
        data: {
          employeeId: 'emp-1',
          date: new Date('2026-06-15T00:00:00.000Z'),
          status: 'ON_LEAVE',
          remarks: '[auto-leave]:lr-1',
        },
      });
    });

    it('skips weekends and holidays when marking attendance', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(
        approvedLeave({
          fromDate: new Date('2026-06-19T00:00:00.000Z'), // Friday
          toDate: new Date('2026-06-22T00:00:00.000Z'), // Monday (Sat+Sun skipped)
        })
      );
      prisma.holiday.findMany.mockResolvedValue([]);
      prisma.attendance.findMany.mockResolvedValue([]);

      await service.syncLeaveAttendance('lr-1');

      expect(prisma.attendance.create).toHaveBeenCalledTimes(2); // Fri + Mon only
    });

    it('marks HALF_DAY for a half-day leave', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(
        approvedLeave({
          toDate: new Date('2026-06-15T00:00:00.000Z'),
          isHalfDay: true,
        })
      );
      prisma.holiday.findMany.mockResolvedValue([]);
      prisma.attendance.findMany.mockResolvedValue([]);

      await service.syncLeaveAttendance('lr-1');

      expect(prisma.attendance.create).toHaveBeenCalledTimes(1);
      expect(prisma.attendance.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'HALF_DAY' }) })
      );
    });

    it('does not write attendance for hourly/quarter-day leave', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(approvedLeave({ isHourly: true }));

      await service.syncLeaveAttendance('lr-1');

      expect(prisma.attendance.create).not.toHaveBeenCalled();
      expect(prisma.attendance.update).not.toHaveBeenCalled();
    });

    it('never clobbers a genuine check-in', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(
        approvedLeave({ toDate: new Date('2026-06-15T00:00:00.000Z') })
      );
      prisma.holiday.findMany.mockResolvedValue([]);
      prisma.attendance.findMany.mockResolvedValue([
        { id: 'att-1', date: new Date('2026-06-15T00:00:00.000Z'), checkInTime: new Date() },
      ]);

      await service.syncLeaveAttendance('lr-1');

      expect(prisma.attendance.create).not.toHaveBeenCalled();
      expect(prisma.attendance.update).not.toHaveBeenCalled();
    });

    it('refreshes an existing row without a check-in', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(
        approvedLeave({ toDate: new Date('2026-06-15T00:00:00.000Z') })
      );
      prisma.holiday.findMany.mockResolvedValue([]);
      prisma.attendance.findMany.mockResolvedValue([
        { id: 'att-1', date: new Date('2026-06-15T00:00:00.000Z'), checkInTime: null },
      ]);

      await service.syncLeaveAttendance('lr-1');

      expect(prisma.attendance.create).not.toHaveBeenCalled();
      expect(prisma.attendance.update).toHaveBeenCalledWith({
        where: { id: 'att-1' },
        data: { status: 'ON_LEAVE', remarks: '[auto-leave]:lr-1' },
      });
    });

    it('is a no-op for non-approved leave', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(approvedLeave({ status: 'PENDING' }));

      await service.syncLeaveAttendance('lr-1');

      expect(prisma.attendance.create).not.toHaveBeenCalled();
    });

    it('clearLeaveAttendance deletes only auto-marked rows without a check-in', async () => {
      await service.clearLeaveAttendance('lr-1');

      expect(prisma.attendance.deleteMany).toHaveBeenCalledWith({
        where: {
          remarks: { contains: '[auto-leave]:lr-1' },
          checkInTime: null,
        },
      });
    });

    it('reconcileLeaveAttendance removes orphaned auto rows for cancelled leave', async () => {
      prisma.leaveRequest.findMany.mockResolvedValue([]); // no approved leaves in window
      prisma.attendance.findMany.mockResolvedValue([
        { id: 'orphan-1', remarks: '[auto-leave]:cancelled-leave' },
      ]);
      prisma.attendance.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.reconcileLeaveAttendance({});

      expect(prisma.attendance.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['orphan-1'] } },
      });
      expect(result).toEqual({ syncedLeaves: 0, clearedRows: 1 });
    });
  });

  describe('leave approval email recipients', () => {
    const leaveForNotification = {
      id: 'leave-1',
      employeeId: 'emp-1',
      employee: {
        id: 'emp-1',
        firstName: 'Asha',
        lastName: 'Rao',
        companyId: 'company-1',
        departmentId: 'dept-1',
        workEmail: 'asha@acme.test',
        mobileWork: '+919800000001',
      },
      leaveType: { name: 'Annual Leave' },
      fromDate: new Date('2026-03-10'),
      toDate: new Date('2026-03-11'),
      totalDays: 2,
      coveringEmployee: { workEmail: 'ravi@acme.test', mobileWork: '+919800000002' },
    };
    const approver = {
      id: 'mgr-1',
      companyId: 'company-1',
      workEmail: 'manager@acme.test',
      mobileWork: '+919800000003',
      user: { role: { code: 'MANAGER' } },
    };

    beforeEach(() => {
      // Any department-wide lookup would hit this.
      prisma.employee.findMany = jest.fn().mockResolvedValue([
        { workEmail: 'colleague@acme.test', mobileWork: '+919800000009' },
      ]);
    });

    it('emails only the employee, the covering employee and the approver, and does not mark the team notified', async () => {
      prisma.leaveRequest.findUnique
        .mockResolvedValue(leaveForNotification)
        .mockResolvedValueOnce({
          id: 'leave-1',
          status: 'PENDING',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-1',
          totalDays: 2,
          coveringEmployeeId: 'emp-2',
          employee: { reportingManagerId: 'mgr-1', companyId: 'company-1' },
          leaveType: {},
          approvalSteps: [],
        });
      prisma.employee.findFirst.mockResolvedValue(approver);
      tx.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
      tx.leaveRequest.findUnique.mockResolvedValue({
        id: 'leave-1',
        status: 'APPROVED',
        employeeId: 'emp-1',
        leaveType: { name: 'Annual Leave' },
        employee: { firstName: 'Asha', lastName: 'Rao', companyId: 'company-1' },
        fromDate: new Date('2026-03-10'),
        toDate: new Date('2026-03-11'),
      });
      tx.leaveBalance.findUnique.mockResolvedValue({ id: 'balance-1', used: 1, currentBalance: 10 });
      tx.leaveBalance.update.mockResolvedValue({ id: 'balance-1' });

      await service.approveLeave('leave-1', 'user-mgr', { status: 'APPROVED' } as any);

      expect(notificationsService.sendSystemNotification).toHaveBeenCalledTimes(1);
      expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          emailRecipients: ['asha@acme.test', 'ravi@acme.test', 'manager@acme.test'],
          smsRecipients: ['+919800000001', '+919800000002', '+919800000003'],
          companyId: 'company-1',
          recipientPolicy: 'PAYLOAD_ONLY',
        })
      );
      expect(prisma.employee.findMany).not.toHaveBeenCalled();
      const approvalWrite = tx.leaveRequest.updateMany.mock.calls[0][0].data;
      expect(approvalWrite).not.toHaveProperty('teamNotifiedAt');
      expect(approvalWrite.coveringNotifiedAt).toBeInstanceOf(Date);
    });

    it('auto-approval notifies only the employee and the covering employee', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(leaveForNotification);

      await (service as any).sendLeaveNotifications('leave-1', 'Leave Approved', 'Approved');

      expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          emailRecipients: ['asha@acme.test', 'ravi@acme.test'],
          smsRecipients: ['+919800000001', '+919800000002'],
          recipientPolicy: 'PAYLOAD_ONLY',
        })
      );
      expect(prisma.employee.findMany).not.toHaveBeenCalled();
    });

    it('delivers one private email per person, and admin rule recipients get none', async () => {
      const transporter = {
        verify: jest.fn(),
        sendMail: jest.fn().mockResolvedValue({ messageId: 'm-1' }),
      };
      const emailConfig: Record<string, unknown> = {
        'email.from.name': 'HRMS',
        'email.from.email': 'noreply@acme.test',
      };
      const emailService = new EmailService(
        {
          get: jest.fn((key: string) => emailConfig[key]),
          getOrThrow: jest.fn((key: string) => emailConfig[key]),
        } as any,
        {} as any
      );
      (emailService as any).transporter = transporter;
      (emailService as any).templates.set(
        'leave-approval',
        handlebars.compile('<p>{{employeeName}}</p>')
      );
      const notifications = new NotificationsService(
        { get: jest.fn(() => undefined) } as any,
        emailService,
        {
          company: {
            findUnique: jest.fn().mockResolvedValue({
              settings: {
                module25: {
                  configurationManagement: {
                    notificationConfiguration: {
                      notificationRules: {
                        DEFAULT: { emailRecipients: ['hr-copy@acme.test'] },
                      },
                    },
                  },
                },
              },
            }),
          },
          user: { findFirst: jest.fn() },
          mobilePushToken: { findMany: jest.fn().mockResolvedValue([]) },
        } as any
      );
      const leaves = new LeavesService(prisma, adminConfigService, notifications, webhooksService);
      prisma.leaveRequest.findUnique.mockResolvedValue(leaveForNotification);

      await (leaves as any).sendLeaveNotifications(
        'leave-1',
        'Leave Approved (Annual Leave)',
        'Approved',
        approver
      );

      const mails = transporter.sendMail.mock.calls.map(([mail]) => mail);
      expect(mails).toHaveLength(3);
      for (const mail of mails) {
        expect(typeof mail.to).toBe('string');
        expect(mail.cc).toBeUndefined();
        expect(mail.bcc).toBeUndefined();
      }
      expect(mails.map(mail => mail.to).sort()).toEqual([
        'asha@acme.test',
        'manager@acme.test',
        'ravi@acme.test',
      ]);
    });

    it('never posts a leave notice to the shared Slack or Teams webhook', async () => {
      const fetchSpy = jest
        .spyOn(global, 'fetch' as any)
        .mockResolvedValue({ ok: true, text: async () => '' } as never);
      const emailService = { sendEmail: jest.fn().mockResolvedValue({ success: true, sentCount: 3 }) };
      const env: Record<string, string> = {
        SLACK_WEBHOOK_URL: 'https://hooks.slack.test/T000',
        TEAMS_WEBHOOK_URL: 'https://teams.test/hook',
      };
      const notifications = new NotificationsService(
        { get: jest.fn((key: string) => env[key]) } as any,
        emailService as any,
        {
          company: {
            findUnique: jest.fn().mockResolvedValue({
              settings: {
                module25: {
                  configurationManagement: {
                    notificationConfiguration: {
                      notificationRules: { DEFAULT: { channels: ['EMAIL', 'SLACK', 'TEAMS'] } },
                    },
                  },
                },
              },
            }),
          },
          user: { findFirst: jest.fn() },
          mobilePushToken: { findMany: jest.fn().mockResolvedValue([]) },
        } as any
      );
      const leaves = new LeavesService(prisma, adminConfigService, notifications, webhooksService);
      prisma.leaveRequest.findUnique.mockResolvedValue(leaveForNotification);

      try {
        await (leaves as any).sendLeaveNotifications(
          'leave-1',
          'Leave Approved (Sick Leave)',
          'Approved',
          approver
        );

        expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe('leave webhook payload', () => {
    it('does not send the free-text leave reason to webhook subscribers', async () => {
      await (service as any).emitLeaveWebhook('LEAVE_APPROVED', {
        id: 'leave-1',
        employeeId: 'emp-1',
        leaveTypeId: 'lt-1',
        status: 'APPROVED',
        fromDate: new Date('2026-03-10'),
        toDate: new Date('2026-03-11'),
        totalDays: 2,
        reason: 'Chemotherapy session at the city hospital',
        approverId: 'mgr-1',
        employee: { companyId: 'company-1' },
      });

      expect(webhooksService.emitEvent).toHaveBeenCalledTimes(1);
      const [companyId, eventType, payload] = webhooksService.emitEvent.mock.calls[0];
      expect(companyId).toBe('company-1');
      expect(eventType).toBe('LEAVE_APPROVED');
      expect(payload).not.toHaveProperty('reason');
      expect(JSON.stringify(payload)).not.toContain('Chemotherapy');
      expect(payload).toEqual({
        id: 'leave-1',
        employeeId: 'emp-1',
        leaveTypeId: 'lt-1',
        status: 'APPROVED',
        fromDate: '2026-03-10T00:00:00.000Z',
        toDate: '2026-03-11T00:00:00.000Z',
        totalDays: 2,
        approverId: 'mgr-1',
      });
    });
  });
});
