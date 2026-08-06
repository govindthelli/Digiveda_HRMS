import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { observabilityMetrics } from '../observability/metrics.registry';

type CounterRecord = {
  count: number;
  resetAt: number;
};

type RateLimitConsistency = 'soft' | 'hard';

export interface DistributedRateLimitHealthSnapshot {
  backend: 'redis' | 'unavailable';
  redisConfigured: boolean;
  connected: boolean;
  strictMode: boolean;
  circuitOpen: boolean;
  consecutiveFailures: number;
  backendUnavailableEvents: number;
  details?: string;
}

export class DistributedRateLimitUnavailableError extends Error {
  constructor(
    public readonly scope: string,
    public readonly reason: string,
    public readonly consistency: RateLimitConsistency,
    public readonly circuitOpen: boolean
  ) {
    super(`Distributed rate limiting is unavailable for ${scope}: ${reason}`);
  }
}

@Injectable()
export class DistributedRateLimitService implements OnModuleDestroy {
  private readonly logger = new Logger(DistributedRateLimitService.name);
  private readonly redisPrefix: string;
  private readonly redisClient: Redis | null;
  private readonly fallbackCounters = new Map<string, CounterRecord>();
  private readonly circuitBreakerFailureThreshold: number;
  private readonly circuitBreakerCooldownMs: number;
  private readonly connectTimeoutMs: number;
  private consecutiveFailures = 0;
  private backendUnavailableEvents = 0;
  private circuitOpenUntil = 0;
  private lastFailureReason: string | null = null;
  private lastSoftFallbackAlertAt = 0;

  constructor(private readonly configService: ConfigService) {
    this.redisPrefix =
      this.configService.get<string>('RATE_LIMIT_REDIS_PREFIX')?.trim() || 'hrms:rate-limit';
    this.circuitBreakerFailureThreshold = this.readPositiveInteger(
      'RATE_LIMIT_REDIS_CIRCUIT_BREAKER_THRESHOLD',
      3
    );
    this.circuitBreakerCooldownMs = this.readPositiveInteger(
      'RATE_LIMIT_REDIS_CIRCUIT_BREAKER_COOLDOWN_MS',
      30000
    );
    this.connectTimeoutMs = this.readPositiveInteger('RATE_LIMIT_REDIS_CONNECT_TIMEOUT_MS', 1500);

    const redisUrl = this.configService.get<string>('REDIS_URL')?.trim();
    const host = this.configService.get<string>('REDIS_HOST')?.trim();
    const port = Number(this.configService.get<string>('REDIS_PORT') || 6379);
    const db = Number(this.configService.get<string>('REDIS_DB') || 0);
    const password = this.configService.get<string>('REDIS_PASSWORD')?.trim();

    if (!redisUrl && !host) {
      const nodeEnv = (this.configService.get<string>('NODE_ENV') || '').toLowerCase();
      if (nodeEnv === 'production') {
        throw new Error(
          'FATAL: Redis is required in production for distributed rate limiting. ' +
            'Set REDIS_URL or REDIS_HOST environment variable.'
        );
      }
      this.redisClient = null;
      this.logger.warn(
        'Redis is not configured; soft rate limiting will fall back to in-memory counters'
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
          host,
          port: Number.isFinite(port) ? port : 6379,
          db: Number.isFinite(db) ? db : 0,
          password: password || undefined,
          lazyConnect: true,
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
          connectTimeout: this.connectTimeoutMs,
          enableReadyCheck: false,
        });

    this.redisClient.on('error', error => {
      this.logger.error(`Redis rate-limit storage error: ${error.message}`);
    });
  }

  async increment(
    scope: string,
    actorKey: string,
    ttlMs: number,
    options: { consistency?: RateLimitConsistency } = {}
  ): Promise<CounterRecord> {
    const normalizedTtl = Math.max(1000, Math.floor(ttlMs));
    const key = `${this.redisPrefix}:${scope}:${actorKey}`;
    const consistency = options.consistency || 'soft';

    if (!this.redisClient) {
      return this.handleUnavailable(
        scope,
        actorKey,
        normalizedTtl,
        consistency,
        'Redis is not configured',
        false
      );
    }

    const circuitOpenReason = this.getCircuitOpenReason();
    if (circuitOpenReason) {
      return this.handleUnavailable(
        scope,
        actorKey,
        normalizedTtl,
        consistency,
        circuitOpenReason,
        true
      );
    }

    try {
      await this.ensureRedisConnected();

      const count = await this.redisClient!.incr(key);
      if (count === 1) {
        await this.redisClient!.pexpire(key, normalizedTtl);
      }

      let remainingTtl = await this.redisClient!.pttl(key);
      if (!Number.isFinite(remainingTtl) || remainingTtl < 0) {
        remainingTtl = normalizedTtl;
        await this.redisClient!.pexpire(key, normalizedTtl);
      }

      this.recordBackendRecovery();

      return {
        count,
        resetAt: Date.now() + remainingTtl,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.handleBackendFailure(scope, actorKey, normalizedTtl, consistency, message);
    }
  }

  async onModuleDestroy() {
    this.fallbackCounters.clear();
    if (this.redisClient) {
      this.redisClient.disconnect();
    }
  }

  async getHealthSnapshot(): Promise<DistributedRateLimitHealthSnapshot> {
    if (!this.redisClient) {
      return {
        backend: 'unavailable',
        redisConfigured: false,
        connected: false,
        strictMode: this.isStrictRuntime(),
        circuitOpen: false,
        consecutiveFailures: this.consecutiveFailures,
        backendUnavailableEvents: this.backendUnavailableEvents,
        details: 'Redis is not configured for distributed rate limiting',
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
            : `Unexpected Redis ping response for rate limits: ${response}`,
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
        settle(() => reject(new Error('Timed out waiting for Redis rate-limit backend')));
      }, this.connectTimeoutMs);

      client.once('ready', onReady);
      client.once('error', onError);
      client.once('close', onClose);
      client.once('end', onEnd);
    });
  }

  private getCircuitOpenReason() {
    if (!this.isCircuitOpen()) {
      return null;
    }
    const retrySeconds = Math.max(1, Math.ceil((this.circuitOpenUntil - Date.now()) / 1000));
    return `Redis circuit breaker is open for ${retrySeconds}s`;
  }

  private handleBackendFailure(
    scope: string,
    actorKey: string,
    ttlMs: number,
    consistency: RateLimitConsistency,
    reason: string
  ) {
    this.recordRedisFailure(reason);
    return this.handleUnavailable(
      scope,
      actorKey,
      ttlMs,
      consistency,
      reason,
      this.isCircuitOpen()
    );
  }

  private handleUnavailable(
    scope: string,
    actorKey: string,
    ttlMs: number,
    consistency: RateLimitConsistency,
    reason: string,
    circuitOpen: boolean
  ) {
    this.recordUnavailable(scope, consistency, reason, circuitOpen);
    if (consistency === 'soft') {
      // Soft fallback is a deliberate, best-effort escape hatch: in-memory counters are
      // per-process, so on a horizontally scaled deployment the effective cap becomes
      // N_instances x limit and the global distributed guarantee is lost. This is NOT a
      // distributed rate-limit guarantee. Surface it as a high-severity, throttled alert
      // (the metric is also emitted via recordUnavailable) so the degradation is not silent.
      this.warnSoftFallback(scope, reason);
      return this.incrementFallbackCounter(scope, actorKey, ttlMs);
    }

    throw new DistributedRateLimitUnavailableError(scope, reason, consistency, circuitOpen);
  }

  private recordRedisFailure(reason: string) {
    this.lastFailureReason = reason;
    this.consecutiveFailures += 1;

    if (this.consecutiveFailures >= this.circuitBreakerFailureThreshold && !this.isCircuitOpen()) {
      this.circuitOpenUntil = Date.now() + this.circuitBreakerCooldownMs;
      this.logger.error(
        `Distributed rate-limit circuit breaker opened after ${this.consecutiveFailures} consecutive Redis failures`
      );
    } else {
      this.logger.error(`Distributed rate-limit backend failure: ${reason}`);
    }
  }

  private recordUnavailable(
    scope: string,
    consistency: RateLimitConsistency,
    reason: string,
    circuitOpen: boolean
  ) {
    this.backendUnavailableEvents += 1;
    observabilityMetrics.observeDistributedRateLimitBackendUnavailable({
      scope,
      consistency,
      reason,
      circuitOpen,
    });
  }

  private warnSoftFallback(scope: string, reason: string) {
    // Throttle to at most one alert per circuit-breaker cooldown window so a sustained
    // Redis outage does not flood logs while still guaranteeing the operator is alerted.
    const now = Date.now();
    if (now - this.lastSoftFallbackAlertAt < this.circuitBreakerCooldownMs) {
      return;
    }
    this.lastSoftFallbackAlertAt = now;
    this.logger.warn(
      `Distributed rate limiting degraded to per-instance in-memory counters for soft scope ` +
        `"${scope}" (${reason}). The global cap is NOT enforced while in this state.`
    );
  }

  private recordBackendRecovery() {
    if (this.consecutiveFailures === 0 && !this.isCircuitOpen() && !this.lastFailureReason) {
      return;
    }

    if (this.isCircuitOpen() || this.lastFailureReason) {
      this.logger.log('Distributed rate-limit backend recovered');
    }

    this.consecutiveFailures = 0;
    this.circuitOpenUntil = 0;
    this.lastFailureReason = null;
  }

  private isCircuitOpen() {
    return this.circuitOpenUntil > Date.now();
  }

  private isStrictRuntime() {
    const nodeEnv = (this.configService.get<string>('NODE_ENV') || '').toLowerCase();
    return nodeEnv === 'production';
  }

  private readPositiveInteger(name: string, fallback: number) {
    const parsed = Number(this.configService.get<string>(name));
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
  }

  private incrementFallbackCounter(scope: string, actorKey: string, ttlMs: number): CounterRecord {
    this.cleanupFallbackCounters();

    const key = `${scope}:${actorKey}`;
    const now = Date.now();
    const existing = this.fallbackCounters.get(key);

    if (!existing || existing.resetAt <= now) {
      const created = {
        count: 1,
        resetAt: now + ttlMs,
      };
      this.fallbackCounters.set(key, created);
      return created;
    }

    const updated = {
      count: existing.count + 1,
      resetAt: existing.resetAt,
    };
    this.fallbackCounters.set(key, updated);
    return updated;
  }

  private cleanupFallbackCounters() {
    const now = Date.now();
    for (const [key, counter] of this.fallbackCounters.entries()) {
      if (counter.resetAt <= now) {
        this.fallbackCounters.delete(key);
      }
    }
  }
}
