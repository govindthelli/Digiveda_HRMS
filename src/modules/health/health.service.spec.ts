import { HealthService } from './health.service';
import { observabilityMetrics } from '../../common/observability/metrics.registry';

describe('HealthService', () => {
  let service: HealthService;
  const originalEnv = { ...process.env };
  const prisma = {
    $queryRaw: jest.fn(),
  };
  const distributedJobLockService = {
    getHealthSnapshot: jest.fn(),
  };
  const distributedRateLimitService = {
    getHealthSnapshot: jest.fn(),
  };
  const fileUploadService = {
    getVirusScanHealth: jest.fn(),
  };
  const ssoService = {
    getHealthSnapshot: jest.fn(),
  };
  const searchService = {
    getHealthSnapshot: jest.fn(),
  };

  beforeEach(() => {
    service = new HealthService(
      prisma as any,
      distributedJobLockService as any,
      distributedRateLimitService as any,
      fileUploadService as any,
      ssoService as any,
      searchService as any
    );
    process.env = { ...originalEnv };
    observabilityMetrics.resetForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  it('returns liveness information', () => {
    const result = service.getLiveness();

    expect(result.status).toBe('ok');
    expect(result.timestamp).toEqual(expect.any(String));
    expect(result.uptimeSec).toBeGreaterThanOrEqual(0);
  });

  it('returns degraded readiness when distributed dependencies are unavailable in development', async () => {
    const serviceWithPrivates = service as any;
    process.env.NODE_ENV = 'development';
    process.env.FILE_UPLOAD_ENABLE_VIRUS_SCAN = 'false';
    process.env.BACKGROUND_JOBS_ENABLED = 'false';
    process.env.WEBHOOK_DISPATCH_ENABLED = 'false';
    process.env.EMAIL_ENABLE_QUEUE = 'false';
    jest.spyOn(serviceWithPrivates, 'getProcessSnapshot').mockReturnValue({
      memoryRssBytes: 1,
      heapUsedBytes: 2,
      heapTotalBytes: 3,
      externalBytes: 4,
      arrayBuffersBytes: 5,
      activeHandles: 6,
      activeRequests: 7,
      activeResources: 8,
      eventLoopLagMs: 9,
    });
    jest.spyOn(serviceWithPrivates, 'checkDatabase').mockResolvedValue({
      state: 'up',
      latencyMs: 5,
    });
    jest.spyOn(serviceWithPrivates, 'checkRedis').mockResolvedValue({
      state: 'skipped',
      latencyMs: 0,
      details: 'Redis is not configured',
    });
    jest.spyOn(serviceWithPrivates, 'checkDistributedRateLimit').mockResolvedValue({
      state: 'down',
      latencyMs: 0,
      details: 'Redis is not configured for distributed rate limiting',
      counters: {
        redisConfigured: 0,
        strictMode: 1,
        circuitOpen: 0,
        consecutiveFailures: 0,
        backendUnavailableEvents: 0,
      },
    });
    jest.spyOn(serviceWithPrivates, 'checkDistributedJobLock').mockResolvedValue({
      state: 'down',
      latencyMs: 0,
      details: 'Redis is not configured for distributed background job locking',
      counters: {
        redisConfigured: 0,
        strictMode: 1,
        circuitOpen: 0,
        consecutiveFailures: 0,
        backendUnavailableEvents: 0,
      },
    });
    jest.spyOn(serviceWithPrivates, 'checkFileScanning').mockResolvedValue({
      state: 'skipped',
      latencyMs: 0,
      details: 'Virus scanning is disabled',
      counters: { enabled: 0, signaturesFresh: 0, signatureAgeHours: 0, signatureMaxAgeHours: 0 },
    });
    jest.spyOn(serviceWithPrivates, 'checkSso').mockResolvedValue({
      state: 'skipped',
      latencyMs: 0,
      details: 'No SSO integrations are configured',
      counters: {
        configuredProviders: 0,
        activeProviders: 0,
        usableProviders: 0,
        problemProviders: 0,
        pendingStates: 0,
        redisCacheConfigured: 0,
        redisCacheReachable: 0,
      },
    });
    jest.spyOn(serviceWithPrivates, 'checkEmailOutbox').mockResolvedValue({
      state: 'skipped',
      latencyMs: 0,
      details: 'Durable email outbox is disabled',
    });
    jest.spyOn(serviceWithPrivates, 'checkWebhookDispatch').mockResolvedValue({
      state: 'skipped',
      latencyMs: 0,
      details: 'Webhook dispatch worker is disabled',
    });

    const result = await service.getReadiness();

    expect(result.status).toBe('degraded');
    expect(result.checks.database.state).toBe('up');
    expect(result.checks.redis.state).toBe('skipped');
    expect(result.checks.distributedRateLimit.state).toBe('down');
    expect(result.checks.distributedJobLock.state).toBe('down');
    expect(result.checks.fileScanning.state).toBe('skipped');
    expect(result.checks.sso.state).toBe('skipped');
    expect(result.checks.emailOutbox.state).toBe('skipped');
    expect(result.checks.webhookDispatch.state).toBe('skipped');
    expect(result.process).toEqual({
      memoryRssBytes: 1,
      heapUsedBytes: 2,
      heapTotalBytes: 3,
      externalBytes: 4,
      arrayBuffersBytes: 5,
      activeHandles: 6,
      activeRequests: 7,
      activeResources: 8,
      eventLoopLagMs: 9,
    });
  });

  it('degrades readiness when production-critical distributed services are unavailable', async () => {
    const serviceWithPrivates = service as any;
    process.env.NODE_ENV = 'production';
    process.env.FILE_UPLOAD_ENABLE_VIRUS_SCAN = 'true';
    jest.spyOn(serviceWithPrivates, 'getProcessSnapshot').mockReturnValue({
      memoryRssBytes: 10,
      heapUsedBytes: 11,
      heapTotalBytes: 12,
      externalBytes: 13,
      arrayBuffersBytes: 14,
      activeHandles: 15,
      activeRequests: 16,
      activeResources: 17,
      eventLoopLagMs: 18,
    });
    jest.spyOn(serviceWithPrivates, 'checkDatabase').mockResolvedValue({
      state: 'up',
      latencyMs: 5,
    });
    jest.spyOn(serviceWithPrivates, 'checkRedis').mockResolvedValue({
      state: 'up',
      latencyMs: 5,
    });
    jest.spyOn(serviceWithPrivates, 'checkDistributedRateLimit').mockResolvedValue({
      state: 'down',
      latencyMs: 10,
      details: 'Redis unavailable',
      counters: {
        redisConfigured: 1,
        strictMode: 1,
        circuitOpen: 1,
        consecutiveFailures: 3,
        backendUnavailableEvents: 4,
      },
    });
    jest.spyOn(serviceWithPrivates, 'checkDistributedJobLock').mockResolvedValue({
      state: 'down',
      latencyMs: 10,
      details: 'Redis unavailable',
      counters: {
        redisConfigured: 1,
        strictMode: 1,
        circuitOpen: 1,
        consecutiveFailures: 2,
        backendUnavailableEvents: 6,
      },
    });
    jest.spyOn(serviceWithPrivates, 'checkFileScanning').mockResolvedValue({
      state: 'up',
      latencyMs: 15,
      counters: { enabled: 1, signaturesFresh: 1, signatureAgeHours: 1, signatureMaxAgeHours: 24 },
    });
    jest.spyOn(serviceWithPrivates, 'checkSso').mockResolvedValue({
      state: 'up',
      latencyMs: 3,
      counters: {
        configuredProviders: 1,
        activeProviders: 1,
        usableProviders: 1,
        problemProviders: 0,
        pendingStates: 0,
        redisCacheConfigured: 1,
        redisCacheReachable: 1,
      },
    });
    jest.spyOn(serviceWithPrivates, 'checkEmailOutbox').mockResolvedValue({
      state: 'skipped',
      latencyMs: 0,
      details: 'Durable email outbox is disabled',
    });
    jest.spyOn(serviceWithPrivates, 'checkWebhookDispatch').mockResolvedValue({
      state: 'skipped',
      latencyMs: 0,
      details: 'Webhook dispatch worker is disabled',
    });

    const result = await service.getReadiness();

    expect(result.status).toBe('degraded');
  });

  it('renders prometheus metrics from readiness state', async () => {
    observabilityMetrics.observeHttpRequest({
      method: 'GET',
      route: '/employees',
      statusCode: 200,
      durationSeconds: 0.25,
    });
    observabilityMetrics.observeTenantContext({
      principalType: 'user',
      scope: 'home',
      bypass: false,
      accessibleCompanyCount: 3,
    });
    observabilityMetrics.observeDistributedJobLockBackendUnavailable({
      operation: 'acquire',
      reason: 'redis unavailable',
      circuitOpen: true,
    });

    jest.spyOn(service, 'getReadiness').mockResolvedValue({
      status: 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSec: 42,
      process: {
        memoryRssBytes: 123,
        heapUsedBytes: 234,
        heapTotalBytes: 345,
        externalBytes: 456,
        arrayBuffersBytes: 567,
        activeHandles: 12,
        activeRequests: 3,
        activeResources: 9,
        eventLoopLagMs: 7.25,
      },
      checks: {
        database: {
          state: 'up',
          latencyMs: 12,
        },
        redis: {
          state: 'down',
          latencyMs: 250,
          details: 'timeout',
        },
        distributedRateLimit: {
          state: 'down',
          latencyMs: 20,
          counters: {
            redisConfigured: 1,
            strictMode: 1,
            circuitOpen: 1,
            consecutiveFailures: 5,
            backendUnavailableEvents: 8,
          },
        },
        distributedJobLock: {
          state: 'down',
          latencyMs: 11,
          counters: {
            redisConfigured: 1,
            strictMode: 1,
            circuitOpen: 1,
            consecutiveFailures: 4,
            backendUnavailableEvents: 6,
          },
        },
        fileScanning: {
          state: 'up',
          latencyMs: 14,
          counters: {
            enabled: 1,
            signaturesFresh: 1,
            signatureAgeHours: 1.5,
            signatureMaxAgeHours: 24,
          },
        },
        sso: {
          state: 'up',
          latencyMs: 9,
          counters: {
            configuredProviders: 2,
            activeProviders: 1,
            usableProviders: 1,
            problemProviders: 0,
            pendingStates: 3,
            redisCacheConfigured: 1,
            redisCacheReachable: 1,
          },
        },
        emailOutbox: {
          state: 'up',
          latencyMs: 14,
          counters: {
            pending: 2,
            processing: 1,
            failed: 0,
            oldestPendingAgeSeconds: 33,
          },
        },
        webhookDispatch: {
          state: 'up',
          latencyMs: 19,
          counters: {
            pending: 4,
            processing: 2,
            failed: 1,
            oldestPendingAgeSeconds: 45,
          },
        },
        elasticsearch: {
          state: 'up',
          latencyMs: 8,
          counters: {
            enabled: 1,
            connected: 1,
          },
        },
      },
    });

    const metrics = await service.getMetrics();

    expect(metrics).toContain('hrms_process_uptime_seconds{service="hrms-api"} 42');
    expect(metrics).toContain('hrms_process_memory_rss_bytes{service="hrms-api"} 123');
    expect(metrics).toContain('hrms_process_active_handles_count{service="hrms-api"} 12');
    expect(metrics).toContain('hrms_process_active_requests_count{service="hrms-api"} 3');
    expect(metrics).toContain('hrms_process_event_loop_lag_ms{service="hrms-api"} 7.25');
    expect(metrics).toContain('hrms_health_status{service="hrms-api"} 0');
    expect(metrics).toContain('hrms_health_database_up{service="hrms-api"} 1');
    expect(metrics).toContain('hrms_health_redis_up{service="hrms-api"} 0');
    expect(metrics).toContain('hrms_health_distributed_rate_limit_up{service="hrms-api"} 0');
    expect(metrics).toContain(
      'hrms_health_distributed_rate_limit_circuit_open{service="hrms-api"} 1'
    );
    expect(metrics).toContain(
      'hrms_health_distributed_rate_limit_backend_unavailable_events{service="hrms-api"} 8'
    );
    expect(metrics).toContain('hrms_health_distributed_job_lock_up{service="hrms-api"} 0');
    expect(metrics).toContain(
      'hrms_health_distributed_job_lock_circuit_open{service="hrms-api"} 1'
    );
    expect(metrics).toContain(
      'hrms_health_distributed_job_lock_backend_unavailable_events{service="hrms-api"} 6'
    );
    expect(metrics).toContain('hrms_health_file_scanning_up{service="hrms-api"} 1');
    expect(metrics).toContain('hrms_health_file_scanning_signatures_fresh{service="hrms-api"} 1');
    expect(metrics).toContain(
      'hrms_health_file_scanning_signature_age_hours{service="hrms-api"} 1.5'
    );
    expect(metrics).toContain(
      'hrms_health_file_scanning_signature_max_age_hours{service="hrms-api"} 24'
    );
    expect(metrics).toContain('hrms_health_sso_active_providers{service="hrms-api"} 1');
    expect(metrics).toContain('hrms_health_email_outbox_pending{service="hrms-api"} 2');
    expect(metrics).toContain('hrms_health_webhook_dispatch_failed{service="hrms-api"} 1');
    expect(metrics).toContain('hrms_health_elasticsearch_up{service="hrms-api"} 1');
    expect(metrics).toContain('hrms_health_elasticsearch_enabled{service="hrms-api"} 1');
    expect(metrics).toContain('hrms_health_elasticsearch_latency_ms{service="hrms-api"} 8');
    expect(metrics).toContain(
      'hrms_http_requests_total{method="GET",route="/employees",status_class="2xx",service="hrms-api"} 1'
    );
    expect(metrics).toContain(
      'hrms_tenant_context_requests_total{principal_type="user",scope="home",bypass="false",service="hrms-api"} 1'
    );
    expect(metrics).toContain(
      'hrms_distributed_job_lock_backend_unavailable_total{operation="acquire",reason="redis_unavailable",circuit_open="true",service="hrms-api"} 1'
    );
  });

  it('marks file scanning down when signatures are stale', async () => {
    fileUploadService.getVirusScanHealth.mockResolvedValue({
      enabled: true,
      scanner: 'clamav-error',
      defaultProvider: 's3',
      signaturesFresh: false,
      signatureAgeHours: 72,
      signatureMaxAgeHours: 24,
      details: 'ClamAV signatures are stale',
    });

    const result = await (service as any).checkFileScanning();

    expect(result).toEqual({
      state: 'down',
      latencyMs: expect.any(Number),
      details: 'ClamAV signatures are stale',
      counters: {
        enabled: 1,
        signaturesFresh: 0,
        signatureAgeHours: 72,
        signatureMaxAgeHours: 24,
      },
    });
  });
});
