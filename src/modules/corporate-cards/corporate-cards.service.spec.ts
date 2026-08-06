import { NotFoundException } from '@nestjs/common';
import { CorporateCardsService } from './corporate-cards.service';

describe('CorporateCardsService', () => {
  let service: CorporateCardsService;
  let prisma: any;
  let tx: any;
  const adminActor = { employeeId: 'admin-1', roleCode: 'HR_ADMIN', companyId: 'company-1' };

  beforeEach(() => {
    tx = {
      corporateCardStatement: { update: jest.fn() },
      corporateCardTransaction: { updateMany: jest.fn() },
    };

    prisma = {
      corporateCard: {
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        groupBy: jest.fn(),
      },
      corporateCardTransaction: {
        createMany: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        aggregate: jest.fn(),
      },
      corporateCardStatement: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
      company: {
        findUnique: jest.fn(),
      },
      $transaction: jest.fn(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(tx))),
    };

    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.company.findUnique.mockResolvedValue({ currency: 'USD' });

    service = new CorporateCardsService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create and update a corporate card', async () => {
    prisma.corporateCard.create.mockResolvedValue({ id: 'card-1' });
    const created = await service.createCard(
      {
        cardholderId: 'emp-1',
        cardNumberMasked: '****1234',
        issuer: 'VISA',
        cardType: 'CREDIT',
        creditLimit: 100000,
        billingCycleDay: 5,
      } as any,
      'admin-1',
      adminActor
    );
    expect(created).toEqual({ id: 'card-1' });
    expect(prisma.corporateCard.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          availableLimit: 100000,
          status: 'ACTIVE',
          isVirtual: false,
          createdById: 'admin-1',
        }),
      })
    );

    prisma.corporateCard.findUnique.mockResolvedValue({ id: 'card-1' });
    prisma.corporateCard.update.mockResolvedValue({ id: 'card-1', notes: 'updated' });
    await expect(
      service.updateCard('card-1', { notes: 'updated' } as any, adminActor)
    ).resolves.toEqual({
      id: 'card-1',
      notes: 'updated',
    });
  });

  it('should throw not found for card operations when card does not exist', async () => {
    prisma.corporateCard.findUnique.mockResolvedValue(null);
    await expect(service.updateCard('missing', {} as any, adminActor)).rejects.toBeInstanceOf(
      NotFoundException
    );
    await expect(
      service.importTransactions('missing', { transactions: [] } as any, adminActor)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should list cards with filters and return one card', async () => {
    prisma.corporateCard.findMany.mockResolvedValue([{ id: 'card-1' }]);
    prisma.corporateCard.count.mockResolvedValue(1);
    const listed = await service.findAllCards({
      cardholderId: 'emp-1',
      status: 'ACTIVE',
      search: 'visa',
      skip: 0,
      take: 10,
    });
    expect(listed).toEqual({ data: [{ id: 'card-1' }], total: 1 });

    prisma.corporateCard.findUnique.mockResolvedValue(null);
    await expect(service.findOneCard('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.corporateCard.findUnique.mockResolvedValue({ id: 'card-1' });
    await expect(service.findOneCard('card-1')).resolves.toEqual({ id: 'card-1' });
  });

  it('should import transactions and list filtered transactions', async () => {
    prisma.corporateCard.findUnique.mockResolvedValue({
      id: 'card-1',
      cardholder: { companyId: 'company-1' },
      creditLimit: 5000,
      availableLimit: 4000,
    });
    prisma.corporateCardTransaction.findMany.mockResolvedValue([{ id: 'tx-1' }]);
    // Atomic relative decrement; the post-update value is read back from the same row.
    prisma.corporateCard.update.mockResolvedValue({ availableLimit: 1500, creditLimit: 5000 });

    const imported = await service.importTransactions(
      'card-1',
      {
        transactions: [
          {
            transactionDate: '2026-03-01',
            amount: 2500,
            merchantName: 'Airline',
            expenseCategory: 'TRAVEL',
          },
        ],
      } as any,
      adminActor
    );

    expect(imported.transactions).toEqual([{ id: 'tx-1' }]);
    expect(imported.imported).toBe(1);
    expect(imported.skipped).toBe(0);
    // availableLimit decremented by the imported spend: 4000 - 2500 = 1500
    expect(imported.availableLimit).toBe(1500);
    expect(prisma.corporateCard.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'card-1' },
        data: { availableLimit: { decrement: 2500 } },
      })
    );
    expect(prisma.corporateCardTransaction.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: [
          expect.objectContaining({
            cardId: 'card-1',
            amount: 2500,
            currency: 'USD',
            status: 'IMPORTED',
            importBatchId: expect.stringMatching(/^CARD-IMPORT-/),
          }),
        ],
      })
    );

    prisma.corporateCardTransaction.findMany.mockResolvedValue([{ id: 'tx-2' }]);
    prisma.corporateCardTransaction.count.mockResolvedValue(5);
    const found = await service.findTransactions({
      cardId: 'card-1',
      status: 'IMPORTED',
      expenseCategory: 'TRAVEL',
      skip: 0,
      take: 20,
    });
    expect(found).toEqual({ data: [{ id: 'tx-2' }], total: 5 });
  });

  it('dedupes imported transactions by externalReference and decrements only new spend', async () => {
    prisma.corporateCard.findUnique.mockResolvedValue({
      id: 'card-1',
      cardholder: { companyId: 'company-1' },
      creditLimit: 5000,
      availableLimit: 4000,
    });
    // First findMany call: existing references lookup -> REF-1 already present.
    prisma.corporateCardTransaction.findMany
      .mockResolvedValueOnce([{ externalReference: 'REF-1' }])
      // Second findMany call: the inserted batch -> only REF-2 was imported.
      .mockResolvedValueOnce([{ id: 'tx-new', externalReference: 'REF-2' }]);
    // Atomic decrement reads back 4000 - 700 = 3300.
    prisma.corporateCard.update.mockResolvedValue({ availableLimit: 3300, creditLimit: 5000 });

    const result = await service.importTransactions(
      'card-1',
      {
        transactions: [
          {
            transactionDate: '2026-03-01',
            amount: 1000,
            merchantName: 'A',
            externalReference: 'REF-1',
          }, // dup -> skipped
          {
            transactionDate: '2026-03-02',
            amount: 700,
            merchantName: 'B',
            externalReference: 'REF-2',
          }, // new
        ],
      } as any,
      adminActor
    );

    expect(result.skipped).toBe(1);
    expect(result.imported).toBe(1);
    // Only the new REF-2 spend (700) decrements available: 4000 - 700 = 3300
    expect(result.availableLimit).toBe(3300);
    expect(prisma.corporateCardTransaction.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ externalReference: 'REF-2', amount: 700 })],
      })
    );
  });

  it('clamps availableLimit to >=0 when a concurrent decrement drove it negative', async () => {
    prisma.corporateCard.findUnique.mockResolvedValue({
      id: 'card-1',
      cardholder: { companyId: 'company-1' },
      creditLimit: 5000,
      availableLimit: 1000,
    });
    prisma.corporateCardTransaction.findMany.mockResolvedValue([{ id: 'tx-1' }]);
    // Atomic decrement landed below zero because of a racing import; the read-back is negative.
    prisma.corporateCard.update
      .mockResolvedValueOnce({ availableLimit: -500, creditLimit: 5000 })
      // Re-clamp write returns the floored value.
      .mockResolvedValueOnce({ availableLimit: 0 });

    const imported = await service.importTransactions(
      'card-1',
      {
        transactions: [{ transactionDate: '2026-03-01', amount: 1500, merchantName: 'Hotel' }],
      } as any,
      adminActor
    );

    // Relative decrement is applied atomically, then floored at 0.
    expect(prisma.corporateCard.update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ data: { availableLimit: { decrement: 1500 } } })
    );
    expect(prisma.corporateCard.update).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ data: { availableLimit: 0 } })
    );
    expect(imported.availableLimit).toBe(0);
  });

  it('should categorize transaction and guard missing transaction', async () => {
    prisma.corporateCardTransaction.findUnique.mockResolvedValue(null);
    await expect(
      service.categorizeTransaction('missing', { expenseCategory: 'MEALS' } as any, adminActor)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.corporateCardTransaction.findUnique.mockResolvedValue({
      id: 'tx-1',
      card: { cardholderId: 'emp-1', cardholder: { companyId: 'company-1' } },
    });
    prisma.corporateCardTransaction.update.mockResolvedValue({ id: 'tx-1', status: 'CATEGORIZED' });
    await expect(
      service.categorizeTransaction(
        'tx-1',
        {
          expenseCategory: 'MEALS',
          status: 'CATEGORIZED',
        } as any,
        adminActor
      )
    ).resolves.toEqual({ id: 'tx-1', status: 'CATEGORIZED' });
  });

  it('should create and list statements with filters', async () => {
    prisma.corporateCard.findUnique.mockResolvedValue({
      id: 'card-1',
      cardholder: { companyId: 'company-1' },
    });
    prisma.corporateCardStatement.create.mockResolvedValue({ id: 'st-1' });
    await expect(
      service.createStatement(
        {
          cardId: 'card-1',
          statementMonth: 3,
          statementYear: 2026,
          periodStart: '2026-03-01',
          periodEnd: '2026-03-31',
          statementDate: '2026-04-01',
          closingBalance: 10000,
        } as any,
        adminActor
      )
    ).resolves.toEqual({ id: 'st-1' });

    prisma.corporateCardStatement.findMany.mockResolvedValue([{ id: 'st-1' }]);
    prisma.corporateCardStatement.count.mockResolvedValue(1);
    await expect(
      service.findStatements({ cardId: 'card-1', status: 'OPEN', skip: 0, take: 10 })
    ).resolves.toEqual({ data: [{ id: 'st-1' }], total: 1 });
  });

  it('should reconcile statement with explicit transaction ids', async () => {
    prisma.corporateCardStatement.findUnique
      .mockResolvedValueOnce({
        id: 'st-1',
        cardId: 'card-1',
        periodStart: new Date('2026-03-01'),
        periodEnd: new Date('2026-03-31'),
        card: { cardholderId: 'emp-1', cardholder: { companyId: 'company-1' } },
      })
      .mockResolvedValueOnce({ id: 'st-1', status: 'RECONCILED' });

    const reconciled = await service.reconcileStatement(
      'st-1',
      { status: 'RECONCILED', transactionIds: ['tx-1', 'tx-2'] } as any,
      'admin-1',
      adminActor
    );

    expect(tx.corporateCardStatement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'st-1' },
        data: expect.objectContaining({ status: 'RECONCILED', reconciledById: 'admin-1' }),
      })
    );
    expect(tx.corporateCardTransaction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['tx-1', 'tx-2'] }, cardId: 'card-1' },
        data: { status: 'RECONCILED' },
      })
    );
    expect(reconciled).toEqual({ id: 'st-1', status: 'RECONCILED' });
  });

  it('should reconcile statement by date range when transaction ids are absent', async () => {
    prisma.corporateCardStatement.findUnique
      .mockResolvedValueOnce({
        id: 'st-2',
        cardId: 'card-1',
        periodStart: new Date('2026-03-01'),
        periodEnd: new Date('2026-03-31'),
        card: { cardholderId: 'emp-1', cardholder: { companyId: 'company-1' } },
      })
      .mockResolvedValueOnce({ id: 'st-2', status: 'RECONCILED' });

    await service.reconcileStatement('st-2', {} as any, 'admin-1', adminActor);
    expect(tx.corporateCardTransaction.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          cardId: 'card-1',
          transactionDate: expect.objectContaining({
            gte: new Date('2026-03-01'),
            lte: new Date('2026-03-31'),
          }),
        }),
      })
    );
  });

  it('should throw not found when reconciling a missing statement', async () => {
    prisma.corporateCardStatement.findUnique.mockResolvedValue(null);
    await expect(
      service.reconcileStatement('missing', {} as any, 'admin-1', adminActor)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should return dashboard stats', async () => {
    prisma.corporateCard.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(1);
    prisma.corporateCardTransaction.aggregate.mockResolvedValue({ _sum: { amount: 250000 } });
    prisma.corporateCardTransaction.count.mockResolvedValue(7);
    prisma.corporateCardStatement.count.mockResolvedValue(2);
    prisma.corporateCard.groupBy.mockResolvedValue([
      { status: 'ACTIVE', _count: { id: 8 } },
      { status: 'BLOCKED', _count: { id: 1 } },
    ]);

    const stats = await service.getDashboardStats();
    expect(stats).toEqual({
      totalCards: 10,
      activeCards: 8,
      blockedCards: 1,
      monthlySpend: 250000,
      unreconciledTransactions: 7,
      openStatements: 2,
      cardsByStatus: [
        { status: 'ACTIVE', count: 8 },
        { status: 'BLOCKED', count: 1 },
      ],
    });
  });
});
