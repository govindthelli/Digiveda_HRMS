import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PayrollStatus } from '@prisma/client';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { EmailPayslipDto } from './dto';
import { PayrollService } from './payroll.service';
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
const HIERARCHY_ONLY_PERMISSIONS = [
  'payroll.run.submit',
  'payroll.run.verify',
  'payroll.run.create',
  'payroll.run.process',
  'payroll.run.simulate',
  'payroll.run.correct',
  'payroll.run.lock',
];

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
          if (
            MAKER_CHECKER_PERMISSIONS.includes(declared[0]) ||
            HIERARCHY_ONLY_PERMISSIONS.includes(declared[0])
          ) {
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

  it('seeds every payroll permission in governance or hierarchy migrations', () => {
    const migrationSql = [
      '20261118120000_payroll_governance',
      '20261203120000_payroll_approval_hierarchy',
    ].map(dir =>
      fs.readFileSync(
        path.join(__dirname, '../../../prisma/migrations', dir, 'migration.sql'),
        'utf8'
      )
    );
    for (const code of PAYROLL_PERMISSIONS) {
      expect(migrationSql.some(sql => sql.includes(`'${code}'`))).toBe(true);
    }
  });
});

describe('Payroll approve and pay grants', () => {
  // Payroll codes each role holds in the dev database on 2026-11-18.
  const heldInDevDb: Record<string, string[]> = {
    HR_ADMIN: [
      'payroll:create', 'payroll:read', 'payroll:update',
      'payroll.run.read', 'payroll.payslip.read', 'payroll.payslip.email',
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

  it('HR_ADMIN broad payroll:create/update grants do not satisfy create, process, or simulate', () => {
    const hrAdmin = actorWith(heldInDevDb.HR_ADMIN);
    for (const code of [
      'payroll.run.create',
      'payroll.run.process',
      'payroll.run.simulate',
    ]) {
      expect(authz.hasPermission(hrAdmin, code)).toBe(false);
    }
  });

  it('HR_MANAGER with explicit create/process grants can prepare payroll', () => {
    const preparer = actorWith(['payroll.run.create', 'payroll.run.process']);
    expect(authz.hasPermission(preparer, 'payroll.run.create')).toBe(true);
    expect(authz.hasPermission(preparer, 'payroll.run.process')).toBe(true);
  });

  it('payroll.run.read does not satisfy statutory or PF reads', () => {
    const preparer = actorWith(['payroll.run.read']);
    expect(authz.hasPermission(preparer, 'payroll.statutory.read')).toBe(false);
    expect(authz.hasPermission(preparer, 'payroll.pf.read')).toBe(false);
    expect(authz.hasPermission(preparer, 'payroll.statutory.manage')).toBe(false);
    expect(authz.hasPermission(preparer, 'payroll.pf.manage')).toBe(false);
    expect(authz.hasPermission(actorWith(['payroll.statutory.read']), 'payroll.statutory.read')).toBe(
      true
    );
    expect(authz.hasPermission(preparer, 'payroll.run.approve')).toBe(false);
    expect(authz.hasPermission(preparer, 'payroll.run.pay')).toBe(false);
  });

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
    controller = new PayrollController(service as any, prisma, {} as any);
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

describe('Payslip email: who may send it', () => {
  const guard = new RolesGuard(new Reflector(), {} as any);
  const contextFor = (roleCode: string) =>
    ({
      getHandler: () => PayrollController.prototype.emailPayslip,
      getClass: () => PayrollController,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: 'user-1', role: { code: roleCode } },
          method: 'POST',
          url: '/payroll/payslips/ps-1/email',
        }),
      }),
    }) as any;

  it('declares the payroll roles and the payslip email permission', () => {
    const handler = PayrollController.prototype.emailPayslip;
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
      'EMPLOYEE',
      'HR_ADMIN',
      'FINANCE_ADMIN',
      'SUPER_ADMIN',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['payroll.payslip.email']);
  });

  it.each(['EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'])('%s passes the role gate', async role => {
    await expect(guard.canActivate(contextFor(role))).resolves.toBe(true);
  });

  it.each(['MANAGER', 'FINANCE_MANAGER', 'HR_MANAGER', 'RECRUITER', 'ADMIN'])(
    '%s is refused with 403',
    async role => {
      await expect(guard.canActivate(contextFor(role))).rejects.toBeInstanceOf(ForbiddenException);
    }
  );
});

describe('Payslip email: controller checks', () => {
  let service: Record<string, jest.Mock>;
  let prisma: any;
  let controller: PayrollController;

  const employeeReq = { user: { id: 'user-emp', role: { code: 'EMPLOYEE' } } } as any;
  const hrReq = {
    user: { id: 'user-hr', role: { code: 'HR_ADMIN' }, companyId: 'company-1' },
  } as any;
  const dto = {
    to: 'asha.rao@acme.test',
    password: 'pdf-pass',
    templateCode: 'DEFAULT_IN',
    languageCode: 'en-US',
  };

  beforeEach(() => {
    service = {
      findPayslipById: jest.fn(),
      sendPayslipByEmail: jest.fn().mockResolvedValue({ payslipId: 'ps-1' }),
    };
    prisma = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'emp-1' }),
        findUnique: jest.fn().mockResolvedValue({ companyId: 'company-1' }),
      },
    };
    controller = new PayrollController(service as any, prisma, {} as any);
  });

  it("refuses an employee emailing someone else's payslip", async () => {
    service.findPayslipById.mockResolvedValue({
      id: 'ps-2',
      employeeId: 'emp-2',
      payrollRun: { status: PayrollStatus.PAID },
    });

    await expect(controller.emailPayslip('ps-2', employeeReq, dto)).rejects.toBeInstanceOf(
      ForbiddenException
    );
    expect(service.sendPayslipByEmail).not.toHaveBeenCalled();
  });

  it.each([PayrollStatus.DRAFT, PayrollStatus.PROCESSED, PayrollStatus.CANCELLED])(
    'reports an own payslip from a %s run as not found',
    async status => {
      service.findPayslipById.mockResolvedValue({
        id: 'ps-1',
        employeeId: 'emp-1',
        payrollRun: { status },
      });

      await expect(controller.emailPayslip('ps-1', employeeReq, dto)).rejects.toBeInstanceOf(
        NotFoundException
      );
      expect(service.sendPayslipByEmail).not.toHaveBeenCalled();
    }
  );

  it('limits an employee to the work email on file', async () => {
    service.findPayslipById.mockResolvedValue({
      id: 'ps-1',
      employeeId: 'emp-1',
      payrollRun: { status: PayrollStatus.APPROVED },
    });

    await controller.emailPayslip('ps-1', employeeReq, dto);

    expect(service.sendPayslipByEmail).toHaveBeenCalledWith('ps-1', {
      ...dto,
      recipientScope: 'WORK_EMAIL',
    });
  });

  it('lets payroll admins use any address on file, but not another company', async () => {
    service.findPayslipById.mockResolvedValue({
      id: 'ps-1',
      employeeId: 'emp-1',
      payrollRun: { status: PayrollStatus.PAID },
    });

    await controller.emailPayslip('ps-1', hrReq, dto);
    expect(service.sendPayslipByEmail).toHaveBeenCalledWith('ps-1', {
      ...dto,
      recipientScope: 'ON_FILE',
    });

    service.sendPayslipByEmail.mockClear();
    prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-2' });
    await expect(controller.emailPayslip('ps-1', hrReq, dto)).rejects.toBeInstanceOf(
      NotFoundException
    );
    expect(service.sendPayslipByEmail).not.toHaveBeenCalled();
  });

  it('rejects a malformed address and a client-chosen recipient scope', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const metadata = { type: 'body' as const, metatype: EmailPayslipDto };

    await expect(pipe.transform({ to: 'not-an-email' }, metadata)).rejects.toBeInstanceOf(
      BadRequestException
    );
    await expect(
      pipe.transform({ to: 'asha.rao@acme.test', recipientScope: 'ON_FILE' }, metadata)
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ to: 'asha.rao@acme.test' }, metadata)).resolves.toEqual(
      expect.objectContaining({ to: 'asha.rao@acme.test' })
    );
  });
});

describe('Payslip email: service checks', () => {
  let service: PayrollService;
  let prisma: any;
  let emailService: { sendEmail: jest.Mock };
  let generatePdf: jest.SpyInstance;

  const payslip = (overrides: Record<string, unknown> = {}) => ({
    id: 'ps-1',
    employeeId: 'emp-1',
    month: 10,
    year: 2026,
    reversedAt: null,
    payrollRun: { status: PayrollStatus.APPROVED },
    employee: { workEmail: 'Asha.Rao@acme.test', personalEmail: 'asha@gmail.test' },
    ...overrides,
  });

  beforeEach(() => {
    prisma = { payslip: { update: jest.fn().mockResolvedValue({}) } };
    emailService = {
      sendEmail: jest.fn().mockResolvedValue({
        success: true,
        messageId: 'm-1',
        timestamp: new Date(),
        recipientCount: 1,
        sentCount: 1,
      }),
    };
    service = new PayrollService(
      prisma,
      emailService as any,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any
    );
    generatePdf = jest
      .spyOn(service as any, 'generatePayslipPdf')
      .mockResolvedValue({ fileName: 'payslip.pdf', buffer: Buffer.from('%PDF') });
  });

  const useSlip = (overrides: Record<string, unknown> = {}) =>
    jest.spyOn(service, 'findPayslipById').mockResolvedValue(payslip(overrides) as any);

  it('sends to the work email by default, as a single recipient', async () => {
    useSlip();

    const result = await service.sendPayslipByEmail('ps-1');

    expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
    expect(emailService.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'Asha.Rao@acme.test' })
    );
    expect(result.to).toBe('Asha.Rao@acme.test');
    expect(prisma.payslip.update).toHaveBeenCalledWith({
      where: { id: 'ps-1' },
      data: { emailDeliveredAt: expect.any(Date) },
    });
  });

  it.each([
    ['an arbitrary address', 'attacker@evil.test'],
    ["the employee's self-edited personal email", 'asha@gmail.test'],
  ])('self-service refuses %s', async (_label, to) => {
    useSlip();

    await expect(
      service.sendPayslipByEmail('ps-1', { to, recipientScope: 'WORK_EMAIL' })
    ).rejects.toThrow('Payslips can be emailed only to your work email on file');
    expect(emailService.sendEmail).not.toHaveBeenCalled();
    expect(generatePdf).not.toHaveBeenCalled();
  });

  it('self-service refuses when no work email is on file', async () => {
    useSlip({ employee: { workEmail: null, personalEmail: 'asha@gmail.test' } });

    await expect(
      service.sendPayslipByEmail('ps-1', { recipientScope: 'WORK_EMAIL' })
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('payroll admins may use the personal email on file (case-insensitive)', async () => {
    useSlip();

    await service.sendPayslipByEmail('ps-1', { to: 'ASHA@GMAIL.TEST', recipientScope: 'ON_FILE' });

    expect(emailService.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'asha@gmail.test' })
    );
  });

  it('payroll admins cannot send to an address that is not on file', async () => {
    useSlip();

    await expect(
      service.sendPayslipByEmail('ps-1', { to: 'attacker@evil.test', recipientScope: 'ON_FILE' })
    ).rejects.toThrow("Recipient must be the employee's work or personal email on file");
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    PayrollStatus.DRAFT,
    PayrollStatus.PROCESSING,
    PayrollStatus.PROCESSED,
    PayrollStatus.CANCELLED,
  ])('refuses a payslip from a %s run, even for payroll admins', async status => {
    useSlip({ payrollRun: { status } });

    await expect(
      service.sendPayslipByEmail('ps-1', { recipientScope: 'ON_FILE' })
    ).rejects.toThrow('A payslip can be emailed only after its payroll run is approved or paid');
    expect(generatePdf).not.toHaveBeenCalled();
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('fails closed when the run is missing', async () => {
    useSlip({ payrollRun: null });

    await expect(
      service.sendPayslipByEmail('ps-1', { recipientScope: 'ON_FILE' })
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('refuses a reversed payslip', async () => {
    useSlip({ payrollRun: { status: PayrollStatus.PAID }, reversedAt: new Date() });

    await expect(
      service.sendPayslipByEmail('ps-1', { recipientScope: 'ON_FILE' })
    ).rejects.toThrow('A reversed payslip cannot be emailed');
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('does not record delivery when the provider rejects the message', async () => {
    useSlip();
    emailService.sendEmail.mockResolvedValue({
      success: false,
      error: 'mailbox unavailable',
      timestamp: new Date(),
    });

    await expect(service.sendPayslipByEmail('ps-1')).rejects.toThrow('mailbox unavailable');
    expect(prisma.payslip.update).not.toHaveBeenCalled();
  });
});
