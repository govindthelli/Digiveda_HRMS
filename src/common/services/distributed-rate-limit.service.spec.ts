import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { observabilityMetrics } from '../observability/metrics.registry';
import {
  DistributedRateLimitService,
  DistributedRateLimitUnavailableError,
} from './distributed-rate-limit.service';

type RedisMock = {
  status: string;
  on: jest.Mock;
  once: jest.Mock;
  off: jest.Mock;
  connect: jest.Mock<Promise<void>, []>;
  ping: jest.Mock<Promise<string>, []>;
  incr: jest.Mock<Promise<number>, [string]>;
  pexpire: jest.Mock<Promise<number>, [string, number]>;
  pttl: jest.Mock<Promise<number>, [string]>;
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
    incr: jest.fn().mockResolvedValue(1),
    pexpire: jest.fn().mockResolvedValue(1),
    pttl: jest.fn().mockResolvedValue(1000),
    quit: jest.fn().mockResolvedValue(undefined),
  };
  createdRedisClients.push(client);
  return client;
};

jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => redisMockFactory());
});

describe('DistributedRateLimitService', () => {
  const createConfigService = (overrides: Record<string, string | undefined> = {}) =>
    ({
      get: jest.fn((key: string) => overrides[key]),
    }) as unknown as ConfigService;

  beforeEach(() => {
    createdRedisClients.length = 0;
    observabilityMetrics.resetForTests();
    jest.clearAllMocks();
  });

  it('falls back to in-memory counters for soft limits when Redis is not configured', async () => {
    const service = new DistributedRateLimitService(
      createConfigService({
        NODE_ENV: 'development',
      })
    );

    await expect(service.increment('default', 'ip:127.0.0.1', 1000)).resolves.toEqual(
      expect.objectContaining({
        count: 1,
      })
    );
    await expect(service.increment('default', 'ip:127.0.0.1', 1000)).resolves.toEqual(
      expect.objectContaining({
        count: 2,
      })
    );

    await expect(service.getHealthSnapshot()).resolves.toEqual(
      expect.objectContaining({
        backend: 'unavailable',
        redisConfigured: false,
        connected: false,
        strictMode: false,
        circuitOpen: false,
        consecutiveFailures: 0,
        backendUnavailableEvents: 2,
      })
    );
  });

  it('fails closed for hard consistency limits when Redis is unavailable', async () => {
    const service = new DistributedRateLimitService(
      createConfigService({
        NODE_ENV: 'development',
      })
    );

    await expect(
      service.increment('auth', 'ip:127.0.0.1', 1000, { consistency: 'hard' })
    ).rejects.toBeInstanceOf(DistributedRateLimitUnavailableError);
  });

  it('opens a circuit breaker after repeated Redis failures and keeps soft traffic on fallback counters', async () => {
    const service = new DistributedRateLimitService(
      createConfigService({
        REDIS_URL: 'redis://localhost:6379/0',
        RATE_LIMIT_REDIS_CIRCUIT_BREAKER_THRESHOLD: '2',
        RATE_LIMIT_REDIS_CIRCUIT_BREAKER_COOLDOWN_MS: '30000',
      })
    );
    const redisClient = createdRedisClients.at(-1);
    expect(redisClient).toBeDefined();
    redisClient!.incr.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(service.increment('default', 'ip:127.0.0.1', 1000)).resolves.toEqual(
      expect.objectContaining({
        count: 1,
      })
    );
    await expect(service.increment('default', 'ip:127.0.0.1', 1000)).resolves.toEqual(
      expect.objectContaining({
        count: 2,
      })
    );

    redisClient!.incr.mockClear();

    await expect(service.increment('default', 'ip:127.0.0.1', 1000)).resolves.toEqual(
      expect.objectContaining({
        count: 3,
      })
    );

    expect(redisClient!.incr).not.toHaveBeenCalled();
    await expect(service.getHealthSnapshot()).resolves.toEqual(
      expect.objectContaining({
        backend: 'redis',
        redisConfigured: true,
        connected: true,
        strictMode: false,
        circuitOpen: false,
        consecutiveFailures: 0,
        backendUnavailableEvents: 3,
      })
    );
  });

  it('recovers and clears failure state once Redis succeeds again', async () => {
    const service = new DistributedRateLimitService(
      createConfigService({
        REDIS_URL: 'redis://localhost:6379/0',
        RATE_LIMIT_REDIS_CIRCUIT_BREAKER_THRESHOLD: '3',
      })
    );
    const redisClient = createdRedisClients.at(-1);
    expect(redisClient).toBeDefined();
    redisClient!.incr.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(1);
    redisClient!.pttl.mockResolvedValue(1000);

    await expect(service.increment('default', 'ip:127.0.0.1', 1000)).resolves.toEqual(
      expect.objectContaining({
        count: 1,
      })
    );
    await expect(service.increment('default', 'ip:127.0.0.1', 1000)).resolves.toEqual(
      expect.objectContaining({
        count: 1,
      })
    );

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
    const service = new DistributedRateLimitService(
      createConfigService({
        REDIS_URL: 'redis://localhost:6379/0',
      })
    );

    await expect(service.getHealthSnapshot()).resolves.toEqual(
      expect.objectContaining({
        backend: 'redis',
        redisConfigured: true,
        connected: true,
        strictMode: false,
        circuitOpen: false,
        consecutiveFailures: 0,
      })
    );
  });

  it('emits a backend-unavailable metric when Redis failures occur', async () => {
    const service = new DistributedRateLimitService(
      createConfigService({
        REDIS_URL: 'redis://localhost:6379/0',
      })
    );
    const redisClient = createdRedisClients.at(-1);
    expect(redisClient).toBeDefined();
    redisClient!.incr.mockRejectedValue(new Error('socket hang up'));

    await expect(
      service.increment('auth', 'ip:127.0.0.1', 1000, { consistency: 'hard' })
    ).rejects.toBeInstanceOf(DistributedRateLimitUnavailableError);

    const metrics = await observabilityMetrics.renderMetrics();
    expect(metrics).toContain(
      'hrms_distributed_rate_limit_backend_unavailable_total{scope="auth",consistency="hard",reason="socket_hang_up",circuit_open="false",service="hrms-api"} 1'
    );
  });
});
