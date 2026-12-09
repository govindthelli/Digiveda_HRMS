import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { LoanStatus } from '@prisma/client';
import { LoansService } from './loans.service';

describe('LoansService', () => {
  let service: LoansService;
  let prisma: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      loan: {
        update: jest.fn(),
      },
      $queryRaw: jest.fn(),
    };

    prisma = {
      employee: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      employeeSalary: {
        findFirst: jest.fn(),
      },
      loan: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };

    service = new LoansService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('checkEligibility without a current salary record', () => {
    beforeEach(() => {
      prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', salaries: [] });
      prisma.employeeSalary.findFirst.mockResolvedValue(null);
      prisma.loan.findMany.mockResolvedValue([]);
    });

    // Regression: this used to throw BadRequestException, which broke the loans
    // page for every employee whose compensation had not been set yet.
    it('reports ineligibility instead of throwing', async () => {
      const result = await service.checkEligibility('emp-1');

      expect(result.eligible).toBe(false);
      expect(result.reasons).toContain('no current salary record on file');
      expect(result.annualCTC).toBe(0);
      expect(result.monthlyGross).toBe(0);
      expect(result.maxOutstandingAllowed).toBe(0);
    });

    it('still blocks loan creation for that employee', async () => {
      await expect(
        service.create({
          employeeId: 'emp-1',
          companyId: 'company-1',
          loanType: 'PERSONAL',
          amount: 1000,
          tenure: 12,
        } as any)
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.loan.create).not.toHaveBeenCalled();
    });
  });

  it('should create a pending loan with EMI for zero interest', async () => {
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      salaries: [{ annualCTC: 1200000, monthlyGross: 100000 }],
    });
    prisma.loan.findMany.mockResolvedValue([]);
    prisma.loan.create.mockResolvedValue({ id: 'loan-1', emiAmount: 1000 });

    const result = await service.create({
      employeeId: 'emp-1',
      loanType: 'PERSONAL',
      amount: 12000,
      interestRate: 0,
      tenure: 12,
      reason: 'Emergency',
    } as any);

    expect(result.id).toBe('loan-1');
    expect(prisma.loan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: LoanStatus.PENDING,
          emiAmount: 1000,
          remainingAmount: 12000,
        }),
      })
    );
  });

  it('should create loan with EMI for interest bearing loan', async () => {
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      salaries: [{ annualCTC: 1200000, monthlyGross: 100000 }],
    });
    prisma.loan.findMany.mockResolvedValue([]);
    prisma.loan.create.mockResolvedValue({ id: 'loan-2' });

    await service.create({
      employeeId: 'emp-1',
      loanType: 'HOME',
      amount: 100000,
      interestRate: 12,
      tenure: 24,
      reason: 'House',
    } as any);

    const createArg = prisma.loan.create.mock.calls[0][0];
    expect(createArg.data.emiAmount).toBeGreaterThan(0);
    expect(createArg.data.interestRate).toBe(12);
  });

  it('should reject invalid create inputs', async () => {
    prisma.employee.findUnique.mockResolvedValue(null);
    await expect(
      service.create({
        employeeId: 'missing',
        amount: 1000,
        tenure: 12,
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      salaries: [{ annualCTC: 1200000, monthlyGross: 100000 }],
    });
    prisma.loan.findMany.mockResolvedValue([]);
    await expect(
      service.create({
        employeeId: 'emp-1',
        amount: 0,
        tenure: 12,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create({
        employeeId: 'emp-1',
        amount: 1000,
        tenure: 0,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create({
        employeeId: 'emp-1',
        amount: 1000,
        tenure: 10,
        interestRate: -1,
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should list loans for employee and pending approvals', async () => {
    prisma.loan.findMany.mockResolvedValue([{ id: 'loan-1' }]);
    const employeeLoans = await service.findByEmployee('emp-1', LoanStatus.PENDING);
    expect(employeeLoans).toEqual([{ id: 'loan-1' }]);
    expect(prisma.loan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employeeId: 'emp-1', status: LoanStatus.PENDING }),
      })
    );

    prisma.employee.findMany.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]);
    prisma.loan.findMany.mockResolvedValue([{ id: 'loan-p1' }]);
    const approvals = await service.findPendingApprovals('manager-1');
    expect(approvals).toEqual([{ id: 'loan-p1' }]);
    expect(prisma.loan.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: { in: ['r1', 'r2'] },
          status: LoanStatus.PENDING,
        }),
      })
    );
  });

  it('should find loan by id and throw when missing', async () => {
    prisma.loan.findUnique.mockResolvedValue(null);
    await expect(service.findById('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.loan.findUnique.mockResolvedValue({ id: 'loan-1' });
    await expect(service.findById('loan-1')).resolves.toEqual({ id: 'loan-1' });
  });

  it('should list company loans with pagination', async () => {
    prisma.loan.findMany.mockResolvedValue([{ id: 'loan-1' }]);
    prisma.loan.count.mockResolvedValue(21);

    const result = await service.findByCompany('company-1', LoanStatus.APPROVED, 2, 10);
    expect(result).toEqual({
      data: [{ id: 'loan-1' }],
      pagination: { total: 21, page: 2, limit: 10, totalPages: 3 },
    });
  });

  it('should update only pending loan and recalculate emi', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'loan-1',
      amount: 12000,
      tenure: 12,
      interestRate: 0,
      status: LoanStatus.DISBURSED,
    } as any);

    await expect(service.update('loan-1', { amount: 15000 } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'loan-1',
      amount: 12000,
      tenure: 12,
      interestRate: 0,
      status: LoanStatus.PENDING,
    } as any);
    prisma.loan.update.mockResolvedValue({ id: 'loan-1', emiAmount: 1250 });

    const updated = await service.update('loan-1', { amount: 15000, tenure: 12 } as any);
    expect(updated.id).toBe('loan-1');
    expect(prisma.loan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amount: 15000, remainingAmount: 15000 }),
      })
    );

    await expect(service.update('loan-1', { tenure: 0 } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('should approve or reject pending loan with manager checks', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'loan-1',
      amount: 12000,
      tenure: 12,
      interestRate: 12,
      status: LoanStatus.APPROVED,
    } as any);

    await expect(
      service.approve('loan-1', 'user-1', { approved: true } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'loan-1',
      amount: 12000,
      tenure: 12,
      interestRate: 12,
      status: LoanStatus.PENDING,
    } as any);
    prisma.employee.findFirst.mockResolvedValue(null);
    await expect(
      service.approve('loan-1', 'user-1', { approved: true } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.employee.findFirst.mockResolvedValue({ id: 'approver-emp-1' });
    prisma.loan.update.mockResolvedValue({ id: 'loan-1', status: LoanStatus.REJECTED });
    const rejected = await service.approve('loan-1', 'user-1', {
      approved: false,
      approverComments: 'Insufficient docs',
    } as any);
    expect(rejected.status).toBe(LoanStatus.REJECTED);

    prisma.loan.update.mockResolvedValue({ id: 'loan-1', status: LoanStatus.APPROVED });
    const approved = await service.approve('loan-1', 'user-1', {
      approved: true,
      interestRate: 8,
      tenure: 18,
      disbursementDate: '2026-03-01',
      repaymentStartDate: '2026-04-01',
      approverComments: 'Approved',
    } as any);
    expect(approved.status).toBe(LoanStatus.APPROVED);

    await expect(
      service.approve('loan-1', 'user-1', { approved: true, tenure: 0 } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should enforce disbursement and repayment state transitions', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'loan-1',
      status: LoanStatus.PENDING,
    } as any);
    await expect(service.disburse('loan-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'loan-1',
      status: LoanStatus.APPROVED,
    } as any);
    prisma.loan.update.mockResolvedValue({ id: 'loan-1', status: LoanStatus.DISBURSED });
    await expect(service.disburse('loan-1')).resolves.toEqual({
      id: 'loan-1',
      status: LoanStatus.DISBURSED,
    });

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'loan-1',
      status: LoanStatus.APPROVED,
    } as any);
    await expect(service.startRepayment('loan-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'loan-1',
      status: LoanStatus.DISBURSED,
    } as any);
    prisma.loan.update.mockResolvedValue({ id: 'loan-1', status: LoanStatus.REPAYING });
    await expect(service.startRepayment('loan-1')).resolves.toEqual({
      id: 'loan-1',
      status: LoanStatus.REPAYING,
    });
  });

  it('should record repayment with status and balance updates against the locked row', async () => {
    // Status is read from the row locked FOR UPDATE inside the transaction, not from findById.
    tx.$queryRaw.mockResolvedValueOnce([
      { status: LoanStatus.PENDING, totalRepaid: 0, remainingAmount: 5000 },
    ]);
    await expect(service.recordRepayment('loan-1', { amount: 1000 } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    tx.$queryRaw.mockResolvedValueOnce([
      { status: LoanStatus.DISBURSED, totalRepaid: 1000, remainingAmount: 1000 },
    ]);

    const result = await service.recordRepayment('loan-1', { amount: 1000 } as any);
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.loan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'loan-1' },
        data: expect.objectContaining({
          totalRepaid: 2000,
          remainingAmount: 0,
          status: LoanStatus.CLOSED,
        }),
      })
    );
    expect(result).toEqual({
      loanId: 'loan-1',
      repaymentAmount: 1000,
      totalRepaid: 2000,
      remainingAmount: 0,
      status: LoanStatus.CLOSED,
    });
  });

  it('should reject a missing loan inside the locked transaction', async () => {
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.recordRepayment('loan-1', { amount: 100 } as any)).rejects.toBeInstanceOf(
      NotFoundException
    );
    expect(tx.loan.update).not.toHaveBeenCalled();
  });

  it('should reject repayment and prepayment amounts above the remaining balance', async () => {
    // The overflow check runs against the locked balance, not a stale pre-read.
    tx.$queryRaw.mockResolvedValue([
      { status: LoanStatus.REPAYING, totalRepaid: 1000, remainingAmount: 500 },
    ]);

    await expect(service.recordRepayment('loan-1', { amount: 600 } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );

    await expect(service.prepay('loan-1', 600)).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.loan.update).not.toHaveBeenCalled();
  });

  it('should allow cancel only for owner pending requests', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'loan-1',
      employeeId: 'emp-2',
      status: LoanStatus.PENDING,
    } as any);
    await expect(service.cancel('loan-1', 'emp-1')).rejects.toBeInstanceOf(ForbiddenException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'loan-1',
      employeeId: 'emp-1',
      status: LoanStatus.APPROVED,
    } as any);
    await expect(service.cancel('loan-1', 'emp-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'loan-1',
      employeeId: 'emp-1',
      status: LoanStatus.PENDING,
    } as any);
    prisma.loan.update.mockResolvedValue({ id: 'loan-1', status: LoanStatus.CANCELLED });
    await expect(service.cancel('loan-1', 'emp-1')).resolves.toEqual({
      id: 'loan-1',
      status: LoanStatus.CANCELLED,
    });
  });

  it('should compute employee loan stats', async () => {
    prisma.loan.findMany.mockResolvedValue([
      { status: LoanStatus.DISBURSED, remainingAmount: 4000, emiAmount: 500 },
      { status: LoanStatus.REPAYING, remainingAmount: 2000, emiAmount: 300 },
      { status: LoanStatus.CLOSED, remainingAmount: 0, emiAmount: 0 },
    ]);

    const stats = await service.getEmployeeStats('emp-1');
    expect(stats).toEqual({
      totalLoans: 3,
      activeLoans: 2,
      totalRemaining: 6000,
      monthlyEMI: 800,
      closedLoans: 1,
    });
  });
});
