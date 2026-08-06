import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { MultiEntityService } from './multi-entity.service';

describe('MultiEntityService', () => {
  let service: MultiEntityService;
  let tenantContext: any;
  let adminConfigService: any;

  const prisma = {
    company: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    employee: {
      count: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    department: {
      count: jest.fn(),
      findUnique: jest.fn(),
    },
    location: {
      count: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    designation: {
      findUnique: jest.fn(),
    },
    holiday: {
      findMany: jest.fn(),
    },
    salaryStructure: {
      findUnique: jest.fn(),
    },
    salaryComponent: {
      findMany: jest.fn(),
    },
    employeeSalary: {
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    employeeSalaryComponent: {
      createMany: jest.fn(),
    },
    entityTransfer: {
      count: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    payrollRun: {
      findMany: jest.fn(),
    },
    payrollStatutoryFiling: {
      findMany: jest.fn(),
    },
    currencyExchangeRate: {
      findFirst: jest.fn(),
      upsert: jest.fn(),
      findMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const tenantMiddleware = {
    getContext: jest.fn(() => tenantContext),
  };

  beforeEach(() => {
    tenantContext = {
      companyId: 'company-1',
      activeCompanyId: 'company-1',
      homeCompanyId: 'company-1',
      accessibleCompanyIds: ['company-1', 'company-2'],
      isSuperAdmin: false,
      userId: 'user-1',
      employeeId: 'emp-1',
    };

    jest.clearAllMocks();
    prisma.company.findMany.mockResolvedValue([]);
    prisma.currencyExchangeRate.findMany.mockResolvedValue([]);
    prisma.entityTransfer.findMany.mockResolvedValue([]);
    prisma.location.findMany.mockResolvedValue([]);
    prisma.holiday.findMany.mockResolvedValue([]);
    tenantMiddleware.getContext.mockImplementation(() => tenantContext);
    adminConfigService = {
      getMasterData: jest.fn().mockResolvedValue({}),
    };

    service = new MultiEntityService(
      prisma as any,
      tenantMiddleware as any,
      adminConfigService as AdminConfigService
    );
  });

  it('scopes entity listing to accessible companies', async () => {
    prisma.company.findMany.mockResolvedValue([{ id: 'company-1' }, { id: 'company-2' }]);

    const result = await service.getEntities();

    expect(prisma.company.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          id: { in: ['company-1', 'company-2'] },
        }),
      })
    );
    expect(result).toEqual([{ id: 'company-1' }, { id: 'company-2' }]);
  });

  it('rejects requests for inaccessible entities', async () => {
    await expect(service.getEntities('company-9')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('builds consolidated report across the scoped hierarchy', async () => {
    prisma.company.findUnique.mockResolvedValue({
      id: 'company-1',
      name: 'Parent Corp',
      code: 'PARENT',
    });
    jest
      .spyOn(service as any, 'getScopedHierarchyIds')
      .mockResolvedValue(['company-1', 'company-2']);
    prisma.employee.count.mockResolvedValue(42);
    prisma.department.count.mockResolvedValue(5);
    prisma.location.count.mockResolvedValue(3);
    prisma.company.findMany.mockResolvedValue([
      {
        id: 'company-1',
        name: 'Parent Corp',
        code: 'PARENT',
        currency: 'INR',
        _count: { employees: 30, departments: 4, locations: 2 },
      },
      {
        id: 'company-2',
        name: 'Child Corp',
        code: 'CHILD',
        currency: 'USD',
        _count: { employees: 12, departments: 1, locations: 1 },
      },
    ]);
    prisma.entityTransfer.count.mockResolvedValue(2);
    prisma.payrollRun.findMany.mockResolvedValue([
      {
        companyId: 'company-1',
        totalGross: 1000,
        totalNet: 800,
        totalDeductions: 200,
      },
    ]);

    const result = await service.getConsolidatedReport('company-1');

    expect(result.totalEntities).toBe(2);
    expect(result.consolidatedMetrics).toEqual({
      totalHeadcount: 42,
      totalDepartments: 5,
      totalLocations: 3,
      activeTransfers: 2,
    });
    expect(result.payrollSummary).toEqual([
      {
        companyId: 'company-1',
        totalGrossPay: 1000,
        totalNetPay: 800,
        totalDeductions: 200,
      },
    ]);
  });

  it('returns policy-scoped locations and holidays', async () => {
    jest
      .spyOn(service as any, 'resolvePolicyScopedEntityIds')
      .mockResolvedValue(['company-1', 'company-2']);
    prisma.location.findMany.mockResolvedValue([{ id: 'loc-1' }]);
    prisma.holiday.findMany.mockResolvedValue([{ id: 'hol-1' }]);

    const locations = await service.getEntityLocations('company-1');
    const holidays = await service.getEntityHolidays('company-1', 2026, 'loc-1');

    expect(prisma.location.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: { in: ['company-1', 'company-2'] },
        }),
      })
    );
    expect(prisma.holiday.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: { in: ['company-1', 'company-2'] },
          locationId: 'loc-1',
        }),
      })
    );
    expect(locations).toEqual([{ id: 'loc-1' }]);
    expect(holidays).toEqual([{ id: 'hol-1' }]);
  });

  it('switches active entity context using employee-accessible entities', async () => {
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      isActive: true,
      employmentStatus: 'ACTIVE',
    });
    prisma.company.findUnique.mockResolvedValue({
      id: 'company-2',
      name: 'Child Corp',
      code: 'CHILD',
      currency: 'USD',
      timezone: 'UTC',
      language: 'en',
    });
    jest
      .spyOn(service as any, 'resolveAccessibleEntityIdsForEmployee')
      .mockResolvedValue(['company-1', 'company-2']);
    prisma.company.findMany.mockResolvedValue([
      { id: 'company-1', name: 'Parent Corp', code: 'PARENT' },
      { id: 'company-2', name: 'Child Corp', code: 'CHILD' },
    ]);

    const result = await service.switchEntityContext({
      employeeId: 'emp-1',
      targetCompanyId: 'company-2',
    } as any);

    expect(result).toEqual(
      expect.objectContaining({
        homeCompanyId: 'company-1',
        fromCompanyId: 'company-1',
        activeCompanyId: 'company-2',
        switched: true,
      })
    );
    expect(result.accessibleEntities).toHaveLength(2);
  });

  it('creates transfers with validated compensation references', async () => {
    prisma.company.findUnique
      .mockResolvedValueOnce({ id: 'company-1' })
      .mockResolvedValueOnce({ id: 'company-2' });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: 'dept-1',
      locationId: 'loc-1',
      designationId: 'desig-1',
    });
    prisma.salaryStructure.findUnique.mockResolvedValue({
      id: 'structure-1',
      companyId: 'company-2',
    });
    prisma.salaryComponent.findMany.mockResolvedValue([
      { id: 'component-1', companyId: 'company-2' },
    ]);
    prisma.entityTransfer.create.mockResolvedValue({ id: 'transfer-1' });

    const result = await service.createTransfer({
      employeeId: 'emp-1',
      fromCompanyId: 'company-1',
      toCompanyId: 'company-2',
      transferType: 'INTER_COMPANY',
      effectiveDate: '2026-03-20',
      reason: 'Expansion',
      salaryRevision: true,
      newCompensation: {
        annualCTC: 1200000,
        structureId: 'structure-1',
        components: [{ componentId: 'component-1', monthlyAmount: 1000 }],
      },
    } as any);

    expect(prisma.entityTransfer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PENDING_APPROVAL',
          salaryRevision: true,
          effectiveDate: new Date('2026-03-20'),
          newCompensation: expect.objectContaining({
            annualCTC: 1200000,
            monthlyGross: 100000,
            structureId: 'structure-1',
            effectiveFrom: new Date('2026-03-20'),
            components: [
              {
                componentId: 'component-1',
                monthlyAmount: 1000,
                annualAmount: 12000,
              },
            ],
          }),
        }),
      })
    );
    expect(result).toEqual({ id: 'transfer-1' });
  });

  it('rejects invalid compensation references during transfer creation', async () => {
    prisma.company.findUnique
      .mockResolvedValueOnce({ id: 'company-1' })
      .mockResolvedValueOnce({ id: 'company-2' });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      departmentId: null,
      locationId: null,
      designationId: null,
    });
    prisma.salaryStructure.findUnique.mockResolvedValue(null);

    await expect(
      service.createTransfer({
        employeeId: 'emp-1',
        fromCompanyId: 'company-1',
        toCompanyId: 'company-2',
        transferType: 'INTER_COMPANY',
        effectiveDate: '2026-03-20',
        reason: 'Expansion',
        salaryRevision: true,
        newCompensation: {
          annualCTC: 1200000,
          structureId: 'missing-structure',
        },
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('completes transfers and applies revised compensation to employee salary', async () => {
    prisma.entityTransfer.findUnique.mockResolvedValue({
      id: 'transfer-1',
      employeeId: 'emp-1',
      fromCompanyId: 'company-1',
      toCompanyId: 'company-2',
      toDepartmentId: 'dept-2',
      toLocationId: 'loc-2',
      toDesignationId: 'desig-2',
      status: 'APPROVED',
      salaryRevision: true,
      effectiveDate: new Date('2026-03-20'),
      reason: 'Expansion',
      newCompensation: {
        annualCTC: 1200000,
        monthlyGross: 100000,
        structureId: 'structure-1',
        effectiveFrom: new Date('2026-03-20'),
        components: [{ componentId: 'component-1', monthlyAmount: 1000, annualAmount: 12000 }],
      },
    });
    prisma.salaryStructure.findUnique.mockResolvedValue({
      id: 'structure-1',
      companyId: 'company-2',
    });
    prisma.salaryComponent.findMany.mockResolvedValue([
      { id: 'component-1', companyId: 'company-2' },
    ]);

    const tx = {
      employee: { update: jest.fn().mockResolvedValue({}) },
      employeeSalary: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 'salary-1' }),
      },
      employeeSalaryComponent: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      entityTransfer: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'transfer-1', status: 'COMPLETED' }),
      },
    };
    prisma.$transaction.mockImplementation(async (callback: any) => callback(tx));

    const result = await service.completeTransfer('transfer-1');

    expect(tx.entityTransfer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'transfer-1', status: { in: ['APPROVED', 'IN_PROGRESS'] } },
        data: expect.objectContaining({ status: 'COMPLETED', accessTransferred: true }),
      })
    );
    expect(tx.employee.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-2',
          departmentId: 'dept-2',
          locationId: 'loc-2',
          designationId: 'desig-2',
        }),
      })
    );
    expect(tx.employeeSalary.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { employeeId: 'emp-1', isCurrent: true },
      })
    );
    expect(tx.employeeSalary.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: 'emp-1',
          structureId: 'structure-1',
          annualCTC: 1200000,
          monthlyGross: 100000,
          isCurrent: true,
        }),
      })
    );
    expect(tx.employeeSalaryComponent.createMany).toHaveBeenCalledWith({
      data: [
        {
          employeeSalaryId: 'salary-1',
          componentId: 'component-1',
          monthlyAmount: 1000,
          annualAmount: 12000,
        },
      ],
    });
    expect(result).toEqual({ id: 'transfer-1', status: 'COMPLETED' });
  });

  it('does not double-apply the salary revision when completion races/duplicates', async () => {
    prisma.entityTransfer.findUnique.mockResolvedValue({
      id: 'transfer-1',
      employeeId: 'emp-1',
      fromCompanyId: 'company-1',
      toCompanyId: 'company-2',
      status: 'APPROVED',
      salaryRevision: true,
      effectiveDate: new Date('2026-03-20'),
      reason: 'Expansion',
      newCompensation: {
        annualCTC: 1200000,
        monthlyGross: 100000,
        structureId: 'structure-1',
        effectiveFrom: new Date('2026-03-20'),
        components: [{ componentId: 'component-1', monthlyAmount: 1000, annualAmount: 12000 }],
      },
    });
    prisma.salaryStructure.findUnique.mockResolvedValue({
      id: 'structure-1',
      companyId: 'company-2',
    });
    prisma.salaryComponent.findMany.mockResolvedValue([
      { id: 'component-1', companyId: 'company-2' },
    ]);

    const tx = {
      employee: { update: jest.fn().mockResolvedValue({}) },
      employeeSalary: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({ id: 'salary-1' }),
      },
      employeeSalaryComponent: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      entityTransfer: {
        // Another concurrent completion already claimed the transfer => count 0.
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findUniqueOrThrow: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(async (callback: any) => callback(tx));

    await expect(service.completeTransfer('transfer-1')).rejects.toBeInstanceOf(
      BadRequestException
    );

    // The salary revision must NOT be applied a second time.
    expect(tx.employee.update).not.toHaveBeenCalled();
    expect(tx.employeeSalary.create).not.toHaveBeenCalled();
    expect(tx.employeeSalaryComponent.createMany).not.toHaveBeenCalled();
    expect(tx.entityTransfer.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('filters transfer listing by accessible companies for non-superadmins', async () => {
    prisma.entityTransfer.findMany.mockResolvedValue([{ id: 'transfer-1' }]);

    const result = await service.getTransfers({});

    expect(prisma.entityTransfer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { fromCompanyId: { in: ['company-1', 'company-2'] } },
            { toCompanyId: { in: ['company-1', 'company-2'] } },
          ],
        },
      })
    );
    expect(result).toEqual([{ id: 'transfer-1' }]);
  });

  it('scopes supported currencies to accessible companies', async () => {
    prisma.company.findMany.mockResolvedValue([{ currency: 'inr' }]);
    prisma.currencyExchangeRate.findMany
      .mockResolvedValueOnce([{ fromCurrency: 'usd' }])
      .mockResolvedValueOnce([{ toCurrency: 'eur' }]);
    adminConfigService.getMasterData
      .mockResolvedValueOnce({ currencies: ['jpy'] })
      .mockResolvedValueOnce({});

    const result = await service.getSupportedCurrencies();

    expect(prisma.company.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isActive: true,
          id: { in: ['company-1', 'company-2'] },
        },
      })
    );
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INR' }),
        expect.objectContaining({ code: 'USD' }),
        expect.objectContaining({ code: 'EUR' }),
        expect.objectContaining({ code: 'JPY' }),
      ])
    );
  });

  it('builds global payroll and tax summaries using scoped hierarchy data', async () => {
    jest
      .spyOn(service as any, 'getScopedHierarchyIds')
      .mockResolvedValue(['company-1', 'company-2']);

    prisma.company.findUnique
      .mockResolvedValueOnce({
        id: 'company-1',
        name: 'Parent Corp',
        code: 'PARENT',
        currency: 'INR',
      })
      .mockResolvedValueOnce({
        id: 'company-1',
        name: 'Parent Corp',
        code: 'PARENT',
      });

    prisma.company.findMany
      .mockResolvedValueOnce([
        { id: 'company-1', name: 'Parent Corp', code: 'PARENT', currency: 'INR' },
        { id: 'company-2', name: 'Child Corp', code: 'CHILD', currency: 'USD' },
      ])
      .mockResolvedValueOnce([
        { id: 'company-1', name: 'Parent Corp', code: 'PARENT', currency: 'INR' },
        { id: 'company-2', name: 'Child Corp', code: 'CHILD', currency: 'USD' },
      ]);

    prisma.payrollRun.findMany
      .mockResolvedValueOnce([
        {
          companyId: 'company-1',
          year: 2026,
          month: 3,
          payDate: new Date('2026-03-31'),
          totalEmployees: 10,
          totalGross: 1000,
          totalDeductions: 100,
          totalNet: 900,
          totalPF: 10,
          totalESI: 5,
          totalPT: 2,
          totalTDS: 3,
        },
        {
          companyId: 'company-2',
          year: 2026,
          month: 3,
          payDate: new Date('2026-03-31'),
          totalEmployees: 5,
          totalGross: 10,
          totalDeductions: 1,
          totalNet: 9,
          totalPF: 1,
          totalESI: 1,
          totalPT: 0,
          totalTDS: 1,
        },
      ])
      .mockResolvedValueOnce([
        {
          companyId: 'company-1',
          totalPF: 10,
          totalESI: 5,
          totalPT: 2,
          totalTDS: 3,
        },
        {
          companyId: 'company-2',
          totalPF: 1,
          totalESI: 1,
          totalPT: 0,
          totalTDS: 1,
        },
      ]);

    prisma.currencyExchangeRate.findFirst.mockResolvedValue({
      rate: 80,
      effectiveDate: new Date('2026-03-31'),
    });
    prisma.payrollStatutoryFiling.findMany.mockResolvedValue([
      {
        filingType: 'PF',
        filingStatus: 'PENDING',
        amount: 100,
        dueDate: new Date('2026-03-25'),
        payrollRun: { companyId: 'company-1' },
      },
      {
        filingType: 'TDS',
        filingStatus: 'FILED',
        amount: 50,
        dueDate: new Date('2026-03-15'),
        payrollRun: { companyId: 'company-2' },
      },
    ]);

    const payroll = await service.getGlobalPayrollSummary('company-1', {
      baseCurrency: 'INR',
      year: 2026,
      month: 3,
    });
    const tax = await service.getTaxComplianceSummary('company-1', {
      year: 2026,
      month: 3,
    });

    expect(payroll.totalEntities).toBe(2);
    expect(payroll.consolidated.gross).toBe(1800);
    expect(payroll.rows).toHaveLength(2);
    expect(tax.rows).toHaveLength(2);
    expect(tax.totals.filed).toBe(1);
    expect(tax.totals.pending).toBe(1);
  });

  it('rejects invalid payroll summary filters', async () => {
    prisma.company.findUnique.mockResolvedValue({
      id: 'company-1',
      name: 'Parent Corp',
      code: 'PARENT',
      currency: 'INR',
    });

    await expect(
      service.getGlobalPayrollSummary('company-1', { year: 1800 })
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
