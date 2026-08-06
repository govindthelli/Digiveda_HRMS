import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CompaniesController } from '../src/modules/companies/companies.controller';
import { CompaniesService } from '../src/modules/companies/companies.service';
import { DepartmentsController } from '../src/modules/departments/departments.controller';
import { DepartmentsService } from '../src/modules/departments/departments.service';
import { DesignationsController } from '../src/modules/designations/designations.controller';
import { DesignationsService } from '../src/modules/designations/designations.service';
import { EmployeesController } from '../src/modules/employees/employees.controller';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { ShiftsController } from '../src/modules/shifts/shifts.controller';
import { ShiftsService } from '../src/modules/shifts/shifts.service';
import { AttendanceController } from '../src/modules/attendance/attendance.controller';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { LeavesController } from '../src/modules/leaves/leaves.controller';
import { LeavesService } from '../src/modules/leaves/leaves.service';
import { ResignationsController } from '../src/modules/resignations/resignations.controller';
import { ResignationsService } from '../src/modules/resignations/resignations.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { PermissionsGuard } from '../src/common/guards/permissions.guard';

import request from 'supertest';

describe('Employee Lifecycle (e2e)', () => {
  let app: INestApplication;

  const USER_ID = '8d0f98a5-9b7f-4d5d-a28f-73926f8bb6f0';
  const COMPANY_ID = '595845e6-10bf-439a-bf2d-4fabeb51e058';
  const DEPARTMENT_ID = '86244f08-8cc0-4165-bd2d-9d8eb00a8a5f';
  const DESIGNATION_ID = '6c4a2529-160f-4c4d-bb8f-4a2d6de8f15c';
  const SHIFT_ID = 'df368e91-4f2c-4adb-ae4e-9757b7b39bf0';
  const EMPLOYEE_ID = '549dea38-a10a-4f61-bb6f-0ea06de023f8';
  const LEAVE_ID = '4f3c8c9d-2f7e-402e-93f9-b8f9ac66f65f';
  const LEAVE_TYPE_ID = 'cf7dc78a-aec9-4b66-b643-d81f99c4ef57';
  const RESIGNATION_ID = '5f4af4e7-9b1d-4e31-bf37-e1e8260166b2';

  const companiesServiceMock = {
    create: jest.fn(),
  };

  const departmentsServiceMock = {
    create: jest.fn(),
    findAll: jest.fn(),
  };

  const designationsServiceMock = {
    create: jest.fn(),
  };

  const employeesServiceMock = {
    create: jest.fn(),
  };

  const shiftsServiceMock = {
    create: jest.fn(),
    assignToEmployee: jest.fn(),
  };

  const attendanceServiceMock = {
    checkIn: jest.fn(),
  };

  const leavesServiceMock = {
    applyLeave: jest.fn(),
    approveLeave: jest.fn(),
  };

  const resignationsServiceMock = {
    submit: jest.fn(),
    process: jest.fn(),
  };

  const prismaMock = {
    employee: {
      findFirst: jest.fn(),
    },
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [
        CompaniesController,
        DepartmentsController,
        DesignationsController,
        EmployeesController,
        ShiftsController,
        AttendanceController,
        LeavesController,
        ResignationsController,
      ],
      providers: [
        { provide: CompaniesService, useValue: companiesServiceMock },
        { provide: DepartmentsService, useValue: departmentsServiceMock },
        { provide: DesignationsService, useValue: designationsServiceMock },
        { provide: EmployeesService, useValue: employeesServiceMock },
        { provide: ShiftsService, useValue: shiftsServiceMock },
        { provide: AttendanceService, useValue: attendanceServiceMock },
        { provide: LeavesService, useValue: leavesServiceMock },
        { provide: ResignationsService, useValue: resignationsServiceMock },
        { provide: PrismaService, useValue: prismaMock },
        { provide: RolesGuard, useValue: { canActivate: () => true } },
        { provide: PermissionsGuard, useValue: { canActivate: () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

    app.use((req: any, _res: any, next: () => void) => {
      req.user = {
        id: USER_ID,
        employee: { id: EMPLOYEE_ID, companyId: COMPANY_ID },
        role: { code: 'SUPER_ADMIN' },
        isSuperAdmin: true,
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

  it('creates company, department, and designation', async () => {
    companiesServiceMock.create.mockResolvedValue({
      id: COMPANY_ID,
      name: 'Test Corp',
      code: 'TC001',
    });
    departmentsServiceMock.create.mockResolvedValue({
      id: DEPARTMENT_ID,
      name: 'Engineering',
      code: 'ENG',
      companyId: COMPANY_ID,
    });
    designationsServiceMock.create.mockResolvedValue({
      id: DESIGNATION_ID,
      name: 'Software Engineer',
      code: 'SE',
      companyId: COMPANY_ID,
    });

    const company = await request(app.getHttpServer())
      .post('/companies')
      .send({ name: 'Test Corp', code: 'TC001', currency: 'USD' })
      .expect(201);
    expect(company.body.id).toBe(COMPANY_ID);

    const dept = await request(app.getHttpServer())
      .post('/departments')
      .send({ name: 'Engineering', code: 'ENG', companyId: COMPANY_ID })
      .expect(201);
    expect(dept.body.id).toBe(DEPARTMENT_ID);

    const designation = await request(app.getHttpServer())
      .post('/designations')
      .send({ name: 'Software Engineer', code: 'SE', companyId: COMPANY_ID })
      .expect(201);
    expect(designation.body.id).toBe(DESIGNATION_ID);
  });

  it('creates employee and assigns shift', async () => {
    employeesServiceMock.create.mockResolvedValue({
      id: EMPLOYEE_ID,
      employeeCode: 'EMP001',
      firstName: 'John',
      lastName: 'Doe',
      companyId: COMPANY_ID,
    });

    shiftsServiceMock.create.mockResolvedValue({
      id: SHIFT_ID,
      name: 'General Shift',
      code: 'GEN',
      companyId: COMPANY_ID,
    });

    shiftsServiceMock.assignToEmployee.mockResolvedValue({
      id: 'ec7cd258-b93d-4a95-8f16-20b5e72e8e6e',
      shiftId: SHIFT_ID,
      employeeId: EMPLOYEE_ID,
    });

    const employee = await request(app.getHttpServer())
      .post('/employees')
      .send({
        employeeCode: 'EMP001',
        firstName: 'John',
        lastName: 'Doe',
        companyId: COMPANY_ID,
      })
      .expect(201);
    expect(employee.body.id).toBe(EMPLOYEE_ID);

    const shift = await request(app.getHttpServer())
      .post('/shifts')
      .send({
        name: 'General Shift',
        code: 'GEN',
        startTime: '09:00',
        endTime: '18:00',
        companyId: COMPANY_ID,
      })
      .expect(201);
    expect(shift.body.id).toBe(SHIFT_ID);

    const assignment = await request(app.getHttpServer())
      .post('/shifts/assign')
      .send({
        shiftId: SHIFT_ID,
        employeeId: EMPLOYEE_ID,
        effectiveFrom: '2026-03-01',
      })
      .expect(201);
    expect(assignment.body.employeeId).toBe(EMPLOYEE_ID);
  });

  it('checks in attendance and submits/approves leave', async () => {
    attendanceServiceMock.checkIn.mockResolvedValue({
      id: '3156a2f6-3400-4697-8447-04434a9cd6ac',
      employeeId: EMPLOYEE_ID,
      status: 'PRESENT',
    });

    leavesServiceMock.applyLeave.mockResolvedValue({
      id: LEAVE_ID,
      employeeId: EMPLOYEE_ID,
      status: 'PENDING',
    });

    leavesServiceMock.approveLeave.mockResolvedValue({
      id: LEAVE_ID,
      status: 'APPROVED',
      approverId: USER_ID,
    });

    const checkIn = await request(app.getHttpServer())
      .post('/attendance/check-in')
      .send({ employeeId: EMPLOYEE_ID })
      .expect(201);
    expect(checkIn.body.status).toBe('PRESENT');

    const leave = await request(app.getHttpServer())
      .post('/leaves/apply')
      .send({
        leaveTypeId: LEAVE_TYPE_ID,
        fromDate: '2026-03-10',
        toDate: '2026-03-11',
        reason: 'Personal work',
      })
      .expect(201);
    expect(leave.body.status).toBe('PENDING');

    const approved = await request(app.getHttpServer())
      .post(`/leaves/${LEAVE_ID}/approve`)
      .send({ status: 'APPROVED', comments: 'Approved' })
      .expect(201);
    expect(approved.body.status).toBe('APPROVED');
  });

  it('submits and processes resignation', async () => {
    resignationsServiceMock.submit.mockResolvedValue({
      id: RESIGNATION_ID,
      employeeId: EMPLOYEE_ID,
      status: 'PENDING',
    });

    resignationsServiceMock.process.mockResolvedValue({
      id: RESIGNATION_ID,
      status: 'APPROVED',
      processedBy: USER_ID,
    });

    const submitted = await request(app.getHttpServer())
      .post('/resignations')
      .send({
        employeeId: EMPLOYEE_ID,
        submissionDate: '2026-03-01',
        reason: 'Career growth',
        requestedLWD: '2026-03-31',
      })
      .expect(201);
    expect(submitted.body.id).toBe(RESIGNATION_ID);

    const processed = await request(app.getHttpServer())
      .post(`/resignations/${RESIGNATION_ID}/process`)
      .send({ approved: true, comments: 'Accepted' })
      .expect(201);
    expect(processed.body.status).toBe('APPROVED');
  });
});
