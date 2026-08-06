import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AdvancesService } from './advances.service';

describe('AdvancesService', () => {
  let service: AdvancesService;

  beforeEach(() => {
    const dependencyMock = new Proxy(
      {},
      {
        get: () => jest.fn(),
      }
    );
    const args = Array.from({ length: (AdvancesService as any).length }, () => dependencyMock);
    service = new AdvancesService(...(args as any));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should expose at least one public method', () => {
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(service)).filter(
      name => name !== 'constructor'
    );
    expect(methods.length).toBeGreaterThan(0);
  });

  it('should use company currency when advance currency is omitted', async () => {
    const prisma = {
      employee: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'emp-1',
            companyId: 'company-1',
            reportingManagerId: 'mgr-1',
          })
          .mockResolvedValueOnce({
            id: 'mgr-1',
            user: { role: { code: 'MANAGER' } },
          }),
      },
      company: {
        findUnique: jest.fn().mockResolvedValue({ currency: 'USD' }),
      },
      travelRequest: {
        findUnique: jest.fn(),
      },
      expenseAdvance: {
        create: jest.fn().mockResolvedValue({ id: 'adv-1' }),
      },
    };
    const advancesService = new AdvancesService(prisma as any);

    await advancesService.create(
      {
        type: 'TRAVEL',
        purpose: 'Travel advance for onsite client visit',
        requestedAmount: 1200,
      } as any,
      'emp-1'
    );

    expect(prisma.expenseAdvance.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: 'emp-1',
          currency: 'USD',
        }),
      })
    );
  });

  it('should reject advance creation when company currency is not configured', async () => {
    const prisma = {
      employee: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'emp-1',
            companyId: 'company-1',
            reportingManagerId: 'mgr-1',
          })
          .mockResolvedValueOnce({
            id: 'mgr-1',
            user: { role: { code: 'MANAGER' } },
          }),
      },
      company: {
        findUnique: jest.fn().mockResolvedValue({ currency: null }),
      },
      travelRequest: {
        findUnique: jest.fn(),
      },
      expenseAdvance: {
        create: jest.fn(),
      },
    };
    const advancesService = new AdvancesService(prisma as any);

    await expect(
      advancesService.create(
        {
          type: 'TRAVEL',
          purpose: 'Travel advance for onsite client visit',
          requestedAmount: 1200,
        } as any,
        'emp-1'
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should reject advances when reporting manager lacks approval authority', async () => {
    const prisma = {
      employee: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'emp-1',
            companyId: 'company-1',
            reportingManagerId: 'mgr-1',
          })
          .mockResolvedValueOnce({
            id: 'mgr-1',
            user: { role: { code: 'EMPLOYEE' } },
          }),
      },
      company: {
        findUnique: jest.fn().mockResolvedValue({ currency: 'USD' }),
      },
      travelRequest: {
        findUnique: jest.fn(),
      },
      expenseAdvance: {
        create: jest.fn(),
      },
    };
    const advancesService = new AdvancesService(prisma as any);

    await expect(
      advancesService.create(
        {
          type: 'TRAVEL',
          purpose: 'Travel advance for onsite client visit',
          requestedAmount: 1200,
        } as any,
        'emp-1'
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should recover an advance balance without masking the remaining amount', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          status: 'DISBURSED',
          disbursedAmount: 1000,
          settledAmount: 200,
          recoveredAmount: 300,
          settlementNotes: 'Initial settlement',
          settledAt: null,
        },
      ]),
      expenseAdvance: {
        update: jest.fn().mockResolvedValue({ id: 'adv-1', balanceAmount: 0, status: 'RECOVERED' }),
      },
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: any) => cb(tx)),
    };
    const advancesService = new AdvancesService(prisma as any);

    jest.spyOn(advancesService, 'findOne').mockResolvedValue({
      id: 'adv-1',
      status: 'DISBURSED',
      disbursedAmount: 1000,
      settledAmount: 200,
      recoveredAmount: 300,
      settlementNotes: 'Initial settlement',
      settledAt: null,
      recoveredAt: null,
    } as any);

    const result = await advancesService.recoverBalance(
      'adv-1',
      {
        recoveredAmount: 500,
        recoveryNotes: 'Payroll deduction',
        balanceRecoveryReference: 'REC-100',
      } as any,
      'FINANCE_ADMIN'
    );

    expect(tx.expenseAdvance.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'adv-1' },
        data: expect.objectContaining({
          recoveredAmount: 800,
          balanceAmount: 0,
          status: 'RECOVERED',
          balanceRecoveryReference: 'REC-100',
          settlementNotes: 'Initial settlement | Payroll deduction',
        }),
      })
    );
    expect(result).toEqual({ id: 'adv-1', balanceAmount: 0, status: 'RECOVERED' });
  });

  it('should reject recovery amounts that exceed the outstanding balance', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          status: 'DISBURSED',
          disbursedAmount: 1000,
          settledAmount: 200,
          recoveredAmount: 300,
          settlementNotes: null,
          settledAt: null,
        },
      ]),
      expenseAdvance: {
        update: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: any) => cb(tx)),
    };
    const advancesService = new AdvancesService(prisma as any);

    jest.spyOn(advancesService, 'findOne').mockResolvedValue({
      id: 'adv-1',
      status: 'DISBURSED',
      disbursedAmount: 1000,
      settledAmount: 200,
      recoveredAmount: 300,
      settlementNotes: null,
      settledAt: null,
      recoveredAt: null,
    } as any);

    await expect(
      advancesService.recoverBalance(
        'adv-1',
        {
          recoveredAmount: 501,
          recoveryNotes: 'Too much',
          balanceRecoveryReference: 'REC-101',
        } as any,
        'FINANCE_ADMIN'
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.expenseAdvance.update).not.toHaveBeenCalled();
  });

  it('lets the owning employee settle their own disbursed advance', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          status: 'DISBURSED',
          disbursedAmount: 1000,
          settledAmount: 0,
          recoveredAmount: 0,
          settledAt: null,
          recoveredAt: null,
        },
      ]),
      expenseAdvance: {
        update: jest.fn().mockResolvedValue({ id: 'adv-1', balanceAmount: 0, status: 'SETTLED' }),
      },
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: any) => cb(tx)),
    };
    const advancesService = new AdvancesService(prisma as any);

    jest.spyOn(advancesService, 'findOne').mockResolvedValue({
      id: 'adv-1',
      employeeId: 'emp-1',
      approverId: 'mgr-1',
      status: 'DISBURSED',
      disbursedAmount: 1000,
      settledAmount: 0,
      recoveredAmount: 0,
      settledAt: null,
      recoveredAt: null,
    } as any);

    // Plain EMPLOYEE actor who owns the advance (no admin role).
    const result = await advancesService.settle('adv-1', { settledAmount: 1000 } as any, {
      employeeId: 'emp-1',
      roleCode: 'EMPLOYEE',
    });

    expect(tx.expenseAdvance.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'adv-1' },
        data: expect.objectContaining({ settledAmount: 1000, balanceAmount: 0, status: 'SETTLED' }),
      })
    );
    expect(result).toEqual({ id: 'adv-1', balanceAmount: 0, status: 'SETTLED' });
  });

  it('forbids a non-owner non-admin from settling another employee advance', async () => {
    const prisma = {
      expenseAdvance: {
        update: jest.fn(),
      },
    };
    const advancesService = new AdvancesService(prisma as any);

    jest.spyOn(advancesService, 'findOne').mockResolvedValue({
      id: 'adv-1',
      employeeId: 'emp-OTHER',
      approverId: 'mgr-1',
      status: 'DISBURSED',
      disbursedAmount: 1000,
      settledAmount: 0,
      recoveredAmount: 0,
    } as any);

    await expect(
      advancesService.settle('adv-1', { settledAmount: 100 } as any, {
        employeeId: 'mgr-1',
        roleCode: 'MANAGER',
      })
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.expenseAdvance.update).not.toHaveBeenCalled();
  });

  it('404s when a finance admin from another tenant recovers an advance', async () => {
    const prisma = {
      expenseAdvance: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'adv-1',
          status: 'DISBURSED',
          employeeId: 'emp-1',
          approverId: 'mgr-1',
          employee: { companyId: 'company-OTHER' },
        }),
      },
      $transaction: jest.fn(),
    };
    const advancesService = new AdvancesService(prisma as any);

    // FINANCE_ADMIN bound to company-1 must not reach a company-OTHER advance.
    await expect(
      advancesService.recoverBalance(
        'adv-1',
        { recoveredAmount: 100 } as any,
        'FINANCE_ADMIN',
        'fin-1',
        'company-1'
      )
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
