import './common/observability/open-telemetry.bootstrap';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { WinstonModule } from 'nest-winston';
import * as winston from 'winston';
import * as Sentry from '@sentry/node';
import helmet from 'helmet';
import basicAuth from 'express-basic-auth';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { Reflector } from '@nestjs/core';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { SentryFilter } from './common/filters/sentry.filter';
import { TenantContextInterceptor } from './common/interceptors/tenant-context.interceptor';
import { AuditTrailInterceptor } from './common/interceptors/audit-trail.interceptor';
import { ApiPlatformUsageInterceptor } from './common/interceptors/api-platform-usage.interceptor';
import { IdempotencyInterceptor } from './common/interceptors/idempotency.interceptor';
import { TenantIsolationMiddleware } from './common/middleware/tenant-isolation.middleware';
import { requestIdMiddleware } from './common/middleware/request-id.middleware';
import { createRequestTimeoutMiddleware } from './common/middleware/request-timeout.middleware';
import { queryBoundsMiddleware } from './common/middleware/query-bounds.middleware';
import { AuditLogsService } from './modules/audit-logs/audit-logs.service';
import { ApiPlatformService } from './modules/api-platform/api-platform.service';
import { PrismaService } from './common/prisma/prisma.service';
import { CompanyHierarchyCacheService } from './common/services/company-hierarchy-cache.service';
import { IdempotencyService } from './common/services/idempotency.service';
import { getRequestContext } from './common/observability/request-context.storage';
import { createCsrfProtectionMiddleware } from './common/security/csrf-protection';
import { createHttpMetricsMiddleware } from './common/observability/http-metrics.middleware';
import {
  getOptionalEnv,
  getRequiredBooleanEnv,
  getRequiredEnv,
  getRequiredIntegerEnv,
  getRequiredNumberEnv,
} from './config/env.util';
import { createSwaggerConfig, swaggerSetupOptions } from './config/swagger.config';

export async function bootstrap() {
  type TrustProxySetting = boolean | number | string[];
  const nodeEnv = getRequiredEnv('NODE_ENV');
  const isProduction = nodeEnv === 'production';
  const isDevelopment = nodeEnv === 'development';

  // Initialize Sentry (production/staging only)
  if (process.env.SENTRY_DSN && !isDevelopment) {
    const sentryEnvironment = getRequiredEnv('SENTRY_ENVIRONMENT');
    const sentryTracesSampleRate = getRequiredNumberEnv('SENTRY_TRACES_SAMPLE_RATE');
    const sentryProfilesSampleRate = getRequiredNumberEnv('SENTRY_PROFILES_SAMPLE_RATE');

    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: sentryEnvironment,
      // Performance Monitoring
      tracesSampleRate: sentryTracesSampleRate,
      // Profiling
      profilesSampleRate: sentryProfilesSampleRate,
      // Release tracking
      release: process.env.npm_package_version,
      // Ignore expected errors
      ignoreErrors: [
        'UnauthorizedException',
        'ForbiddenException',
        'NotFoundException',
        'BadRequestException',
      ],
      // Sanitize sensitive data
      beforeSend(event, _hint) {
        // Filter out sensitive query parameters
        if (event.request?.query_string) {
          const params = new URLSearchParams(event.request.query_string);
          if (params.has('token')) params.set('token', '[REDACTED]');
          if (params.has('api_key')) params.set('api_key', '[REDACTED]');
          event.request.query_string = params.toString();
        }
        return event;
      },
    });

    const sentryLogger = new Logger('Sentry');
    sentryLogger.log(`🔍 Sentry initialized for environment: ${sentryEnvironment}`);
  }

  const attachRequestIdFormat = winston.format(info => {
    const requestContext = getRequestContext();
    if (requestContext?.requestId) {
      info.requestId = requestContext.requestId;
    }
    return info;
  });

  const consoleTransport = new winston.transports.Console({
    format: isProduction
      ? winston.format.combine(
          winston.format.timestamp(),
          attachRequestIdFormat(),
          winston.format.json()
        )
      : winston.format.combine(
          winston.format.timestamp(),
          winston.format.ms(),
          attachRequestIdFormat(),
          winston.format.colorize({ all: true }),
          winston.format.printf(({ timestamp, level, message, context, ms, requestId }) => {
            const requestPrefix = requestId ? `[req:${requestId}] ` : '';
            return `${timestamp} ${requestPrefix}[${context || 'App'}] ${level}: ${message} ${ms || ''}`.trim();
          })
        ),
  });

  const loggerTransports: winston.transport[] = [consoleTransport];
  if (!isProduction) {
    loggerTransports.push(
      new winston.transports.File({
        filename: 'logs/error.log',
        level: 'error',
        maxsize: 5 * 1024 * 1024,
        maxFiles: 5,
        tailable: true,
        format: winston.format.combine(
          winston.format.timestamp(),
          attachRequestIdFormat(),
          winston.format.json()
        ),
      }),
      new winston.transports.File({
        filename: 'logs/combined.log',
        maxsize: 5 * 1024 * 1024,
        maxFiles: 5,
        tailable: true,
        format: winston.format.combine(
          winston.format.timestamp(),
          attachRequestIdFormat(),
          winston.format.json()
        ),
      })
    );
  }

  // Configure Winston logger
  const winstonLogger = WinstonModule.createLogger({
    transports: loggerTransports,
  });
  const resolveTrustProxySetting = (): TrustProxySetting => {
    const rawTrustProxy = getOptionalEnv('TRUST_PROXY');

    if (!rawTrustProxy) {
      if (isProduction) {
        throw new Error(
          'TRUST_PROXY must be configured in production so source IP and audit data only trust known proxies'
        );
      }
      return ['loopback', 'linklocal', 'uniquelocal'];
    }

    const normalized = rawTrustProxy.toLowerCase();
    if (normalized === 'true') {
      // `trust proxy = true` trusts the entire X-Forwarded-For chain, letting any
      // client spoof its source IP — which poisons audit logs and defeats
      // IP-based rate limiting (CWE-348). Forbid it in production; require an
      // explicit hop count or known-proxy allowlist instead.
      if (isProduction) {
        throw new Error(
          'TRUST_PROXY=true is not allowed in production (X-Forwarded-For spoofing). ' +
            'Set TRUST_PROXY to the number of trusted proxy hops or a comma-separated list of proxy IPs/subnets.'
        );
      }
      return true;
    }
    if (normalized === 'false') {
      return false;
    }
    if (/^\d+$/.test(rawTrustProxy)) {
      return Number(rawTrustProxy);
    }

    return rawTrustProxy
      .split(',')
      .map(value => value.trim())
      .filter(Boolean);
  };

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: winstonLogger,
  });
  app.enableShutdownHooks();

  // CORS must be the first middleware. CSRF and the other early middleware
  // reject requests with response.status().json() before later middleware runs.
  // If CORS is registered after them, the browser sees a 403 with no
  // Access-Control-Allow-Origin header and reports a CORS failure instead.
  const corsOrigins = getRequiredEnv('CORS_ORIGINS')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  if (corsOrigins.length === 0) {
    throw new Error('FATAL: CORS_ORIGINS must list at least one valid http(s) origin');
  }
  for (const origin of corsOrigins) {
    // Credentialed CORS forbids the `*` wildcard per the Fetch spec, and a stray non-URL entry
    // would be silently passed to the cors package. Reject both at boot.
    if (origin === '*') {
      throw new Error(
        'FATAL: CORS_ORIGINS must not contain "*" because credentialed CORS forbids the wildcard origin'
      );
    }
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error(`FATAL: CORS_ORIGINS contains an invalid origin: "${origin}"`);
    }
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
      throw new Error(`FATAL: CORS_ORIGINS entries must be http(s) origins: "${origin}"`);
    }
  }
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });

  const logger = new Logger('Bootstrap');
  // COOKIE_SECRET and CONTACT_SEARCH_KEY are validated eagerly at module-init time by
  // securityConfig (loaded in ConfigModule.forRoot), so by the time bootstrap() runs they are
  // already guaranteed present and >=32 chars. Read the validated value here for cookie parsing
  // and the CSRF middleware.
  const cookieSecret = getRequiredEnv('COOKIE_SECRET');
  const trustProxySetting = resolveTrustProxySetting();
  const requestTimeoutMs = (() => {
    const rawTimeout = getOptionalEnv('REQUEST_TIMEOUT_MS');
    if (!rawTimeout) {
      return 30_000;
    }

    const parsed = Number(rawTimeout);
    if (!Number.isInteger(parsed) || parsed < 1000) {
      throw new Error('REQUEST_TIMEOUT_MS must be an integer greater than or equal to 1000');
    }

    return parsed;
  })();
  app.set('trust proxy', trustProxySetting);
  logger.log(`Trusted proxy configuration applied: ${JSON.stringify(trustProxySetting)}`);

  // Exactly one global catch-all filter owns the HTTP response. When Sentry is enabled the
  // SentryFilter captures the error and then formats the response by delegating to a composed
  // AllExceptionsFilter (no fragile re-throw chaining between two registered global filters).
  if (process.env.SENTRY_DSN && process.env.NODE_ENV !== 'development') {
    app.useGlobalFilters(new SentryFilter());
    logger.log('Sentry error tracking enabled');
  } else {
    app.useGlobalFilters(new AllExceptionsFilter());
  }
  logger.log('Global exception filter enabled');

  // Global CSP for the API surface: scriptSrc is locked to 'self' (no 'unsafe-inline') so CSP
  // retains its defence-in-depth value against XSS for any HTML responses. Swagger UI, which
  // requires inline scripts, is served under a dedicated relaxed CSP scoped to /api/docs below
  // rather than weakening the global policy.
  const apiContentSecurityPolicy = {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      formAction: ["'self'"],
    },
  } as const;

  // Swagger UI bootstraps via inline scripts, so it needs a relaxed scriptSrc. Scope that
  // relaxation to the docs route only (registered AFTER the global helmet below so its CSP header
  // wins for /api/docs) instead of relaxing the global API policy.
  const swaggerContentSecurityPolicy = {
    useDefaults: true,
    directives: {
      ...apiContentSecurityPolicy.directives,
      scriptSrc: ["'self'", "'unsafe-inline'"],
    },
  } as const;

  app.use(
    helmet({
      contentSecurityPolicy: apiContentSecurityPolicy,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      dnsPrefetchControl: { allow: false },
      frameguard: { action: 'deny' },
      hidePoweredBy: true,
      hsts: isProduction
        ? {
            maxAge: 15552000,
            includeSubDomains: true,
          }
        : false,
      ieNoOpen: true,
      noSniff: true,
      originAgentCluster: true,
      permittedCrossDomainPolicies: { permittedPolicies: 'none' },
      referrerPolicy: { policy: 'no-referrer' },
      xssFilter: false,
    })
  );
  // Re-apply a Swagger-specific CSP for the docs route AFTER the global helmet so it overrides
  // the locked-down global scriptSrc only for /api/docs (where Swagger UI needs inline scripts).
  app.use(
    '/api/docs',
    helmet({
      contentSecurityPolicy: swaggerContentSecurityPolicy,
    })
  );
  app.use(requestIdMiddleware);
  app.use(createRequestTimeoutMiddleware(requestTimeoutMs));
  app.use(queryBoundsMiddleware);
  app.use(createHttpMetricsMiddleware());
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(), geolocation=(), microphone=(), payment=(), usb=()'
    );
    next();
  });

  // Cookie parser middleware (required for CSRF)
  app.use(cookieParser(cookieSecret));

  // Always issue the CSRF cookie and token. Outside development, a missing or
  // wrong x-csrf-token on a state-changing request is still rejected.
  app.use(
    createCsrfProtectionMiddleware({
      cookieSecret,
      enforce: !isDevelopment,
    })
  );
  logger.log(isDevelopment ? 'CSRF token issuance enabled' : 'CSRF protection enabled');

  // Global prefix
  const prefix = getRequiredEnv('API_PREFIX');
  app.setGlobalPrefix(prefix);

  // Backward-compatible URI version alias only when the configured prefix does not already
  // include a version segment. This avoids accidentally rewriting `/api/v1/*` to itself.
  const normalizedPrefix = prefix.startsWith('/') ? prefix : `/${prefix}`;
  if (!/\/v\d+$/i.test(normalizedPrefix)) {
    const versionedPrefix = `${normalizedPrefix}/v1`;
    app.use((req: Request, _res: Response, next: NextFunction) => {
      if (req.url === versionedPrefix) {
        req.url = normalizedPrefix;
      } else if (req.url.startsWith(`${versionedPrefix}/`)) {
        req.url = `${normalizedPrefix}${req.url.slice(versionedPrefix.length)}`;
      }
      next();
    });
  }

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        // Implicit conversion silently coerces request values based on each field's TS
        // design type, which is non-deterministic and unsafe (CWE-1287). Coercion is made
        // explicit per-field via @Type/@Transform on the DTOs instead.
        enableImplicitConversion: false,
      },
    })
  );

  // Global tenant context interceptor (Row-Level Security)
  const tenantMiddleware = app.get(TenantIsolationMiddleware);
  const auditLogsService = app.get(AuditLogsService);
  const apiPlatformService = app.get(ApiPlatformService);
  const prismaService = app.get(PrismaService);
  const companyHierarchyCache = app.get(CompanyHierarchyCacheService);
  const idempotencyService = app.get(IdempotencyService);
  const reflector = app.get(Reflector);
  app.useGlobalInterceptors(
    new TenantContextInterceptor(tenantMiddleware, reflector, prismaService, companyHierarchyCache),
    new AuditTrailInterceptor(auditLogsService),
    new IdempotencyInterceptor(idempotencyService),
    new ApiPlatformUsageInterceptor(apiPlatformService)
  );
  logger.log('🔒 Row-Level Security (RLS) tenant isolation enabled');

  // Swagger documentation
  const swaggerEnabled = getRequiredBooleanEnv('SWAGGER_ENABLED');

  if (swaggerEnabled) {
    // Protect Swagger documentation with basic auth in production
    if (isProduction) {
      if (!process.env.SWAGGER_USER || !process.env.SWAGGER_PASSWORD) {
        throw new Error(
          'SWAGGER_ENABLED=true in production requires SWAGGER_USER and SWAGGER_PASSWORD to be set'
        );
      }

      app.use(
        '/api/docs',
        basicAuth({
          challenge: true,
          users: {
            [process.env.SWAGGER_USER]: process.env.SWAGGER_PASSWORD,
          },
          unauthorizedResponse: () => ({
            statusCode: 401,
            error: 'Unauthorized',
            message: 'Swagger documentation requires authentication in production',
          }),
        })
      );
    }

    const document = SwaggerModule.createDocument(app, createSwaggerConfig());

    SwaggerModule.setup('api/docs', app, document, swaggerSetupOptions);
  }

  const port = getRequiredIntegerEnv('API_PORT');
  const appBaseUrl = getRequiredEnv('APP_BASE_URL');
  await app.listen(port);

  logger.log(`🚀 HRMS API is running on: ${appBaseUrl}/${prefix}`);
  if (swaggerEnabled) {
    logger.log(`📚 Swagger docs: ${appBaseUrl}/api/docs`);
    if (isProduction) {
      logger.warn('🔒 Swagger authentication enabled for production access.');
    }
  } else {
    logger.log('📚 Swagger docs disabled');
  }
}

if (require.main === module) {
  void bootstrap();
}
