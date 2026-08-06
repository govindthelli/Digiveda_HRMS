import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SalaryStructuresController } from '../src/modules/salary-structures/salary-structures.controller';
import { SalaryStructuresService } from '../src/modules/salary-structures/salary-structures.service';
import { PayrollController } from '../src/modules/payroll/payroll.controller';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RolesGuard } from '../src/common/guards/roles.guard';

import request from 'supertest';

describe('Payroll Processing (e2e)', () => {
  let app: INestApplication;

  const USER_ID = '8d0f98a5-9b7f-4d5d-a28f-73926f8bb6f0';
  const COMPANY_ID = '595845e6-10bf-439a-bf2d-4fabeb51e058';
  const EMPLOYEE_ID = '549dea38-a10a-4f61-bb6f-0ea06de023f8';
  const COMPONENT_ID = '40f89d4a-2d27-4c0d-8ec7-05ad77c643cf';
  const STRUCTURE_ID = '31f8ae18-5940-4972-a4d4-291e0c83f6ad';
  const EMPLOYEE_SALARY_ID = '6a8eff3e-3017-493f-a531-ec5db8cfeb4d';
  const PAYROLL_RUN_ID = '7fe2110d-9f28-4a2b-af9b-c1d4f66e4308';
  const PAYSLIP_ID = '342b1f94-6f31-4f60-a4d1-8686fec2cf87';
  const FNF_ID = 'ba027752-789f-4ff5-b4db-63d3a697e061';

  const salaryServiceMock = {
    createComponent: jest.fn(),
    findAllComponents: jest.fn(),
    createStructure: jest.fn(),
    findAllStructures: jest.fn(),
    assignSalary: jest.fn(),
    findCompanyEmployeeSalaries: jest.fn(),
  };

  const payrollServiceMock = {
    createPayrollRun: jest.fn(),
    findPayrollRuns: jest.fn(),
    queuePayrollProcessing: jest.fn(),
    approvePayroll: jest.fn(),
    markAsPaid: jest.fn(),
    findEmployeePayslips: jest.fn(),
    initiateFullAndFinal: jest.fn(),
    updateFullAndFinal: jest.fn(),
    approveFullAndFinal: jest.fn(),
  };

  const prismaMock = {
    employee: {
      findFirst: jest.fn(),
    },
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [SalaryStructuresController, PayrollController],
      providers: [
        { provide: SalaryStructuresService, useValue: salaryServiceMock },
        { provide: PayrollService, useValue: payrollServiceMock },
        { provide: PrismaService, useValue: prismaMock },
        { provide: RolesGuard, useValue: { canActivate: () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

    app.use((req: any, _res: any, next: () => void) => {
      req.user = {
        id: USER_ID,
        employee: { id: EMPLOYEE_ID },
        role: { code: 'SUPER_ADMIN' },
      };
      next();
    });

    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.employee.findFirst.mockResolvedValue({ id: EMPLOYEE_ID, userId: USER_ID });
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates and lists salary components via current salary routes', async () => {
    salaryServiceMock.createComponent.mockResolvedValue({
      id: COMPONENT_ID,
      companyId: COMPANY_ID,
      name: 'Basic Salary',
      code: 'BASIC',
      componentType: 'EARNING',
    });
    salaryServiceMock.findAllComponents.mockResolvedValue([
      {
        id: COMPONENT_ID,
        companyId: COMPANY_ID,
        name: 'Basic Salary',
        code: 'BASIC',
        componentType: 'EARNING',
      },
    ]);

    const created = await request(app.getHttpServer())
      .post('/salary/components')
      .send({
        companyId: COMPANY_ID,
        name: 'Basic Salary',
        code: 'BASIC',
        componentType: 'EARNING',
        isTaxable: true,
      })
      .expect(201);

    expect(created.body.id).toBe(COMPONENT_ID);

    const list = await request(app.getHttpServer())
      .get('/salary/components')
      .query({ companyId: COMPANY_ID })
      .expect(200);

    expect(Array.isArray(list.body)).toBe(true);
    expect(list.body[0].id).toBe(COMPONENT_ID);
  });

  it('creates and lists salary structures via current salary routes', async () => {
    salaryServiceMock.createStructure.mockResolvedValue({
      id: STRUCTURE_ID,
      companyId: COMPANY_ID,
      name: 'Standard Structure',
      code: 'STD',
      effectiveFrom: '2026-01-01',
    });
    salaryServiceMock.findAllStructures.mockResolvedValue([
      {
        id: STRUCTURE_ID,
        companyId: COMPANY_ID,
        name: 'Standard Structure',
        code: 'STD',
      },
    ]);

    const created = await request(app.getHttpServer())
      .post('/salary/structures')
      .send({
        companyId: COMPANY_ID,
        name: 'Standard Structure',
        code: 'STD',
        effectiveFrom: '2026-01-01',
      })
      .expect(201);

    expect(created.body.id).toBe(STRUCTURE_ID);

    const list = await request(app.getHttpServer())
      .get('/salary/structures')
      .query({ companyId: COMPANY_ID })
      .expect(200);

    expect(Array.isArray(list.body)).toBe(true);
    expect(list.body[0].id).toBe(STRUCTURE_ID);
  });

  it('assigns and lists employee salary via current salary routes', async () => {
    salaryServiceMock.assignSalary.mockResolvedValue({
      id: EMPLOYEE_SALARY_ID,
      employeeId: EMPLOYEE_ID,
      structureId: STRUCTURE_ID,
      annualCTC: 1200000,
      monthlyGross: 100000,
      effectiveFrom: '2026-01-01',
    });
    salaryServiceMock.findCompanyEmployeeSalaries.mockResolvedValue([
      {
        id: EMPLOYEE_SALARY_ID,
        employeeId: EMPLOYEE_ID,
        annualCTC: 1200000,
        monthlyGross: 100000,
      },
    ]);

    const assigned = await request(app.getHttpServer())
      .post('/salary/employee-salary')
      .send({
        employeeId: EMPLOYEE_ID,
        structureId: STRUCTURE_ID,
        annualCTC: 1200000,
        monthlyGross: 100000,
        effectiveFrom: '2026-01-01',
      })
      .expect(201);

    expect(assigned.body.id).toBe(EMPLOYEE_SALARY_ID);

    const list = await request(app.getHttpServer())
      .get('/salary/employee-salary')
      .query({ companyId: COMPANY_ID })
      .expect(200);

    expect(Array.isArray(list.body)).toBe(true);
    expect(list.body[0].employeeId).toBe(EMPLOYEE_ID);
  });

  it('creates and lists payroll runs via current payroll routes', async () => {
    payrollServiceMock.createPayrollRun.mockResolvedValue({
      id: PAYROLL_RUN_ID,
      companyId: COMPANY_ID,
      month: 3,
      year: 2026,
      status: 'DRAFT',
    });
    payrollServiceMock.findPayrollRuns.mockResolvedValue([
      {
        id: PAYROLL_RUN_ID,
        companyId: COMPANY_ID,
        month: 3,
        year: 2026,
        status: 'DRAFT',
      },
    ]);

    const created = await request(app.getHttpServer())
      .post('/payroll/runs')
      .send({
        companyId: COMPANY_ID,
        month: 3,
        year: 2026,
        payPeriodStart: '2026-03-01',
        payPeriodEnd: '2026-03-31',
        payDate: '2026-03-31',
      })
      .expect(201);

    expect(created.body.id).toBe(PAYROLL_RUN_ID);

    const list = await request(app.getHttpServer())
      .get('/payroll/runs')
      .query({ companyId: COMPANY_ID, year: 2026 })
      .expect(200);

    expect(Array.isArray(list.body)).toBe(true);
    expect(payrollServiceMock.findPayrollRuns).toHaveBeenCalledWith(COMPANY_ID, 2026);
  });

  it('processes, approves, and marks payroll run as paid', async () => {
    payrollServiceMock.queuePayrollProcessing.mockResolvedValue({
      id: PAYROLL_RUN_ID,
      status: 'PROCESSING',
    });
    payrollServiceMock.approvePayroll.mockResolvedValue({
      id: PAYROLL_RUN_ID,
      status: 'APPROVED',
      approvedById: USER_ID,
    });
    payrollServiceMock.markAsPaid.mockResolvedValue({
      id: PAYROLL_RUN_ID,
      status: 'PAID',
    });

    const processed = await request(app.getHttpServer())
      .post(`/payroll/runs/${PAYROLL_RUN_ID}/process`)
      .send({ includeAttendance: true, includeLoanEMI: true })
      .expect(201);
    expect(processed.body.status).toBe('PROCESSING');
    expect(payrollServiceMock.queuePayrollProcessing).toHaveBeenCalledWith(
      PAYROLL_RUN_ID,
      { includeAttendance: true, includeLoanEMI: true },
      USER_ID
    );

    const approved = await request(app.getHttpServer())
      .post(`/payroll/runs/${PAYROLL_RUN_ID}/approve`)
      .send({})
      .expect(201);
    expect(approved.body.status).toBe('APPROVED');
    expect(payrollServiceMock.approvePayroll).toHaveBeenCalledWith(PAYROLL_RUN_ID, USER_ID);

    const paid = await request(app.getHttpServer())
      .post(`/payroll/runs/${PAYROLL_RUN_ID}/pay`)
      .send({})
      .expect(201);
    expect(paid.body.status).toBe('PAID');
  });

  it('returns my payslips by resolving employee id from authenticated user', async () => {
    payrollServiceMock.findEmployeePayslips.mockResolvedValue([
      {
        id: PAYSLIP_ID,
        employeeId: EMPLOYEE_ID,
        month: 3,
        year: 2026,
      },
    ]);

    const response = await request(app.getHttpServer())
      .get('/payroll/my-payslips')
      .query({ year: 2026 })
      .expect(200);

    expect(Array.isArray(response.body)).toBe(true);
    expect(response.body[0].id).toBe(PAYSLIP_ID);
    expect(prismaMock.employee.findFirst).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(payrollServiceMock.findEmployeePayslips).toHaveBeenCalledWith(EMPLOYEE_ID, 2026);
  });

  it('initiates, updates, and approves full-and-final settlement', async () => {
    payrollServiceMock.initiateFullAndFinal.mockResolvedValue({
      id: FNF_ID,
      employeeId: EMPLOYEE_ID,
      status: 'INITIATED',
    });
    payrollServiceMock.updateFullAndFinal.mockResolvedValue({
      id: FNF_ID,
      leaveBalance: 2,
    });
    payrollServiceMock.approveFullAndFinal.mockResolvedValue({
      id: FNF_ID,
      status: 'APPROVED',
      approvedBy: USER_ID,
    });

    const initiated = await request(app.getHttpServer())
      .post('/payroll/fnf')
      .send({
        employeeId: EMPLOYEE_ID,
        lastWorkingDate: '2026-03-31',
      })
      .expect(201);
    expect(initiated.body.id).toBe(FNF_ID);

    const updated = await request(app.getHttpServer())
      .put(`/payroll/fnf/${FNF_ID}`)
      .send({ leaveBalance: 2 })
      .expect(200);
    expect(updated.body.leaveBalance).toBe(2);

    const approved = await request(app.getHttpServer())
      .post(`/payroll/fnf/${FNF_ID}/approve`)
      .send({ comments: 'Final approval' })
      .expect(201);
    expect(approved.body.status).toBe('APPROVED');
    expect(payrollServiceMock.approveFullAndFinal).toHaveBeenCalledWith(
      FNF_ID,
      USER_ID,
      'Final approval'
    );
  });
});
