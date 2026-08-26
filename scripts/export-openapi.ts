import 'reflect-metadata';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Test } from '@nestjs/testing';
import { SwaggerModule } from '@nestjs/swagger';
import { createSwaggerConfig } from '../src/config/swagger.config';

type EnvDefaults = Record<string, string>;

// apiRoot is the backend package dir (scripts/..). The contract is written INSIDE it:
// the OpenAPI document describes this service, only this repo's CI drift gate reads it,
// and the backend ships as its own repository — writing to the parent put a generated
// artifact outside the repo that produces it.
const apiRoot = path.resolve(__dirname, '..');
const outputPath = path.join(apiRoot, 'contracts', 'openapi.json');

const docsEnvDefaults: EnvDefaults = {
  NODE_ENV: 'development',
  API_PORT: '3000',
  API_PREFIX: 'api/v1',
  APP_BASE_URL: 'http://127.0.0.1:3000',
  CORS_ORIGINS: 'http://127.0.0.1:5173',
  UPLOAD_PATH: './uploads',
  MAX_FILE_SIZE: '10485760',
  DATABASE_URL: 'postgresql://docs:docs@127.0.0.1:5432/hrms_docs?schema=public',
  REDIS_HOST: '127.0.0.1',
  REDIS_PORT: '6379',
  JWT_SECRET: 'docs-export-jwt-secret-00000000000000000000000000000001',
  JWT_REFRESH_SECRET: 'docs-export-refresh-secret-0000000000000000000000000001',
  JWT_RESET_SECRET: 'docs-export-reset-secret-000000000000000000000000000001',
  JWT_EXPIRES_IN: '15m',
  JWT_REFRESH_EXPIRES_IN: '7d',
  JWT_RESET_EXPIRES_IN: '1h',
  COOKIE_SECRET: 'docs-export-cookie-secret-0000000000000000000000000001',
  CONTACT_SEARCH_KEY: 'docs-export-contact-search-key-000000000000000000000001',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_SECURE: 'false',
  SMTP_USER: 'docs-export',
  SMTP_PASS: 'docs-export-pass',
  EMAIL_FROM_NAME: 'HRMS Docs',
  EMAIL_FROM_ADDRESS: 'docs@example.com',
  EMAIL_TEMPLATES_PATH: './src/modules/email/templates',
  EMAIL_ENABLE_QUEUE: 'false',
  EMAIL_MAX_RETRY_ATTEMPTS: '3',
  FILE_UPLOAD_PROVIDER: 'local',
  FILE_UPLOAD_ENABLE_VIRUS_SCAN: 'false',
  FILE_UPLOAD_LOCAL_PUBLIC_PATH: '/uploads',
  FILE_UPLOAD_LOCAL_SIGNING_SECRET: 'docs-export-file-signing-secret-00000000000000000000000001',
  FILE_UPLOAD_S3_REGION: 'us-east-1',
  FILE_UPLOAD_S3_FORCE_PATH_STYLE: 'false',
  OTEL_SERVICE_NAME: 'hrms-api-docs',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
  OTEL_TRACE_SAMPLE_RATIO: '0',
  SWAGGER_ENABLED: 'true',
  BACKGROUND_JOBS_ENABLED: 'false',
  ATTENDANCE_GEO_TELEPORTATION_SPEED_THRESHOLD_KMH: '900',
  ATTENDANCE_MAX_ALLOWED_LOCATION_ACCURACY_METERS: '500',
  ATTENDANCE_MIN_LIVENESS_SCORE: '0.5',
  ATTENDANCE_RAPID_IP_CHANGE_WINDOW_MINUTES: '15',
  ATTENDANCE_REQUIRE_PRIVATE_IP: 'false',
  TIMESHEET_LOCK_AFTER_DAYS: '7',
  LEAVE_MIN_TEAM_AVAILABILITY_PERCENT: '50',
  LEAVE_MULTI_LEVEL_APPROVAL_THRESHOLD_DAYS: '5',
  LEAVE_BLOCK_HOLIDAY_ADJACENCY: 'false',
  LEAVE_SANDWICH_RULE_ENABLED: 'false',
  SSO_STATE_TTL_MS: '300000',
  INTEGRATION_PROBE_TIMEOUT_MS: '5000',
};

const setDocsExportEnvDefaults = () => {
  for (const [key, value] of Object.entries(docsEnvDefaults)) {
    const currentValue = process.env[key];
    if (!currentValue || currentValue.trim().length === 0 || currentValue.includes('CHANGE_ME')) {
      process.env[key] = value;
    }
  }
};

const createPrismaStub = () => ({
  $connect: async () => undefined,
  $disconnect: async () => undefined,
  $use: () => undefined,
});

async function exportOpenApiDocument() {
  setDocsExportEnvDefaults();

  const { AppModule } = require('../src/app.module');
  const { PrismaService } = require('../src/common/prisma/prisma.service');
  const { EmailService } = require('../src/modules/email/email.service');
  const { StatutoryRatesService } = require('../src/modules/payroll/statutory-rates.service');
  const {
    AccessControlBootstrapService,
  } = require('../src/modules/roles/access-control-bootstrap.service');

  const testingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(PrismaService)
    .useValue(createPrismaStub())
    .overrideProvider(EmailService)
    .useValue({
      onModuleInit: async () => undefined,
    })
    .overrideProvider(StatutoryRatesService)
    .useValue({
      onModuleInit: async () => undefined,
    })
    .overrideProvider(AccessControlBootstrapService)
    .useValue({
      onModuleInit: async () => undefined,
    })
    .compile();

  const app = testingModule.createNestApplication({ logger: false });
  app.setGlobalPrefix(process.env.API_PREFIX || 'api/v1');
  await app.init();

  const document = SwaggerModule.createDocument(app, createSwaggerConfig());
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

  await app.close();
  await testingModule.close();
}

void exportOpenApiDocument()
  .then(() => {
    process.exit(0);
  })
  .catch(error => {
    const message = error instanceof Error ? error.stack || error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  });
