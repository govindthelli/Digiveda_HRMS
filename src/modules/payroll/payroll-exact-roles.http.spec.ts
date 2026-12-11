import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';
import { PayrollApprovalService } from './payroll-approval.service';
import { PrismaService } from '../../common/prisma';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const RUN_PROCESSED = '22222222-2222-4222-8222-222222222222';
const RUN_SUBMITTED = '33333333-3333-4333-8333-333333333333';
const RUN_APPROVED = '44444444-4444-4444-8444-444444444444';

const MATRIX_COMPANY_SETTINGS = {
  module25: {
    systemAdministration: {
      roleHierarchy: {
        HR_ADMIN: ['HR_MANAGER', 'L&D_MANAGER', 'EMPLOYEE'],
        HR_MANAGER: ['EMPLOYEE'],
        SUPER_ADMIN: ['ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN', 'MANAGER', 'EMPLOYEE'],
        FINANCE_ADMIN: ['FINANCE_MANAGER', 'EMPLOYEE'],
      },
    },
  },
};

const PERMS: Record<string, string[]> = {
  SUPER_ADMIN: [
    'payroll.run.lock',
    'payroll.run.unlock',
    'payroll.run.pay',
    'payroll.run.reverse',
    'payroll.run.cancel',
    'payroll.bankfile.generate',
    'payroll.run.approve',
  ],
  FINANCE_ADMIN: [
    'payroll.run.lock',
    'payroll.run.unlock',
    'payroll.run.cancel',
    'payroll.bankfile.generate',
    'payroll.run.pay',
  ],
  HR_ADMIN: ['payroll.run.verify', 'payroll.run.pay', 'payroll.run.approve'],
  HR_MANAGER: ['payroll.run.submit', 'payroll.run.read'],
  FINANCE_MANAGER: ['payroll.bankfile.generate'],
};

describe('Payroll @ExactRoles HTTP (allowed vs denied)', () => {
  let app: INestApplication;

  const payrollService = {
    lockPayroll: jest.fn().mockResolvedValue({ id: RUN_PROCESSED, status: 'LOCKED' }),
    approvePayrollUnlock: jest.fn().mockResolvedValue({ id: RUN_PROCESSED, status: 'DRAFT' }),
    markAsPaid: jest.fn().mockResolvedValue({ id: RUN_APPROVED, status: 'PAID' }),
    reversePayroll: jest.fn().mockResolvedValue({ id: RUN_APPROVED, status: 'DRAFT' }),
    cancelPayroll: jest.fn().mockResolvedValue({ id: RUN_PROCESSED, status: 'CANCELLED' }),
    generateBankDisbursementFile: jest.fn().mockResolvedValue({ fileName: 'bank.txt', content: 'x' }),
  };

  const payrollApprovalService = {
    verify: jest.fn().mockResolvedValue({ id: RUN_SUBMITTED, status: 'HR_ADMIN_APPROVED' }),
    reject: jest.fn().mockResolvedValue({ id: RUN_SUBMITTED, status: 'PROCESSED' }),
  };

  const prisma = {
    company: {
      findUnique: jest.fn().mockResolvedValue({ settings: MATRIX_COMPANY_SETTINGS }),
    },
    runAsSystem: jest.fn((fn: () => Promise<unknown>) => fn()),
    rolePermission: { findMany: jest.fn().mockResolvedValue([]) },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PayrollController],
      providers: [
        { provide: PayrollService, useValue: payrollService },
        { provide: PayrollApprovalService, useValue: payrollApprovalService },
        { provide: PrismaService, useValue: prisma },
        RolesGuard,
        PermissionsGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalGuards(app.get(RolesGuard), app.get(PermissionsGuard));
    app.use((req: any, _res: any, next: () => void) => {
      const role = String(req.headers['x-test-role'] || '').toUpperCase();
      if (!role) {
        next();
        return;
      }
      req.user = {
        id: randomUUID(),
        role: { code: role, name: role },
        employee: { companyId: COMPANY_ID },
        permissions: PERMS[role] ?? [],
      };
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const expect2xx = (status: number) => {
    expect(status).toBeGreaterThanOrEqual(200);
    expect(status).toBeLessThan(300);
  };

  describe('SUPER_ADMIN explicit allow (not blocked by @ExactRoles)', () => {
    it.each([
      ['lock', 'post', `/payroll/runs/${RUN_PROCESSED}/lock`, {}, 'lockPayroll'],
      ['unlock', 'post', `/payroll/runs/${RUN_PROCESSED}/unlock`, {}, 'approvePayrollUnlock'],
      ['pay', 'post', `/payroll/runs/${RUN_APPROVED}/pay`, {}, 'markAsPaid'],
      ['reverse', 'post', `/payroll/runs/${RUN_APPROVED}/reverse`, { reason: 'test reverse' }, 'reversePayroll'],
      ['cancel', 'post', `/payroll/runs/${RUN_PROCESSED}/cancel`, { reason: 'test cancel' }, 'cancelPayroll'],
      [
        'bank-file',
        'post',
        `/payroll/runs/${RUN_APPROVED}/bank-file`,
        { mode: 'NEFT' },
        'generateBankDisbursementFile',
      ],
    ] as const)('%s returns 2xx', async (_label, method, path, body, serviceMethod) => {
      const agent = request(app.getHttpServer());
      const res =
        method === 'post'
          ? await agent.post(path).set('x-test-role', 'SUPER_ADMIN').send(body)
          : await agent.get(path).set('x-test-role', 'SUPER_ADMIN');
      expect2xx(res.status);
      expect((payrollService as any)[serviceMethod]).toHaveBeenCalled();
    });
  });

  describe('FINANCE_ADMIN on finance mutators', () => {
    it.each([
      ['lock', `/payroll/runs/${RUN_PROCESSED}/lock`, 'lockPayroll'],
      ['unlock', `/payroll/runs/${RUN_PROCESSED}/unlock`, 'approvePayrollUnlock'],
      ['cancel', `/payroll/runs/${RUN_PROCESSED}/cancel`, 'cancelPayroll'],
      ['bank-file', `/payroll/runs/${RUN_APPROVED}/bank-file`, 'generateBankDisbursementFile'],
    ] as const)('%s allowed', async (_label, path, serviceMethod) => {
      const body =
        path.endsWith('/cancel') ? { reason: 'draft cancel' } : path.endsWith('/bank-file') ? { mode: 'NEFT' } : {};
      const res = await request(app.getHttpServer())
        .post(path)
        .set('x-test-role', 'FINANCE_ADMIN')
        .send(body);
      expect2xx(res.status);
      expect((payrollService as any)[serviceMethod]).toHaveBeenCalled();
    });

    it('pay allowed', async () => {
      const res = await request(app.getHttpServer())
        .post(`/payroll/runs/${RUN_APPROVED}/pay`)
        .set('x-test-role', 'FINANCE_ADMIN')
        .send({});
      expect2xx(res.status);
      expect(payrollService.markAsPaid).toHaveBeenCalled();
    });

    it('reverse denied', async () => {
      const res = await request(app.getHttpServer())
        .post(`/payroll/runs/${RUN_APPROVED}/reverse`)
        .set('x-test-role', 'FINANCE_ADMIN')
        .send({ reason: 'nope' });
      expect(res.status).toBe(403);
      expect(payrollService.reversePayroll).not.toHaveBeenCalled();
    });
  });

  describe('HR_ADMIN on verifier / payer / reject', () => {
    it('hr-verify allowed', async () => {
      const res = await request(app.getHttpServer())
        .post(`/payroll/runs/${RUN_SUBMITTED}/hr-verify`)
        .set('x-test-role', 'HR_ADMIN')
        .send({});
      expect2xx(res.status);
      expect(payrollApprovalService.verify).toHaveBeenCalled();
    });

    it('pay denied even with payroll.run.pay', async () => {
      const res = await request(app.getHttpServer())
        .post(`/payroll/runs/${RUN_APPROVED}/pay`)
        .set('x-test-role', 'HR_ADMIN')
        .send({});
      expect(res.status).toBe(403);
      expect(payrollService.markAsPaid).not.toHaveBeenCalled();
    });

    it('hierarchy-reject allowed', async () => {
      const res = await request(app.getHttpServer())
        .post(`/payroll/runs/${RUN_SUBMITTED}/hierarchy-reject`)
        .set('x-test-role', 'HR_ADMIN')
        .send({ reason: 'reject back' });
      expect2xx(res.status);
      expect(payrollApprovalService.reject).toHaveBeenCalled();
    });

    it.each([
      ['lock', `/payroll/runs/${RUN_PROCESSED}/lock`],
      ['bank-file', `/payroll/runs/${RUN_APPROVED}/bank-file`],
      ['cancel', `/payroll/runs/${RUN_PROCESSED}/cancel`],
    ] as const)('%s denied despite inheriting FINANCE_ADMIN', async (_label, path) => {
      const body = path.endsWith('/cancel')
        ? { reason: 'x' }
        : path.endsWith('/bank-file')
          ? { mode: 'NEFT' }
          : {};
      const res = await request(app.getHttpServer())
        .post(path)
        .set('x-test-role', 'HR_ADMIN')
        .send(body);
      expect(res.status).toBe(403);
    });
  });

  it('HR_MANAGER cannot pay, hr-verify, or hierarchy-reject', async () => {
    const pay = await request(app.getHttpServer())
      .post(`/payroll/runs/${RUN_APPROVED}/pay`)
      .set('x-test-role', 'HR_MANAGER')
      .send({});
    expect(pay.status).toBe(403);

    const verify = await request(app.getHttpServer())
      .post(`/payroll/runs/${RUN_SUBMITTED}/hr-verify`)
      .set('x-test-role', 'HR_MANAGER')
      .send({});
    expect(verify.status).toBe(403);

    const reject = await request(app.getHttpServer())
      .post(`/payroll/runs/${RUN_SUBMITTED}/hierarchy-reject`)
      .set('x-test-role', 'HR_MANAGER')
      .send({ reason: 'mgr reject' });
    expect(reject.status).toBe(403);
    expect(payrollApprovalService.reject).not.toHaveBeenCalled();
  });
});