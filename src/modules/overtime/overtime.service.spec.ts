import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { OvertimeService } from './overtime.service';

describe('OvertimeService', () => {
  let service: OvertimeService;
  let prisma: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      overtimeRequest: { update: jest.fn() },
      attendance: { updateMany: jest.fn() },
      compOff: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'comp-off-1' }),
      },
    };

    prisma = {
      overtimeRequest: {
        findFirst: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        aggregate: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      company: {
        findUnique: jest.fn(),
      },
      attendancePolicy: {
        findUnique: jest.fn(),
      },
      attendanceAlert: {
        create: jest.fn(),
      },
      attendance: {
        updateMany: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };

    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
    });
    prisma.company.findUnique.mockResolvedValue({ currency: 'USD' });
    prisma.attendancePolicy.findUnique.mockResolvedValue(null);
    prisma.attendanceAlert.create.mockResolvedValue({ id: 'alert-1' });
    prisma.overtimeRequest.aggregate.mockResolvedValue({ _sum: { plannedHours: 0 } });
    prisma.auditLog.create.mockResolvedValue({ id: 'audit-1' });

    service = new OvertimeService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create overtime request and block duplicates', async () => {
    prisma.overtimeRequest.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(
      service.create({
        employeeId: 'emp-1',
        date: '2026-03-01',
        plannedHours: 2,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.overtimeRequest.findFirst.mockResolvedValue(null);
    prisma.overtimeRequest.create.mockResolvedValue({ id: 'ot-1' });
    await expect(
      service.create({
        employeeId: 'emp-1',
        date: '2026-03-01',
        plannedHours: 2,
        reason: 'Release support',
        compOffRequested: true,
      } as any)
    ).resolves.toEqual({ id: 'ot-1' });

    await expect(
      service.create({
        employeeId: 'emp-1',
        date: '2026-03-02',
        plannedHours: 0,
        reason: 'Invalid',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should list overtime requests and pending approvals', async () => {
    prisma.overtimeRequest.findMany.mockResolvedValue([{ id: 'ot-1' }]);
    await expect(service.findAll('emp-1', 'PENDING', 3, 2026)).resolves.toEqual([{ id: 'ot-1' }]);

    const managerUser = {
      role: { code: 'MANAGER' },
      employee: { id: 'mgr-1' },
      companyId: 'company-1',
    } as any;
    prisma.overtimeRequest.findMany.mockResolvedValue([{ id: 'ot-2' }]);
    await expect(service.findPendingForApproval(managerUser)).resolves.toEqual([{ id: 'ot-2' }]);
    expect(prisma.overtimeRequest.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          status: 'PENDING',
          employee: {
            companyId: 'company-1',
            OR: [
              { reportingManagerId: 'mgr-1' },
              { secondaryManagerId: 'mgr-1' },
              { hrPartnerId: 'mgr-1' },
              { skipLevelManagerId: 'mgr-1' },
            ],
          },
        },
      })
    );
  });

  it('should find overtime request by id and throw when missing', async () => {
    prisma.overtimeRequest.findUnique.mockResolvedValue(null);
    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.overtimeRequest.findUnique.mockResolvedValue({ id: 'ot-1' });
    await expect(service.findOne('ot-1')).resolves.toEqual({ id: 'ot-1' });
  });

  it('should update only pending requests', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'ot-1',
      status: 'APPROVED',
    } as any);
    await expect(service.update('ot-1', { reason: 'x' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'ot-1',
      status: 'PENDING',
    } as any);
    prisma.overtimeRequest.update.mockResolvedValue({ id: 'ot-1', reason: 'Updated' });
    await expect(
      service.update('ot-1', { actualHours: 2.5, reason: 'Updated' } as any)
    ).resolves.toEqual({ id: 'ot-1', reason: 'Updated' });

    await expect(service.update('ot-1', { actualHours: -1 } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('should approve pending requests and update attendance overtime', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      date: new Date('2026-03-01'),
      status: 'APPROVED',
      compOffRequested: true,
    } as any);
    await expect(
      service.approve('ot-1', { approverId: 'mgr-1', comments: 'ok' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      date: new Date('2026-03-01'),
      status: 'PENDING',
      actualHours: 3,
      plannedHours: 2,
      compOffRequested: true,
    } as any);
    tx.overtimeRequest.update.mockResolvedValue({ id: 'ot-1', status: 'APPROVED' });

    await expect(
      service.approve('ot-1', { approverId: 'mgr-1', comments: 'Approved' } as any)
    ).resolves.toEqual({ id: 'ot-1', status: 'APPROVED' });
    expect(tx.attendance.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { employeeId: 'emp-1', date: new Date('2026-03-01') },
        data: { overtimeMinutes: 180 },
      })
    );
  });

  it('should reject, cancel, and enforce cancellation rules', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      status: 'APPROVED',
    } as any);
    await expect(
      service.reject('ot-1', { approverId: 'mgr-1', comments: 'no' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      status: 'PENDING',
    } as any);
    prisma.overtimeRequest.update.mockResolvedValue({ id: 'ot-1', status: 'REJECTED' });
    await expect(
      service.reject('ot-1', { approverId: 'mgr-1', comments: 'no' } as any)
    ).resolves.toEqual({ id: 'ot-1', status: 'REJECTED' });

    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-2',
      status: 'PENDING',
    } as any);
    await expect(service.cancel('ot-1', 'emp-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      status: 'APPROVED',
    } as any);
    await expect(service.cancel('ot-1', 'emp-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      status: 'PENDING',
    } as any);
    prisma.overtimeRequest.update.mockResolvedValue({ id: 'ot-1', status: 'CANCELLED' });
    await expect(service.cancel('ot-1', 'emp-1')).resolves.toEqual({
      id: 'ot-1',
      status: 'CANCELLED',
    });
  });

  it('should calculate monthly employee summary', async () => {
    prisma.overtimeRequest.findMany.mockResolvedValue([
      { plannedHours: 2, actualHours: 3, compOffGranted: true },
      { plannedHours: 1.5, actualHours: null, compOffGranted: false },
    ]);

    const summary = await service.getMonthlySummary('emp-1', 2026, 3);
    expect(summary).toEqual({
      employeeId: 'emp-1',
      year: 2026,
      month: 3,
      totalRequests: 2,
      totalPlannedHours: 3.5,
      totalActualHours: 3,
      compOffDaysEarned: 1,
    });
  });

  it('should calculate company overtime report grouped by employee', async () => {
    prisma.overtimeRequest.findMany.mockResolvedValue([
      {
        employeeId: 'emp-1',
        plannedHours: 2,
        actualHours: 3,
        employee: { id: 'emp-1', employeeCode: 'E001' },
      },
      {
        employeeId: 'emp-1',
        plannedHours: 1,
        actualHours: null,
        employee: { id: 'emp-1', employeeCode: 'E001' },
      },
      {
        employeeId: 'emp-2',
        plannedHours: 2.5,
        actualHours: 2.5,
        employee: { id: 'emp-2', employeeCode: 'E002' },
      },
    ]);

    const report = await service.getCompanyOvertimeReport('company-1', 2026, 3);
    expect(report.year).toBe(2026);
    expect(report.month).toBe(3);
    expect(report.totalRequests).toBe(3);
    expect(report.totalOvertimeHours).toBe(6.5);
    expect(report.employeeSummary).toHaveLength(2);
    expect(report.employeeSummary).toContainEqual(
      expect.objectContaining({ totalHours: 4, totalRequests: 2 })
    );
  });

  it('blocks cross-tenant findOne (IDOR) but allows owner read', async () => {
    const employeeUser = {
      role: { code: 'EMPLOYEE' },
      employee: { id: 'emp-1', companyId: 'company-1' },
    } as any;

    // Request belongs to another company -> NotFound (no existence leak)
    prisma.overtimeRequest.findUnique.mockResolvedValue({
      id: 'ot-x',
      employeeId: 'emp-9',
      employee: { id: 'emp-9', companyId: 'company-2' },
    });
    await expect(service.findOne('ot-x', employeeUser)).rejects.toBeInstanceOf(NotFoundException);

    // Same-company but not the owner -> NotFound for a plain employee
    prisma.overtimeRequest.findUnique.mockResolvedValue({
      id: 'ot-y',
      employeeId: 'emp-2',
      employee: { id: 'emp-2', companyId: 'company-1' },
    });
    await expect(service.findOne('ot-y', employeeUser)).rejects.toBeInstanceOf(NotFoundException);

    // Owner read -> allowed
    prisma.overtimeRequest.findUnique.mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      employee: { id: 'emp-1', companyId: 'company-1' },
    });
    await expect(service.findOne('ot-1', employeeUser)).resolves.toMatchObject({ id: 'ot-1' });
  });

  it('derives approver from the authenticated actor and rejects unmanaged approvals', async () => {
    const managerUser = {
      role: { code: 'MANAGER' },
      employee: { id: 'mgr-1', companyId: 'company-1' },
    } as any;

    // Manager does NOT manage emp-2 -> Forbidden, ignoring body approverId
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-2',
      status: 'PENDING',
      requiresHrApproval: false,
      compOffRequested: false,
      actualHours: 2,
      plannedHours: 2,
    } as any);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-2',
      companyId: 'company-1',
      reportingManagerId: 'someone-else',
      secondaryManagerId: null,
      hrPartnerId: null,
      skipLevelManagerId: null,
    });
    await expect(
      service.approve('ot-1', { approverId: 'forged-id', comments: 'ok' } as any, managerUser)
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Manager manages emp-2 -> approves, attribution uses mgr-1 not the forged id
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-2',
      companyId: 'company-1',
      reportingManagerId: 'mgr-1',
      secondaryManagerId: null,
      hrPartnerId: null,
      skipLevelManagerId: null,
    });
    tx.overtimeRequest.update.mockResolvedValue({ id: 'ot-1', status: 'APPROVED' });
    await service.approve('ot-1', { approverId: 'forged-id', comments: 'ok' } as any, managerUser);
    expect(tx.overtimeRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ approverId: 'mgr-1' }) })
    );
  });

  it('cancels using the authenticated employee, ignoring a spoofed body employeeId', async () => {
    const employeeUser = {
      role: { code: 'EMPLOYEE' },
      employee: { id: 'emp-1', companyId: 'company-1' },
    } as any;

    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      status: 'PENDING',
    } as any);
    prisma.overtimeRequest.update.mockResolvedValue({ id: 'ot-1', status: 'CANCELLED' });

    // Attacker submits the victim's id but actor is emp-1, so it cancels emp-1's own request
    await expect(service.cancel('ot-1', 'victim-id', employeeUser)).resolves.toMatchObject({
      status: 'CANCELLED',
    });

    // If the request belongs to someone else, the actor-derived ownership check fails
    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'ot-2',
      employeeId: 'emp-9',
      status: 'PENDING',
    } as any);
    await expect(service.cancel('ot-2', 'emp-9', employeeUser)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('rejects cross-company report access via spoofed companyId', async () => {
    const hrUser = {
      role: { code: 'HR_ADMIN' },
      employee: { id: 'hr-1', companyId: 'company-1' },
    } as any;
    await expect(
      service.getCompanyOvertimeReport('company-2', 2026, 3, hrUser)
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('should process payout for approved overtime and report pending payouts', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'ot-1',
      employeeId: 'emp-1',
      status: 'APPROVED',
      payoutProcessed: false,
      compOffGranted: false,
      actualHours: 2,
      plannedHours: 2,
      rateMultiplier: 1.5,
      approverComments: null,
    } as any);

    prisma.overtimeRequest.update.mockResolvedValue({
      id: 'ot-1',
      payoutProcessed: true,
      payoutReference: 'PAY-REF-1',
      employee: { id: 'emp-1', employeeCode: 'E001', firstName: 'A', lastName: 'B' },
    });

    const payout = await service.processPayout('ot-1', {
      processedById: 'finance-1',
      payoutReference: 'PAY-REF-1',
    } as any);
    expect(payout.request.payoutProcessed).toBe(true);
    expect(payout.payoutSummary.payoutAmount).toBe(3);
    expect(payout.payoutSummary.currency).toBe('USD');

    prisma.overtimeRequest.findMany.mockResolvedValue([
      {
        actualHours: 2,
        plannedHours: 2,
        rateMultiplier: 1.5,
      },
      {
        actualHours: null,
        plannedHours: 1,
        rateMultiplier: 2,
      },
    ] as any);

    const pending = await service.getPendingPayouts('company-1', 2026, 3);
    expect(pending.totalRequests).toBe(2);
    expect(pending.totalEstimatedPayout).toBe(5);
  });
});
