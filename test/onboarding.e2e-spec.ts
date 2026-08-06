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
import { OnboardingModule } from '../src/modules/onboarding/onboarding.module';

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

loadEnvFile(path.resolve(__dirname, '../../../.env'));

jest.setTimeout(120000);

import request from 'supertest';

type ActorKey = 'employeeA' | 'managerA' | 'employeeB' | 'managerB';

const RUN_LIVE_DB_E2E =
  String(process.env.RUN_LIVE_DB_E2E || '')
    .trim()
    .toLowerCase() === 'true';
const describeLiveDbE2E = RUN_LIVE_DB_E2E ? describe : describe.skip;

const COMPANY_A_ID = '51111111-1111-4111-8111-111111111111';
const COMPANY_B_ID = '52222222-2222-4222-8222-222222222222';
const MANAGER_A_ID = '53333333-3333-4333-8333-333333333333';
const EMPLOYEE_A_ID = '54444444-4444-4444-8444-444444444444';
const MANAGER_B_ID = '55555555-5555-4555-8555-555555555555';
const EMPLOYEE_B_ID = '56666666-6666-4666-8666-666666666666';

const ACTOR_USERS = {
  employeeA: {
    id: '6aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    role: { code: 'EMPLOYEE', name: 'EMPLOYEE' },
    employee: { id: EMPLOYEE_A_ID, companyId: COMPANY_A_ID },
    isSuperAdmin: false,
  },
  managerA: {
    id: '6bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    role: { code: 'MANAGER', name: 'MANAGER' },
    employee: { id: MANAGER_A_ID, companyId: COMPANY_A_ID },
    isSuperAdmin: false,
  },
  employeeB: {
    id: '6ccccccc-cccc-4ccc-8ccc-cccccccccccc',
    role: { code: 'EMPLOYEE', name: 'EMPLOYEE' },
    employee: { id: EMPLOYEE_B_ID, companyId: COMPANY_B_ID },
    isSuperAdmin: false,
  },
  managerB: {
    id: '6ddddddd-dddd-4ddd-8ddd-dddddddddddd',
    role: { code: 'MANAGER', name: 'MANAGER' },
    employee: { id: MANAGER_B_ID, companyId: COMPANY_B_ID },
    isSuperAdmin: false,
  },
} satisfies Record<ActorKey, Record<string, unknown>>;

describeLiveDbE2E('Onboarding (real e2e)', () => {
  let app: INestApplication;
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
        `Onboarding live e2e requires a reachable PostgreSQL instance for DATABASE_URL=${process.env.DATABASE_URL || '<unset>'}. ${message}`
      );
    }
  };

  const cleanupTestCompanies = async () => {
    if (!prisma) {
      return;
    }

    const employeeIds = [MANAGER_A_ID, EMPLOYEE_A_ID, MANAGER_B_ID, EMPLOYEE_B_ID];
    await prisma.buddyAssignment.deleteMany({
      where: {
        OR: [{ employeeId: { in: employeeIds } }, { buddyId: { in: employeeIds } }],
      },
    });
    await prisma.onboarding.deleteMany({
      where: {
        employeeId: { in: employeeIds },
      },
    });
    await prisma.employee.deleteMany({
      where: {
        id: { in: employeeIds },
      },
    });
    await prisma.company.deleteMany({
      where: {
        id: { in: [COMPANY_A_ID, COMPANY_B_ID] },
      },
    });
  };

  const seedBaseData = async () => {
    await cleanupTestCompanies();

    await prisma.company.createMany({
      data: [
        {
          id: COMPANY_A_ID,
          name: 'Onboarding E2E Company A',
          code: 'E2E_ONBOARDING_A',
          currency: 'USD',
          settings: {},
        },
        {
          id: COMPANY_B_ID,
          name: 'Onboarding E2E Company B',
          code: 'E2E_ONBOARDING_B',
          currency: 'USD',
          settings: {},
        },
      ],
    });

    await prisma.employee.createMany({
      data: [
        {
          id: MANAGER_A_ID,
          employeeCode: 'ONBMGRA',
          firstName: 'Onboarding',
          lastName: 'ManagerA',
          companyId: COMPANY_A_ID,
        },
        {
          id: EMPLOYEE_A_ID,
          employeeCode: 'ONBEMPA',
          firstName: 'Onboarding',
          lastName: 'EmployeeA',
          companyId: COMPANY_A_ID,
        },
        {
          id: MANAGER_B_ID,
          employeeCode: 'ONBMGRB',
          firstName: 'Onboarding',
          lastName: 'ManagerB',
          companyId: COMPANY_B_ID,
        },
        {
          id: EMPLOYEE_B_ID,
          employeeCode: 'ONBEMPB',
          firstName: 'Onboarding',
          lastName: 'EmployeeB',
          companyId: COMPANY_B_ID,
        },
      ],
    });
  };

  beforeAll(async () => {
    ensureDatabaseSchema();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          envFilePath: path.resolve(__dirname, '../../../.env'),
          load: [appConfig, databaseConfig, jwtConfig, emailConfig, fileUploadConfig],
        }),
        OnboardingModule,
      ],
      providers: [RolesGuard],
    }).compile();

    app = moduleRef.createNestApplication();
    prisma = moduleRef.get(PrismaService);

    app.use((req: any, _res: any, next: () => void) => {
      const actor = String(req.headers['x-test-actor'] || 'employeea').trim() as string;
      const normalizedActor = (
        Object.keys(ACTOR_USERS).includes(actor) ? actor : 'employeeA'
      ) as ActorKey;
      req.user = ACTOR_USERS[normalizedActor];
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

    await app.init();
  });

  beforeEach(async () => {
    await seedBaseData();
  });

  afterAll(async () => {
    await cleanupTestCompanies();
    if (app) {
      await app.close();
    }
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  it('scopes onboarding records to the actor company and blocks cross-company access', async () => {
    const onboardingA = await api()
      .post('/onboarding')
      .set(actorHeaders('managerA'))
      .send({
        employeeId: EMPLOYEE_A_ID,
        startDate: '2026-03-01',
      })
      .expect(201);

    await api()
      .post('/onboarding')
      .set(actorHeaders('managerA'))
      .send({
        employeeId: EMPLOYEE_B_ID,
        startDate: '2026-03-01',
      })
      .expect(403);

    await api()
      .post('/onboarding')
      .set(actorHeaders('managerB'))
      .send({
        employeeId: EMPLOYEE_B_ID,
        startDate: '2026-03-02',
      })
      .expect(201);

    const companyAList = await api().get('/onboarding').set(actorHeaders('managerA')).expect(200);

    expect(companyAList.body.total).toBe(1);
    expect(companyAList.body.data).toHaveLength(1);
    expect(companyAList.body.data[0].employee.id).toBe(EMPLOYEE_A_ID);

    const companyAStats = await api()
      .get('/onboarding/dashboard/stats')
      .set(actorHeaders('managerA'))
      .expect(200);

    expect(companyAStats.body.totalActive).toBe(1);

    await api()
      .get(`/onboarding/employee/${EMPLOYEE_A_ID}`)
      .set(actorHeaders('employeeA'))
      .expect(200);

    await api()
      .get(`/onboarding/employee/${EMPLOYEE_A_ID}`)
      .set(actorHeaders('employeeB'))
      .expect(403);

    await api().get(`/onboarding/${onboardingA.body.id}`).set(actorHeaders('managerB')).expect(403);
  });
});
