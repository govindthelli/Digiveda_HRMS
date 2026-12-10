import { SalaryStructuresService } from './salary-structures.service';

describe('SalaryStructuresService audit log', () => {
  let service: SalaryStructuresService;
  let prisma: any;
  let tx: any;
  let audits: any[];

  const component = {
    id: 'comp-1',
    companyId: 'company-1',
    code: 'BASIC',
    name: 'Basic',
    percentageValue: 40,
    isActive: true,
  };
  const structure = { id: 'struct-1', companyId: 'company-1', name: 'Standard', isDefault: false };

  beforeEach(() => {
    audits = [];
    const auditLog = {
      create: jest.fn(async ({ data }: any) => {
        audits.push(data);
        return data;
      }),
    };
    tx = {
      salaryStructure: {
        updateMany: jest.fn(),
        create: jest.fn(async ({ data }: any) => ({ id: 'struct-new', ...data })),
        update: jest.fn(async ({ data }: any) => ({ ...structure, ...data })),
      },
      employeeSalary: {
        findFirst: jest.fn(async () => ({ id: 'sal-old', annualCTC: 600000, monthlyGross: 50000 })),
        updateMany: jest.fn(),
        create: jest.fn(async ({ data }: any) => ({ id: 'sal-new', ...data })),
        findUnique: jest.fn(async () => ({ id: 'sal-new', annualCTC: 720000, monthlyGross: 60000 })),
      },
      employeeSalaryComponent: { createMany: jest.fn() },
      auditLog,
    };
    prisma = {
      salaryComponent: {
        findFirst: jest.fn(async () => null),
        findUnique: jest.fn(async () => ({ ...component })),
        findMany: jest.fn(),
        create: jest.fn(async ({ data }: any) => ({ id: 'comp-new', ...data })),
        update: jest.fn(async ({ data }: any) => ({ ...component, ...data })),
      },
      salaryStructure: {
        findFirst: jest.fn(async () => null),
        findUnique: jest.fn(async () => ({ ...structure, components: [] })),
        update: jest.fn(async ({ data }: any) => ({ ...structure, ...data })),
      },
      salaryStructureComponent: {
        findUnique: jest.fn(async () => ({
          structureId: 'struct-1',
          componentId: 'comp-1',
          fixedAmount: 1000,
        })),
        create: jest.fn(async ({ data }: any) => data),
        update: jest.fn(async ({ data }: any) => ({ structureId: 'struct-1', ...data })),
        delete: jest.fn(async () => ({ structureId: 'struct-1', componentId: 'comp-1' })),
      },
      employee: { findUnique: jest.fn(async () => ({ id: 'emp-1', companyId: 'company-1' })) },
      employeeSalary: {
        findUnique: jest.fn(async () => ({
          id: 'sal-1',
          annualCTC: 600000,
          monthlyGross: 50000,
          employee: { companyId: 'company-1' },
        })),
        update: jest.fn(async ({ data }: any) => ({ id: 'sal-1', ...data })),
      },
      auditLog,
      $transaction: jest.fn(async (cb: any) => cb(tx)),
    };
    tx.salaryComponent = prisma.salaryComponent;
    tx.salaryStructureComponent = prisma.salaryStructureComponent;
    tx.employeeSalary.update = prisma.employeeSalary.update;
    service = new SalaryStructuresService(prisma);
  });

  it('logs a component edit with before and after values', async () => {
    await service.updateComponent('comp-1', { percentageValue: 50 } as any, 'u-hr');

    expect(audits).toEqual([
      expect.objectContaining({
        action: 'SALARY_COMPONENT_UPDATED',
        module: 'PAYROLL',
        entityType: 'SALARY_COMPONENT',
        entityId: 'comp-1',
        companyId: 'company-1',
        userId: 'u-hr',
        oldValue: expect.objectContaining({ percentageValue: 40 }),
        newValue: expect.objectContaining({ percentageValue: 50 }),
      }),
    ]);
  });

  it('logs component create and deactivate', async () => {
    await service.createComponent(
      { companyId: 'company-1', code: 'HRA', name: 'HRA', componentType: 'EARNING' } as any,
      'u-hr'
    );
    await service.deleteComponent('comp-1', 'u-hr');

    expect(audits.map(a => a.action)).toEqual([
      'SALARY_COMPONENT_CREATED',
      'SALARY_COMPONENT_DEACTIVATED',
    ]);
    expect(audits[1]).toMatchObject({
      oldValue: expect.objectContaining({ isActive: true }),
      newValue: expect.objectContaining({ isActive: false }),
    });
  });

  it('logs structure create, edit, delete and structure-component changes', async () => {
    await service.createStructure(
      { companyId: 'company-1', code: 'S2', name: 'S2', effectiveFrom: '2026-04-01' } as any,
      'u-hr'
    );
    await service.updateStructure('struct-1', { name: 'Standard v2' } as any, 'u-hr');
    prisma.salaryStructureComponent.findUnique.mockResolvedValueOnce(null);
    await service.addComponentToStructure(
      'struct-1',
      { componentId: 'comp-1', fixedAmount: 2000 } as any,
      'u-hr'
    );
    prisma.salaryStructureComponent.findUnique.mockResolvedValue({
      structureId: 'struct-1',
      componentId: 'comp-1',
      fixedAmount: 1000,
    });
    await service.updateStructureComponent(
      'struct-1',
      'comp-1',
      { componentId: 'comp-1', fixedAmount: 2500 } as any,
      'u-hr'
    );
    await service.removeComponentFromStructure('struct-1', 'comp-1', 'u-hr');
    await service.deleteStructure('struct-1', 'u-hr');

    expect(audits.map(a => a.action)).toEqual([
      'SALARY_STRUCTURE_CREATED',
      'SALARY_STRUCTURE_UPDATED',
      'SALARY_STRUCTURE_COMPONENT_ADDED',
      'SALARY_STRUCTURE_COMPONENT_UPDATED',
      'SALARY_STRUCTURE_COMPONENT_REMOVED',
      'SALARY_STRUCTURE_DEACTIVATED',
    ]);
    expect(audits.every(a => a.userId === 'u-hr' && a.companyId === 'company-1')).toBe(true);
    expect(audits[3]).toMatchObject({
      oldValue: expect.objectContaining({ fixedAmount: 1000 }),
      newValue: expect.objectContaining({ fixedAmount: 2500 }),
    });
  });

  it('logs an employee salary change with the previous salary and the reason', async () => {
    // The structure lookup is skipped when no structureId is sent.
    await service.assignSalary(
      {
        employeeId: 'emp-1',
        annualCTC: 720000,
        monthlyGross: 60000,
        effectiveFrom: '2026-04-01',
        revisionReason: 'Annual increment',
      } as any,
      'company-1',
      'u-hr'
    );

    expect(audits).toEqual([
      expect.objectContaining({
        action: 'EMPLOYEE_SALARY_ASSIGNED',
        entityType: 'EMPLOYEE_SALARY',
        entityId: 'sal-new',
        companyId: 'company-1',
        userId: 'u-hr',
        oldValue: expect.objectContaining({ id: 'sal-old', monthlyGross: 50000 }),
        newValue: expect.objectContaining({ monthlyGross: 60000, reason: 'Annual increment' }),
      }),
    ]);
  });

  it('logs an employee salary record edit', async () => {
    await service.updateEmployeeSalary('sal-1', { monthlyGross: 55000 } as any, 'company-1', 'u-hr');

    expect(audits).toEqual([
      expect.objectContaining({
        action: 'EMPLOYEE_SALARY_UPDATED',
        entityId: 'sal-1',
        userId: 'u-hr',
        oldValue: expect.objectContaining({ monthlyGross: 50000 }),
        newValue: expect.objectContaining({ monthlyGross: 55000 }),
      }),
    ]);
  });
});
