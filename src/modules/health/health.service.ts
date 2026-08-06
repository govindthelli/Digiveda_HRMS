import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import Redis from 'ioredis';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { DistributedRateLimitService } from '../../common/services/distributed-rate-limit.service';
import { observabilityMetrics } from '../../common/observability/metrics.registry';
import { FileUploadService } from '../file-upload/file-upload.service';
import { SsoService } from '../sso/sso.service';
import { SearchService } from '../search/search.service';

type ComponentState = 'up' | 'down' | 'skipped';

interface ComponentCheck {
  state: ComponentState;
  latencyMs: number;
  details?: string;
  counters?: Record<string, number>;
}

interface ProcessSnapshot {
  memoryRssBytes: number;
  heapUsedBytes: number;
  heapTotalBytes: number;
  externalBytes: number;
  arrayBuffersBytes: number;
  activeHandles: number;
  activeRequests: number;
  activeResources: number;
  eventLoopLagMs: number;
}

export interface LiveHealthResponse {
  status: 'ok';
  timestamp: string;
  uptimeSec: number;
}

export interface ReadyHealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  uptimeSec: number;
  process: ProcessSnapshot;
  checks: {
    database: ComponentCheck;
    redis: ComponentCheck;
    distributedRateLimit: ComponentCheck;
    distributedJobLock: ComponentCheck;
    fileScanning: ComponentCheck;
    sso: ComponentCheck;
    emailOutbox: ComponentCheck;
    webhookDispatch: ComponentCheck;
    elasticsearch: ComponentCheck;
  };
}

@Injectable()
export class HealthService implements OnModuleDestroy {
  private redisHealthClient: Redis | null = null;
  private redisHealthClientKey: string | null = null;
  private readonly eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });

  // Short-lived cache for the metrics scrape path so Prometheus polling does not
  // trigger a full readiness fan-out (6+ DB counts + Redis pings) on every scrape.
  private metricsReadinessCache: { value: ReadyHealthResponse; expiresAt: number } | null = null;
  private metricsReadinessInFlight: Promise<ReadyHealthResponse> | null = null;
  private readonly metricsReadinessTtlMs = (() => {
    const raw = Number(process.env.HEALTH_METRICS_READINESS_TTL_MS);
    return Number.isFinite(raw) && raw >= 0 ? raw : 5000;
  })();

  constructor(
    private readonly prisma: PrismaService,
    private readonly distributedJobLockService: DistributedJobLockService,
    private readonly distributedRateLimitService: DistributedRateLimitService,
    private readonly fileUploadService: FileUploadService,
    private readonly ssoService: SsoService,
    private readonly searchService: SearchService
  ) {
    this.eventLoopDelay.enable();
  }

  async onModuleDestroy() {
    this.eventLoopDelay.disable();

    if (this.redisHealthClient) {
      await this.redisHealthClient.quit().catch(() => undefined);
      this.redisHealthClient = null;
      this.redisHealthClientKey = null;
    }
  }

  getLiveness(): LiveHealthResponse {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptimeSec: Math.floor(process.uptime()),
    };
  }

  async getReadiness(): Promise<ReadyHealthResponse> {
    const [
      database,
      redis,
      distributedRateLimit,
      distributedJobLock,
      fileScanning,
      sso,
      emailOutbox,
      webhookDispatch,
      elasticsearch,
    ] = await Promise.all([
      this.checkDatabase(),
      this.checkRedis(),
      this.checkDistributedRateLimit(),
      this.checkDistributedJobLock(),
      this.checkFileScanning(),
      this.checkSso(),
      this.checkEmailOutbox(),
      this.checkWebhookDispatch(),
      this.checkElasticsearch(),
    ]);

    const requiredChecks: ComponentCheck[] = [database];

    if (this.isRedisRequired() || redis.state === 'down') {
      requiredChecks.push(redis);
    }
    if (this.requiresDistributedRateLimit()) {
      requiredChecks.push(distributedRateLimit);
    }
    if (this.requiresDistributedJobLock()) {
      requiredChecks.push(distributedJobLock);
    }
    if (this.isFileScanningEnabled()) {
      requiredChecks.push(fileScanning);
    }
    if (this.isEmailQueueEnabled()) {
      requiredChecks.push(emailOutbox);
    }
    if (this.isWebhookDispatchEnabled()) {
      requiredChecks.push(webhookDispatch);
    }
    if (this.isElasticsearchEnabled() && elasticsearch.state === 'down') {
      requiredChecks.push(elasticsearch);
    }

    const isHealthy = requiredChecks.every(check => check.state === 'up');

    return {
      status: isHealthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSec: Math.floor(process.uptime()),
      process: this.getProcessSnapshot(),
      checks: {
        database,
        redis,
        distributedRateLimit,
        distributedJobLock,
        fileScanning,
        sso,
        emailOutbox,
        webhookDispatch,
        elasticsearch,
      },
    };
  }

  async getMetrics(): Promise<string> {
    const readiness = await this.getReadinessCached();
    observabilityMetrics.updateReadinessMetrics(readiness);
    return observabilityMetrics.renderMetrics();
  }

  /**
   * Readiness snapshot served from a short TTL cache so frequent, unauthenticated
   * probes (the public /health and /health/ready endpoints) and Prometheus scrapes
   * don't fan out a full set of DB counts / Redis pings on every request. A single
   * in-flight refresh is shared across concurrent callers (request coalescing).
   */
  async getReadinessCached(): Promise<ReadyHealthResponse> {
    const now = Date.now();
    if (this.metricsReadinessCache && this.metricsReadinessCache.expiresAt > now) {
      return this.metricsReadinessCache.value;
    }

    if (!this.metricsReadinessInFlight) {
      this.metricsReadinessInFlight = this.getReadiness()
        .then(value => {
          this.metricsReadinessCache = {
            value,
            expiresAt: Date.now() + this.metricsReadinessTtlMs,
          };
          return value;
        })
        .finally(() => {
          this.metricsReadinessInFlight = null;
        });
    }

    try {
      return await this.metricsReadinessInFlight;
    } catch (error) {
      // Serve a stale snapshot if one exists so a transient backend blip does not
      // blank out the metrics endpoint; otherwise propagate.
      if (this.metricsReadinessCache) {
        return this.metricsReadinessCache.value;
      }
      throw error;
    }
  }

  private async checkDatabase(): Promise<ComponentCheck> {
    const startedAt = Date.now();

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return {
        state: 'up',
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: error instanceof Error ? error.message : 'Database check failed',
      };
    }
  }

  private async checkDistributedRateLimit(): Promise<ComponentCheck> {
    const startedAt = Date.now();

    try {
      const snapshot = await this.distributedRateLimitService.getHealthSnapshot();
      const state = snapshot.connected && !snapshot.circuitOpen ? 'up' : 'down';

      return {
        state,
        latencyMs: Date.now() - startedAt,
        details: snapshot.details,
        counters: {
          redisConfigured: snapshot.redisConfigured ? 1 : 0,
          strictMode: snapshot.strictMode ? 1 : 0,
          circuitOpen: snapshot.circuitOpen ? 1 : 0,
          consecutiveFailures: snapshot.consecutiveFailures,
          backendUnavailableEvents: snapshot.backendUnavailableEvents,
        },
      };
    } catch (error) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details:
          error instanceof Error ? error.message : 'Distributed rate-limit health check failed',
      };
    }
  }

  private async checkDistributedJobLock(): Promise<ComponentCheck> {
    const startedAt = Date.now();

    try {
      const snapshot = await this.distributedJobLockService.getHealthSnapshot();
      const state = snapshot.connected && !snapshot.circuitOpen ? 'up' : 'down';

      return {
        state,
        latencyMs: Date.now() - startedAt,
        details: snapshot.details,
        counters: {
          redisConfigured: snapshot.redisConfigured ? 1 : 0,
          strictMode: snapshot.strictMode ? 1 : 0,
          circuitOpen: snapshot.circuitOpen ? 1 : 0,
          consecutiveFailures: snapshot.consecutiveFailures,
          backendUnavailableEvents: snapshot.backendUnavailableEvents,
        },
      };
    } catch (error) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details:
          error instanceof Error ? error.message : 'Distributed job-lock health check failed',
      };
    }
  }

  private async checkFileScanning(): Promise<ComponentCheck> {
    const startedAt = Date.now();

    try {
      const snapshot = await this.fileUploadService.getVirusScanHealth();
      const signaturesFresh = snapshot.signaturesFresh === true;
      return {
        state: snapshot.enabled
          ? snapshot.scanner === 'clamav' && signaturesFresh
            ? 'up'
            : 'down'
          : 'skipped',
        latencyMs: Date.now() - startedAt,
        details: snapshot.details ?? snapshot.version,
        counters: {
          enabled: snapshot.enabled ? 1 : 0,
          signaturesFresh: signaturesFresh ? 1 : 0,
          signatureAgeHours: snapshot.signatureAgeHours ?? 0,
          signatureMaxAgeHours: snapshot.signatureMaxAgeHours ?? 0,
        },
      };
    } catch (error) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: error instanceof Error ? error.message : 'File scanning health check failed',
      };
    }
  }

  private async checkSso(): Promise<ComponentCheck> {
    const startedAt = Date.now();

    try {
      const snapshot = await this.ssoService.getHealthSnapshot();
      if (snapshot.activeProviders === 0) {
        return {
          state: 'skipped',
          latencyMs: Date.now() - startedAt,
          details:
            snapshot.configuredProviders > 0
              ? 'SSO integrations are configured but none are active'
              : 'No SSO integrations are configured',
          counters: {
            configuredProviders: snapshot.configuredProviders,
            activeProviders: snapshot.activeProviders,
            usableProviders: snapshot.usableProviders,
            problemProviders: snapshot.problemProviders,
            pendingStates: snapshot.pendingStates,
            redisCacheConfigured: snapshot.redisCacheConfigured ? 1 : 0,
            redisCacheReachable: snapshot.redisCacheReachable ? 1 : 0,
          },
        };
      }

      const state = snapshot.usableProviders > 0 ? 'up' : 'down';
      return {
        state,
        latencyMs: Date.now() - startedAt,
        details:
          snapshot.details ??
          (state === 'down' ? 'No active SSO integrations are in ACTIVE state' : undefined),
        counters: {
          configuredProviders: snapshot.configuredProviders,
          activeProviders: snapshot.activeProviders,
          usableProviders: snapshot.usableProviders,
          problemProviders: snapshot.problemProviders,
          pendingStates: snapshot.pendingStates,
          redisCacheConfigured: snapshot.redisCacheConfigured ? 1 : 0,
          redisCacheReachable: snapshot.redisCacheReachable ? 1 : 0,
        },
      };
    } catch (error) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: error instanceof Error ? error.message : 'SSO health check failed',
      };
    }
  }

  private async checkRedis(): Promise<ComponentCheck> {
    const startedAt = Date.now();

    const redisUrl = process.env.REDIS_URL;
    const redisHost = process.env.REDIS_HOST;
    const redisPortRaw = process.env.REDIS_PORT;
    const redisPassword = process.env.REDIS_PASSWORD;

    if (!redisUrl && !redisHost) {
      return {
        state: this.isRedisRequired() ? 'down' : 'skipped',
        latencyMs: Date.now() - startedAt,
        details: this.isRedisRequired()
          ? 'Redis is required for this runtime profile'
          : 'Redis is not configured',
      };
    }

    if (!redisUrl && !redisPortRaw) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: 'REDIS_PORT is required when REDIS_HOST is configured',
      };
    }

    const redisPort = redisPortRaw ? Number(redisPortRaw) : null;
    if (!redisUrl && (redisPort === null || !Number.isFinite(redisPort))) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: 'REDIS_PORT must be a valid number',
      };
    }

    try {
      const client = await this.getOrCreateRedisHealthClient({
        redisUrl,
        redisHost,
        redisPort: redisPort as number | null,
        redisPassword,
      });
      const response = await client.ping();

      if (response !== 'PONG') {
        return {
          state: 'down',
          latencyMs: Date.now() - startedAt,
          details: `Unexpected ping response: ${response}`,
        };
      }

      return {
        state: 'up',
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      await this.resetRedisHealthClient();
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: error instanceof Error ? error.message : 'Redis check failed',
      };
    }
  }

  private async checkEmailOutbox(): Promise<ComponentCheck> {
    const startedAt = Date.now();
    if (!this.isEmailQueueEnabled()) {
      return {
        state: 'skipped',
        latencyMs: Date.now() - startedAt,
        details: 'Durable email outbox is disabled',
      };
    }

    try {
      const [pending, processing, failed, oldestPending] = await Promise.all([
        this.prisma.emailOutboxJob.count({ where: { status: { in: ['PENDING', 'RETRY'] } } }),
        this.prisma.emailOutboxJob.count({ where: { status: 'PROCESSING' } }),
        this.prisma.emailOutboxJob.count({ where: { status: 'FAILED' } }),
        this.prisma.emailOutboxJob.findFirst({
          where: { status: { in: ['PENDING', 'RETRY'] } },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
      ]);

      return {
        state: 'up',
        latencyMs: Date.now() - startedAt,
        counters: {
          pending,
          processing,
          failed,
          oldestPendingAgeSeconds: oldestPending
            ? Math.max(0, Math.floor((Date.now() - oldestPending.createdAt.getTime()) / 1000))
            : 0,
        },
      };
    } catch (error) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: error instanceof Error ? error.message : 'Email outbox check failed',
      };
    }
  }

  private async checkWebhookDispatch(): Promise<ComponentCheck> {
    const startedAt = Date.now();
    if (!this.isWebhookDispatchEnabled()) {
      return {
        state: 'skipped',
        latencyMs: Date.now() - startedAt,
        details: 'Webhook dispatch worker is disabled',
      };
    }

    try {
      const [pending, processing, failed, oldestPending] = await Promise.all([
        this.prisma.webhookDispatchJob.count({ where: { status: 'PENDING' } }),
        this.prisma.webhookDispatchJob.count({ where: { status: 'PROCESSING' } }),
        this.prisma.webhookDispatchJob.count({ where: { status: 'FAILED' } }),
        this.prisma.webhookDispatchJob.findFirst({
          where: { status: 'PENDING' },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
      ]);

      return {
        state: 'up',
        latencyMs: Date.now() - startedAt,
        counters: {
          pending,
          processing,
          failed,
          oldestPendingAgeSeconds: oldestPending
            ? Math.max(0, Math.floor((Date.now() - oldestPending.createdAt.getTime()) / 1000))
            : 0,
        },
      };
    } catch (error) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: error instanceof Error ? error.message : 'Webhook dispatch check failed',
      };
    }
  }

  private async checkElasticsearch(): Promise<ComponentCheck> {
    const startedAt = Date.now();

    if (!this.isElasticsearchEnabled()) {
      return {
        state: 'skipped',
        latencyMs: Date.now() - startedAt,
        details: 'Elasticsearch is disabled',
      };
    }

    try {
      const snapshot = await this.searchService.getHealthSnapshot();
      return {
        state: snapshot.connected ? 'up' : 'down',
        latencyMs: snapshot.latencyMs,
        details: snapshot.details ?? snapshot.clusterStatus,
        counters: {
          enabled: snapshot.enabled ? 1 : 0,
          connected: snapshot.connected ? 1 : 0,
        },
      };
    } catch (error) {
      return {
        state: 'down',
        latencyMs: Date.now() - startedAt,
        details: error instanceof Error ? error.message : 'Elasticsearch health check failed',
      };
    }
  }

  private isElasticsearchEnabled() {
    return String(process.env.ELASTICSEARCH_ENABLED || 'false').toLowerCase() === 'true';
  }

  private async getOrCreateRedisHealthClient(options: {
    redisUrl?: string;
    redisHost?: string;
    redisPort?: number | null;
    redisPassword?: string;
  }) {
    const connectionKey = options.redisUrl
      ? `url:${options.redisUrl}`
      : `host:${options.redisHost}:${options.redisPort}:${options.redisPassword || ''}`;

    if (this.redisHealthClient && this.redisHealthClientKey === connectionKey) {
      return this.redisHealthClient;
    }

    await this.resetRedisHealthClient();

    this.redisHealthClient = options.redisUrl
      ? new Redis(options.redisUrl, {
          lazyConnect: true,
          connectTimeout: 1500,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
        })
      : new Redis({
          host: options.redisHost,
          port: options.redisPort as number,
          password: options.redisPassword,
          lazyConnect: true,
          connectTimeout: 1500,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
        });

    this.redisHealthClientKey = connectionKey;
    await this.redisHealthClient.connect();
    return this.redisHealthClient;
  }

  private async resetRedisHealthClient() {
    if (!this.redisHealthClient) {
      return;
    }

    await this.redisHealthClient.quit().catch(() => this.redisHealthClient?.disconnect());
    this.redisHealthClient = null;
    this.redisHealthClientKey = null;
  }

  private isRedisRequired() {
    const nodeEnv = process.env.NODE_ENV || '';
    return nodeEnv === 'production' || this.isWebhookDispatchEnabled();
  }

  private isEmailQueueEnabled() {
    return String(process.env.EMAIL_ENABLE_QUEUE || 'false').toLowerCase() === 'true';
  }

  private isFileScanningEnabled() {
    return String(process.env.FILE_UPLOAD_ENABLE_VIRUS_SCAN || 'false').toLowerCase() === 'true';
  }

  private isWebhookDispatchEnabled() {
    return (
      String(process.env.BACKGROUND_JOBS_ENABLED || 'false').toLowerCase() === 'true' &&
      String(process.env.WEBHOOK_DISPATCH_ENABLED || 'false').toLowerCase() === 'true'
    );
  }

  private requiresDistributedRateLimit() {
    return true;
  }

  private requiresDistributedJobLock() {
    return true;
  }

  private getProcessSnapshot(): ProcessSnapshot {
    const memoryUsage = process.memoryUsage();
    const eventLoopLagMs = Number.isFinite(this.eventLoopDelay.mean)
      ? Number((this.eventLoopDelay.mean / 1_000_000).toFixed(2))
      : 0;
    this.eventLoopDelay.reset();

    return {
      memoryRssBytes: memoryUsage.rss,
      heapUsedBytes: memoryUsage.heapUsed,
      heapTotalBytes: memoryUsage.heapTotal,
      externalBytes: memoryUsage.external,
      arrayBuffersBytes: memoryUsage.arrayBuffers,
      activeHandles: this.getProcessCollectionSize('_getActiveHandles'),
      activeRequests: this.getProcessCollectionSize('_getActiveRequests'),
      activeResources: this.getActiveResourcesCount(),
      eventLoopLagMs,
    };
  }

  private getActiveResourcesCount() {
    const processWithResources = process as NodeJS.Process & {
      getActiveResourcesInfo?: () => unknown[];
    };
    const getter = processWithResources.getActiveResourcesInfo;
    if (typeof getter !== 'function') {
      return 0;
    }

    const values = getter.call(processWithResources);
    return Array.isArray(values) ? values.length : 0;
  }

  private getProcessCollectionSize(methodName: '_getActiveHandles' | '_getActiveRequests') {
    const processWithCollections = process as NodeJS.Process & {
      [K in '_getActiveHandles' | '_getActiveRequests']?: () => unknown[];
    };
    const getter = processWithCollections[methodName];
    if (typeof getter !== 'function') {
      return 0;
    }

    const values = getter.call(processWithCollections);
    return Array.isArray(values) ? values.length : 0;
  }
}
