type BootstrapHarness = {
  app: {
    useGlobalFilters: jest.Mock;
    use: jest.Mock;
    useBodyParser: jest.Mock;
    setGlobalPrefix: jest.Mock;
    enableCors: jest.Mock;
    useGlobalPipes: jest.Mock;
    get: jest.Mock;
    useGlobalInterceptors: jest.Mock;
    listen: jest.Mock;
    set: jest.Mock;
    enableShutdownHooks: jest.Mock;
  };
  sentryInitMock: jest.Mock;
  basicAuthMock: jest.Mock;
  swaggerCreateDocumentMock: jest.Mock;
  swaggerSetupMock: jest.Mock;
  nestFactoryCreateMock: jest.Mock;
  winstonPrintfMock: jest.Mock;
  helmetMock: jest.Mock;
  requestIdMiddlewareMock: jest.Mock;
  requestTimeoutMiddlewareFactoryMock: jest.Mock;
  winstonFileTransportMock: jest.Mock;
};

describe('bootstrap (main.ts)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.resetModules();
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  async function createHarness(
    envOverrides: Record<string, string | undefined>
  ): Promise<BootstrapHarness> {
    const nextEnv: NodeJS.ProcessEnv = {
      ...originalEnv,
      NODE_ENV: 'development',
      API_PREFIX: 'api',
      CORS_ORIGINS: 'http://localhost:5173',
      API_PORT: '3000',
      APP_BASE_URL: 'http://localhost:3000',
      COOKIE_SECRET: 'c'.repeat(40),
      CONTACT_SEARCH_KEY: 'k'.repeat(40),
      SWAGGER_ENABLED: 'false',
      TRUST_PROXY: 'loopback,linklocal,uniquelocal',
    };
    for (const [key, value] of Object.entries(envOverrides)) {
      if (value === undefined) {
        delete nextEnv[key];
      } else {
        nextEnv[key] = value;
      }
    }
    process.env = nextEnv;

    const app = {
      useGlobalFilters: jest.fn(),
      use: jest.fn(),
      useBodyParser: jest.fn(),
      setGlobalPrefix: jest.fn(),
      enableCors: jest.fn(),
      useGlobalPipes: jest.fn(),
      get: jest.fn(),
      useGlobalInterceptors: jest.fn(),
      listen: jest.fn().mockResolvedValue(undefined),
      set: jest.fn(),
      enableShutdownHooks: jest.fn(),
    };

    const tenantMiddlewareInstance = { marker: 'tenant-middleware' };
    const reflectorInstance = { marker: 'reflector' };
    const auditLogsServiceInstance = { marker: 'audit-logs-service' };
    const apiPlatformServiceInstance = { marker: 'api-platform-service' };
    const prismaServiceInstance = { marker: 'prisma-service' };
    const companyHierarchyCacheInstance = { marker: 'company-hierarchy-cache' };
    const idempotencyServiceInstance = { marker: 'idempotency-service' };

    const nestFactoryCreateMock = jest.fn().mockResolvedValue(app);
    const sentryInitMock = jest.fn();
    const basicAuthMock = jest.fn(() => 'basic-auth-middleware');
    const swaggerCreateDocumentMock = jest.fn(() => ({ openapi: '3.0.0' }));
    const swaggerSetupMock = jest.fn();
    const winstonCreateLoggerMock = jest.fn(() => 'winston-logger');
    const winstonPrintfMock = jest.fn((formatter: unknown) => formatter);
    const winstonFileTransportMock = jest
      .fn()
      .mockImplementation(opts => ({ type: 'file-transport', opts }));
    const helmetMock = jest.fn(() => 'helmet-middleware');
    const requestIdMiddlewareMock = jest.fn((_req, _res, next) => next());
    const requestTimeoutMiddlewareFactoryMock = jest.fn(() => 'request-timeout-middleware');
    const loggerLogMock = jest.fn();
    const loggerWarnMock = jest.fn();
    const loggerDebugMock = jest.fn();
    const loggerErrorMock = jest.fn();
    const allExceptionsFilterCtor = jest
      .fn()
      .mockImplementation(() => ({ type: 'all-exceptions' }));
    const sentryFilterCtor = jest.fn().mockImplementation(() => ({ type: 'sentry-filter' }));
    const tenantContextInterceptorCtor = jest
      .fn()
      .mockImplementation((tenantMiddleware: unknown, reflector: unknown) => ({
        type: 'tenant-context-interceptor',
        tenantMiddleware,
        reflector,
      }));
    const auditTrailInterceptorCtor = jest.fn().mockImplementation((auditLogsService: unknown) => ({
      type: 'audit-trail-interceptor',
      auditLogsService,
    }));
    const apiPlatformUsageInterceptorCtor = jest
      .fn()
      .mockImplementation((apiPlatformService: unknown) => ({
        type: 'api-platform-usage-interceptor',
        apiPlatformService,
      }));
    const idempotencyInterceptorCtor = jest
      .fn()
      .mockImplementation((idempotencyService: unknown) => ({
        type: 'idempotency-interceptor',
        idempotencyService,
      }));

    class ReflectorMock {}
    class TenantIsolationMiddlewareMock {}
    class AuditLogsServiceMock {}
    class ApiPlatformServiceMock {}
    class PrismaServiceMock {}
    class CompanyHierarchyCacheServiceMock {}
    class IdempotencyServiceMock {}
    class AppModuleMock {}
    class ValidationPipeMock {
      constructor(public readonly options: unknown) {}
    }
    class DocumentBuilderMock {
      setTitle = jest.fn(() => this);
      setDescription = jest.fn(() => this);
      setVersion = jest.fn(() => this);
      addBearerAuth = jest.fn(() => this);
      addTag = jest.fn(() => this);
      build = jest.fn(() => ({ config: 'swagger-config' }));
    }

    app.get.mockImplementation((token: unknown) => {
      if (token === ReflectorMock) return reflectorInstance;
      if (token === TenantIsolationMiddlewareMock) return tenantMiddlewareInstance;
      if (token === AuditLogsServiceMock) return auditLogsServiceInstance;
      if (token === ApiPlatformServiceMock) return apiPlatformServiceInstance;
      if (token === PrismaServiceMock) return prismaServiceInstance;
      if (token === CompanyHierarchyCacheServiceMock) return companyHierarchyCacheInstance;
      if (token === IdempotencyServiceMock) return idempotencyServiceInstance;
      return undefined;
    });

    jest.doMock('@nestjs/core', () => ({
      NestFactory: { create: nestFactoryCreateMock },
      Reflector: ReflectorMock,
    }));

    jest.doMock('@nestjs/common', () => ({
      ValidationPipe: ValidationPipeMock,
      Logger: jest.fn().mockImplementation(() => ({
        log: loggerLogMock,
        warn: loggerWarnMock,
        debug: loggerDebugMock,
        error: loggerErrorMock,
      })),
    }));

    jest.doMock('@nestjs/swagger', () => ({
      SwaggerModule: {
        createDocument: swaggerCreateDocumentMock,
        setup: swaggerSetupMock,
      },
      DocumentBuilder: DocumentBuilderMock,
    }));

    jest.doMock('nest-winston', () => ({
      WinstonModule: {
        createLogger: winstonCreateLoggerMock,
      },
    }));

    jest.doMock('winston', () => {
      const formatFactory = Object.assign(
        jest.fn((transformer: unknown) => jest.fn(() => transformer)),
        {
          combine: jest.fn((...parts: unknown[]) => parts),
          timestamp: jest.fn(() => 'timestamp'),
          ms: jest.fn(() => 'ms'),
          colorize: jest.fn(() => 'colorize'),
          printf: winstonPrintfMock,
          json: jest.fn(() => 'json'),
        }
      );

      return {
        format: formatFactory,
        transports: {
          Console: jest.fn().mockImplementation(opts => ({ type: 'console-transport', opts })),
          File: winstonFileTransportMock,
        },
      };
    });

    jest.doMock('@sentry/node', () => ({ init: sentryInitMock }));
    jest.doMock('helmet', () => ({
      __esModule: true,
      default: helmetMock,
    }));
    jest.doMock('express-basic-auth', () => ({ __esModule: true, default: basicAuthMock }));
    jest.doMock('cookie-parser', () => ({
      __esModule: true,
      default: jest.fn(() => 'cookie-parser-middleware'),
    }));
    jest.doMock('./common/observability/open-telemetry.bootstrap', () => ({}));
    jest.doMock('./app.module', () => ({ AppModule: AppModuleMock }));
    jest.doMock('./common/filters/all-exceptions.filter', () => ({
      AllExceptionsFilter: allExceptionsFilterCtor,
    }));
    jest.doMock('./common/filters/sentry.filter', () => ({ SentryFilter: sentryFilterCtor }));
    jest.doMock('./common/interceptors/tenant-context.interceptor', () => ({
      TenantContextInterceptor: tenantContextInterceptorCtor,
    }));
    jest.doMock('./common/interceptors/audit-trail.interceptor', () => ({
      AuditTrailInterceptor: auditTrailInterceptorCtor,
    }));
    jest.doMock('./common/interceptors/api-platform-usage.interceptor', () => ({
      ApiPlatformUsageInterceptor: apiPlatformUsageInterceptorCtor,
    }));
    jest.doMock('./common/interceptors/idempotency.interceptor', () => ({
      IdempotencyInterceptor: idempotencyInterceptorCtor,
    }));
    jest.doMock('./common/middleware/tenant-isolation.middleware', () => ({
      TenantIsolationMiddleware: TenantIsolationMiddlewareMock,
    }));
    jest.doMock('./common/middleware/request-id.middleware', () => ({
      requestIdMiddleware: requestIdMiddlewareMock,
    }));
    jest.doMock('./common/middleware/request-timeout.middleware', () => ({
      createRequestTimeoutMiddleware: requestTimeoutMiddlewareFactoryMock,
    }));
    jest.doMock('./modules/audit-logs/audit-logs.service', () => ({
      AuditLogsService: AuditLogsServiceMock,
    }));
    jest.doMock('./modules/api-platform/api-platform.service', () => ({
      ApiPlatformService: ApiPlatformServiceMock,
    }));
    jest.doMock('./common/prisma/prisma.service', () => ({
      PrismaService: PrismaServiceMock,
    }));
    jest.doMock('./common/services/company-hierarchy-cache.service', () => ({
      CompanyHierarchyCacheService: CompanyHierarchyCacheServiceMock,
    }));
    jest.doMock('./common/services/idempotency.service', () => ({
      IdempotencyService: IdempotencyServiceMock,
    }));

    const mainModule = await import('./main');
    await mainModule.bootstrap();

    return {
      app,
      sentryInitMock,
      basicAuthMock,
      swaggerCreateDocumentMock,
      swaggerSetupMock,
      nestFactoryCreateMock,
      winstonPrintfMock,
      helmetMock,
      requestIdMiddlewareMock,
      requestTimeoutMiddlewareFactoryMock,
      winstonFileTransportMock,
    };
  }

  it('boots in development with default CORS/prefix and swagger enabled', async () => {
    const harness = await createHarness({
      NODE_ENV: 'development',
      SENTRY_DSN: undefined,
      SWAGGER_ENABLED: 'true',
      API_PREFIX: 'api/v1',
      CORS_ORIGINS: 'http://localhost:5173',
      API_PORT: '3000',
      APP_BASE_URL: 'http://localhost:3000',
    });

    expect(harness.nestFactoryCreateMock).toHaveBeenCalledTimes(1);
    expect(harness.sentryInitMock).not.toHaveBeenCalled();
    expect(harness.app.useGlobalFilters).toHaveBeenCalledTimes(1);
    expect(harness.app.useGlobalFilters.mock.calls[0]).toHaveLength(1);
    expect(harness.app.enableShutdownHooks).toHaveBeenCalledTimes(1);
    expect(harness.app.setGlobalPrefix).toHaveBeenCalledWith('api/v1');
    expect(harness.app.enableCors).toHaveBeenCalledWith({
      origin: ['http://localhost:5173'],
      credentials: true,
    });
    expect(harness.app.enableCors.mock.invocationCallOrder[0]).toBeLessThan(
      harness.app.use.mock.invocationCallOrder[0]
    );
    expect(harness.app.use).toHaveBeenCalledWith(harness.requestIdMiddlewareMock);
    expect(harness.requestTimeoutMiddlewareFactoryMock).toHaveBeenCalledWith(30000);
    expect(harness.app.use).toHaveBeenCalledWith('request-timeout-middleware');
    expect(harness.app.useGlobalPipes).toHaveBeenCalledTimes(1);
    expect(harness.swaggerCreateDocumentMock).toHaveBeenCalledTimes(1);
    expect(harness.swaggerSetupMock).toHaveBeenCalledWith(
      'api/docs',
      harness.app,
      { openapi: '3.0.0' },
      { swaggerOptions: { persistAuthorization: true } }
    );
    expect(harness.app.listen).toHaveBeenCalledWith(3000);
  });

  it('boots in production with Sentry, CSRF, and swagger basic auth', async () => {
    const harness = await createHarness({
      NODE_ENV: 'production',
      SENTRY_DSN: 'https://sentry.example/project',
      SENTRY_ENVIRONMENT: 'staging',
      SENTRY_TRACES_SAMPLE_RATE: '0.5',
      SENTRY_PROFILES_SAMPLE_RATE: '0.25',
      SWAGGER_ENABLED: 'true',
      SWAGGER_USER: 'swagger-user',
      SWAGGER_PASSWORD: 'swagger-pass',
      API_PREFIX: 'api/custom',
      CORS_ORIGINS: 'https://a.example,https://b.example',
      API_PORT: '4100',
      APP_BASE_URL: 'https://api.example.com',
    });

    expect(harness.sentryInitMock).toHaveBeenCalledTimes(1);
    const sentryConfig = harness.sentryInitMock.mock.calls[0][0];
    expect(sentryConfig.dsn).toBe('https://sentry.example/project');
    expect(sentryConfig.environment).toBe('staging');
    expect(sentryConfig.tracesSampleRate).toBe(0.5);
    expect(sentryConfig.profilesSampleRate).toBe(0.25);
    expect(
      sentryConfig.beforeSend(
        { request: { query_string: 'token=abc&api_key=xyz&other=value' } },
        {}
      )
    ).toEqual({
      request: { query_string: 'token=%5BREDACTED%5D&api_key=%5BREDACTED%5D&other=value' },
    });

    expect(harness.app.useGlobalFilters).toHaveBeenCalledTimes(1);
    // Exactly one global filter (SentryFilter) is registered; it formats the response by
    // delegating to a composed AllExceptionsFilter rather than re-throwing to a second filter.
    expect(harness.app.useGlobalFilters.mock.calls[0]).toHaveLength(1);
    expect(harness.basicAuthMock).toHaveBeenCalledWith({
      challenge: true,
      users: {
        'swagger-user': 'swagger-pass',
      },
      unauthorizedResponse: expect.any(Function),
    });
    const unauthorizedResponse = harness.basicAuthMock.mock.calls[0][0].unauthorizedResponse;
    expect(unauthorizedResponse()).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Swagger documentation requires authentication in production',
    });
    expect(harness.app.use).toHaveBeenCalledWith('/api/docs', 'basic-auth-middleware');
    expect(harness.app.setGlobalPrefix).toHaveBeenCalledWith('api/custom');
    expect(harness.app.enableCors).toHaveBeenCalledWith({
      origin: ['https://a.example', 'https://b.example'],
      credentials: true,
    });
    expect(harness.winstonFileTransportMock).not.toHaveBeenCalled();
    expect(harness.swaggerSetupMock).toHaveBeenCalledTimes(1);
    expect(harness.app.listen).toHaveBeenCalledWith(4100);
  });

  it('applies explicit helmet CSP and frame protections', async () => {
    const harness = await createHarness({
      NODE_ENV: 'production',
      SWAGGER_ENABLED: 'false',
      SENTRY_DSN: undefined,
    });

    // The GLOBAL CSP locks scriptSrc to 'self' (no 'unsafe-inline'); the relaxed
    // scriptSrc for Swagger UI is scoped to /api/docs via a separate helmet registration.
    expect(harness.helmetMock).toHaveBeenCalledWith(
      expect.objectContaining({
        contentSecurityPolicy: expect.objectContaining({
          directives: expect.objectContaining({
            defaultSrc: ["'self'"],
            frameAncestors: ["'none'"],
            objectSrc: ["'none'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
          }),
        }),
        frameguard: { action: 'deny' },
      })
    );
    // A second, docs-scoped helmet relaxes scriptSrc to permit Swagger UI's inline scripts.
    expect(harness.app.use).toHaveBeenCalledWith(
      '/api/docs',
      expect.anything()
    );
    expect(harness.helmetMock).toHaveBeenCalledWith(
      expect.objectContaining({
        contentSecurityPolicy: expect.objectContaining({
          directives: expect.objectContaining({
            scriptSrc: ["'self'", "'unsafe-inline'"],
          }),
        }),
      })
    );
  });

  it('applies explicit production trust proxy configuration', async () => {
    const harness = await createHarness({
      NODE_ENV: 'production',
      TRUST_PROXY: '10',
      SENTRY_DSN: undefined,
      SWAGGER_ENABLED: 'false',
    });

    expect(harness.app.set).toHaveBeenCalledWith('trust proxy', 10);
  });

  it('honors an explicit request timeout override', async () => {
    const harness = await createHarness({
      NODE_ENV: 'production',
      REQUEST_TIMEOUT_MS: '45000',
      SENTRY_DSN: undefined,
      SWAGGER_ENABLED: 'false',
    });

    expect(harness.requestTimeoutMiddlewareFactoryMock).toHaveBeenCalledWith(45000);
  });

  it('throws on production swagger when credentials are missing', async () => {
    const nextEnv: NodeJS.ProcessEnv = {
      ...originalEnv,
      NODE_ENV: 'production',
      API_PREFIX: 'api',
      CORS_ORIGINS: 'https://example.com',
      API_PORT: '3000',
      APP_BASE_URL: 'https://api.example.com',
      TRUST_PROXY: 'loopback,linklocal,uniquelocal',
      SWAGGER_ENABLED: 'true',
      SWAGGER_USER: '',
      SWAGGER_PASSWORD: '',
    };
    delete nextEnv.SENTRY_DSN;
    process.env = nextEnv;

    const app = {
      useGlobalFilters: jest.fn(),
      use: jest.fn(),
      useBodyParser: jest.fn(),
      setGlobalPrefix: jest.fn(),
      enableCors: jest.fn(),
      useGlobalPipes: jest.fn(),
      get: jest.fn(),
      useGlobalInterceptors: jest.fn(),
      listen: jest.fn().mockResolvedValue(undefined),
      set: jest.fn(),
      enableShutdownHooks: jest.fn(),
    };

    class ReflectorMock {}
    class TenantIsolationMiddlewareMock {}
    class AuditLogsServiceMock {}
    class ApiPlatformServiceMock {}
    class PrismaServiceMock {}
    class CompanyHierarchyCacheServiceMock {}
    class IdempotencyServiceMock {}

    app.get.mockImplementation((token: unknown) => {
      if (token === ReflectorMock) return {};
      if (token === TenantIsolationMiddlewareMock) return {};
      if (token === AuditLogsServiceMock) return {};
      if (token === ApiPlatformServiceMock) return {};
      if (token === PrismaServiceMock) return {};
      if (token === CompanyHierarchyCacheServiceMock) return {};
      if (token === IdempotencyServiceMock) return {};
      return undefined;
    });

    jest.doMock('@nestjs/core', () => ({
      NestFactory: { create: jest.fn().mockResolvedValue(app) },
      Reflector: ReflectorMock,
    }));
    jest.doMock('@nestjs/common', () => ({
      ValidationPipe: class ValidationPipeMock {},
      Logger: jest.fn().mockImplementation(() => ({
        log: jest.fn(),
        warn: jest.fn(),
        debug: jest.fn(),
        error: jest.fn(),
      })),
    }));
    jest.doMock('@nestjs/swagger', () => ({
      SwaggerModule: { createDocument: jest.fn(), setup: jest.fn() },
      DocumentBuilder: class DocumentBuilderMock {
        setTitle = jest.fn(() => this);
        setDescription = jest.fn(() => this);
        setVersion = jest.fn(() => this);
        addBearerAuth = jest.fn(() => this);
        addTag = jest.fn(() => this);
        build = jest.fn(() => ({}));
      },
    }));
    jest.doMock('nest-winston', () => ({
      WinstonModule: { createLogger: jest.fn(() => 'logger') },
    }));
    jest.doMock('winston', () => {
      const formatFactory = Object.assign(
        jest.fn((transformer: unknown) => jest.fn(() => transformer)),
        {
          combine: jest.fn((...parts: unknown[]) => parts),
          timestamp: jest.fn(() => 'timestamp'),
          ms: jest.fn(() => 'ms'),
          colorize: jest.fn(() => 'colorize'),
          printf: jest.fn((formatter: unknown) => formatter),
          json: jest.fn(() => 'json'),
        }
      );

      return {
        format: formatFactory,
        transports: {
          Console: jest.fn().mockImplementation(opts => ({ type: 'console-transport', opts })),
          File: jest.fn().mockImplementation(opts => ({ type: 'file-transport', opts })),
        },
      };
    });
    jest.doMock('@sentry/node', () => ({ init: jest.fn() }));
    jest.doMock('helmet', () => ({ __esModule: true, default: jest.fn(() => 'helmet') }));
    jest.doMock('express-basic-auth', () => ({ __esModule: true, default: jest.fn(() => 'auth') }));
    jest.doMock('cookie-parser', () => ({ __esModule: true, default: jest.fn(() => 'cookies') }));
    jest.doMock('./common/observability/open-telemetry.bootstrap', () => ({}));
    jest.doMock('./app.module', () => ({ AppModule: class AppModuleMock {} }));
    jest.doMock('./common/filters/all-exceptions.filter', () => ({
      AllExceptionsFilter: jest.fn().mockImplementation(() => ({ type: 'all' })),
    }));
    jest.doMock('./common/filters/sentry.filter', () => ({
      SentryFilter: jest.fn().mockImplementation(() => ({ type: 'sentry' })),
    }));
    jest.doMock('./common/interceptors/tenant-context.interceptor', () => ({
      TenantContextInterceptor: jest
        .fn()
        .mockImplementation(() => ({ type: 'tenant-interceptor' })),
    }));
    jest.doMock('./common/interceptors/audit-trail.interceptor', () => ({
      AuditTrailInterceptor: jest
        .fn()
        .mockImplementation(() => ({ type: 'audit-trail-interceptor' })),
    }));
    jest.doMock('./common/interceptors/api-platform-usage.interceptor', () => ({
      ApiPlatformUsageInterceptor: jest
        .fn()
        .mockImplementation(() => ({ type: 'api-platform-usage-interceptor' })),
    }));
    jest.doMock('./common/interceptors/idempotency.interceptor', () => ({
      IdempotencyInterceptor: jest.fn().mockImplementation(() => ({ type: 'idempotency' })),
    }));
    jest.doMock('./common/middleware/tenant-isolation.middleware', () => ({
      TenantIsolationMiddleware: TenantIsolationMiddlewareMock,
    }));
    jest.doMock('./common/middleware/request-id.middleware', () => ({
      requestIdMiddleware: jest.fn(),
    }));
    jest.doMock('./modules/audit-logs/audit-logs.service', () => ({
      AuditLogsService: AuditLogsServiceMock,
    }));
    jest.doMock('./modules/api-platform/api-platform.service', () => ({
      ApiPlatformService: ApiPlatformServiceMock,
    }));
    jest.doMock('./common/prisma/prisma.service', () => ({
      PrismaService: PrismaServiceMock,
    }));
    jest.doMock('./common/services/company-hierarchy-cache.service', () => ({
      CompanyHierarchyCacheService: CompanyHierarchyCacheServiceMock,
    }));
    jest.doMock('./common/services/idempotency.service', () => ({
      IdempotencyService: IdempotencyServiceMock,
    }));

    const mainModule = await import('./main');
    await expect(mainModule.bootstrap()).rejects.toThrow(
      'SWAGGER_ENABLED=true in production requires SWAGGER_USER and SWAGGER_PASSWORD to be set'
    );
  });

  it('skips swagger setup when disabled', async () => {
    const harness = await createHarness({
      NODE_ENV: 'development',
      SWAGGER_ENABLED: 'false',
      SENTRY_DSN: undefined,
    });

    expect(harness.swaggerCreateDocumentMock).not.toHaveBeenCalled();
    expect(harness.swaggerSetupMock).not.toHaveBeenCalled();
    expect(harness.winstonFileTransportMock).toHaveBeenCalledTimes(2);
  });

  it('fails fast when required environment variables still contain CHANGE_ME placeholders', async () => {
    await expect(
      createHarness({
        SWAGGER_ENABLED: 'false',
        COOKIE_SECRET: 'CHANGE_ME_COOKIE_SECRET',
      })
    ).rejects.toThrow(
      'FATAL: Environment variable "COOKIE_SECRET" still contains a placeholder value. Replace all CHANGE_ME markers before startup.'
    );
  });

  it('renders the winston printf formatter output', async () => {
    const harness = await createHarness({
      NODE_ENV: 'development',
      SENTRY_DSN: undefined,
      SWAGGER_ENABLED: 'false',
    });

    const formatter = harness.winstonPrintfMock.mock.calls[0][0];
    const rendered = formatter({
      timestamp: '2026-03-02T00:00:00.000Z',
      context: 'Test',
      level: 'info',
      message: 'hello',
      ms: '+5ms',
    });

    expect(rendered).toContain('[Test]');
    expect(rendered).toContain('hello');
  });
});
