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
const RUN_DRAFT = '22222222-2222-4222-8222-222222222222';
const RUN_SUBMITTED = '33333333-3333-4333-8333-333333333333';
const RUN_APPROVED = '44444444-4444-4444-8444-444444444444';

const MATRIX_COMPANY_SETTINGS = {
  module25: {
    systemAdministration: {
      roleHierarchy: {
        HR_ADMIN: ['HR_MANAGER', 'L&D_MANAGER', 'EMPLOYEE'],
        HR_MANAGER: ['EMPLOYEE'],
        SUPER_ADMIN: ['ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN', 'MANAGER', 'EMPLOYEE'],
      },
    },
  },
};

const PERMS = {
  HR_MANAGER: [
    'payroll.run.create',
    'payroll.run.process',
    'payroll.run.read',
    'payroll.run.submit',
  ],
  HR_ADMIN: [
    'payroll:read',
    'payroll:update',
    'payroll:create',
    'payroll.run.read',
    'payroll.run.verify',
    'payroll.run.pay',
    'payroll.template.manage',
    'payroll.statutory.manage',
  ],
};

const createBody = {
  companyId: COMPANY_ID,
  month: 6,
  year: 2028,
  payPeriodStart: '2028-06-01',
  payPeriodEnd: '2028-06-30',
  payDate: '2028-06-30',
};

describe('Payroll maker-checker HTTP (supertest)', () => {
  let app: INestApplication;

  const payrollService = {
    createPayrollRun: jest.fn().mockResolvedValue({ id: RUN_DRAFT, status: 'DRAFT' }),
    queuePayrollProcessing: jest.fn().mockResolvedValue({ id: RUN_DRAFT, status: 'PROCESSING' }),
    findPayrollRunById: jest.fn().mockImplementation((id: string) =>
      Promise.resolve({
        id,
        companyId: COMPANY_ID,
        status: id === RUN_APPROVED ? 'APPROVED' : id === RUN_SUBMITTED ? 'SUBMITTED' : 'DRAFT',
      })
    ),
    markAsPaid: jest.fn().mockResolvedValue({ id: RUN_APPROVED, status: 'PAID' }),
  };

  const payrollApprovalService = {
    verify: jest.fn().mockResolvedValue({ id: RUN_SUBMITTED, status: 'HR_ADMIN_APPROVED' }),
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
      const userId = randomUUID();
      if (!role) {
        next();
        return;
      }
      req.user = {
        id: userId,
        role: { code: role, name: role },
        employee: { companyId: COMPANY_ID },
        permissions: PERMS[role as keyof typeof PERMS] ?? [],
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

  it('HR_MANAGER create returns 201', async () => {
    const res = await request(app.getHttpServer())
      .post('/payroll/runs')
      .set('x-test-role', 'HR_MANAGER')
      .send(createBody);
    expect(res.status).toBe(201);
    expect(payrollService.createPayrollRun).toHaveBeenCalled();
  });

  it('HR_MANAGER process returns 201', async () => {
    const res = await request(app.getHttpServer())
      .post(`/payroll/runs/${RUN_DRAFT}/process`)
      .set('x-test-role', 'HR_MANAGER')
      .send({ includeAttendance: false });
    expect(res.status).toBe(201);
    expect(payrollService.queuePayrollProcessing).toHaveBeenCalled();
  });

  it('HR_ADMIN create returns 403', async () => {
    const res = await request(app.getHttpServer())
      .post('/payroll/runs')
      .set('x-test-role', 'HR_ADMIN')
      .send(createBody);
    expect(res.status).toBe(403);
    expect(payrollService.createPayrollRun).not.toHaveBeenCalled();
  });

  it('HR_ADMIN process returns 403', async () => {
    const res = await request(app.getHttpServer())
      .post(`/payroll/runs/${RUN_DRAFT}/process`)
      .set('x-test-role', 'HR_ADMIN')
      .send({ includeAttendance: false });
    expect(res.status).toBe(403);
    expect(payrollService.queuePayrollProcessing).not.toHaveBeenCalled();
  });

  it('HR_ADMIN hr-verify succeeds on SUBMITTED run', async () => {
    const res = await request(app.getHttpServer())
      .post(`/payroll/runs/${RUN_SUBMITTED}/hr-verify`)
      .set('x-test-role', 'HR_ADMIN')
      .send({});
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);
    expect(payrollApprovalService.verify).toHaveBeenCalled();
  });

  it('HR_MANAGER hr-verify returns 403', async () => {
    const res = await request(app.getHttpServer())
      .post(`/payroll/runs/${RUN_SUBMITTED}/hr-verify`)
      .set('x-test-role', 'HR_MANAGER')
      .send({});
    expect(res.status).toBe(403);
    expect(payrollApprovalService.verify).not.toHaveBeenCalled();
  });

  it('HR_ADMIN pay succeeds on APPROVED run', async () => {
    const res = await request(app.getHttpServer())
      .post(`/payroll/runs/${RUN_APPROVED}/pay`)
      .set('x-test-role', 'HR_ADMIN')
      .send({});
    expect(res.status).toBeGreaterThanOrEqual(200);
    expect(res.status).toBeLessThan(300);
    expect(payrollService.markAsPaid).toHaveBeenCalled();
  });

  it('HR_ADMIN GET run returns 200', async () => {
    const res = await request(app.getHttpServer())
      .get(`/payroll/runs/${RUN_APPROVED}`)
      .set('x-test-role', 'HR_ADMIN');
    expect(res.status).toBe(200);
    expect(payrollService.findPayrollRunById).toHaveBeenCalledWith(RUN_APPROVED);
  });
});