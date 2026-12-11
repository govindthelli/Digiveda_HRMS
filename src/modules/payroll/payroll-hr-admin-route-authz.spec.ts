import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { EXACT_ROLES_KEY } from '../../common/decorators/exact-roles.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PayrollController } from './payroll.controller';

/** Org seed used by seed-org-hierarchy.ts — HR_ADMIN inherits HR_MANAGER here. */
const MATRIX_COMPANY_SETTINGS = {
  module25: {
    systemAdministration: {
      roleHierarchy: {
        HR_ADMIN: ['HR_MANAGER', 'L&D_MANAGER', 'EMPLOYEE'],
        HR_MANAGER: ['EMPLOYEE'],
      },
    },
  },
};

const heldInDevDbHrAdmin = [
  'payroll:read',
  'payroll:update',
  'payroll:create',
  'payroll.run.read',
  'payroll.run.verify',
  'payroll.run.pay',
  'payroll.template.manage',
  'payroll.statutory.manage',
];

const hrManagerPreparer = ['payroll.run.create', 'payroll.run.process', 'payroll.run.read'];

const makeContext = (handler: object, user: Record<string, unknown>) =>
  ({
    getHandler: () => handler,
    getClass: () => PayrollController,
    switchToHttp: () => ({
      getRequest: () => ({
        user,
        method: 'POST',
        url: '/payroll/runs',
        employee: { companyId: 'company-1' },
      }),
    }),
  }) as any;

const makeUser = (roleCode: string, permissions: string[]) => ({
  id: `user-${roleCode}`,
  role: { code: roleCode, name: roleCode },
  employee: { companyId: 'company-1' },
  permissions,
});

describe('Payroll preparer routes deny HR_ADMIN (maker-checker)', () => {
  const reflector = new Reflector();
  let rolesGuard: RolesGuard;
  let permissionsGuard: PermissionsGuard;
  let prisma: { company: { findUnique: jest.Mock }; runAsSystem: jest.Mock };

  beforeEach(() => {
    prisma = {
      company: {
        findUnique: jest.fn().mockResolvedValue({ settings: MATRIX_COMPANY_SETTINGS }),
      },
      runAsSystem: jest.fn((fn: () => Promise<unknown>) => fn()),
    };
    rolesGuard = new RolesGuard(reflector, prisma as any);
    permissionsGuard = new PermissionsGuard(reflector, undefined, prisma as any);
  });

  const denyCases: Array<[string, object]> = [
    ['createPayrollRun', PayrollController.prototype.createPayrollRun],
    ['processPayroll', PayrollController.prototype.processPayroll],
    ['saveBulkCorrections', PayrollController.prototype.saveBulkCorrections],
    ['simulatePayroll', PayrollController.prototype.simulatePayroll],
    ['lockPayroll', PayrollController.prototype.lockPayroll],
  ];

  it.each(denyCases)('HR_ADMIN is denied on %s (role + permission gates)', async (_name, handler) => {
    expect(Reflect.getMetadata(EXACT_ROLES_KEY, handler)).toBe(true);
    const user = makeUser('HR_ADMIN', heldInDevDbHrAdmin);
    const ctx = makeContext(handler, user);
    await expect(rolesGuard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(permissionsGuard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    ['createPayrollRun', PayrollController.prototype.createPayrollRun],
    ['processPayroll', PayrollController.prototype.processPayroll],
  ])('HR_MANAGER passes %s with explicit preparer grants', async (_name, handler) => {
    const user = makeUser('HR_MANAGER', hrManagerPreparer);
    const ctx = makeContext(handler, user);
    prisma.runAsSystem.mockImplementation((fn: () => Promise<unknown>) => fn());
    await expect(rolesGuard.canActivate(ctx)).resolves.toBe(true);
    await expect(permissionsGuard.canActivate(ctx)).resolves.toBe(true);
  });

  it('HR_ADMIN may read a payroll run', async () => {
    const handler = PayrollController.prototype.findPayrollRunById;
    const user = makeUser('HR_ADMIN', ['payroll.run.read', 'payroll:read']);
    const ctx = makeContext(handler, user);
    await expect(rolesGuard.canActivate(ctx)).resolves.toBe(true);
    await expect(permissionsGuard.canActivate(ctx)).resolves.toBe(true);
  });

  it('HR_ADMIN may call hr-verify with payroll.run.verify only', async () => {
    const handler = PayrollController.prototype.verifyPayrollRun;
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['HR_ADMIN']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['payroll.run.verify']);
    const user = makeUser('HR_ADMIN', ['payroll.run.verify']);
    const ctx = makeContext(handler, user);
    await expect(rolesGuard.canActivate(ctx)).resolves.toBe(true);
    await expect(permissionsGuard.canActivate(ctx)).resolves.toBe(true);
  });

  it('HR_ADMIN cannot mark paid even with payroll.run.pay', async () => {
    const handler = PayrollController.prototype.markAsPaid;
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['SUPER_ADMIN', 'FINANCE_ADMIN']);
    expect(Reflect.getMetadata(EXACT_ROLES_KEY, handler)).toBe(true);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['payroll.run.pay']);
    const user = makeUser('HR_ADMIN', ['payroll.run.pay']);
    const ctx = makeContext(handler, user);
    await expect(rolesGuard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('FINANCE_ADMIN may mark paid with payroll.run.pay', async () => {
    const handler = PayrollController.prototype.markAsPaid;
    const user = makeUser('FINANCE_ADMIN', ['payroll.run.pay']);
    const ctx = makeContext(handler, user);
    await expect(rolesGuard.canActivate(ctx)).resolves.toBe(true);
    await expect(permissionsGuard.canActivate(ctx)).resolves.toBe(true);
  });
});