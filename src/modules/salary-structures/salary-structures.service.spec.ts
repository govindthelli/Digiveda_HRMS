import { ConflictException, NotFoundException } from '@nestjs/common';
import { SalaryStructuresService } from './salary-structures.service';

describe('SalaryStructuresService', () => {
  let service: SalaryStructuresService;
  let prisma: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      salaryStructure: {
        updateMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      employeeSalary: {
        updateMany: jest.fn(),
        create: jest.fn(),
        findUnique: jest.fn(),
      },
      employeeSalaryComponent: {
        createMany: jest.fn(),
      },
    };

    prisma = {
      salaryComponent: {
        findFirst: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      salaryStructure: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      salaryStructureComponent: {
        findUnique: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
        update: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
      employeeSalary: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };
    tx.salaryComponent = prisma.salaryComponent;
    tx.salaryStructureComponent = prisma.salaryStructureComponent;
    tx.employeeSalary.update = prisma.employeeSalary.update;
    tx.employeeSalary.findFirst = jest.fn();
    tx.auditLog = { create: jest.fn() };

    service = new SalaryStructuresService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create component and block duplicate codes', async () => {
    prisma.salaryComponent.findFirst.mockResolvedValue({ id: 'c-existing' });
    await expect(
      service.createComponent({
        companyId: 'company-1',
        code: 'BASIC',
        name: 'Basic',
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.salaryComponent.findFirst.mockResolvedValue(null);
    prisma.salaryComponent.create.mockResolvedValue({ id: 'c-1' });
    const created = await service.createComponent({
      companyId: 'company-1',
      code: 'BASIC',
      name: 'Basic',
      componentType: 'EARNING',
    } as any);
    expect(created.id).toBe('c-1');
    expect(prisma.salaryComponent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          calculationType: 'FIXED',
          isTaxable: true,
          isStatutory: false,
          showInPayslip: true,
        }),
      })
    );
  });

  it('should list and fetch components with not-found guard', async () => {
    prisma.salaryComponent.findMany.mockResolvedValue([{ id: 'c-1' }]);
    await expect(service.findAllComponents('company-1', 'EARNING')).resolves.toEqual([
      { id: 'c-1' },
    ]);

    prisma.salaryComponent.findUnique.mockResolvedValue(null);
    await expect(service.findComponentById('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.salaryComponent.findUnique.mockResolvedValue({ id: 'c-1' });
    await expect(service.findComponentById('c-1')).resolves.toEqual({ id: 'c-1' });
  });

  it('should update and soft-delete component', async () => {
    jest.spyOn(service, 'findComponentById').mockResolvedValue({ id: 'c-1' } as any);
    prisma.salaryComponent.update.mockResolvedValue({ id: 'c-1', name: 'Updated' });

    const updated = await service.updateComponent('c-1', {
      name: 'Updated',
      isPFApplicable: true,
      displayOrder: 1,
    } as any);
    expect(updated.id).toBe('c-1');

    prisma.salaryComponent.update.mockResolvedValue({ id: 'c-1', isActive: false });
    await expect(service.deleteComponent('c-1')).resolves.toEqual({
      id: 'c-1',
      isActive: false,
    });
  });

  it('should create structure and unset existing defaults transactionally', async () => {
    prisma.salaryStructure.findFirst.mockResolvedValue({ id: 's-existing' });
    await expect(
      service.createStructure({
        companyId: 'company-1',
        code: 'S1',
        name: 'Structure 1',
        effectiveFrom: '2026-01-01',
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.salaryStructure.findFirst.mockResolvedValue(null);
    tx.salaryStructure.create.mockResolvedValue({ id: 's-1', isDefault: true });
    const created = await service.createStructure({
      companyId: 'company-1',
      code: 'S1',
      name: 'Structure 1',
      gradeId: 'grade-1',
      effectiveFrom: '2026-01-01',
      isDefault: true,
    } as any);
    expect(created.id).toBe('s-1');
    expect(tx.salaryStructure.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: 'company-1', isDefault: true },
        data: { isDefault: false },
      })
    );
  });

  it('should list structures and fetch structure by id with not-found guard', async () => {
    prisma.salaryStructure.findMany.mockResolvedValue([{ id: 's-1' }]);
    await expect(service.findAllStructures('company-1', 'grade-1')).resolves.toEqual([
      { id: 's-1' },
    ]);

    prisma.salaryStructure.findUnique.mockResolvedValue(null);
    await expect(service.findStructureById('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.salaryStructure.findUnique.mockResolvedValue({ id: 's-1', companyId: 'company-1' });
    await expect(service.findStructureById('s-1')).resolves.toEqual({
      id: 's-1',
      companyId: 'company-1',
    });
  });

  it('should update structure transactionally and soft-delete structure', async () => {
    jest.spyOn(service, 'findStructureById').mockResolvedValue({
      id: 's-1',
      companyId: 'company-1',
    } as any);
    tx.salaryStructure.update.mockResolvedValue({ id: 's-1', isDefault: true });

    const updated = await service.updateStructure('s-1', {
      isDefault: true,
      name: 'New Name',
    } as any);
    expect(updated.id).toBe('s-1');
    expect(tx.salaryStructure.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: 'company-1', isDefault: true, id: { not: 's-1' } },
      })
    );

    tx.salaryStructure.update.mockResolvedValue({ id: 's-1', isActive: false });
    await expect(service.deleteStructure('s-1')).resolves.toEqual({
      id: 's-1',
      isActive: false,
    });
  });

  it('should add, remove, and update structure component with guards', async () => {
    jest.spyOn(service, 'findStructureById').mockResolvedValue({ id: 's-1' } as any);
    jest.spyOn(service, 'findComponentById').mockResolvedValue({ id: 'c-1' } as any);

    prisma.salaryStructureComponent.findUnique.mockResolvedValue({ id: 'exists' });
    await expect(
      service.addComponentToStructure('s-1', {
        componentId: 'c-1',
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.salaryStructureComponent.findUnique.mockResolvedValue(null);
    prisma.salaryStructureComponent.create.mockResolvedValue({ id: 'sc-1' });
    await expect(
      service.addComponentToStructure('s-1', {
        componentId: 'c-1',
        calculationType: 'FIXED',
        fixedAmount: 1000,
      } as any)
    ).resolves.toEqual({ id: 'sc-1' });

    prisma.salaryStructureComponent.findUnique.mockResolvedValue(null);
    await expect(service.removeComponentFromStructure('s-1', 'c-1')).rejects.toBeInstanceOf(
      NotFoundException
    );

    prisma.salaryStructureComponent.findUnique.mockResolvedValue({ id: 'sc-1' });
    prisma.salaryStructureComponent.delete.mockResolvedValue({ id: 'sc-1' });
    await expect(service.removeComponentFromStructure('s-1', 'c-1')).resolves.toEqual({
      id: 'sc-1',
    });

    prisma.salaryStructureComponent.findUnique.mockResolvedValue(null);
    await expect(
      service.updateStructureComponent('s-1', 'c-1', { fixedAmount: 1100 } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.salaryStructureComponent.findUnique.mockResolvedValue({ id: 'sc-1' });
    prisma.salaryStructureComponent.update.mockResolvedValue({ id: 'sc-1', fixedAmount: 1100 });
    await expect(
      service.updateStructureComponent('s-1', 'c-1', { fixedAmount: 1100 } as any)
    ).resolves.toEqual({ id: 'sc-1', fixedAmount: 1100 });
  });

  it('should assign employee salary transactionally and validate employee existence', async () => {
    prisma.employee.findUnique.mockResolvedValue(null);
    await expect(
      service.assignSalary({
        employeeId: 'emp-1',
        structureId: 's-1',
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.salaryStructure.findFirst.mockResolvedValue({ id: 's-1' });
    prisma.salaryComponent.findMany.mockResolvedValue([{ id: 'c-1' }]);
    tx.employeeSalary.create.mockResolvedValue({ id: 'es-1' });
    tx.employeeSalary.findUnique.mockResolvedValue({ id: 'es-1', components: [] });
    const result = await service.assignSalary({
      employeeId: 'emp-1',
      structureId: 's-1',
      annualCTC: 1200000,
      monthlyGross: 100000,
      monthlyNet: 80000,
      effectiveFrom: '2026-01-01',
      revisionReason: 'Annual review',
      components: [{ componentId: 'c-1', monthlyAmount: 40000, annualAmount: 480000 }],
    } as any);

    expect(tx.employeeSalary.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { employeeId: 'emp-1', isCurrent: true },
      })
    );
    expect(tx.employeeSalaryComponent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          {
            employeeSalaryId: 'es-1',
            componentId: 'c-1',
            monthlyAmount: 40000,
            annualAmount: 480000,
          },
        ],
      })
    );
    expect(result.id).toBe('es-1');
  });

  it('should assign salary without component breakdown when components are absent', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.salaryStructure.findFirst.mockResolvedValue({ id: 's-1' });
    tx.employeeSalary.create.mockResolvedValue({ id: 'es-2' });
    tx.employeeSalary.findUnique.mockResolvedValue({ id: 'es-2' });

    const result = await service.assignSalary({
      employeeId: 'emp-1',
      structureId: 's-1',
      annualCTC: 600000,
      monthlyGross: 50000,
      monthlyNet: 42000,
      effectiveFrom: '2026-02-01',
    } as any);

    expect(tx.employeeSalaryComponent.createMany).not.toHaveBeenCalled();
    expect(result.id).toBe('es-2');
  });

  it('should fetch employee salary views and enforce not-found guards', async () => {
    prisma.employeeSalary.findMany.mockResolvedValue([{ id: 'es-1' }]);
    await expect(service.findCompanyEmployeeSalaries('company-1')).resolves.toEqual([
      { id: 'es-1' },
    ]);
    await expect(service.findEmployeeSalaries('emp-1')).resolves.toEqual([{ id: 'es-1' }]);

    prisma.employeeSalary.findFirst.mockResolvedValue(null);
    await expect(service.findCurrentSalary('emp-1')).rejects.toBeInstanceOf(NotFoundException);

    prisma.employeeSalary.findFirst.mockResolvedValue({ id: 'es-current' });
    await expect(service.findCurrentSalary('emp-1')).resolves.toEqual({ id: 'es-current' });

    prisma.employeeSalary.findUnique.mockResolvedValue(null);
    await expect(service.findEmployeeSalaryById('missing')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('should update employee salary record', async () => {
    jest.spyOn(service, 'findEmployeeSalaryById').mockResolvedValue({ id: 'es-1' } as any);
    prisma.employeeSalary.update.mockResolvedValue({ id: 'es-1', monthlyNet: 90000 });

    const updated = await service.updateEmployeeSalary('es-1', {
      annualCTC: 1300000,
      monthlyGross: 108000,
      monthlyNet: 90000,
      effectiveTo: '2026-12-31',
    } as any);

    expect(updated).toEqual({ id: 'es-1', monthlyNet: 90000 });
  });

  it('should treat a cross-tenant employee salary as not found when scoped', async () => {
    prisma.employeeSalary.findUnique.mockResolvedValue({
      id: 'es-1',
      employee: { companyId: 'company-B' },
    });

    await expect(service.findEmployeeSalaryById('es-1', 'company-A')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('should return a same-tenant employee salary when scoped', async () => {
    prisma.employeeSalary.findUnique.mockResolvedValue({
      id: 'es-1',
      employee: { companyId: 'company-A' },
    });

    await expect(service.findEmployeeSalaryById('es-1', 'company-A')).resolves.toEqual({
      id: 'es-1',
      employee: { companyId: 'company-A' },
    });
  });

  it('should block assigning salary to a cross-tenant employee when scoped', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-B' });

    await expect(
      service.assignSalary({ employeeId: 'emp-1', structureId: 's-1' } as any, 'company-A')
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should calculate salary breakdown for fixed, basic, gross%, and basic% components', async () => {
    jest.spyOn(service, 'findStructureById').mockResolvedValue({
      id: 's-1',
      components: [
        {
          componentId: 'c-basic',
          fixedAmount: null,
          calculationType: 'FORMULA',
          percentageValue: null,
          component: { code: 'BASIC', name: 'Basic' },
        },
        {
          componentId: 'c-hra',
          fixedAmount: null,
          calculationType: 'PERCENTAGE_OF_BASIC',
          percentageValue: 50,
          component: { code: 'HRA', name: 'HRA' },
        },
        {
          componentId: 'c-da',
          fixedAmount: null,
          calculationType: 'PERCENTAGE_OF_GROSS',
          percentageValue: 10,
          component: { code: 'DA', name: 'DA' },
        },
        {
          componentId: 'c-fixed',
          fixedAmount: 5000,
          calculationType: 'FIXED',
          percentageValue: null,
          component: { code: 'SPECIAL', name: 'Special Allowance' },
        },
      ],
    } as any);

    const breakdown = await service.calculateSalaryBreakdown(100000, 's-1');
    expect(breakdown).toEqual([
      { componentId: 'c-basic', name: 'Basic', monthly: 40000, annual: 480000 },
      { componentId: 'c-hra', name: 'HRA', monthly: 20000, annual: 240000 },
      { componentId: 'c-da', name: 'DA', monthly: 10000, annual: 120000 },
      {
        componentId: 'c-fixed',
        name: 'Special Allowance',
        monthly: 5000,
        annual: 60000,
      },
    ]);
  });
});
