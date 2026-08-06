describe('OpenTelemetry initialization', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    delete (globalThis as Record<PropertyKey, unknown>)[
      Symbol.for('hrms.api.observability.openTelemetry')
    ];
    jest.resetModules();
    jest.clearAllMocks();
  });

  it('returns a disabled handle when OTEL is turned off', async () => {
    process.env = {
      ...originalEnv,
      OTEL_ENABLED: 'false',
    };

    const module = await import('./open-telemetry');
    const handle = await module.initializeOpenTelemetry();

    expect(handle.enabled).toBe(false);
    await expect(handle.shutdown()).resolves.toBeUndefined();
  });

  it('starts the NodeSDK when tracing is enabled with valid configuration', async () => {
    const startMock = jest.fn().mockResolvedValue(undefined);
    const shutdownMock = jest.fn().mockResolvedValue(undefined);

    jest.doMock('@opentelemetry/sdk-node', () => ({
      NodeSDK: jest.fn().mockImplementation(() => ({
        start: startMock,
        shutdown: shutdownMock,
      })),
    }));
    jest.doMock('@opentelemetry/auto-instrumentations-node', () => ({
      getNodeAutoInstrumentations: jest.fn(() => ['auto-instrumentations']),
    }));
    jest.doMock('@opentelemetry/exporter-trace-otlp-http', () => ({
      OTLPTraceExporter: jest.fn().mockImplementation(config => config),
    }));
    jest.doMock('@opentelemetry/resources', () => ({
      resourceFromAttributes: jest.fn(attributes => attributes),
    }));
    jest.doMock('@opentelemetry/sdk-trace-base', () => ({
      ParentBasedSampler: jest
        .fn()
        .mockImplementation(config => ({ type: 'parent-based', config })),
      TraceIdRatioBasedSampler: jest
        .fn()
        .mockImplementation(ratio => ({ type: 'trace-id-ratio', ratio })),
    }));
    jest.doMock('@opentelemetry/semantic-conventions', () => ({
      ATTR_SERVICE_NAME: 'service.name',
      ATTR_SERVICE_VERSION: 'service.version',
      SEMRESATTRS_DEPLOYMENT_ENVIRONMENT: 'deployment.environment',
    }));
    jest.doMock('@prisma/instrumentation', () => ({
      PrismaInstrumentation: jest
        .fn()
        .mockImplementation(() => ({ type: 'prisma-instrumentation' })),
    }));

    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      OTEL_ENABLED: 'true',
      OTEL_SERVICE_NAME: 'hrms-api',
      OTEL_EXPORTER_OTLP_ENDPOINT:
        'http://otel-collector.monitoring.svc.cluster.local:4318/v1/traces',
      OTEL_TRACE_SAMPLE_RATIO: '0.25',
      OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer token,x-scope-orgid=hrms',
    };

    const module = await import('./open-telemetry');
    const handle = await module.initializeOpenTelemetry();

    expect(handle.enabled).toBe(true);
    expect(startMock).toHaveBeenCalledTimes(1);
    await handle.shutdown();
    expect(shutdownMock).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid tracing sample ratios', async () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      OTEL_ENABLED: 'true',
      OTEL_SERVICE_NAME: 'hrms-api',
      OTEL_EXPORTER_OTLP_ENDPOINT:
        'http://otel-collector.monitoring.svc.cluster.local:4318/v1/traces',
      OTEL_TRACE_SAMPLE_RATIO: '2',
    };

    const module = await import('./open-telemetry');

    await expect(module.initializeOpenTelemetry()).rejects.toThrow(
      'FATAL: OTEL_TRACE_SAMPLE_RATIO must be between 0 and 1'
    );
  });
});
