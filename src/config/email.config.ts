import { registerAs } from '@nestjs/config';
import {
  getDefinedEnv,
  getOptionalEnv,
  getRequiredBooleanEnv,
  getRequiredEnv,
  getRequiredIntegerEnv,
} from './env.util';

export default registerAs('email', () => ({
  provider: (getOptionalEnv('EMAIL_PROVIDER') || 'SMTP').toUpperCase(),
  smtp: {
    host: getRequiredEnv('SMTP_HOST'),
    port: getRequiredIntegerEnv('SMTP_PORT'),
    secure: getRequiredBooleanEnv('SMTP_SECURE'),
    user: getDefinedEnv('SMTP_USER'),
    pass: getDefinedEnv('SMTP_PASS'),
  },
  gmail: {
    user: getOptionalEnv('GMAIL_USER'),
    appPassword: getOptionalEnv('GMAIL_APP_PASSWORD'),
  },
  sendgrid: {
    apiKey: getOptionalEnv('SENDGRID_API_KEY'),
  },
  ses: {
    region: getOptionalEnv('AWS_SES_REGION'),
    // SES exposes an SMTP interface; default host is derived from the region when not set.
    host: getOptionalEnv('AWS_SES_SMTP_HOST'),
    user: getOptionalEnv('AWS_SES_SMTP_USER'),
    pass: getOptionalEnv('AWS_SES_SMTP_PASS'),
  },
  from: {
    name: getRequiredEnv('EMAIL_FROM_NAME'),
    email: getRequiredEnv('EMAIL_FROM_ADDRESS'),
  },
  templatesPath: getRequiredEnv('EMAIL_TEMPLATES_PATH'),
  enableQueue: getRequiredBooleanEnv('EMAIL_ENABLE_QUEUE'),
  maxRetryAttempts: getRequiredIntegerEnv('EMAIL_MAX_RETRY_ATTEMPTS'),
}));
