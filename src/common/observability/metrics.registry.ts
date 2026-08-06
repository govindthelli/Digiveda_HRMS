import { Counter, Gauge, Histogram, Registry } from 'prom-client';

type ComponentState = 'up' | 'down' | 'skipped';

interface ComponentCheckSnapshot {
  state: ComponentState;
  latencyMs: number;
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

interface ReadinessMetricsSnapshot {
  status: 'ok' | 'degraded';
  uptimeSec: number;
  process: ProcessSnapshot;
  checks: {
    database: ComponentCheckSnapshot;
    redis: ComponentCheckSnapshot;
    distributedRateLimit: ComponentCheckSnapshot;
    distributedJobLock: ComponentCheckSnapshot;
    fileScanning: ComponentCheckSnapshot;
    sso: ComponentCheckSnapshot;
    emailOutbox: ComponentCheckSnapshot;
    webhookDispatch: ComponentCheckSnapshot;
    elasticsearch: ComponentCheckSnapshot;
  };
}

type HttpRequestMetric = {
  method: string;
  route: string;
  statusCode: number;
  durationSeconds: number;
};

type TenantContextMetric = {
  principalType: string;
  scope: string;
  bypass: boolean;
  accessibleCompanyCount: number;
};

type DistributedRateLimitUnavailableMetric = {
  scope: string;
  consistency: string;
  reason: string;
  circuitOpen: boolean;
};

type DistributedJobLockUnavailableMetric = {
  operation: string;
  reason: string;
  circuitOpen: boolean;
};

type GlobalMetricsState = {
  registry: Registry;
  healthStatus: Gauge<string>;
  processUptimeSeconds: Gauge<string>;
  processMemoryRssBytes: Gauge<string>;
  processMemoryHeapUsedBytes: Gauge<string>;
  processMemoryHeapTotalBytes: Gauge<string>;
  processMemoryExternalBytes: Gauge<string>;
  processMemoryArrayBuffersBytes: Gauge<string>;
  processActiveHandlesCount: Gauge<string>;
  processActiveRequestsCount: Gauge<string>;
  processActiveResourcesCount: Gauge<string>;
  processEventLoopLagMs: Gauge<string>;
  healthDatabaseUp: Gauge<string>;
  healthDatabaseLatencyMs: Gauge<string>;
  healthRedisConfigured: Gauge<string>;
  healthRedisUp: Gauge<string>;
  healthRedisLatencyMs: Gauge<string>;
  healthDistributedRateLimitConfigured: Gauge<string>;
  healthDistributedRateLimitUp: Gauge<string>;
  healthDistributedRateLimitStrict: Gauge<string>;
  healthDistributedRateLimitCircuitOpen: Gauge<string>;
  healthDistributedRateLimitConsecutiveFailures: Gauge<string>;
  healthDistributedRateLimitBackendUnavailableEvents: Gauge<string>;
  distributedRateLimitBackendUnavailableTotal: Counter<
    'scope' | 'consistency' | 'reason' | 'circuit_open'
  >;
  healthDistributedJobLockConfigured: Gauge<string>;
  healthDistributedJobLockUp: Gauge<string>;
  healthDistributedJobLockStrict: Gauge<string>;
  healthDistributedJobLockCircuitOpen: Gauge<string>;
  healthDistributedJobLockConsecutiveFailures: Gauge<string>;
  healthDistributedJobLockBackendUnavailableEvents: Gauge<string>;
  distributedJobLockBackendUnavailableTotal: Counter<'operation' | 'reason' | 'circuit_open'>;
  healthFileScanningEnabled: Gauge<string>;
  healthFileScanningUp: Gauge<string>;
  healthFileScanningLatencyMs: Gauge<string>;
  healthFileScanningSignaturesFresh: Gauge<string>;
  healthFileScanningSignatureAgeHours: Gauge<string>;
  healthFileScanningSignatureMaxAgeHours: Gauge<string>;
  healthSsoUp: Gauge<string>;
  healthSsoConfiguredProviders: Gauge<string>;
  healthSsoActiveProviders: Gauge<string>;
  healthSsoUsableProviders: Gauge<string>;
  healthSsoProblemProviders: Gauge<string>;
  healthSsoPendingStates: Gauge<string>;
  healthSsoRedisCacheConfigured: Gauge<string>;
  healthSsoRedisCacheReachable: Gauge<string>;
  healthEmailOutboxUp: Gauge<string>;
  healthEmailOutboxPending: Gauge<string>;
  healthEmailOutboxProcessing: Gauge<string>;
  healthEmailOutboxFailed: Gauge<string>;
  healthEmailOutboxOldestPendingAgeSeconds: Gauge<string>;
  healthWebhookDispatchUp: Gauge<string>;
  healthWebhookDispatchPending: Gauge<string>;
  healthWebhookDispatchProcessing: Gauge<string>;
  healthWebhookDispatchFailed: Gauge<string>;
  healthWebhookDispatchOldestPendingAgeSeconds: Gauge<string>;
  healthElasticsearchEnabled: Gauge<string>;
  healthElasticsearchUp: Gauge<string>;
  healthElasticsearchLatencyMs: Gauge<string>;
  httpRequestsTotal: Counter<'method' | 'route' | 'status_class'>;
  httpRequestDurationSeconds: Histogram<'method' | 'route' | 'status_class'>;
  httpInFlightRequests: Gauge<string>;
  tenantContextRequestsTotal: Counter<'principal_type' | 'scope' | 'bypass'>;
  tenantContextAccessibleCompanies: Histogram<'principal_type' | 'scope' | 'bypass'>;
  tenantContextFailuresTotal: Counter<'reason'>;
};

const METRICS_STATE_KEY = Symbol.for('hrms.api.observability.metrics');

const getServiceLabel = () => {
  const configuredName = String(process.env.OTEL_SERVICE_NAME || '').trim();
  return configuredName || 'hrms-api';
};

const createMetricsState = (): GlobalMetricsState => {
  const registry = new Registry();
  registry.setDefaultLabels({
    service: getServiceLabel(),
  });

  return {
    registry,
    healthStatus: new Gauge({
      name: 'hrms_health_status',
      help: 'HRMS readiness status where 1 means ready.',
      registers: [registry],
    }),
    processUptimeSeconds: new Gauge({
      name: 'hrms_process_uptime_seconds',
      help: 'HRMS process uptime in seconds.',
      registers: [registry],
    }),
    processMemoryRssBytes: new Gauge({
      name: 'hrms_process_memory_rss_bytes',
      help: 'Resident set size for the HRMS process in bytes.',
      registers: [registry],
    }),
    processMemoryHeapUsedBytes: new Gauge({
      name: 'hrms_process_memory_heap_used_bytes',
      help: 'V8 heap currently used by the HRMS process in bytes.',
      registers: [registry],
    }),
    processMemoryHeapTotalBytes: new Gauge({
      name: 'hrms_process_memory_heap_total_bytes',
      help: 'V8 heap allocated by the HRMS process in bytes.',
      registers: [registry],
    }),
    processMemoryExternalBytes: new Gauge({
      name: 'hrms_process_memory_external_bytes',
      help: 'Memory used by external allocations in bytes.',
      registers: [registry],
    }),
    processMemoryArrayBuffersBytes: new Gauge({
      name: 'hrms_process_memory_array_buffers_bytes',
      help: 'Memory used by ArrayBuffers in bytes.',
      registers: [registry],
    }),
    processActiveHandlesCount: new Gauge({
      name: 'hrms_process_active_handles_count',
      help: 'Active libuv handles owned by the HRMS process.',
      registers: [registry],
    }),
    processActiveRequestsCount: new Gauge({
      name: 'hrms_process_active_requests_count',
      help: 'Active libuv requests owned by the HRMS process.',
      registers: [registry],
    }),
    processActiveResourcesCount: new Gauge({
      name: 'hrms_process_active_resources_count',
      help: 'Active Node.js resources owned by the HRMS process.',
      registers: [registry],
    }),
    processEventLoopLagMs: new Gauge({
      name: 'hrms_process_event_loop_lag_ms',
      help: 'Mean event loop lag observed since the last health sample.',
      registers: [registry],
    }),
    healthDatabaseUp: new Gauge({
      name: 'hrms_health_database_up',
      help: 'Database readiness where 1 means reachable.',
      registers: [registry],
    }),
    healthDatabaseLatencyMs: new Gauge({
      name: 'hrms_health_database_latency_ms',
      help: 'Database readiness check latency in milliseconds.',
      registers: [registry],
    }),
    healthRedisConfigured: new Gauge({
      name: 'hrms_health_redis_configured',
      help: 'Redis configuration status where 1 means configured.',
      registers: [registry],
    }),
    healthRedisUp: new Gauge({
      name: 'hrms_health_redis_up',
      help: 'Redis readiness where 1 means reachable.',
      registers: [registry],
    }),
    healthRedisLatencyMs: new Gauge({
      name: 'hrms_health_redis_latency_ms',
      help: 'Redis readiness check latency in milliseconds.',
      registers: [registry],
    }),
    healthDistributedRateLimitConfigured: new Gauge({
      name: 'hrms_health_distributed_rate_limit_configured',
      help: 'Distributed rate limiting Redis configuration status where 1 means configured.',
      registers: [registry],
    }),
    healthDistributedRateLimitUp: new Gauge({
      name: 'hrms_health_distributed_rate_limit_up',
      help: 'Distributed rate limiting health where 1 means Redis-backed storage is reachable.',
      registers: [registry],
    }),
    healthDistributedRateLimitStrict: new Gauge({
      name: 'hrms_health_distributed_rate_limit_strict',
      help: 'Distributed rate limiting strict-mode status where 1 means failures are fatal in this runtime.',
      registers: [registry],
    }),
    healthDistributedRateLimitCircuitOpen: new Gauge({
      name: 'hrms_health_distributed_rate_limit_circuit_open',
      help: 'Distributed rate limiting circuit-breaker status where 1 means Redis failures are currently being short-circuited.',
      registers: [registry],
    }),
    healthDistributedRateLimitConsecutiveFailures: new Gauge({
      name: 'hrms_health_distributed_rate_limit_consecutive_failures',
      help: 'Current number of consecutive Redis failures seen by distributed rate limiting.',
      registers: [registry],
    }),
    healthDistributedRateLimitBackendUnavailableEvents: new Gauge({
      name: 'hrms_health_distributed_rate_limit_backend_unavailable_events',
      help: 'Total backend-unavailable events observed by the distributed rate limiter since process start.',
      registers: [registry],
    }),
    distributedRateLimitBackendUnavailableTotal: new Counter({
      name: 'hrms_distributed_rate_limit_backend_unavailable_total',
      help: 'Total distributed rate-limit backend-unavailable events grouped by scope, consistency policy, reason, and circuit-breaker state.',
      labelNames: ['scope', 'consistency', 'reason', 'circuit_open'],
      registers: [registry],
    }),
    healthDistributedJobLockConfigured: new Gauge({
      name: 'hrms_health_distributed_job_lock_configured',
      help: 'Distributed job lock Redis configuration status where 1 means configured.',
      registers: [registry],
    }),
    healthDistributedJobLockUp: new Gauge({
      name: 'hrms_health_distributed_job_lock_up',
      help: 'Distributed job lock health where 1 means Redis-backed locking is reachable.',
      registers: [registry],
    }),
    healthDistributedJobLockStrict: new Gauge({
      name: 'hrms_health_distributed_job_lock_strict',
      help: 'Distributed job lock strict-mode status where 1 means failures are fatal in this runtime.',
      registers: [registry],
    }),
    healthDistributedJobLockCircuitOpen: new Gauge({
      name: 'hrms_health_distributed_job_lock_circuit_open',
      help: 'Distributed job lock circuit-breaker status where 1 means Redis failures are currently being short-circuited.',
      registers: [registry],
    }),
    healthDistributedJobLockConsecutiveFailures: new Gauge({
      name: 'hrms_health_distributed_job_lock_consecutive_failures',
      help: 'Current number of consecutive Redis failures seen by distributed job locking.',
      registers: [registry],
    }),
    healthDistributedJobLockBackendUnavailableEvents: new Gauge({
      name: 'hrms_health_distributed_job_lock_backend_unavailable_events',
      help: 'Total backend-unavailable events observed by distributed job locking since process start.',
      registers: [registry],
    }),
    distributedJobLockBackendUnavailableTotal: new Counter({
      name: 'hrms_distributed_job_lock_backend_unavailable_total',
      help: 'Total distributed job-lock backend-unavailable events grouped by operation, reason, and circuit-breaker state.',
      labelNames: ['operation', 'reason', 'circuit_open'],
      registers: [registry],
    }),
    healthFileScanningEnabled: new Gauge({
      name: 'hrms_health_file_scanning_enabled',
      help: 'File scanning configuration status where 1 means malware scanning is enabled.',
      registers: [registry],
    }),
    healthFileScanningUp: new Gauge({
      name: 'hrms_health_file_scanning_up',
      help: 'File scanning health where 1 means ClamAV is available.',
      registers: [registry],
    }),
    healthFileScanningLatencyMs: new Gauge({
      name: 'hrms_health_file_scanning_latency_ms',
      help: 'File scanning health check latency in milliseconds.',
      registers: [registry],
    }),
    healthFileScanningSignaturesFresh: new Gauge({
      name: 'hrms_health_file_scanning_signatures_fresh',
      help: 'File scanning signature freshness where 1 means ClamAV signatures are within the allowed age window.',
      registers: [registry],
    }),
    healthFileScanningSignatureAgeHours: new Gauge({
      name: 'hrms_health_file_scanning_signature_age_hours',
      help: 'Current age of the active ClamAV signatures in hours.',
      registers: [registry],
    }),
    healthFileScanningSignatureMaxAgeHours: new Gauge({
      name: 'hrms_health_file_scanning_signature_max_age_hours',
      help: 'Maximum permitted age of ClamAV signatures in hours before uploads are rejected.',
      registers: [registry],
    }),
    healthSsoUp: new Gauge({
      name: 'hrms_health_sso_up',
      help: 'SSO health where 1 means at least one active SSO provider is usable.',
      registers: [registry],
    }),
    healthSsoConfiguredProviders: new Gauge({
      name: 'hrms_health_sso_configured_providers',
      help: 'Total configured SSO providers across tenants.',
      registers: [registry],
    }),
    healthSsoActiveProviders: new Gauge({
      name: 'hrms_health_sso_active_providers',
      help: 'Total active SSO providers across tenants.',
      registers: [registry],
    }),
    healthSsoUsableProviders: new Gauge({
      name: 'hrms_health_sso_usable_providers',
      help: 'Total usable SSO providers in ACTIVE state across tenants.',
      registers: [registry],
    }),
    healthSsoProblemProviders: new Gauge({
      name: 'hrms_health_sso_problem_providers',
      help: 'Total active SSO providers that are not currently usable.',
      registers: [registry],
    }),
    healthSsoPendingStates: new Gauge({
      name: 'hrms_health_sso_pending_states',
      help: 'Number of pending SSO states awaiting completion.',
      registers: [registry],
    }),
    healthSsoRedisCacheConfigured: new Gauge({
      name: 'hrms_health_sso_redis_cache_configured',
      help: 'SSO Redis cache configuration status where 1 means configured.',
      registers: [registry],
    }),
    healthSsoRedisCacheReachable: new Gauge({
      name: 'hrms_health_sso_redis_cache_reachable',
      help: 'SSO Redis cache reachability where 1 means reachable.',
      registers: [registry],
    }),
    healthEmailOutboxUp: new Gauge({
      name: 'hrms_health_email_outbox_up',
      help: 'Email outbox health where 1 means queryable and enabled.',
      registers: [registry],
    }),
    healthEmailOutboxPending: new Gauge({
      name: 'hrms_health_email_outbox_pending',
      help: 'Durable email jobs pending or retrying.',
      registers: [registry],
    }),
    healthEmailOutboxProcessing: new Gauge({
      name: 'hrms_health_email_outbox_processing',
      help: 'Durable email jobs currently processing.',
      registers: [registry],
    }),
    healthEmailOutboxFailed: new Gauge({
      name: 'hrms_health_email_outbox_failed',
      help: 'Durable email jobs failed terminally.',
      registers: [registry],
    }),
    healthEmailOutboxOldestPendingAgeSeconds: new Gauge({
      name: 'hrms_health_email_outbox_oldest_pending_age_seconds',
      help: 'Age of the oldest email job awaiting processing.',
      registers: [registry],
    }),
    healthWebhookDispatchUp: new Gauge({
      name: 'hrms_health_webhook_dispatch_up',
      help: 'Webhook dispatch queue health where 1 means queryable and enabled.',
      registers: [registry],
    }),
    healthWebhookDispatchPending: new Gauge({
      name: 'hrms_health_webhook_dispatch_pending',
      help: 'Pending webhook dispatch jobs.',
      registers: [registry],
    }),
    healthWebhookDispatchProcessing: new Gauge({
      name: 'hrms_health_webhook_dispatch_processing',
      help: 'Webhook dispatch jobs currently processing.',
      registers: [registry],
    }),
    healthWebhookDispatchFailed: new Gauge({
      name: 'hrms_health_webhook_dispatch_failed',
      help: 'Webhook dispatch jobs failed terminally.',
      registers: [registry],
    }),
    healthWebhookDispatchOldestPendingAgeSeconds: new Gauge({
      name: 'hrms_health_webhook_dispatch_oldest_pending_age_seconds',
      help: 'Age of the oldest pending webhook dispatch job.',
      registers: [registry],
    }),
    healthElasticsearchEnabled: new Gauge({
      name: 'hrms_health_elasticsearch_enabled',
      help: 'Elasticsearch configuration status where 1 means search indexing is enabled.',
      registers: [registry],
    }),
    healthElasticsearchUp: new Gauge({
      name: 'hrms_health_elasticsearch_up',
      help: 'Elasticsearch readiness where 1 means the cluster is reachable.',
      registers: [registry],
    }),
    healthElasticsearchLatencyMs: new Gauge({
      name: 'hrms_health_elasticsearch_latency_ms',
      help: 'Elasticsearch health check latency in milliseconds.',
      registers: [registry],
    }),
    httpRequestsTotal: new Counter({
      name: 'hrms_http_requests_total',
      help: 'Total HTTP requests served by the HRMS API.',
      labelNames: ['method', 'route', 'status_class'],
      registers: [registry],
    }),
    httpRequestDurationSeconds: new Histogram({
      name: 'hrms_http_request_duration_seconds',
      help: 'HTTP request duration histogram for the HRMS API.',
      labelNames: ['method', 'route', 'status_class'],
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [registry],
    }),
    httpInFlightRequests: new Gauge({
      name: 'hrms_http_in_flight_requests',
      help: 'Current number of in-flight HTTP requests handled by the HRMS API.',
      registers: [registry],
    }),
    tenantContextRequestsTotal: new Counter({
      name: 'hrms_tenant_context_requests_total',
      help: 'Total requests that resolved tenant context before entering the Prisma RLS scope.',
      labelNames: ['principal_type', 'scope', 'bypass'],
      registers: [registry],
    }),
    tenantContextAccessibleCompanies: new Histogram({
      name: 'hrms_tenant_context_accessible_companies',
      help: 'Distribution of accessible company counts resolved by the tenant context interceptor.',
      labelNames: ['principal_type', 'scope', 'bypass'],
      buckets: [0, 1, 2, 5, 10, 25, 50],
      registers: [registry],
    }),
    tenantContextFailuresTotal: new Counter({
      name: 'hrms_tenant_context_failures_total',
      help: 'Total tenant context resolution failures grouped by failure reason.',
      labelNames: ['reason'],
      registers: [registry],
    }),
  };
};

const globalMetrics = globalThis as typeof globalThis & {
  [METRICS_STATE_KEY]?: GlobalMetricsState;
};

const metricsState = globalMetrics[METRICS_STATE_KEY] ?? createMetricsState();
globalMetrics[METRICS_STATE_KEY] = metricsState;

const toBinaryState = (state: ComponentState) => (state === 'up' ? 1 : 0);
const toRedisConfiguredState = (state: ComponentState) => (state === 'skipped' ? 0 : 1);

const normalizeRouteLabel = (route: string) => {
  const normalized = String(route || '').trim();
  return normalized || 'unmatched';
};

const normalizeMethodLabel = (method: string) => {
  const normalized = String(method || '')
    .trim()
    .toUpperCase();
  return normalized || 'UNKNOWN';
};

const normalizeBooleanLabel = (value: boolean) => (value ? 'true' : 'false');

const normalizePrincipalTypeLabel = (principalType: string) => {
  const normalized = String(principalType || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_');
  return normalized || 'unknown';
};

const normalizeTenantScopeLabel = (scope: string) => {
  const normalized = String(scope || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_');
  return normalized || 'unknown';
};

const normalizeFailureReasonLabel = (reason: string) => {
  const normalized = String(reason || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_');
  return normalized || 'unknown';
};

const normalizeScopeLabel = (scope: string) => {
  const normalized = String(scope || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_');
  return normalized || 'unknown';
};

const normalizeConsistencyLabel = (consistency: string) => {
  const normalized = String(consistency || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_');
  return normalized || 'unknown';
};

const normalizeOperationLabel = (operation: string) => {
  const normalized = String(operation || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_');
  return normalized || 'unknown';
};

const toStatusClass = (statusCode: number) => {
  if (!Number.isFinite(statusCode) || statusCode < 100) {
    return 'unknown';
  }

  return `${Math.floor(statusCode / 100)}xx`;
};

export const observabilityMetrics = {
  observeHttpRequest(metric: HttpRequestMetric) {
    const method = normalizeMethodLabel(metric.method);
    const route = normalizeRouteLabel(metric.route);
    const statusClass = toStatusClass(metric.statusCode);

    metricsState.httpRequestsTotal.inc({
      method,
      route,
      status_class: statusClass,
    });
    metricsState.httpRequestDurationSeconds.observe(
      {
        method,
        route,
        status_class: statusClass,
      },
      Math.max(metric.durationSeconds, 0)
    );
  },

  incrementInFlightRequests() {
    metricsState.httpInFlightRequests.inc();
  },

  decrementInFlightRequests() {
    metricsState.httpInFlightRequests.dec();
  },

  observeTenantContext(metric: TenantContextMetric) {
    const principalType = normalizePrincipalTypeLabel(metric.principalType);
    const scope = normalizeTenantScopeLabel(metric.scope);
    const bypass = normalizeBooleanLabel(metric.bypass);

    metricsState.tenantContextRequestsTotal.inc({
      principal_type: principalType,
      scope,
      bypass,
    });
    metricsState.tenantContextAccessibleCompanies.observe(
      {
        principal_type: principalType,
        scope,
        bypass,
      },
      Math.max(0, metric.accessibleCompanyCount)
    );
  },

  observeTenantContextFailure(reason: string) {
    metricsState.tenantContextFailuresTotal.inc({
      reason: normalizeFailureReasonLabel(reason),
    });
  },

  observeDistributedRateLimitBackendUnavailable(metric: DistributedRateLimitUnavailableMetric) {
    metricsState.distributedRateLimitBackendUnavailableTotal.inc({
      scope: normalizeScopeLabel(metric.scope),
      consistency: normalizeConsistencyLabel(metric.consistency),
      reason: normalizeFailureReasonLabel(metric.reason),
      circuit_open: normalizeBooleanLabel(metric.circuitOpen),
    });
  },

  observeDistributedJobLockBackendUnavailable(metric: DistributedJobLockUnavailableMetric) {
    metricsState.distributedJobLockBackendUnavailableTotal.inc({
      operation: normalizeOperationLabel(metric.operation),
      reason: normalizeFailureReasonLabel(metric.reason),
      circuit_open: normalizeBooleanLabel(metric.circuitOpen),
    });
  },

  updateReadinessMetrics(readiness: ReadinessMetricsSnapshot) {
    metricsState.processUptimeSeconds.set(readiness.uptimeSec);
    metricsState.processMemoryRssBytes.set(readiness.process.memoryRssBytes);
    metricsState.processMemoryHeapUsedBytes.set(readiness.process.heapUsedBytes);
    metricsState.processMemoryHeapTotalBytes.set(readiness.process.heapTotalBytes);
    metricsState.processMemoryExternalBytes.set(readiness.process.externalBytes);
    metricsState.processMemoryArrayBuffersBytes.set(readiness.process.arrayBuffersBytes);
    metricsState.processActiveHandlesCount.set(readiness.process.activeHandles);
    metricsState.processActiveRequestsCount.set(readiness.process.activeRequests);
    metricsState.processActiveResourcesCount.set(readiness.process.activeResources);
    metricsState.processEventLoopLagMs.set(readiness.process.eventLoopLagMs);
    metricsState.healthStatus.set(readiness.status === 'ok' ? 1 : 0);
    metricsState.healthDatabaseUp.set(toBinaryState(readiness.checks.database.state));
    metricsState.healthDatabaseLatencyMs.set(readiness.checks.database.latencyMs);
    metricsState.healthRedisConfigured.set(toRedisConfiguredState(readiness.checks.redis.state));
    metricsState.healthRedisUp.set(toBinaryState(readiness.checks.redis.state));
    metricsState.healthRedisLatencyMs.set(readiness.checks.redis.latencyMs);
    metricsState.healthDistributedRateLimitConfigured.set(
      readiness.checks.distributedRateLimit.counters?.redisConfigured ?? 0
    );
    metricsState.healthDistributedRateLimitUp.set(
      toBinaryState(readiness.checks.distributedRateLimit.state)
    );
    metricsState.healthDistributedRateLimitStrict.set(
      readiness.checks.distributedRateLimit.counters?.strictMode ?? 0
    );
    metricsState.healthDistributedRateLimitCircuitOpen.set(
      readiness.checks.distributedRateLimit.counters?.circuitOpen ?? 0
    );
    metricsState.healthDistributedRateLimitConsecutiveFailures.set(
      readiness.checks.distributedRateLimit.counters?.consecutiveFailures ?? 0
    );
    metricsState.healthDistributedRateLimitBackendUnavailableEvents.set(
      readiness.checks.distributedRateLimit.counters?.backendUnavailableEvents ?? 0
    );
    metricsState.healthDistributedJobLockConfigured.set(
      readiness.checks.distributedJobLock.counters?.redisConfigured ?? 0
    );
    metricsState.healthDistributedJobLockUp.set(
      toBinaryState(readiness.checks.distributedJobLock.state)
    );
    metricsState.healthDistributedJobLockStrict.set(
      readiness.checks.distributedJobLock.counters?.strictMode ?? 0
    );
    metricsState.healthDistributedJobLockCircuitOpen.set(
      readiness.checks.distributedJobLock.counters?.circuitOpen ?? 0
    );
    metricsState.healthDistributedJobLockConsecutiveFailures.set(
      readiness.checks.distributedJobLock.counters?.consecutiveFailures ?? 0
    );
    metricsState.healthDistributedJobLockBackendUnavailableEvents.set(
      readiness.checks.distributedJobLock.counters?.backendUnavailableEvents ?? 0
    );
    metricsState.healthFileScanningEnabled.set(
      readiness.checks.fileScanning.counters?.enabled ?? 0
    );
    metricsState.healthFileScanningUp.set(toBinaryState(readiness.checks.fileScanning.state));
    metricsState.healthFileScanningLatencyMs.set(readiness.checks.fileScanning.latencyMs);
    metricsState.healthFileScanningSignaturesFresh.set(
      readiness.checks.fileScanning.counters?.signaturesFresh ?? 0
    );
    metricsState.healthFileScanningSignatureAgeHours.set(
      readiness.checks.fileScanning.counters?.signatureAgeHours ?? 0
    );
    metricsState.healthFileScanningSignatureMaxAgeHours.set(
      readiness.checks.fileScanning.counters?.signatureMaxAgeHours ?? 0
    );
    metricsState.healthSsoUp.set(toBinaryState(readiness.checks.sso.state));
    metricsState.healthSsoConfiguredProviders.set(
      readiness.checks.sso.counters?.configuredProviders ?? 0
    );
    metricsState.healthSsoActiveProviders.set(readiness.checks.sso.counters?.activeProviders ?? 0);
    metricsState.healthSsoUsableProviders.set(readiness.checks.sso.counters?.usableProviders ?? 0);
    metricsState.healthSsoProblemProviders.set(
      readiness.checks.sso.counters?.problemProviders ?? 0
    );
    metricsState.healthSsoPendingStates.set(readiness.checks.sso.counters?.pendingStates ?? 0);
    metricsState.healthSsoRedisCacheConfigured.set(
      readiness.checks.sso.counters?.redisCacheConfigured ?? 0
    );
    metricsState.healthSsoRedisCacheReachable.set(
      readiness.checks.sso.counters?.redisCacheReachable ?? 0
    );
    metricsState.healthEmailOutboxUp.set(toBinaryState(readiness.checks.emailOutbox.state));
    metricsState.healthEmailOutboxPending.set(readiness.checks.emailOutbox.counters?.pending ?? 0);
    metricsState.healthEmailOutboxProcessing.set(
      readiness.checks.emailOutbox.counters?.processing ?? 0
    );
    metricsState.healthEmailOutboxFailed.set(readiness.checks.emailOutbox.counters?.failed ?? 0);
    metricsState.healthEmailOutboxOldestPendingAgeSeconds.set(
      readiness.checks.emailOutbox.counters?.oldestPendingAgeSeconds ?? 0
    );
    metricsState.healthWebhookDispatchUp.set(toBinaryState(readiness.checks.webhookDispatch.state));
    metricsState.healthWebhookDispatchPending.set(
      readiness.checks.webhookDispatch.counters?.pending ?? 0
    );
    metricsState.healthWebhookDispatchProcessing.set(
      readiness.checks.webhookDispatch.counters?.processing ?? 0
    );
    metricsState.healthWebhookDispatchFailed.set(
      readiness.checks.webhookDispatch.counters?.failed ?? 0
    );
    metricsState.healthWebhookDispatchOldestPendingAgeSeconds.set(
      readiness.checks.webhookDispatch.counters?.oldestPendingAgeSeconds ?? 0
    );
    metricsState.healthElasticsearchEnabled.set(
      readiness.checks.elasticsearch.counters?.enabled ?? 0
    );
    metricsState.healthElasticsearchUp.set(
      toBinaryState(readiness.checks.elasticsearch.state)
    );
    metricsState.healthElasticsearchLatencyMs.set(readiness.checks.elasticsearch.latencyMs);
  },

  renderMetrics() {
    return Promise.resolve(metricsState.registry.metrics());
  },

  resetForTests() {
    metricsState.registry.resetMetrics();
  },
};
