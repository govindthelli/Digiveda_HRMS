import { execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import * as path from 'path';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RolesGuard } from '../src/common/guards/roles.guard';
import appConfig from '../src/config/app.config';
import databaseConfig from '../src/config/database.config';
import emailConfig from '../src/config/email.config';
import fileUploadConfig from '../src/config/file-upload.config';
import jwtConfig from '../src/config/jwt.config';
import { ProjectsModule } from '../src/modules/projects/projects.module';

const loadEnvFile = (filePath: string) => {
  if (!existsSync(filePath)) {
    return;
  }

  const contents = readFileSync(filePath, 'utf8');
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    if (!key) {
      continue;
    }

    if (process.env[key] !== undefined) {
      continue;
    }

    const value = line.slice(separatorIndex + 1).trim();
    process.env[key] = value;
  }
};

loadEnvFile(path.resolve(__dirname, '../../../.env.local'));
loadEnvFile(path.resolve(__dirname, '../../../.env'));

// Keep fixed historical fixtures editable; explicit lock-period cases below still cover locks.
process.env.TIMESHEET_LOCK_AFTER_DAYS = '3650';
if (process.env.REDIS_HOST?.trim()) {
  const redisHost = process.env.REDIS_HOST.trim();
  const redisPort = process.env.REDIS_PORT?.trim() || '6379';
  const redisPassword = process.env.REDIS_PASSWORD?.trim();
  process.env.REDIS_URL = redisPassword
    ? `redis://:${encodeURIComponent(redisPassword)}@${redisHost}:${redisPort}`
    : `redis://${redisHost}:${redisPort}`;
}

jest.setTimeout(120000);

import request from 'supertest';

type ActorKey = 'employee' | 'manager' | 'hrAdmin';

const RUN_LIVE_DB_E2E =
  String(process.env.RUN_LIVE_DB_E2E || '')
    .trim()
    .toLowerCase() === 'true';
const describeLiveDbE2E = RUN_LIVE_DB_E2E ? describe : describe.skip;

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const MANAGER_EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222';
const EMPLOYEE_ID = '33333333-3333-4333-8333-333333333333';

const ACTOR_USERS = {
  employee: {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    role: { code: 'EMPLOYEE', name: 'EMPLOYEE' },
    employee: { id: EMPLOYEE_ID, companyId: COMPANY_ID },
    isSuperAdmin: false,
  },
  manager: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    role: { code: 'MANAGER', name: 'MANAGER' },
    employee: { id: MANAGER_EMPLOYEE_ID, companyId: COMPANY_ID },
    isSuperAdmin: false,
  },
  // Lock periods are HR administration only. Reuses the manager's employee row.
  hrAdmin: {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    role: { code: 'HR_ADMIN', name: 'HR_ADMIN' },
    employee: { id: MANAGER_EMPLOYEE_ID, companyId: COMPANY_ID },
    isSuperAdmin: false,
  },
} satisfies Record<ActorKey, Record<string, unknown>>;

describeLiveDbE2E('Projects & Timesheets (real e2e)', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;

  const actorHeaders = (actor: ActorKey) => ({
    'x-test-actor': actor,
  });

  const api = () => request(app.getHttpServer());

  const ensureDatabaseSchema = () => {
    if (
      String(process.env.SKIP_TEST_DB_MIGRATE || '')
        .trim()
        .toLowerCase() === 'true'
    ) {
      return;
    }

    try {
      execSync('npx prisma migrate deploy --schema prisma/schema.prisma', {
        cwd: path.resolve(__dirname, '..'),
        env: { ...process.env },
        stdio: 'pipe',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Projects live e2e requires a reachable PostgreSQL instance for DATABASE_URL=${process.env.DATABASE_URL || '<unset>'}. ${message}`
      );
    }
  };

  const cleanupTestCompany = async () => {
    if (!prisma) {
      return;
    }
    await prisma.timesheetEntry.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.timesheetTimerSession.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.timesheetFavorite.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.timesheetLockPeriod.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.projectBudgetAllocation.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.projectResourceAllocation.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.projectMilestone.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.projectTask.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.project.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.employee.deleteMany({ where: { companyId: COMPANY_ID } });
    await prisma.company.deleteMany({ where: { id: COMPANY_ID } });
  };

  const seedBaseData = async () => {
    await cleanupTestCompany();

    await prisma.company.create({
      data: {
        id: COMPANY_ID,
        name: 'Projects E2E Company',
        code: 'E2E_PROJECTS_MODULE_21',
        currency: 'USD',
        settings: {},
      },
    });

    await prisma.employee.createMany({
      data: [
        {
          id: MANAGER_EMPLOYEE_ID,
          employeeCode: 'E2EMGR',
          firstName: 'Project',
          lastName: 'Manager',
          companyId: COMPANY_ID,
        },
        {
          id: EMPLOYEE_ID,
          employeeCode: 'E2EEMP',
          firstName: 'Timesheet',
          lastName: 'Employee',
          companyId: COMPANY_ID,
        },
      ],
    });
  };

  const createProjectAndTask = async () => {
    const projectResponse = await api()
      .post('/projects')
      .set(actorHeaders('manager'))
      .send({
        companyId: COMPANY_ID,
        code: 'E2E-PRJ-001',
        name: 'Module 21 E2E Project',
        description: 'Real database-backed project flow',
        managerEmployeeId: MANAGER_EMPLOYEE_ID,
        startDate: '2026-03-01',
        plannedHours: 120,
        status: 'ACTIVE',
      })
      .expect(201);

    const taskResponse = await api()
      .post(`/projects/${projectResponse.body.id}/tasks`)
      .set(actorHeaders('manager'))
      .send({
        companyId: COMPANY_ID,
        title: 'Timesheet Task',
        code: 'E2E-TASK-001',
        assigneeEmployeeId: EMPLOYEE_ID,
        startDate: '2026-03-01',
        dueDate: '2026-03-31',
        estimatedHours: 40,
        status: 'IN_PROGRESS',
      })
      .expect(201);

    return {
      project: projectResponse.body,
      task: taskResponse.body,
    };
  };

  const createInternalEntry = async (
    actor: ActorKey,
    employeeId: string,
    workDate: string,
    hours: number
  ) => {
    const response = await api()
      .post('/projects/timesheets')
      .set(actorHeaders(actor))
      .send({
        companyId: COMPANY_ID,
        employeeId,
        workDate,
        hours,
        description: `${actor} internal work`,
        entryType: 'INTERNAL',
        nonProjectTimeType: 'INTERNAL',
        isBillable: false,
      })
      .expect(201);

    return response.body;
  };

  beforeAll(async () => {
    ensureDatabaseSchema();

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          envFilePath: path.resolve(__dirname, '../../../.env'),
          load: [appConfig, databaseConfig, jwtConfig, emailConfig, fileUploadConfig],
        }),
        ProjectsModule,
      ],
      providers: [RolesGuard],
    }).compile();

    app = moduleRef.createNestApplication();
    prisma = moduleRef.get(PrismaService);

    app.use((req: any, _res: any, next: () => void) => {
      const actor = String(req.headers['x-test-actor'] || 'employee').toLowerCase();
      req.user =
        ACTOR_USERS[
          (actor === 'manager' ? 'manager' : actor === 'hradmin' ? 'hrAdmin' : 'employee') as ActorKey
        ];
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

    await app.init();
  });

  beforeEach(async () => {
    await seedBaseData();
  });

  afterAll(async () => {
    await cleanupTestCompany();
    if (app) {
      await app.close();
    }
    if (moduleRef) {
      await moduleRef.close();
    }
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  it('enforces ownership, submit-review workflow, and self-review protections against the live database', async () => {
    const { project, task } = await createProjectAndTask();

    await api()
      .post('/projects/timesheets')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        projectId: project.id,
        taskId: task.id,
        employeeId: EMPLOYEE_ID,
        workDate: '2026-03-10',
        hours: 4,
        description: 'invalid status create',
        status: 'SUBMITTED',
      })
      .expect(400);

    await api()
      .post('/projects/timesheets')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        projectId: project.id,
        taskId: task.id,
        employeeId: MANAGER_EMPLOYEE_ID,
        workDate: '2026-03-10',
        hours: 4,
        description: 'cross-employee attempt',
      })
      .expect(403);

    const createdEntry = await api()
      .post('/projects/timesheets')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        projectId: project.id,
        taskId: task.id,
        employeeId: EMPLOYEE_ID,
        workDate: '2026-03-10',
        hours: 4,
        description: 'project implementation',
      })
      .expect(201);

    expect(createdEntry.body.status).toBe('DRAFT');

    await api()
      .get('/projects/timesheets/list')
      .set(actorHeaders('employee'))
      .query({
        companyId: COMPANY_ID,
        employeeId: MANAGER_EMPLOYEE_ID,
      })
      .expect(403);

    await api()
      .patch(`/projects/timesheets/${createdEntry.body.id}`)
      .set(actorHeaders('employee'))
      .send({
        status: 'APPROVED',
      })
      .expect(400);

    const submittedEntry = await api()
      .post(`/projects/timesheets/${createdEntry.body.id}/submit`)
      .set(actorHeaders('employee'))
      .send({
        employeeId: MANAGER_EMPLOYEE_ID,
      })
      .expect(201);

    expect(submittedEntry.body.status).toBe('SUBMITTED');

    const approvedEntry = await api()
      .post(`/projects/timesheets/${createdEntry.body.id}/review`)
      .set(actorHeaders('manager'))
      .send({
        approverEmployeeId: EMPLOYEE_ID,
        status: 'APPROVED',
      })
      .expect(201);

    expect(approvedEntry.body.status).toBe('APPROVED');
    expect(approvedEntry.body.approverEmployeeId).toBe(MANAGER_EMPLOYEE_ID);

    const managerEntry = await createInternalEntry(
      'manager',
      MANAGER_EMPLOYEE_ID,
      '2026-03-11',
      1.5
    );

    await api()
      .post(`/projects/timesheets/${managerEntry.id}/submit`)
      .set(actorHeaders('manager'))
      .send({})
      .expect(201);

    await api()
      .post(`/projects/timesheets/${managerEntry.id}/review`)
      .set(actorHeaders('manager'))
      .send({
        status: 'APPROVED',
      })
      .expect(403);

    const tracking = await api()
      .get(`/projects/${project.id}/tracking`)
      .set(actorHeaders('employee'))
      .expect(200);

    expect(tracking.body.resourceTracking.actualHours).toBe(4);

    const taskRow = await prisma.projectTask.findUnique({
      where: { id: task.id },
      select: { loggedHours: true },
    });

    expect(Number(taskRow?.loggedHours ?? 0)).toBe(4);
  });

  it('creates weekly timesheets atomically and refuses partial writes for locked weeks', async () => {
    // A line manager cannot lock company-wide timesheet periods.
    await api()
      .post('/projects/timesheets/lock-periods')
      .set(actorHeaders('manager'))
      .send({
        companyId: COMPANY_ID,
        periodStart: '2026-03-18',
        periodEnd: '2026-03-18',
        reason: 'Payroll lock',
      })
      .expect(403);

    await api()
      .post('/projects/timesheets/lock-periods')
      .set(actorHeaders('hrAdmin'))
      .send({
        companyId: COMPANY_ID,
        periodStart: '2026-03-18',
        periodEnd: '2026-03-18',
        lockedByEmployeeId: MANAGER_EMPLOYEE_ID,
        reason: 'Payroll lock',
      })
      .expect(201);

    await api()
      .post('/projects/timesheets/weekly')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        employeeId: EMPLOYEE_ID,
        weekStartDate: '2026-03-16',
        dailyHours: 8,
        description: 'locked week leave',
        entryType: 'LEAVE',
        nonProjectTimeType: 'LEAVE',
      })
      .expect(400);

    const blockedWeekCount = await prisma.timesheetEntry.count({
      where: {
        companyId: COMPANY_ID,
        employeeId: EMPLOYEE_ID,
        description: 'locked week leave',
      },
    });

    expect(blockedWeekCount).toBe(0);

    const weeklyResponse = await api()
      .post('/projects/timesheets/weekly')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        employeeId: EMPLOYEE_ID,
        weekStartDate: '2026-03-23',
        dailyHours: 8,
        description: 'open week leave',
        entryType: 'LEAVE',
        nonProjectTimeType: 'LEAVE',
      })
      .expect(201);

    expect(weeklyResponse.body.created).toBe(7);

    const createdWeekCount = await prisma.timesheetEntry.count({
      where: {
        companyId: COMPANY_ID,
        employeeId: EMPLOYEE_ID,
        description: 'open week leave',
      },
    });

    expect(createdWeekCount).toBe(7);
  });

  it('returns inactive favorites on demand and scopes compliance plus dashboard metrics by actor', async () => {
    const favorite = await api()
      .post('/projects/timesheets/favorites')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        label: 'Deep Work',
        description: 'Reusable internal block',
        defaultHours: 2,
        entryType: 'INTERNAL',
        nonProjectTimeType: 'INTERNAL',
        isBillable: false,
      })
      .expect(201);

    await api()
      .patch(`/projects/timesheets/favorites/${favorite.body.id}`)
      .set(actorHeaders('employee'))
      .send({
        isActive: false,
      })
      .expect(200);

    const defaultFavorites = await api()
      .get('/projects/timesheets/favorites')
      .set(actorHeaders('employee'))
      .query({
        companyId: COMPANY_ID,
      })
      .expect(200);

    expect(defaultFavorites.body).toHaveLength(0);

    const inactiveFavorites = await api()
      .get('/projects/timesheets/favorites')
      .set(actorHeaders('employee'))
      .query({
        companyId: COMPANY_ID,
        includeInactive: 'true',
      })
      .expect(200);

    expect(inactiveFavorites.body).toHaveLength(1);
    expect(inactiveFavorites.body[0].isActive).toBe(false);

    await api()
      .patch(`/projects/timesheets/favorites/${favorite.body.id}`)
      .set(actorHeaders('employee'))
      .send({
        isActive: true,
      })
      .expect(200);

    const reactivatedFavorites = await api()
      .get('/projects/timesheets/favorites')
      .set(actorHeaders('employee'))
      .query({
        companyId: COMPANY_ID,
      })
      .expect(200);

    expect(reactivatedFavorites.body).toHaveLength(1);
    expect(reactivatedFavorites.body[0].isActive).toBe(true);

    const employeeEntry = await createInternalEntry('employee', EMPLOYEE_ID, '2026-03-10', 8);
    await createInternalEntry('manager', MANAGER_EMPLOYEE_ID, '2026-03-10', 2);
    const reportDate = String(employeeEntry.workDate);

    await api()
      .get('/projects/timesheets/compliance')
      .set(actorHeaders('employee'))
      .query({
        companyId: COMPANY_ID,
        employeeId: MANAGER_EMPLOYEE_ID,
        dateFrom: reportDate,
        dateTo: reportDate,
      })
      .expect(403);

    const employeeCompliance = await api()
      .get('/projects/timesheets/compliance')
      .set(actorHeaders('employee'))
      .query({
        companyId: COMPANY_ID,
        dateFrom: reportDate,
        dateTo: reportDate,
      })
      .expect(200);

    expect(employeeCompliance.body.totalEntries).toBe(1);
    expect(employeeCompliance.body.expectedEntries).toBe(1);
    expect(employeeCompliance.body.compliancePct).toBe(100);

    const managerCompliance = await api()
      .get('/projects/timesheets/compliance')
      .set(actorHeaders('manager'))
      .query({
        companyId: COMPANY_ID,
        dateFrom: reportDate,
        dateTo: reportDate,
      })
      .expect(200);

    expect(managerCompliance.body.totalEntries).toBe(2);
    expect(managerCompliance.body.expectedEntries).toBe(2);
    expect(managerCompliance.body.compliancePct).toBe(100);

    const employeeDashboard = await api()
      .get('/projects/dashboard/summary')
      .set(actorHeaders('employee'))
      .query({
        companyId: COMPANY_ID,
      })
      .expect(200);

    expect(employeeDashboard.body.totalLoggedHours).toBe(8);
    expect(employeeDashboard.body.timesheetsByStatus.DRAFT).toBe(1);

    const managerDashboard = await api()
      .get('/projects/dashboard/summary')
      .set(actorHeaders('manager'))
      .query({
        companyId: COMPANY_ID,
      })
      .expect(200);

    expect(managerDashboard.body.totalLoggedHours).toBe(10);
    expect(managerDashboard.body.timesheetsByStatus.DRAFT).toBe(2);
  });

  it('recomputes project and task aggregates when the last task entry is moved off-project', async () => {
    const { project, task } = await createProjectAndTask();

    const createdEntry = await api()
      .post('/projects/timesheets')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        projectId: project.id,
        taskId: task.id,
        employeeId: EMPLOYEE_ID,
        workDate: '2026-03-13',
        hours: 3,
        description: 'temporary task work',
      })
      .expect(201);

    const trackingBeforeMove = await api()
      .get(`/projects/${project.id}/tracking`)
      .set(actorHeaders('employee'))
      .expect(200);

    expect(trackingBeforeMove.body.resourceTracking.actualHours).toBe(3);

    await api()
      .patch(`/projects/timesheets/${createdEntry.body.id}`)
      .set(actorHeaders('employee'))
      .send({
        entryType: 'INTERNAL',
        nonProjectTimeType: 'INTERNAL',
      })
      .expect(200);

    const trackingAfterMove = await api()
      .get(`/projects/${project.id}/tracking`)
      .set(actorHeaders('employee'))
      .expect(200);

    expect(trackingAfterMove.body.resourceTracking.actualHours).toBe(0);

    const updatedTask = await prisma.projectTask.findUnique({
      where: { id: task.id },
      select: { loggedHours: true },
    });

    expect(Number(updatedTask?.loggedHours ?? 0)).toBe(0);
  });

  it('supports timer-generated draft entries and copy-previous-week flows against the live database', async () => {
    const { project, task } = await createProjectAndTask();

    const startedTimer = await api()
      .post('/projects/timesheets/timer/start')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        employeeId: EMPLOYEE_ID,
        projectId: project.id,
        taskId: task.id,
        description: 'timer-backed work',
        isBillable: true,
      })
      .expect(201);

    await prisma.timesheetTimerSession.update({
      where: { id: startedTimer.body.timerId },
      data: {
        startedAt: new Date(Date.now() - 60 * 60 * 1000),
      },
    });

    const stoppedTimer = await api()
      .post('/projects/timesheets/timer/stop')
      .set(actorHeaders('employee'))
      .send({
        employeeId: EMPLOYEE_ID,
        workDate: '2026-03-14',
      })
      .expect(201);

    expect(stoppedTimer.body.entry.source).toBe('TIMER');
    expect(stoppedTimer.body.entry.status).toBe('DRAFT');
    expect(stoppedTimer.body.elapsedHours).toBeGreaterThanOrEqual(1);

    await api()
      .post('/projects/timesheets')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        projectId: project.id,
        taskId: task.id,
        employeeId: EMPLOYEE_ID,
        workDate: '2026-03-02',
        hours: 2,
        description: 'previous week work',
      })
      .expect(201);

    const copiedWeek = await api()
      .post('/projects/timesheets/copy-previous-week')
      .set(actorHeaders('employee'))
      .send({
        companyId: COMPANY_ID,
        employeeId: EMPLOYEE_ID,
        weekStartDate: '2026-03-09',
      })
      .expect(201);

    expect(copiedWeek.body.copied).toBe(1);

    const copiedEntryCount = await prisma.timesheetEntry.count({
      where: {
        companyId: COMPANY_ID,
        employeeId: EMPLOYEE_ID,
        description: 'previous week work',
      },
    });

    expect(copiedEntryCount).toBe(2);
  });
});
