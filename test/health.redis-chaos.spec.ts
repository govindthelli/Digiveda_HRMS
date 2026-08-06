import { createServer, Server, Socket } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DistributedJobLockService } from '../src/common/services/distributed-job-lock.service';
import { DistributedRateLimitService } from '../src/common/services/distributed-rate-limit.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { FileUploadService } from '../src/modules/file-upload/file-upload.service';
import { HealthController } from '../src/modules/health/health.controller';
import { HealthService } from '../src/modules/health/health.service';
import { SearchService } from '../src/modules/search/search.service';
import { SsoService } from '../src/modules/sso/sso.service';

import request from 'supertest';

const HEALTH_TOKEN = 'health-chaos-token';

const waitFor = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

jest.setTimeout(30_000);

type RedisProbeServer = {
  url: string;
  close: () => Promise<void>;
};

function redisResponsesFor(buffer: Buffer) {
  const lines = buffer.toString('utf8').split('\r\n');
  const responses: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const arrayHeader = lines[index];
    if (!arrayHeader.startsWith('*')) {
      continue;
    }

    const argumentCount = Number(arrayHeader.slice(1));
    const args: string[] = [];

    for (let argIndex = 0; argIndex < argumentCount; argIndex += 1) {
      index += 1;
      const lengthHeader = lines[index];
      if (!lengthHeader?.startsWith('$')) {
        break;
      }

      index += 1;
      args.push((lines[index] || '').toLowerCase());
    }

    const command = args[0];
    if (command === 'ping') {
      responses.push('+PONG\r\n');
    } else {
      responses.push('+OK\r\n');
    }
  }

  return responses.length > 0 ? responses.join('') : '+OK\r\n';
}

async function startRedisProbeServer(): Promise<RedisProbeServer> {
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
    });
    socket.on('data', buffer => {
      const request = buffer.toString('utf8').toLowerCase();
      socket.write(redisResponsesFor(buffer), () => {
        if (request.includes('\r\nquit\r\n')) {
          socket.end();
        }
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    await closeServer(server);
    throw new Error('Redis probe server failed to allocate a TCP port');
  }

  return {
    url: `redis://127.0.0.1:${address.port}`,
    close: () => closeRedisProbeServer(server, sockets),
  };
}

async function closeRedisProbeServer(server: Server, sockets: Set<Socket>) {
  for (const socket of sockets) {
    socket.destroy();
  }
  sockets.clear();
  await closeServer(server);
}

async function closeServer(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.close(error => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

describe('Health readiness redis chaos (fault injection)', () => {
  let app: INestApplication | null = null;
  let redisProbe: RedisProbeServer | null = null;
  const originalEnv = { ...process.env };

  const prismaMock = {
    $queryRaw: jest.fn(),
  };
  const distributedRateLimitMock = {
    getHealthSnapshot: jest.fn(),
  };
  const distributedJobLockMock = {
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

  async function createApp() {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        HealthService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
        {
          provide: DistributedRateLimitService,
          useValue: distributedRateLimitMock,
        },
        {
          provide: DistributedJobLockService,
          useValue: distributedJobLockMock,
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

    const nextApp = moduleRef.createNestApplication();
    await nextApp.init();
    app = nextApp;
    return nextApp;
  }

  async function closeApp() {
    if (!app) {
      return;
    }

    await app.close();
    app = null;
  }

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      HEALTH_ENDPOINT_TOKEN: HEALTH_TOKEN,
      REDIS_HOST: '',
      REDIS_PORT: '',
      EMAIL_ENABLE_QUEUE: 'false',
      BACKGROUND_JOBS_ENABLED: 'false',
      WEBHOOK_DISPATCH_ENABLED: 'false',
    };
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    distributedRateLimitMock.getHealthSnapshot.mockResolvedValue({
      connected: true,
      redisConfigured: true,
      strictMode: true,
      circuitOpen: false,
      consecutiveFailures: 0,
      backendUnavailableEvents: 0,
    });
    distributedJobLockMock.getHealthSnapshot.mockResolvedValue({
      connected: true,
      redisConfigured: true,
      strictMode: true,
      circuitOpen: false,
      consecutiveFailures: 0,
      backendUnavailableEvents: 0,
    });
    fileUploadMock.getVirusScanHealth.mockResolvedValue({
      enabled: false,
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
    });
  });

  afterEach(async () => {
    await closeApp();
  });

  afterAll(async () => {
    process.env = originalEnv;
    await closeApp();
    await redisProbe?.close().catch(() => undefined);
  });

  it('degrades readiness when redis connectivity is severed and recovers after re-enable', async () => {
    redisProbe = await startRedisProbeServer();
    process.env.REDIS_URL = redisProbe.url;

    const healthyApp = await createApp();
    const healthyResponse = await request(healthyApp.getHttpServer())
      .get('/health/ready')
      .set('x-health-token', HEALTH_TOKEN)
      .expect(200);

    expect(healthyResponse.body.status).toBe('ok');
    expect(healthyResponse.body.checks.database.state).toBe('up');
    expect(healthyResponse.body.checks.redis.state).toBe('up');
    expect(healthyResponse.body.checks.redis.latencyMs).toEqual(expect.any(Number));
    expect(healthyResponse.body.checks.redis.latencyMs).toBeGreaterThanOrEqual(0);
    expect(healthyResponse.body.checks.redis.latencyMs).toBeLessThan(500);
    await closeApp();

    await redisProbe.close();
    redisProbe = null;
    await waitFor(250);

    const degradedApp = await createApp();
    const degradedResponse = await request(degradedApp.getHttpServer())
      .get('/health/ready')
      .set('x-health-token', HEALTH_TOKEN)
      .expect(503);

    expect(degradedResponse.body.status).toBe('degraded');
    expect(degradedResponse.body.checks.database.state).toBe('up');
    expect(degradedResponse.body.checks.redis.state).toBe('down');
    expect(degradedResponse.body.checks.redis.latencyMs).toEqual(expect.any(Number));
    expect(degradedResponse.body.checks.redis.latencyMs).toBeGreaterThanOrEqual(0);
    expect(degradedResponse.body.checks.redis.latencyMs).toBeLessThan(2500);
    expect(typeof degradedResponse.body.checks.redis.details).toBe('string');
    expect(degradedResponse.body.checks.redis.details.length).toBeGreaterThan(0);
    await closeApp();

    redisProbe = await startRedisProbeServer();
    process.env.REDIS_URL = redisProbe.url;
    await waitFor(250);

    const recoveredApp = await createApp();
    const recoveredResponse = await request(recoveredApp.getHttpServer())
      .get('/health/ready')
      .set('x-health-token', HEALTH_TOKEN)
      .expect(200);

    expect(recoveredResponse.body.status).toBe('ok');
    expect(recoveredResponse.body.checks.database.state).toBe('up');
    expect(recoveredResponse.body.checks.redis.state).toBe('up');
    expect(recoveredResponse.body.checks.redis.latencyMs).toEqual(expect.any(Number));
    expect(recoveredResponse.body.checks.redis.latencyMs).toBeGreaterThanOrEqual(0);
    expect(recoveredResponse.body.checks.redis.latencyMs).toBeLessThan(500);
    await closeApp();
  });
});
