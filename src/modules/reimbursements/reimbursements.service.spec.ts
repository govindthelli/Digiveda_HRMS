import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ReimbursementStatus } from '@prisma/client';
import { ReimbursementsService } from './reimbursements.service';

describe('ReimbursementsService', () => {
  let service: ReimbursementsService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      employee: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      reimbursement: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
      },
      payrollRun: {
        findUnique: jest.fn(),
      },
    };

    service = new ReimbursementsService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create reimbursement and validate employee existence', async () => {
    prisma.employee.findUnique.mockResolvedValue(null);
    await expect(
      service.create({
        employeeId: 'emp-1',
        expenseDate: '2026-03-01',
        amount: 1000,
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1' });
    prisma.reimbursement.create.mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.DRAFT,
    });
    await expect(
      service.create({
        employeeId: 'emp-1',
        type: 'TRAVEL',
        expenseDate: '2026-03-01',
        amount: 1800,
        description: 'Cab fare',
        receiptUrls: ['https://x/r1'],
      } as any)
    ).resolves.toEqual({ id: 'rb-1', status: ReimbursementStatus.DRAFT });
  });

  it('should list reimbursements for employee, pending approvals, and company pages', async () => {
    prisma.reimbursement.findMany.mockResolvedValue([{ id: 'rb-1' }]);
    await expect(service.findByEmployee('emp-1', ReimbursementStatus.DRAFT)).resolves.toEqual([
      { id: 'rb-1' },
    ]);

    prisma.employee.findMany.mockResolvedValue([{ id: 'e-1' }, { id: 'e-2' }]);
    prisma.reimbursement.findMany.mockResolvedValue([{ id: 'rb-pending' }]);
    await expect(service.findPendingApprovals('mgr-1')).resolves.toEqual([{ id: 'rb-pending' }]);

    prisma.reimbursement.findMany.mockResolvedValue([{ id: 'rb-company' }]);
    prisma.reimbursement.count.mockResolvedValue(11);
    await expect(
      service.findByCompany('company-1', ReimbursementStatus.PENDING_APPROVAL, 2, 5)
    ).resolves.toEqual({
      data: [{ id: 'rb-company' }],
      pagination: { total: 11, page: 2, limit: 5, totalPages: 3 },
    });
  });

  it('should find reimbursement by id and throw when missing', async () => {
    prisma.reimbursement.findUnique.mockResolvedValue(null);
    await expect(service.findById('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.reimbursement.findUnique.mockResolvedValue({ id: 'rb-1' });
    await expect(service.findById('rb-1')).resolves.toEqual({ id: 'rb-1' });
  });

  it('should update only draft claims', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.SUBMITTED,
    } as any);
    await expect(service.update('rb-1', { amount: 100 } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.DRAFT,
    } as any);
    prisma.reimbursement.update.mockResolvedValue({ id: 'rb-1', amount: 2000 });
    await expect(
      service.update('rb-1', { amount: 2000, description: 'Updated' } as any)
    ).resolves.toEqual({ id: 'rb-1', amount: 2000 });
  });

  it('should submit and send for approval with state guards', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.APPROVED,
    } as any);
    await expect(service.submit('rb-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.DRAFT,
    } as any);
    prisma.reimbursement.update.mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.SUBMITTED,
    });
    await expect(service.submit('rb-1')).resolves.toEqual({
      id: 'rb-1',
      status: ReimbursementStatus.SUBMITTED,
    });

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.DRAFT,
    } as any);
    await expect(service.sendForApproval('rb-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.SUBMITTED,
    } as any);
    prisma.reimbursement.update.mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.PENDING_APPROVAL,
    });
    await expect(service.sendForApproval('rb-1')).resolves.toEqual({
      id: 'rb-1',
      status: ReimbursementStatus.PENDING_APPROVAL,
    });
  });

  it('should approve or reject reimbursement with approver validation', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'rb-1',
      amount: 1500,
      status: ReimbursementStatus.DRAFT,
    } as any);
    await expect(
      service.approve('rb-1', 'user-1', { approved: true } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'rb-1',
      amount: 1500,
      status: ReimbursementStatus.PENDING_APPROVAL,
    } as any);
    prisma.employee.findFirst.mockResolvedValue(null);
    await expect(
      service.approve('rb-1', 'user-1', { approved: true } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.employee.findFirst.mockResolvedValue({ id: 'approver-emp-1' });
    prisma.reimbursement.update.mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.REJECTED,
    });
    await expect(
      service.approve('rb-1', 'user-1', {
        approved: false,
        approverComments: 'Insufficient proof',
      } as any)
    ).resolves.toEqual({ id: 'rb-1', status: ReimbursementStatus.REJECTED });

    prisma.reimbursement.update.mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.APPROVED,
    });
    await expect(service.approve('rb-1', 'user-1', { approved: true } as any)).resolves.toEqual({
      id: 'rb-1',
      status: ReimbursementStatus.APPROVED,
    });

    await expect(
      service.approve('rb-1', 'user-1', { approved: true, approvedAmount: 1600 } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should reject non-positive reimbursement amount updates', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.DRAFT,
    } as any);

    await expect(service.update('rb-1', { amount: 0 } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('should mark approved reimbursement as paid only', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.PENDING_APPROVAL,
    } as any);
    await expect(service.markAsPaid('rb-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.APPROVED,
    } as any);
    prisma.reimbursement.update.mockResolvedValue({ id: 'rb-1', status: ReimbursementStatus.PAID });
    await expect(service.markAsPaid('rb-1', 'payroll-1')).resolves.toEqual({
      id: 'rb-1',
      status: ReimbursementStatus.PAID,
    });
  });

  it('should reject a payrollRunId that belongs to a different company on payroll payout', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.APPROVED,
      payoutMode: 'PAYROLL',
      employee: { companyId: 'company-A' },
    } as any);
    prisma.payrollRun.findUnique.mockResolvedValue({ companyId: 'company-B' });

    await expect(service.markAsPaid('rb-1', { payrollId: 'run-x' })).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(prisma.reimbursement.update).not.toHaveBeenCalled();
  });

  it('should mark as paid when the payroll run belongs to the claim company', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.APPROVED,
      payoutMode: 'PAYROLL',
      employee: { companyId: 'company-A' },
    } as any);
    prisma.payrollRun.findUnique.mockResolvedValue({ companyId: 'company-A' });
    prisma.reimbursement.update.mockResolvedValue({ id: 'rb-1', status: ReimbursementStatus.PAID });

    await expect(service.markAsPaid('rb-1', { payrollId: 'run-a' })).resolves.toEqual({
      id: 'rb-1',
      status: ReimbursementStatus.PAID,
    });
    expect(prisma.payrollRun.findUnique).toHaveBeenCalledWith({
      where: { id: 'run-a' },
      select: { companyId: true },
    });
  });

  it('should cancel only own draft/submitted claims', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'rb-1',
      employeeId: 'emp-2',
      status: ReimbursementStatus.DRAFT,
    } as any);
    await expect(service.cancel('rb-1', 'emp-1')).rejects.toBeInstanceOf(ForbiddenException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'rb-1',
      employeeId: 'emp-1',
      status: ReimbursementStatus.APPROVED,
    } as any);
    await expect(service.cancel('rb-1', 'emp-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'rb-1',
      employeeId: 'emp-1',
      status: ReimbursementStatus.SUBMITTED,
    } as any);
    prisma.reimbursement.update.mockResolvedValue({
      id: 'rb-1',
      status: ReimbursementStatus.CANCELLED,
    });
    await expect(service.cancel('rb-1', 'emp-1')).resolves.toEqual({
      id: 'rb-1',
      status: ReimbursementStatus.CANCELLED,
    });
  });

  it('should compute employee reimbursement stats', async () => {
    prisma.reimbursement.findMany.mockResolvedValue([
      { status: ReimbursementStatus.DRAFT, amount: 1000, approvedAmount: null },
      { status: ReimbursementStatus.APPROVED, amount: 2000, approvedAmount: 1500 },
      { status: ReimbursementStatus.PAID, amount: 1200, approvedAmount: 1200 },
      { status: ReimbursementStatus.SUBMITTED, amount: 500, approvedAmount: null },
    ]);

    const stats = await service.getEmployeeStats('emp-1', 2026);
    expect(stats).toEqual({
      year: 2026,
      totalClaims: 4,
      pendingClaims: 2,
      totalClaimed: 4700,
      totalApproved: 2700,
      totalPaid: 1200,
      pendingPayout: 1500,
      taxableClaimed: 0,
      taxExemptClaimed: 0,
    });
  });
});
