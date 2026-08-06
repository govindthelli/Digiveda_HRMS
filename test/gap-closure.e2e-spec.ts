import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { BenefitsController } from '../src/modules/benefits/benefits.controller';
import { BenefitsService } from '../src/modules/benefits/benefits.service';
import { DepartmentsController } from '../src/modules/departments/departments.controller';
import { DepartmentsService } from '../src/modules/departments/departments.service';

import request from 'supertest';

describe('Gap Closure APIs (e2e)', () => {
  let app: INestApplication;
  const companyId = '11111111-1111-1111-1111-111111111111';

  const prismaMock = {
    company: {
      findUnique: jest.fn().mockResolvedValue({ id: companyId, isActive: true, settings: {} }),
    },
    benefitPlan: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    benefitEnrollment: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    insurancePolicy: {
      count: jest.fn().mockResolvedValue(0),
    },
    insuranceClaim: {
      count: jest.fn().mockResolvedValue(0),
    },
    flexiComponent: {
      count: jest.fn().mockResolvedValue(0),
    },
    flexiDeclaration: {
      count: jest.fn().mockResolvedValue(0),
    },
    perkCatalogItem: {
      count: jest.fn().mockResolvedValue(0),
    },
    perkEnrollment: {
      count: jest.fn().mockResolvedValue(0),
    },
    esopGrant: {
      count: jest.fn().mockResolvedValue(0),
    },
    esopExerciseRequest: {
      count: jest.fn().mockResolvedValue(0),
    },
    retirementBenefitProfile: {
      count: jest.fn().mockResolvedValue(0),
    },
    department: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BenefitsController, DepartmentsController],
      providers: [
        BenefitsService,
        DepartmentsService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
        { provide: RolesGuard, useValue: { canActivate: () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: any, _res: any, next: () => void) => {
      req.user = {
        id: '22222222-2222-2222-2222-222222222222',
        role: { code: 'SUPER_ADMIN' },
        employee: { companyId },
      };
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /benefits/plans returns 200 with array', async () => {
    const response = await request(app.getHttpServer())
      .get('/benefits/plans')
      .query({ companyId })
      .expect(200);

    expect(Array.isArray(response.body)).toBe(true);
  });

  it('GET /benefits/dashboard returns summary object', async () => {
    const response = await request(app.getHttpServer())
      .get('/benefits/dashboard')
      .query({ companyId })
      .expect(200);

    expect(response.body).toMatchObject({
      totalPlans: 0,
      totalEnrollments: 0,
    });
  });

  it('GET /departments returns paginated payload with explicit companyId query', async () => {
    const response = await request(app.getHttpServer())
      .get('/departments')
      .query({ companyId, page: 1, limit: 10 })
      .expect(200);

    expect(Array.isArray(response.body.data)).toBe(true);
    expect(response.body.total).toBe(0);
    expect(Number(response.body.page)).toBe(1);
    expect(Number(response.body.limit)).toBe(10);
  });

  it('GET /departments returns 200 without companyId query using authenticated tenant context', async () => {
    const response = await request(app.getHttpServer())
      .get('/departments')
      .query({ page: 1, limit: 10 })
      .expect(200);

    expect(Array.isArray(response.body.data)).toBe(true);
    expect(response.body.total).toBe(0);
    expect(Number(response.body.page)).toBe(1);
    expect(Number(response.body.limit)).toBe(10);
  });
});
