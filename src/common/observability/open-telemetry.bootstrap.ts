import { initializeOpenTelemetry } from './open-telemetry';

void initializeOpenTelemetry().catch(error => {
  setImmediate(() => {
    throw error;
  });
});
