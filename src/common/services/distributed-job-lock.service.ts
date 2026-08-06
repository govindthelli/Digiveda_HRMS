import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { observabilityMetrics } from '../observability/metrics.registry';

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);

type JobLockOperation = 'acquire' | 'release';

export interface DistributedJobLockHealthSnapshot {
  backend: 'redis' | 'unavailable';
  redisConfigured: boolean;
  connected: boolean;
  strictMode: boolean;
  circuitOpen: boolean;
  consecutiveFailures: number;
  backendUnavailableEvents: number;
  details?: string;
}

export class DistributedJobLockUnavailableError extends Error {
  constructor(
    public readonly reason: string,
    public readonly operation: JobLockOperation,
    public readonly circuitOpen: boolean
  ) {
    super(`Distributed background job locking is unavailable during ${operation}: ${reason}`);
  }
}

@Injectable()
export class DistributedJobLockService implements OnModuleDestroy {
  private readonly logger = new Logger(DistributedJobLockService.name);
  private readonly redisClient: Redis | null;
  private readonly redisPrefix: string;
  private readonly defaultTtlMs: number;
  private readonly connectTimeoutMs: number;
  private readonly circuitBreakerFailureThreshold: number;
  private readonly circuitBreakerCooldownMs: number;
  private consecutiveFailures = 0;
  private backendUnavailableEvents = 0;
  private circuitOpenUntil = 0;
  private lastFailureReason: string | null = null;

  constructor(private readonly configService: ConfigService) {
    this.redisPrefix =
      this.configService.get<string>('BACKGROUND_JOB_LOCK_PREFIX')?.trim() || 'hrms:job-lock';
    this.defaultTtlMs = this.readPositiveInteger('BACKGROUND_JOB_LOCK_TTL_MS', 15 * 60 * 1000);
    this.connectTimeoutMs = this.readPositiveInteger(
      'BACKGROUND_JOB_LOCK_REDIS_CONNECT_TIMEOUT_MS',
      1500
    );
    this.circuitBreakerFailureThreshold = this.readPositiveInteger(
      'BACKGROUND_JOB_LOCK_CIRCUIT_BREAKER_THRESHOLD',
      3
    );
    this.circuitBreakerCooldownMs = this.readPositiveInteger(
      'BACKGROUND_JOB_LOCK_CIRCUIT_BREAKER_COOLDOWN_MS',
      30000
    );

    const redisUrl = this.configService.get<string>('REDIS_URL')?.trim();
    const redisHost = this.configService.get<string>('REDIS_HOST')?.trim();
    const redisPort = this.readPositiveInteger('REDIS_PORT', 6379);
    const redisDb = Number(this.configService.get<string>('REDIS_DB') || 0);
    const redisPassword = this.configService.get<string>('REDIS_PASSWORD')?.trim();

    if (!redisUrl && !redisHost) {
      if (this.isBackgroundJobsEnabled()) {
        throw new DistributedJobLockUnavailableError(
          'Redis is required when BACKGROUND_JOBS_ENABLED=true',
          'acquire',
          false
        );
      }

      this.redisClient = null;
      this.logger.error(
        'Redis is not configured; distributed background job locking will fail closed until Redis is available'
      );
      return;
    }

    this.redisClient = redisUrl
      ? new Redis(redisUrl, {
          lazyConnect: true,
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
          connectTimeout: this.connectTimeoutMs,
          enableReadyCheck: false,
        })
      : new Redis({
          host: redisHost,
          port: redisPort,
          db: Number.isFinite(redisDb) ? redisDb : 0,
          password: redisPassword || undefined,
          lazyConnect: true,
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
          connectTimeout: this.connectTimeoutMs,
          enableReadyCheck: false,
        });

    this.redisClient.on('error', error => {
      this.logger.error(`Distributed job lock Redis error: ${error.message}`);
    });
  }

  async runExclusive<T>(
    jobName: string,
    callback: () => Promise<T>,
    ttlMs: number = this.defaultTtlMs
  ): Promise<{ executed: boolean; result?: T }> {
    const normalizedJobName = String(jobName || '').trim();
    if (!normalizedJobName) {
      throw new Error('jobName is required for distributed locking');
    }

    const normalizedTtlMs = Math.max(1000, Math.floor(ttlMs));
    const lockKey = `${this.redisPrefix}:${normalizedJobName}`;
    const lockToken = randomUUID();
    const acquired = await this.acquire(lockKey, lockToken, normalizedTtlMs);

    if (!acquired) {
      this.logger.debug(
        `Skipping background job ${normalizedJobName} because another worker holds the lock`
      );
      return { executed: false };
    }

    try {
      const result = await callback();
      return { executed: true, result };
    } finally {
      await this.release(lockKey, lockToken);
    }
  }

  async onModuleDestroy() {
    if (this.redisClient) {
      this.redisClient.disconnect();
    }
  }

  async getHealthSnapshot(): Promise<DistributedJobLockHealthSnapshot> {
    if (!this.redisClient) {
      return {
        backend: 'unavailable',
        redisConfigured: false,
        connected: false,
        strictMode: this.isStrictRuntime(),
        circuitOpen: false,
        consecutiveFailures: this.consecutiveFailures,
        backendUnavailableEvents: this.backendUnavailableEvents,
        details: 'Redis is not configured for distributed background job locking',
      };
    }

    try {
      await this.ensureRedisConnected();
      const response = await this.redisClient.ping();
      if (response === 'PONG') {
        this.recordBackendRecovery();
      }

      return {
        backend: 'redis',
        redisConfigured: true,
        connected: response === 'PONG',
        strictMode: this.isStrictRuntime(),
        circuitOpen: this.isCircuitOpen(),
        consecutiveFailures: this.consecutiveFailures,
        backendUnavailableEvents: this.backendUnavailableEvents,
        details:
          response === 'PONG'
            ? undefined
            : `Unexpected Redis ping response for distributed job locking: ${response}`,
      };
    } catch (error) {
      return {
        backend: 'redis',
        redisConfigured: true,
        connected: false,
        strictMode: this.isStrictRuntime(),
        circuitOpen: this.isCircuitOpen(),
        consecutiveFailures: this.consecutiveFailures,
        backendUnavailableEvents: this.backendUnavailableEvents,
        details: this.lastFailureReason ?? (error instanceof Error ? error.message : String(error)),
      };
    }
  }

  private async acquire(lockKey: string, lockToken: string, ttlMs: number) {
    if (!this.redisClient) {
      this.recordUnavailable('acquire', 'Redis is not configured', false);
      throw new DistributedJobLockUnavailableError('Redis is not configured', 'acquire', false);
    }

    this.assertCircuitClosed('acquire');

    try {
      await this.ensureRedisConnected();
      const response = await this.redisClient.set(lockKey, lockToken, 'PX', ttlMs, 'NX');
      this.recordBackendRecovery();
      return response === 'OK';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.failClosed('acquire', message);
    }
  }

  private async release(lockKey: string, lockToken: string) {
    if (!this.redisClient) {
      this.recordUnavailable('release', 'Redis is not configured', false);
      throw new DistributedJobLockUnavailableError('Redis is not configured', 'release', false);
    }

    this.assertCircuitClosed('release');

    try {
      await this.ensureRedisConnected();
      await this.redisClient.eval(
        `
          if redis.call("get", KEYS[1]) == ARGV[1] then
            return redis.call("del", KEYS[1])
          end
          return 0
        `,
        1,
        lockKey,
        lockToken
      );
      this.recordBackendRecovery();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.failClosed('release', message);
    }
  }

  private async ensureRedisConnected() {
    if (!this.redisClient) {
      return;
    }

    if (this.redisClient.status === 'ready') {
      return;
    }

    if (this.redisClient.status === 'connecting' || this.redisClient.status === 'connect') {
      await this.waitForRedisReady();
      return;
    }

    if (this.redisClient.status === 'reconnecting') {
      await this.waitForRedisReady();
      return;
    }

    await this.redisClient.connect();
    await this.waitForRedisReady();
  }

  private async waitForRedisReady() {
    if (!this.redisClient || this.redisClient.status === 'ready') {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const client = this.redisClient!;
      let settled = false;

      const cleanup = () => {
        client.off('ready', onReady);
        client.off('error', onError);
        client.off('close', onClose);
        client.off('end', onEnd);
        clearTimeout(timer);
      };

      const settle = (callback: () => void) => {
        if (settled) {
          return;
        }

        settled = true;
        cleanup();
        callback();
      };

      const onReady = () => settle(resolve);
      const onError = (error: Error) => settle(() => reject(error));
      const onClose = () =>
        settle(() => reject(new Error('Redis connection closed before becoming ready')));
      const onEnd = () =>
        settle(() => reject(new Error('Redis connection ended before becoming ready')));

      const timer = setTimeout(() => {
        settle(() => reject(new Error('Timed out waiting for Redis distributed job lock backend')));
      }, this.connectTimeoutMs);

      client.once('ready', onReady);
      client.once('error', onError);
      client.once('close', onClose);
      client.once('end', onEnd);
    });
  }

  private assertCircuitClosed(operation: JobLockOperation) {
    if (!this.isCircuitOpen()) {
      return;
    }

    const retrySeconds = Math.max(1, Math.ceil((this.circuitOpenUntil - Date.now()) / 1000));
    this.recordUnavailable(operation, `Redis circuit breaker is open for ${retrySeconds}s`, true);
    throw new DistributedJobLockUnavailableError(
      `Redis circuit breaker is open for ${retrySeconds}s`,
      operation,
      true
    );
  }

  private failClosed(operation: JobLockOperation, reason: string): never {
    this.recordRedisFailure(reason);
    this.recordUnavailable(operation, reason, this.isCircuitOpen());
    throw new DistributedJobLockUnavailableError(reason, operation, this.isCircuitOpen());
  }

  private recordRedisFailure(reason: string) {
    this.lastFailureReason = reason;
    this.consecutiveFailures += 1;

    if (this.consecutiveFailures >= this.circuitBreakerFailureThreshold && !this.isCircuitOpen()) {
      this.circuitOpenUntil = Date.now() + this.circuitBreakerCooldownMs;
      this.logger.error(
        `Distributed job-lock circuit breaker opened after ${this.consecutiveFailures} consecutive Redis failures`
      );
      return;
    }

    this.logger.error(`Distributed job-lock backend failure: ${reason}`);
  }

  private recordUnavailable(operation: JobLockOperation, reason: string, circuitOpen: boolean) {
    this.backendUnavailableEvents += 1;
    observabilityMetrics.observeDistributedJobLockBackendUnavailable({
      operation,
      reason,
      circuitOpen,
    });
  }

  private recordBackendRecovery() {
    if (this.consecutiveFailures === 0 && !this.isCircuitOpen() && !this.lastFailureReason) {
      return;
    }

    if (this.isCircuitOpen() || this.lastFailureReason) {
      this.logger.log('Distributed job-lock backend recovered');
    }

    this.consecutiveFailures = 0;
    this.circuitOpenUntil = 0;
    this.lastFailureReason = null;
  }

  private isCircuitOpen() {
    return this.circuitOpenUntil > Date.now();
  }

  private isBackgroundJobsEnabled() {
    const raw = this.configService.get<string>('BACKGROUND_JOBS_ENABLED');
    return typeof raw === 'string' && TRUE_VALUES.has(raw.trim().toLowerCase());
  }

  private isStrictRuntime() {
    return true;
  }

  private readPositiveInteger(name: string, fallback: number) {
    const parsed = Number(this.configService.get<string>(name));
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
  }
}
