import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ApiPlatformController } from '../src/modules/api-platform/api-platform.controller';
import { ApiPlatformService } from '../src/modules/api-platform/api-platform.service';
import { IntegrationsController } from '../src/modules/integrations/integrations.controller';
import { IntegrationsService } from '../src/modules/integrations/integrations.service';
import { MultiEntityController } from '../src/modules/multi-entity/multi-entity.controller';
import { MultiEntityService } from '../src/modules/multi-entity/multi-entity.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { SsoController } from '../src/modules/sso/sso.controller';
import { SsoService } from '../src/modules/sso/sso.service';
import { WebhooksController } from '../src/modules/webhooks/webhooks.controller';
import { WebhooksService } from '../src/modules/webhooks/webhooks.service';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { DistributedJobLockService } from '../src/common/services/distributed-job-lock.service';
import { DistributedRateLimitService } from '../src/common/services/distributed-rate-limit.service';
import { AuditLogsService } from '../src/modules/audit-logs/audit-logs.service';

import request from 'supertest';

describe('Enterprise APIs (e2e)', () => {
  let app: INestApplication;

  const prismaMock = {
    integrationConfig: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    company: {
      findMany: jest.fn().mockResolvedValue([{ currency: 'USD' }, { currency: 'INR' }]),
    },
    currencyExchangeRate: {
      findMany: jest.fn().mockImplementation(({ select }: { select: Record<string, boolean> }) => {
        if (select?.fromCurrency) {
          return Promise.resolve([{ fromCurrency: 'USD' }, { fromCurrency: 'EUR' }]);
        }
        return Promise.resolve([{ toCurrency: 'INR' }, { toCurrency: 'GBP' }]);
      }),
    },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        WebhooksController,
        ApiPlatformController,
        IntegrationsController,
        MultiEntityController,
        SsoController,
      ],
      providers: [
        WebhooksService,
        ApiPlatformService,
        IntegrationsService,
        MultiEntityService,
        SsoService,
        {
          provide: AuthService,
          useValue: {
            loginWithSso: jest.fn(),
          },
        },
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn(),
            getOrThrow: jest.fn(),
          },
        },
        {
          provide: DistributedJobLockService,
          useValue: {
            runExclusive: jest.fn(async (_key: string, callback: () => Promise<unknown>) =>
              callback()
            ),
          },
        },
        {
          provide: DistributedRateLimitService,
          useValue: {
            increment: jest
              .fn()
              .mockResolvedValue({ count: 1, resetAt: Date.now() + 60_000 }),
          },
        },
        {
          provide: AuditLogsService,
          useValue: {
            create: jest.fn(),
          },
        },
        { provide: RolesGuard, useValue: { canActivate: () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: any, _res: any, next: () => void) => {
      req.user = {
        id: '8d0f98a5-9b7f-4d5d-a28f-73926f8bb6f0',
        role: { code: 'SUPER_ADMIN' },
      };
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /webhooks/events returns supported event list', async () => {
    const response = await request(app.getHttpServer()).get('/webhooks/events').expect(200);

    expect(response.body.success).toBe(true);
    expect(Array.isArray(response.body.data)).toBe(true);
    expect(response.body.total).toBeGreaterThan(0);
  });

  it('GET /api-platform/scopes returns scope modules', async () => {
    const response = await request(app.getHttpServer()).get('/api-platform/scopes').expect(200);

    expect(response.body.modules).toBeDefined();
    expect(response.body.modules.employees).toBeDefined();
    expect(Array.isArray(response.body.modules.employees.scopes)).toBe(true);
  });

  it('GET /integrations/providers returns available providers', async () => {
    const response = await request(app.getHttpServer()).get('/integrations/providers').expect(200);

    expect(Array.isArray(response.body.data)).toBe(true);
    expect(response.body.data.length).toBeGreaterThan(0);
  });

  it('GET /integrations/categories returns integration categories', async () => {
    const response = await request(app.getHttpServer()).get('/integrations/categories').expect(200);

    expect(Array.isArray(response.body.data)).toBe(true);
    expect(
      response.body.data.some((category: { key: string }) => category.key === 'SSO_AUTH')
    ).toBe(true);
  });

  it('GET /multi-entity/currencies returns supported currency catalog', async () => {
    const response = await request(app.getHttpServer()).get('/multi-entity/currencies').expect(200);

    expect(Array.isArray(response.body)).toBe(true);
    expect(response.body.some((currency: { code: string }) => currency.code === 'USD')).toBe(true);
  });

  it('GET /sso/providers/:companyId returns SSO provider list', async () => {
    const response = await request(app.getHttpServer()).get('/sso/providers/company-1').expect(200);

    expect(Array.isArray(response.body.data)).toBe(true);
    expect(response.body.total).toBeDefined();
  });
});
