import { Logger } from '@nestjs/common';

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);

const readBool = (value: string | undefined, fallback = false) => {
  if (typeof value !== 'string') {
    return fallback;
  }

  return TRUE_VALUES.has(value.trim().toLowerCase());
};

export const isBackgroundJobsEnabled = () => readBool(process.env.BACKGROUND_JOBS_ENABLED, false);

export const shouldRunBackgroundJob = (logger: Logger, jobName: string) => {
  const enabled = isBackgroundJobsEnabled();
  if (!enabled && process.env.NODE_ENV === 'development') {
    logger.debug(`Skipping background job ${jobName} because BACKGROUND_JOBS_ENABLED is disabled`);
  }
  return enabled;
};

export const isWebhookDispatchEnabled = () =>
  isBackgroundJobsEnabled() && readBool(process.env.WEBHOOK_DISPATCH_ENABLED, false);
