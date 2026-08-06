import { ConfigService } from '@nestjs/config';
import { observabilityMetrics } from '../observability/metrics.registry';
import {
  DistributedJobLockService,
  DistributedJobLockUnavailableError,
} from './distributed-job-lock.service';

type RedisMock = {
  status: string;
  on: jest.Mock;
  once: jest.Mock;
  off: jest.Mock;
  connect: jest.Mock<Promise<void>, []>;
  ping: jest.Mock<Promise<string>, []>;
  set: jest.Mock<Promise<string | null>, [string, string, string, number, string]>;
  eval: jest.Mock<Promise<number>, [string, number, string, string]>;
  quit: jest.Mock<Promise<void>, []>;
};

const createdRedisClients: RedisMock[] = [];

const redisMockFactory = (): RedisMock => {
  const client = {
    status: 'ready',
    on: jest.fn(),
    once: jest.fn(),
    off: jest.fn(),
    connect: jest.fn().mockImplementation(async () => {
      client.status = 'ready';
    }),
    ping: jest.fn().mockResolvedValue('PONG'),
    set: jest.fn().mockResolvedValue('OK'),
    eval: jest.fn().mockResolvedValue(1),
    quit: jest.fn().mockResolvedValue(undefined),
  };
  createdRedisClients.push(client);
  return client;
};

jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => redisMockFactory());
});

describe('DistributedJobLockService', () => {
  const createConfigService = (overrides: Record<string, string | undefined> = {}) =>
    ({
      get: jest.fn((key: string) => overrides[key]),
    }) as unknown as ConfigService;

  beforeEach(() => {
    createdRedisClients.length = 0;
    observabilityMetrics.resetForTests();
    jest.clearAllMocks();
  });

  it('fails closed when Redis is not configured', async () => {
    const service = new DistributedJobLockService(
      createConfigService({
        NODE_ENV: 'development',
        BACKGROUND_JOBS_ENABLED: 'false',
      })
    );

    await expect(
      service.runExclusive('processPendingDispatchJobs', async () => 'done')
    ).rejects.toMatchObject({
      operation: 'acquire',
      circuitOpen: false,
    });

    await expect(service.getHealthSnapshot()).resolves.toEqual(
      expect.objectContaining({
        backend: 'unavailable',
        redisConfigured: false,
        connected: false,
        strictMode: true,
        circuitOpen: false,
        consecutiveFailures: 0,
        backendUnavailableEvents: 1,
      })
    );
  });

  it('fails fast at init when background jobs are enabled without Redis', () => {
    expect(
      () =>
        new DistributedJobLockService(
          createConfigService({
            NODE_ENV: 'production',
            BACKGROUND_JOBS_ENABLED: 'true',
          })
        )
    ).toThrow(DistributedJobLockUnavailableError);
  });

  it('opens a circuit breaker after repeated Redis failures and short-circuits subsequent requests', async () => {
    const service = new DistributedJobLockService(
      createConfigService({
        REDIS_URL: 'redis://localhost:6379/0',
        BACKGROUND_JOB_LOCK_CIRCUIT_BREAKER_THRESHOLD: '2',
        BACKGROUND_JOB_LOCK_CIRCUIT_BREAKER_COOLDOWN_MS: '30000',
      })
    );
    const redisClient = createdRedisClients.at(-1);
    expect(redisClient).toBeDefined();
    redisClient!.set.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(
      service.runExclusive('processPendingDispatchJobs', async () => 'first')
    ).rejects.toMatchObject({
      operation: 'acquire',
      circuitOpen: false,
    });
    await expect(
      service.runExclusive('processPendingDispatchJobs', async () => 'second')
    ).rejects.toMatchObject({
      operation: 'acquire',
      circuitOpen: true,
    });

    redisClient!.set.mockClear();

    await expect(
      service.runExclusive('processPendingDispatchJobs', async () => 'third')
    ).rejects.toMatchObject({
      operation: 'acquire',
      circuitOpen: true,
    });

    expect(redisClient!.set).not.toHaveBeenCalled();
    await expect(service.getHealthSnapshot()).resolves.toEqual(
      expect.objectContaining({
        backend: 'redis',
        redisConfigured: true,
        connected: true,
        strictMode: true,
        circuitOpen: false,
        consecutiveFailures: 0,
        backendUnavailableEvents: 3,
      })
    );
  });

  it('recovers and clears failure state once Redis succeeds again', async () => {
    const service = new DistributedJobLockService(
      createConfigService({
        REDIS_URL: 'redis://localhost:6379/0',
        BACKGROUND_JOB_LOCK_CIRCUIT_BREAKER_THRESHOLD: '3',
      })
    );
    const redisClient = createdRedisClients.at(-1);
    expect(redisClient).toBeDefined();
    redisClient!.set.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce('OK');
    redisClient!.eval.mockResolvedValue(1);

    await expect(
      service.runExclusive('processScheduledReportsJob', async () => 'done')
    ).rejects.toBeInstanceOf(DistributedJobLockUnavailableError);
    await expect(
      service.runExclusive('processScheduledReportsJob', async () => 'done')
    ).resolves.toEqual({
      executed: true,
      result: 'done',
    });

    await expect(service.getHealthSnapshot()).resolves.toEqual(
      expect.objectContaining({
        connected: true,
        circuitOpen: false,
        consecutiveFailures: 0,
        backendUnavailableEvents: 1,
      })
    );
  });

  it('reports redis-backed health when Redis is configured', async () => {
    const service = new DistributedJobLockService(
      createConfigService({
        REDIS_URL: 'redis://localhost:6379/0',
      })
    );

    await expect(service.getHealthSnapshot()).resolves.toEqual(
      expect.objectContaining({
        backend: 'redis',
        redisConfigured: true,
        connected: true,
        strictMode: true,
        circuitOpen: false,
        consecutiveFailures: 0,
      })
    );
  });

  it('emits a backend-unavailable metric when Redis failures occur', async () => {
    const service = new DistributedJobLockService(
      createConfigService({
        REDIS_URL: 'redis://localhost:6379/0',
      })
    );
    const redisClient = createdRedisClients.at(-1);
    expect(redisClient).toBeDefined();
    redisClient!.set.mockRejectedValue(new Error('socket hang up'));

    await expect(
      service.runExclusive('processScheduledCommunication', async () => 'done')
    ).rejects.toBeInstanceOf(DistributedJobLockUnavailableError);

    const metrics = await observabilityMetrics.renderMetrics();
    expect(metrics).toContain(
      'hrms_distributed_job_lock_backend_unavailable_total{operation="acquire",reason="socket_hang_up",circuit_open="false",service="hrms-api"} 1'
    );
  });
});
