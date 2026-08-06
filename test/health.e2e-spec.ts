import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { HealthController } from '../src/modules/health/health.controller';
import { HealthService } from '../src/modules/health/health.service';
import { DistributedJobLockService } from '../src/common/services/distributed-job-lock.service';
import { DistributedRateLimitService } from '../src/common/services/distributed-rate-limit.service';
import { FileUploadService } from '../src/modules/file-upload/file-upload.service';
import { SsoService } from '../src/modules/sso/sso.service';
import { SearchService } from '../src/modules/search/search.service';

import request from 'supertest';

const HEALTH_TOKEN = 'health-e2e-token';

const expectRecentIsoTimestamp = (value: unknown) => {
  expect(typeof value).toBe('string');
  const parsed = Date.parse(String(value));
  expect(Number.isNaN(parsed)).toBe(false);
  expect(Math.abs(Date.now() - parsed)).toBeLessThan(5_000);
};

describe('Health API (e2e)', () => {
  let app: INestApplication;
  const originalEnv = { ...process.env };

  const prismaMock = {
    $queryRaw: jest.fn(),
  };
  const distributedJobLockMock = {
    getHealthSnapshot: jest.fn(),
  };
  const distributedRateLimitMock = {
    getHealthSnapshot: jest.fn(),
  };
  const fileUploadMock = {
    getVirusScanHealth: jest.fn(),
  };
  const ssoMock = {
    getHealthSnapshot: jest.fn(),
  };
  const searchMock = {
    getHealthSnapshot: jest.fn(),
  };

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      HEALTH_ENDPOINT_TOKEN: HEALTH_TOKEN,
      REDIS_URL: '',
      REDIS_HOST: '',
      REDIS_PORT: '',
      EMAIL_ENABLE_QUEUE: 'false',
      BACKGROUND_JOBS_ENABLED: 'false',
      WEBHOOK_DISPATCH_ENABLED: 'false',
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        HealthService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
        {
          provide: DistributedJobLockService,
          useValue: distributedJobLockMock,
        },
        {
          provide: DistributedRateLimitService,
          useValue: distributedRateLimitMock,
        },
        {
          provide: FileUploadService,
          useValue: fileUploadMock,
        },
        {
          provide: SsoService,
          useValue: ssoMock,
        },
        {
          provide: SearchService,
          useValue: searchMock,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    distributedJobLockMock.getHealthSnapshot.mockResolvedValue({
      redisConfigured: false,
      connected: true,
      strictMode: false,
      circuitOpen: false,
      consecutiveFailures: 0,
      backendUnavailableEvents: 0,
      details: 'Distributed job locks are available',
    });
    distributedRateLimitMock.getHealthSnapshot.mockResolvedValue({
      redisConfigured: false,
      connected: true,
      strictMode: false,
      circuitOpen: false,
      consecutiveFailures: 0,
      backendUnavailableEvents: 0,
      details: 'Distributed rate limiting is available',
    });
    fileUploadMock.getVirusScanHealth.mockResolvedValue({
      enabled: false,
      scanner: 'disabled',
      signaturesFresh: false,
      details: 'Virus scanning is disabled',
      signatureAgeHours: 0,
      signatureMaxAgeHours: 0,
    });
    ssoMock.getHealthSnapshot.mockResolvedValue({
      configuredProviders: 0,
      activeProviders: 0,
      usableProviders: 0,
      problemProviders: 0,
      pendingStates: 0,
      redisCacheConfigured: false,
      redisCacheReachable: false,
    });
    searchMock.getHealthSnapshot.mockResolvedValue({
      enabled: false,
      connected: false,
      latencyMs: 0,
      details: 'Elasticsearch is disabled',
    });
  });

  afterAll(async () => {
    process.env = originalEnv;
    await app?.close();
  });

  it('GET /health/live returns a live timestamp and sane uptime', async () => {
    const response = await request(app.getHttpServer()).get('/health/live').expect(200);

    expect(response.body.status).toBe('ok');
    expectRecentIsoTimestamp(response.body.timestamp);
    expect(response.body.uptimeSec).toEqual(expect.any(Number));
    expect(response.body.uptimeSec).toBeGreaterThanOrEqual(0);
    expect(response.body.uptimeSec).toBeLessThanOrEqual(Math.ceil(process.uptime()) + 1);
  });

  it('GET /health/ready hides detailed checks without the shared token', async () => {
    const response = await request(app.getHttpServer()).get('/health/ready').expect(200);

    expect(response.body).toEqual({
      status: 'ok',
      timestamp: expect.any(String),
      uptimeSec: expect.any(Number),
    });
    expectRecentIsoTimestamp(response.body.timestamp);
    expect(response.body.uptimeSec).toBeGreaterThanOrEqual(0);
    expect(response.body.checks).toBeUndefined();
    expect(response.body.process).toBeUndefined();
  });

  it('GET /health/ready returns detailed process metrics and bounded latencies with the shared token', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/ready')
      .set('x-health-token', HEALTH_TOKEN)
      .expect(200);

    expect(response.body.status).toBe('ok');
    expectRecentIsoTimestamp(response.body.timestamp);
    expect(response.body.uptimeSec).toEqual(expect.any(Number));
    expect(response.body.uptimeSec).toBeGreaterThanOrEqual(0);

    expect(response.body.process.memoryRssBytes).toEqual(expect.any(Number));
    expect(response.body.process.memoryRssBytes).toBeGreaterThan(0);
    expect(response.body.process.heapUsedBytes).toEqual(expect.any(Number));
    expect(response.body.process.heapUsedBytes).toBeGreaterThan(0);
    expect(response.body.process.heapTotalBytes).toEqual(expect.any(Number));
    expect(response.body.process.heapTotalBytes).toBeGreaterThanOrEqual(
      response.body.process.heapUsedBytes
    );
    expect(response.body.process.externalBytes).toEqual(expect.any(Number));
    expect(response.body.process.externalBytes).toBeGreaterThanOrEqual(0);
    expect(response.body.process.arrayBuffersBytes).toEqual(expect.any(Number));
    expect(response.body.process.arrayBuffersBytes).toBeGreaterThanOrEqual(0);
    expect(response.body.process.activeHandles).toEqual(expect.any(Number));
    expect(response.body.process.activeHandles).toBeGreaterThanOrEqual(0);
    expect(response.body.process.activeRequests).toEqual(expect.any(Number));
    expect(response.body.process.activeRequests).toBeGreaterThanOrEqual(0);
    expect(response.body.process.activeResources).toEqual(expect.any(Number));
    expect(response.body.process.activeResources).toBeGreaterThanOrEqual(0);
    expect(response.body.process.eventLoopLagMs).toEqual(expect.any(Number));
    expect(response.body.process.eventLoopLagMs).toBeGreaterThanOrEqual(0);
    expect(response.body.process.eventLoopLagMs).toBeLessThan(1000);

    expect(response.body.checks.database.state).toBe('up');
    expect(response.body.checks.database.latencyMs).toEqual(expect.any(Number));
    expect(response.body.checks.database.latencyMs).toBeGreaterThanOrEqual(0);
    expect(response.body.checks.database.latencyMs).toBeLessThan(100);

    expect(response.body.checks.redis.state).toBe('skipped');
    expect(response.body.checks.redis.latencyMs).toEqual(expect.any(Number));
    expect(response.body.checks.redis.latencyMs).toBeGreaterThanOrEqual(0);
    expect(response.body.checks.redis.latencyMs).toBeLessThan(100);
    expect(response.body.checks.redis.details).toBe('Redis is not configured');

    expect(response.body.checks.emailOutbox.state).toBe('skipped');
    expect(response.body.checks.emailOutbox.latencyMs).toEqual(expect.any(Number));
    expect(response.body.checks.emailOutbox.latencyMs).toBeGreaterThanOrEqual(0);
    expect(response.body.checks.emailOutbox.latencyMs).toBeLessThan(100);
    expect(response.body.checks.emailOutbox.details).toBe('Durable email outbox is disabled');

    expect(response.body.checks.webhookDispatch.state).toBe('skipped');
    expect(response.body.checks.webhookDispatch.latencyMs).toEqual(expect.any(Number));
    expect(response.body.checks.webhookDispatch.latencyMs).toBeGreaterThanOrEqual(0);
    expect(response.body.checks.webhookDispatch.latencyMs).toBeLessThan(100);
    expect(response.body.checks.webhookDispatch.details).toBe(
      'Webhook dispatch worker is disabled'
    );
  });

  it('GET /health returns degraded details and bounded failure latency when the database check fails', async () => {
    prismaMock.$queryRaw.mockRejectedValueOnce(new Error('db down'));

    const response = await request(app.getHttpServer())
      .get('/health')
      .set('x-health-token', HEALTH_TOKEN)
      .expect(503);

    expect(response.body.status).toBe('degraded');
    expectRecentIsoTimestamp(response.body.timestamp);
    expect(response.body.uptimeSec).toEqual(expect.any(Number));
    expect(response.body.uptimeSec).toBeGreaterThanOrEqual(0);

    expect(response.body.checks.database.state).toBe('down');
    expect(response.body.checks.database.latencyMs).toEqual(expect.any(Number));
    expect(response.body.checks.database.latencyMs).toBeGreaterThanOrEqual(0);
    expect(response.body.checks.database.latencyMs).toBeLessThan(100);
    expect(response.body.checks.database.details).toBe('db down');

    expect(response.body.process.memoryRssBytes).toEqual(expect.any(Number));
    expect(response.body.process.memoryRssBytes).toBeGreaterThan(0);
    expect(response.body.process.eventLoopLagMs).toEqual(expect.any(Number));
    expect(response.body.process.eventLoopLagMs).toBeGreaterThanOrEqual(0);
    expect(response.body.process.eventLoopLagMs).toBeLessThan(1000);
  });
});
