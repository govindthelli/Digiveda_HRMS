import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { NotFoundException } from '@nestjs/common';
import { PayrollStatus } from '@prisma/client';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { permissionAliases } from '../../common/authorization/permission-compat';
import { AuthorizationService } from '../../common/authorization/authorization.service';
import {
  getHandlerHttpMethod,
  getHandlerRoutePath,
  normalizePermissionCode,
  resolvePermissionAction,
} from '../../common/utils/access-control.util';
import { PayrollController } from './payroll.controller';
import { PayrollLegacyController } from './payroll-legacy.controller';
import { PAYROLL_PERMISSIONS } from './payroll-governance';

const MAKER_CHECKER_PERMISSIONS = ['payroll.run.approve', 'payroll.run.pay'];

const GOVERNANCE_MIGRATION = path.join(
  __dirname,
  '../../../prisma/migrations/20261118120000_payroll_governance/migration.sql'
);

/** role codes per permission, from every `('code', 'ROLE', 'SCOPE')` tuple in the migration. */
const seededGrants = () => {
  const sql = fs.readFileSync(GOVERNANCE_MIGRATION, 'utf8');
  const grants = new Map<string, Set<string>>();
  for (const [, code, role] of sql.matchAll(/\('(payroll\.[a-z.]+)',\s*'([A-Z_&]+)',\s*'[A-Z]+'\)/g)) {
    if (!grants.has(code)) grants.set(code, new Set());
    grants.get(code)!.add(role);
  }
  return grants;
};

const routeHandlers = (controller: { prototype: Record<string, unknown> }) =>
  Object.getOwnPropertyNames(controller.prototype)
    .filter(name => name !== 'constructor')
    .map(name => ({ name, handler: controller.prototype[name] as object }))
    .filter(({ handler }) => typeof handler === 'function' && getHandlerHttpMethod(handler));

describe('Payroll route permissions', () => {
  const controllers = [
    { name: 'PayrollController', type: PayrollController },
    { name: 'PayrollLegacyController', type: PayrollLegacyController },
  ];

  for (const { name, type } of controllers) {
    describe(name, () => {
      const handlers = routeHandlers(type as any);

      it('has routes to check', () => {
        expect(handlers.length).toBeGreaterThan(0);
      });

      it.each(handlers.map(h => [h.name, h.handler] as const))(
        '%s declares a payroll.* permission that the legacy grant still satisfies',
        (_handlerName, handler) => {
          const declared: string[] = Reflect.getMetadata(PERMISSIONS_KEY, handler) || [];
          expect(declared).toHaveLength(1);
          expect(PAYROLL_PERMISSIONS).toContain(declared[0]);
          if (MAKER_CHECKER_PERMISSIONS.includes(declared[0])) {
            return;
          }

          const inferredLegacy = `payroll:${resolvePermissionAction(
            getHandlerHttpMethod(handler),
            getHandlerRoutePath(handler)
          )}`;
          const aliases = permissionAliases(declared[0]).map(normalizePermissionCode);
          expect(aliases).toContain(normalizePermissionCode(inferredLegacy));
        }
      );
    });
  }

  it('seeds every payroll permission in the governance migration', () => {
    const sql = fs.readFileSync(
      path.join(
        __dirname,
        '../../../prisma/migrations/20261118120000_payroll_governance/migration.sql'
      ),
      'utf8'
    );
    for (const code of PAYROLL_PERMISSIONS) {
      expect(sql).toContain(`'${code}'`);
    }
  });
});

describe('Payroll approve and pay grants', () => {
  // Payroll codes each role holds in the dev database on 2026-11-18.
  const heldInDevDb: Record<string, string[]> = {
    HR_ADMIN: [
      'payroll:create', 'payroll:read', 'payroll:update',
      'payroll.run.read', 'payroll.run.simulate', 'payroll.payslip.read', 'payroll.payslip.email',
      'payroll.template.read', 'payroll.template.manage', 'payroll.statutory.read',
      'payroll.statutory.manage', 'payroll.pf.request', 'payroll.pf.read', 'payroll.pf.manage',
      'payroll.fnf.read', 'payroll.fnf.create', 'payroll.fnf.manage',
    ],
    HR_MANAGER: [],
    MANAGER: ['payroll:read', 'payroll.payslip.read'],
    EMPLOYEE: [
      'payroll:read', 'payroll:update', 'payroll.payslip.read', 'payroll.payslip.email',
      'payroll.pf.request', 'payroll.fnf.read',
    ],
  };
  const authz = new AuthorizationService(undefined as any);
  const actorWith = (permissions: string[]) => ({ userId: 'u-1', permissions }) as any;

  it.each(MAKER_CHECKER_PERMISSIONS)('the seed grants %s only to SUPER_ADMIN and FINANCE_ADMIN', code => {
    expect([...(seededGrants().get(code) ?? [])].sort()).toEqual(['FINANCE_ADMIN', 'SUPER_ADMIN']);
  });

  it.each(['HR_ADMIN', 'HR_MANAGER', 'MANAGER'])('the seed gives %s neither approve nor pay', role => {
    const grants = seededGrants();
    for (const code of MAKER_CHECKER_PERMISSIONS) {
      expect(grants.get(code)?.has(role) ?? false).toBe(false);
    }
  });

  it.each(MAKER_CHECKER_PERMISSIONS)('no legacy payroll:* grant satisfies %s', code => {
    const aliases = permissionAliases(code).map(normalizePermissionCode);
    for (const legacy of ['payroll:read', 'payroll:create', 'payroll:update', 'payroll:delete']) {
      expect(aliases).not.toContain(normalizePermissionCode(legacy));
    }
  });

  it.each(Object.entries(heldInDevDb))(
    '%s with its current database grants cannot approve or pay',
    (_role, permissions) => {
      for (const code of MAKER_CHECKER_PERMISSIONS) {
        expect(authz.hasPermission(actorWith(permissions), code)).toBe(false);
      }
    }
  );

  it('FINANCE_ADMIN keeps approve and pay through its explicit grants', () => {
    const financeAdmin = actorWith(['payroll:update', ...MAKER_CHECKER_PERMISSIONS]);
    for (const code of MAKER_CHECKER_PERMISSIONS) {
      expect(authz.hasPermission(financeAdmin, code)).toBe(true);
    }
  });
});

describe('Payroll controller payslip visibility and new routes', () => {
  let service: Record<string, jest.Mock>;
  let prisma: any;
  let controller: PayrollController;

  const employeeReq = { user: { id: 'user-emp', role: { code: 'EMPLOYEE' } } } as any;
  const hrReq = {
    user: { id: 'user-hr', role: { code: 'HR_ADMIN' }, companyId: 'company-1' },
  } as any;

  beforeEach(() => {
    service = {
      findEmployeePayslips: jest.fn().mockResolvedValue([]),
      findPayslipById: jest.fn(),
      approvePayroll: jest.fn(),
      markAsPaid: jest.fn(),
      requestPayrollUnlock: jest.fn(),
      approvePayrollUnlock: jest.fn(),
      cancelPayroll: jest.fn(),
      lockPayroll: jest.fn(),
    };
    prisma = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'emp-1' }),
        findUnique: jest.fn().mockResolvedValue({ companyId: 'company-1' }),
      },
    };
    controller = new PayrollController(service as any, prisma);
  });

  it('my-payslips asks for released payslips only', async () => {
    await controller.getMyPayslips(employeeReq, 2026);
    expect(service.findEmployeePayslips).toHaveBeenCalledWith('emp-1', 2026, {
      releasedOnly: true,
    });
  });

  it('legacy GET /payslips asks for released payslips only', async () => {
    const legacy = new PayrollLegacyController(service as any, prisma);
    await legacy.getMyPayslipsLegacy(employeeReq, 2026);
    expect(service.findEmployeePayslips).toHaveBeenCalledWith('emp-1', 2026, {
      releasedOnly: true,
    });
  });

  it('HR view of an employee still sees every payslip', async () => {
    await controller.findEmployeePayslips('emp-1', hrReq, 2026);
    expect(service.findEmployeePayslips).toHaveBeenCalledWith('emp-1', 2026);
  });

  it.each([PayrollStatus.PROCESSED, PayrollStatus.DRAFT, PayrollStatus.CANCELLED])(
    'hides an own payslip from a %s run when opened by id',
    async status => {
      service.findPayslipById.mockResolvedValue({
        id: 'ps-1',
        employeeId: 'emp-1',
        payrollRun: { status },
      });
      await expect(controller.findPayslipById('ps-1', employeeReq)).rejects.toThrow(
        NotFoundException
      );
    }
  );

  it('shows an own payslip from an APPROVED run', async () => {
    const payslip = { id: 'ps-1', employeeId: 'emp-1', payrollRun: { status: 'APPROVED' } };
    service.findPayslipById.mockResolvedValue(payslip);
    await expect(controller.findPayslipById('ps-1', employeeReq)).resolves.toBe(payslip);
  });

  it('HR can open an unreleased payslip by id', async () => {
    const payslip = { id: 'ps-1', employeeId: 'emp-1', payrollRun: { status: 'PROCESSED' } };
    service.findPayslipById.mockResolvedValue(payslip);
    await expect(controller.findPayslipById('ps-1', hrReq)).resolves.toBe(payslip);
  });

  it('passes the acting user and override reason to approve and pay', async () => {
    const req = { user: { id: 'u-1', role: { code: 'SUPER_ADMIN' } } } as any;
    await controller.approvePayroll('run-1', req, { overrideReason: 'cover' });
    await controller.markAsPaid('run-1', req, {});
    expect(service.approvePayroll).toHaveBeenCalledWith(
      'run-1',
      { userId: 'u-1', roleCode: 'SUPER_ADMIN', isSuperAdmin: false },
      'cover'
    );
    expect(service.markAsPaid).toHaveBeenCalledWith(
      'run-1',
      { userId: 'u-1', roleCode: 'SUPER_ADMIN', isSuperAdmin: false },
      undefined
    );
  });

  it('routes unlock request and approval with the acting user', async () => {
    const req = { user: { id: 'u-2', role: { code: 'FINANCE_ADMIN' } } } as any;
    await controller.requestPayrollUnlock('run-1', req, { reason: 'Missed joiners' });
    await controller.approvePayrollUnlock('run-1', req);
    expect(service.requestPayrollUnlock).toHaveBeenCalledWith('run-1', 'u-2', 'Missed joiners');
    expect(service.approvePayrollUnlock).toHaveBeenCalledWith('run-1', 'u-2');
  });
});
