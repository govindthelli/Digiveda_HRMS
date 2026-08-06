import { PrismaInstrumentation } from '@prisma/instrumentation';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ParentBasedSampler, TraceIdRatioBasedSampler } from '@opentelemetry/sdk-trace-base';
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
  SEMRESATTRS_DEPLOYMENT_ENVIRONMENT,
} from '@opentelemetry/semantic-conventions';
import { getOptionalEnv, getRequiredEnv, getRequiredNumberEnv } from '../../config/env.util';

type TelemetryHandle = {
  enabled: boolean;
  shutdown: () => Promise<void>;
};

const TELEMETRY_STATE_KEY = Symbol.for('hrms.api.observability.openTelemetry');

const globalTelemetryState = globalThis as typeof globalThis & {
  [TELEMETRY_STATE_KEY]?: Promise<TelemetryHandle>;
};

const parseBooleanFlag = (value: string | undefined) =>
  String(value || 'false').toLowerCase() === 'true';

const parseOtelHeaders = (rawHeaders: string | undefined) => {
  if (!rawHeaders) {
    return undefined;
  }

  const parsed = Object.fromEntries(
    rawHeaders
      .split(',')
      .map(entry => entry.trim())
      .filter(Boolean)
      .map(entry => {
        const separatorIndex = entry.indexOf('=');
        if (separatorIndex <= 0 || separatorIndex === entry.length - 1) {
          throw new Error(
            'FATAL: OTEL_EXPORTER_OTLP_HEADERS must use comma-separated key=value pairs'
          );
        }

        return [entry.slice(0, separatorIndex).trim(), entry.slice(separatorIndex + 1).trim()];
      })
  );

  return Object.keys(parsed).length > 0 ? parsed : undefined;
};

const initializeOpenTelemetryInternal = async (): Promise<TelemetryHandle> => {
  if (!parseBooleanFlag(process.env.OTEL_ENABLED)) {
    return {
      enabled: false,
      shutdown: async () => undefined,
    };
  }

  const serviceName = getRequiredEnv('OTEL_SERVICE_NAME');
  const environment = getRequiredEnv('NODE_ENV');
  const exporterEndpoint = getRequiredEnv('OTEL_EXPORTER_OTLP_ENDPOINT');
  const traceSampleRatio = getRequiredNumberEnv('OTEL_TRACE_SAMPLE_RATIO');

  if (traceSampleRatio < 0 || traceSampleRatio > 1) {
    throw new Error('FATAL: OTEL_TRACE_SAMPLE_RATIO must be between 0 and 1');
  }

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: serviceName,
      [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: environment,
      [ATTR_SERVICE_VERSION]: process.env.npm_package_version || '1.0.0',
    }),
    sampler: new ParentBasedSampler({
      root: new TraceIdRatioBasedSampler(traceSampleRatio),
    }),
    traceExporter: new OTLPTraceExporter({
      url: exporterEndpoint,
      headers: parseOtelHeaders(getOptionalEnv('OTEL_EXPORTER_OTLP_HEADERS')),
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': {
          enabled: false,
        },
      }),
      new PrismaInstrumentation(),
    ],
  });

  await Promise.resolve(sdk.start());

  const shutdown = async () => {
    await sdk.shutdown().catch(() => undefined);
  };

  process.once('SIGTERM', () => {
    void shutdown();
  });
  process.once('SIGINT', () => {
    void shutdown();
  });

  return {
    enabled: true,
    shutdown,
  };
};

export const initializeOpenTelemetry = () => {
  const existingHandle = globalTelemetryState[TELEMETRY_STATE_KEY];
  if (existingHandle) {
    return existingHandle;
  }

  const handlePromise = initializeOpenTelemetryInternal();
  globalTelemetryState[TELEMETRY_STATE_KEY] = handlePromise;
  return handlePromise;
};

export const resetOpenTelemetryForTests = () => {
  delete globalTelemetryState[TELEMETRY_STATE_KEY];
};
