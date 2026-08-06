import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ExpensesService } from './expenses.service';

describe('ExpensesService', () => {
  let service: ExpensesService;
  let prisma: any;
  let receiptOcrService: { extractText: jest.Mock };

  beforeEach(() => {
    const baseExpense = {
      id: 'exp-1',
      employeeId: 'emp-1',
      claimNumber: 'EXP-1',
      title: 'Taxi',
      description: null,
      category: 'TRAVEL',
      customCategoryId: null,
      expenseDate: new Date('2026-01-10'),
      amount: 1000,
      currency: 'INR',
      receiptUrls: null,
      merchantName: null,
      invoiceNumber: null,
      travelRequestId: null,
      distanceKm: null,
      ratePerKm: null,
      mileageAmount: null,
      perDiemDays: null,
      perDiemRate: null,
      perDiemAmount: null,
      foreignAmount: null,
      foreignCurrency: null,
      exchangeRate: null,
      policyViolation: false,
      violationNote: null,
      budgetCheckStatus: 'PASSED',
      budgetCheckNote: null,
      policyValidatedAt: new Date('2026-01-10'),
      status: 'DRAFT',
      approverId: null,
      approvedAt: null,
      approverComments: null,
      approvedAmount: null,
      paidAt: null,
      paymentReference: null,
      payoutBatchId: null,
      financeVerifierEmployeeId: null,
      financeVerifiedAt: null,
      financeVerificationNote: null,
      createdAt: new Date('2026-01-10'),
      updatedAt: new Date('2026-01-10'),
      employee: { companyId: 'comp-1', gradeId: null, reportingManagerId: 'mgr-1' },
    };

    const baseTravel = {
      id: 'travel-1',
      requestNumber: 'TRV-1',
      title: 'Trip',
      purpose: 'Meeting',
      tripType: 'DOMESTIC',
      departureDate: new Date('2026-01-10'),
      returnDate: new Date('2026-01-12'),
      fromCity: 'Bangalore',
      toCity: 'Mumbai',
      itinerary: null,
      travelClass: 'ECONOMY',
      needsHotel: false,
      hotelBudget: null,
      needsTransport: false,
      bookingAssistanceRequired: false,
      preferredVendor: null,
      bookingReference: null,
      estimatedCost: 2000,
      advanceAmount: null,
      advancePaidAt: null,
      forexRequired: false,
      forexAmount: null,
      forexCurrency: null,
      policyViolation: false,
      violationNote: null,
      policyValidatedAt: new Date('2026-01-09'),
      status: 'PENDING_APPROVAL',
      approverId: null,
      approvedAt: null,
      approverComments: null,
      actualCost: null,
      settlementStatus: null,
      reconciliationNote: null,
      createdAt: new Date('2026-01-09'),
      updatedAt: new Date('2026-01-09'),
      employee: { companyId: 'comp-1', gradeId: null },
    };

    prisma = {
      expenseClaim: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        aggregate: jest.fn(),
        groupBy: jest.fn(),
      },
      travelRequest: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      receiptScan: {
        create: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
      company: {
        findUnique: jest.fn(),
      },
      expenseCustomCategory: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      expensePolicy: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      travelPolicy: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      perDiemRate: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      expensePayoutBatch: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      $transaction: jest.fn(async (callback: (tx: any) => Promise<any>) => callback(prisma)),
    };

    receiptOcrService = {
      extractText: jest.fn(),
    };

    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'comp-1',
      gradeId: null,
      reportingManagerId: 'mgr-1',
    });
    prisma.company.findUnique.mockResolvedValue({ currency: 'USD' });
    prisma.expenseClaim.findUnique.mockResolvedValue(baseExpense);
    prisma.travelRequest.findUnique.mockResolvedValue(baseTravel);
    prisma.expensePolicy.findMany.mockResolvedValue([]);
    prisma.travelPolicy.findMany.mockResolvedValue([]);
    prisma.expenseClaim.aggregate.mockResolvedValue({ _sum: { amount: 0 } });

    service = new ExpensesService(prisma, undefined, receiptOcrService as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create expense claim with defaults', async () => {
    prisma.expenseClaim.create.mockResolvedValue({ id: 'exp-1', status: 'DRAFT' });

    const result = await service.createExpenseClaim(
      {
        title: 'Flight',
        category: 'TRAVEL',
        expenseDate: '2026-01-10',
        amount: 1000,
      } as any,
      'emp-1'
    );

    expect(result).toMatchObject({ id: 'exp-1', status: 'DRAFT' });
    expect(prisma.expenseClaim.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: 'emp-1',
          status: 'DRAFT',
          currency: 'USD',
        }),
      })
    );
  });

  it('should list expenses with filters and pagination', async () => {
    prisma.expenseClaim.findMany.mockResolvedValue([{ id: 'exp-1' }]);
    prisma.expenseClaim.count.mockResolvedValue(1);

    const result = await service.findAllExpenses({
      status: 'SUBMITTED',
      category: 'TRAVEL',
      employeeId: 'emp-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      skip: 5,
      take: 10,
    });

    expect(result).toEqual({ data: [{ id: 'exp-1' }], total: 1 });
    expect(prisma.expenseClaim.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 5,
        take: 10,
        where: expect.objectContaining({
          status: 'SUBMITTED',
          category: 'TRAVEL',
          employeeId: 'emp-1',
        }),
      })
    );
  });

  it('should fetch personal and pending approval expense lists', async () => {
    prisma.expenseClaim.findMany.mockResolvedValue([{ id: 'exp-1' }]);

    const my = await service.findMyExpenses('emp-1');
    const pending = await service.findPendingApprovals({
      employeeId: 'mgr-1',
      roleCode: 'MANAGER',
    });

    expect(my).toEqual([{ id: 'exp-1' }]);
    expect(pending).toEqual([{ id: 'exp-1' }]);
  });

  it('should update, submit, approve and pay expenses', async () => {
    prisma.expenseClaim.findUnique
      .mockResolvedValueOnce({
        id: 'exp-1',
        status: 'DRAFT',
        employeeId: 'emp-1',
        category: 'TRAVEL',
        amount: 1000,
        currency: 'INR',
        expenseDate: new Date('2026-01-10'),
        customCategoryId: null,
        distanceKm: null,
        ratePerKm: null,
        perDiemDays: null,
        perDiemRate: null,
        receiptUrls: null,
        foreignCurrency: null,
        employee: { companyId: 'comp-1', gradeId: null },
      })
      .mockResolvedValueOnce({
        id: 'exp-1',
        status: 'DRAFT',
        employeeId: 'emp-1',
        budgetCheckStatus: 'PASSED',
        approverId: null,
        employee: { reportingManagerId: 'mgr-1' },
      })
      .mockResolvedValueOnce({
        id: 'exp-1',
        status: 'PENDING_APPROVAL',
        approverId: 'mgr-1',
        amount: 1000,
        financeVerifierEmployeeId: null,
        financeVerifiedAt: null,
        financeVerificationNote: null,
      })
      .mockResolvedValueOnce({
        id: 'exp-1',
        status: 'APPROVED',
        category: 'TRAVEL',
        customCategoryId: null,
        financeVerifiedAt: new Date('2026-01-10'),
        employee: { companyId: 'comp-1', gradeId: null },
      });

    prisma.expenseClaim.update
      .mockResolvedValueOnce({ id: 'exp-1', title: 'Updated' })
      .mockResolvedValueOnce({ id: 'exp-1', status: 'SUBMITTED' })
      .mockResolvedValueOnce({ id: 'exp-1', status: 'APPROVED' })
      .mockResolvedValueOnce({ id: 'exp-1', status: 'PAID' });

    await service.updateExpense('exp-1', { title: 'Updated' } as any, {
      employeeId: 'emp-1',
      roleCode: 'EMPLOYEE',
    });
    await service.submitExpense('exp-1', { employeeId: 'emp-1', roleCode: 'EMPLOYEE' });
    await service.approveExpense(
      'exp-1',
      { status: 'APPROVED', approvedAmount: 900 } as any,
      'mgr-1',
      'MANAGER'
    );
    const paid = await service.payExpense(
      'exp-1',
      { paymentReference: 'PAY-123' } as any,
      'FINANCE_ADMIN'
    );

    expect(paid.status).toBe('PAID');
    expect(prisma.expenseClaim.update).toHaveBeenCalledTimes(4);
    expect(prisma.expenseClaim.update.mock.calls[0][0].data.expenseDate).toBeUndefined();
  });

  it('should build dashboard and report summaries', async () => {
    prisma.expenseClaim.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    prisma.expenseClaim.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 5000 } })
      .mockResolvedValueOnce({ _sum: { amount: 2000 } })
      .mockResolvedValueOnce({
        _sum: { amount: 5000, approvedAmount: 4500 },
        _count: 10,
        _avg: { amount: 500 },
      });
    prisma.expenseClaim.groupBy
      .mockResolvedValueOnce([{ category: 'TRAVEL', _sum: { amount: 3000 }, _count: 5 }])
      .mockResolvedValueOnce([{ category: 'TRAVEL', _sum: { amount: 3000 }, _count: 5 }])
      .mockResolvedValueOnce([{ status: 'APPROVED', _sum: { amount: 4500 }, _count: 7 }]);
    prisma.expenseClaim.findMany.mockResolvedValue([{ id: 'exp-1' }]);

    const dashboard = await service.getDashboardStats();
    const report = await service.getExpenseReport({
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    });

    expect(dashboard).toMatchObject({
      totalClaims: 10,
      pendingApproval: 3,
      totalAmount: 5000,
    });
    expect(report.summary).toMatchObject({
      totalCount: 10,
      totalAmount: 5000,
      totalApprovedAmount: 4500,
    });
  });

  it('should include category and employee filters in expense report', async () => {
    prisma.expenseClaim.findMany.mockResolvedValue([]);
    prisma.expenseClaim.aggregate.mockResolvedValue({
      _sum: { amount: 0, approvedAmount: 0 },
      _count: 0,
      _avg: { amount: 0 },
    });
    prisma.expenseClaim.groupBy.mockResolvedValue([]);

    await service.getExpenseReport({
      employeeId: 'emp-1',
      category: 'TRAVEL',
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    } as any);

    expect(prisma.expenseClaim.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: 'emp-1',
          category: 'TRAVEL',
        }),
      })
    );
  });

  it('should create and query travel requests', async () => {
    prisma.travelRequest.create.mockResolvedValue({ id: 'travel-1', status: 'PENDING_APPROVAL' });
    prisma.travelRequest.findMany.mockResolvedValue([{ id: 'travel-1' }]);
    prisma.travelRequest.count.mockResolvedValue(1);
    prisma.travelRequest.findUnique.mockResolvedValue({ id: 'travel-1' });

    const created = await service.createTravelRequest(
      {
        title: 'Client Visit',
        purpose: 'Meeting',
        tripType: 'DOMESTIC',
        departureDate: '2026-01-10',
        returnDate: '2026-01-12',
        fromCity: 'Bangalore',
        toCity: 'Mumbai',
        travelClass: 'ECONOMY',
        estimatedCost: 2000,
      } as any,
      'emp-1'
    );
    const list = await service.findAllTravelRequests({ status: 'PENDING_APPROVAL', take: 10 });
    const my = await service.findMyTravelRequests('emp-1');
    const one = await service.findOneTravelRequest('travel-1');

    expect(created.status).toBe('PENDING_APPROVAL');
    expect(list.total).toBe(1);
    expect(my).toEqual([{ id: 'travel-1' }]);
    expect(one).toEqual({ id: 'travel-1' });
  });

  it('should apply travel date filters and date conversion on travel updates', async () => {
    prisma.travelRequest.findMany.mockResolvedValue([{ id: 'travel-2' }]);
    prisma.travelRequest.count.mockResolvedValue(1);
    prisma.travelRequest.update.mockResolvedValue({ id: 'travel-2' });
    prisma.travelRequest.findUnique.mockResolvedValue({
      id: 'travel-2',
      status: 'PENDING_APPROVAL',
      tripType: 'DOMESTIC',
      travelClass: 'ECONOMY',
      estimatedCost: 2000,
      advanceAmount: null,
      preferredVendor: null,
      bookingAssistanceRequired: false,
      departureDate: new Date('2026-02-11'),
      returnDate: new Date('2026-02-14'),
      employee: { companyId: 'comp-1', gradeId: null },
    });

    await service.findAllTravelRequests({
      dateFrom: '2026-02-01',
      dateTo: '2026-02-28',
    });

    await service.updateTravelRequest('travel-2', {
      departureDate: '2026-02-11',
      returnDate: '2026-02-14',
    } as any);

    expect(prisma.travelRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          departureDate: expect.objectContaining({
            gte: expect.any(Date),
            lte: expect.any(Date),
          }),
        }),
      })
    );
    expect(prisma.travelRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          departureDate: expect.any(Date),
          returnDate: expect.any(Date),
        }),
      })
    );
  });

  it('should update, approve and settle travel request', async () => {
    prisma.travelRequest.findUnique
      .mockResolvedValueOnce({
        id: 'travel-1',
        employeeId: 'emp-1',
        status: 'PENDING_APPROVAL',
        approverId: 'mgr-1',
        tripType: 'DOMESTIC',
        travelClass: 'ECONOMY',
        estimatedCost: 2000,
        advanceAmount: null,
        preferredVendor: null,
        bookingAssistanceRequired: false,
        departureDate: new Date('2026-01-10'),
        returnDate: new Date('2026-01-12'),
        employee: { companyId: 'comp-1', gradeId: null },
      })
      .mockResolvedValueOnce({ id: 'travel-1', status: 'PENDING_APPROVAL', approverId: 'mgr-1' })
      .mockResolvedValueOnce({
        id: 'travel-1',
        employeeId: 'emp-1',
        status: 'APPROVED',
        estimatedCost: 2000,
      });

    prisma.travelRequest.update
      .mockResolvedValueOnce({ id: 'travel-1', title: 'Updated' })
      .mockResolvedValueOnce({ id: 'travel-1', status: 'APPROVED' })
      .mockResolvedValueOnce({ id: 'travel-1', status: 'COMPLETED' });

    await service.updateTravelRequest('travel-1', { title: 'Updated' } as any, {
      employeeId: 'emp-1',
      roleCode: 'EMPLOYEE',
    });
    await service.approveTravelRequest(
      'travel-1',
      { status: 'APPROVED', approverComments: 'ok' } as any,
      'mgr-1',
      'MANAGER'
    );
    const settled = await service.settleTravelRequest('travel-1', { actualCost: 1950 } as any, {
      employeeId: 'emp-1',
      roleCode: 'EMPLOYEE',
    });

    expect(settled.status).toBe('COMPLETED');
    expect(prisma.travelRequest.update).toHaveBeenCalledTimes(3);
  });

  it('should validate receipt scan payload and claim existence', async () => {
    await expect(service.scanReceipt({} as any, 'emp-1')).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.expenseClaim.findUnique.mockResolvedValue(null);
    await expect(
      service.scanReceipt(
        { imageUrl: 'https://img', expenseClaimId: 'missing-claim' } as any,
        'emp-1'
      )
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should scan receipt through OCR provider and parse extracted data', async () => {
    prisma.expenseClaim.findUnique.mockResolvedValue({
      id: 'exp-1',
      employeeId: 'emp-1',
      approverId: 'mgr-1',
      employee: { companyId: 'comp-1' },
    });
    prisma.receiptScan.create.mockImplementation(async ({ data }: any) => ({
      id: 'scan-1',
      ...data,
      totalAmount: new Prisma.Decimal('345.67'),
      confidence: new Prisma.Decimal('0.97'),
      createdAt: new Date('2026-01-15T10:00:00.000Z'),
      updatedAt: new Date('2026-01-15T10:00:00.000Z'),
    }));
    receiptOcrService.extractText.mockResolvedValue({
      rawText: 'Acme Store\nInvoice INV-1234\nTotal 345.67\nDate 2026-01-15\nUSD',
      confidence: 0.97,
      provider: 'MOCK_OCR',
    });

    const result = await service.scanReceipt(
      { imageUrl: 'https://img', expenseClaimId: 'exp-1' } as any,
      'emp-1',
      'EMPLOYEE'
    );

    expect(result.scan.id).toBe('scan-1');
    expect(result.scan.expenseDate).toBe('2026-01-15T00:00:00.000Z');
    expect(result.scan.totalAmount).toBe(345.67);
    expect(result.scan.confidence).toBe(0.97);
    expect(result.scan.createdAt).toBe('2026-01-15T10:00:00.000Z');
    expect(prisma.receiptScan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'comp-1',
          scannedById: 'emp-1',
          expenseClaimId: 'exp-1',
        }),
      })
    );
    expect(result.parsed).toMatchObject({
      merchantName: 'Acme Store',
      invoiceNumber: 'INV-1234',
      totalAmount: 345.67,
      currency: 'USD',
    });
  });

  it('should convert update expense date string into Date object', async () => {
    prisma.expenseClaim.findUnique.mockResolvedValue({
      id: 'exp-1',
      status: 'DRAFT',
      employeeId: 'emp-1',
      category: 'TRAVEL',
      amount: 1000,
      currency: 'INR',
      expenseDate: new Date('2026-02-10'),
      customCategoryId: null,
      distanceKm: null,
      ratePerKm: null,
      perDiemDays: null,
      perDiemRate: null,
      receiptUrls: null,
      foreignCurrency: null,
      employee: { companyId: 'comp-1', gradeId: null },
    });
    prisma.expenseClaim.update.mockResolvedValue({ id: 'exp-1' });

    await service.updateExpense('exp-1', {
      title: 'Taxi',
      expenseDate: '2026-02-10',
    } as any);

    expect(prisma.expenseClaim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          expenseDate: expect.any(Date),
        }),
      })
    );
  });

  it('should parse base64 receipt images', async () => {
    prisma.receiptScan.create.mockImplementation(async ({ data }: any) => ({
      id: 'scan-2',
      ...data,
      totalAmount: new Prisma.Decimal('99.99'),
      confidence: new Prisma.Decimal('0.91'),
      createdAt: new Date('2026-02-01T08:00:00.000Z'),
      updatedAt: new Date('2026-02-01T08:00:00.000Z'),
    }));
    receiptOcrService.extractText.mockResolvedValue({
      rawText: 'Store\nTotal 99.99\nDate 2026-02-01',
      confidence: 0.91,
      provider: 'MOCK_OCR',
    });

    const result = await service.scanReceipt(
      {
        base64Image: 'data:image/png;base64,QUJDREVGRw==',
      } as any,
      'emp-1'
    );

    expect(result.scan.id).toBe('scan-2');
    expect(result.scan.expenseDate).toBe('2026-02-01T00:00:00.000Z');
    expect(result.scan.totalAmount).toBe(99.99);
    expect(result.scan.confidence).toBe(0.91);
    expect(result.scan.createdAt).toBe('2026-02-01T08:00:00.000Z');
    expect(prisma.receiptScan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'comp-1',
          scannedById: 'emp-1',
        }),
      })
    );
    expect(receiptOcrService.extractText).toHaveBeenCalledWith({
      base64Image: 'data:image/png;base64,QUJDREVGRw==',
      imageUrl: undefined,
    });
  });

  it('should fail scan when OCR HTTP call fails', async () => {
    receiptOcrService.extractText.mockRejectedValue(new BadRequestException('OCR failed'));

    await expect(
      service.scanReceipt({ imageUrl: 'https://img' } as any, 'emp-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should fail scan when OCR provider returns processing errors', async () => {
    receiptOcrService.extractText.mockRejectedValue(new BadRequestException('bad image'));

    await expect(
      service.scanReceipt({ imageUrl: 'https://img' } as any, 'emp-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should fail scan when OCR has no readable parsed text', async () => {
    receiptOcrService.extractText.mockRejectedValue(
      new BadRequestException('PaddleOCR did not return any text')
    );

    await expect(
      service.scanReceipt({ imageUrl: 'https://img' } as any, 'emp-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should fail OCR scan when provider is not configured', async () => {
    const serviceWithoutOcr = new ExpensesService(prisma);

    await expect(
      serviceWithoutOcr.scanReceipt({ imageUrl: 'https://img' } as any, 'emp-1')
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
