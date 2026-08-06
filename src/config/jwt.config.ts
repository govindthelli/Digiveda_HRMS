import { registerAs } from '@nestjs/config';
import { getRequiredEnv } from './env.util';

const MAX_ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
const MAX_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

function parseDurationToMilliseconds(variableName: string, value: string): number {
  const match = value.trim().match(/^(\d+)(ms|s|m|h|d)$/i);
  if (!match) {
    throw new Error(`FATAL: ${variableName} must use a duration like 15m, 30s, 1h, or 7d`);
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(`FATAL: ${variableName} must be a positive duration`);
  }

  if (unit === 'ms') return amount;
  if (unit === 's') return amount * 1000;
  if (unit === 'm') return amount * 60 * 1000;
  if (unit === 'h') return amount * 60 * 60 * 1000;
  return amount * 24 * 60 * 60 * 1000;
}

export default registerAs('jwt', () => {
  const secret = getRequiredEnv('JWT_SECRET');
  const refreshSecret = getRequiredEnv('JWT_REFRESH_SECRET');
  const resetSecret = getRequiredEnv('JWT_RESET_SECRET');
  const expiresIn = getRequiredEnv('JWT_EXPIRES_IN');
  const refreshExpiresIn = getRequiredEnv('JWT_REFRESH_EXPIRES_IN');
  const resetExpiresIn = getRequiredEnv('JWT_RESET_EXPIRES_IN');

  // Validate JWT secret
  if (!secret || secret.length < 32) {
    throw new Error(
      'FATAL: JWT_SECRET must be set with minimum 32 characters. ' +
        'Generate with: openssl rand -base64 32'
    );
  }

  // Validate refresh secret
  if (!refreshSecret || refreshSecret.length < 32) {
    throw new Error(
      'FATAL: JWT_REFRESH_SECRET must be set with minimum 32 characters. ' +
        'Generate with: openssl rand -base64 32'
    );
  }

  if (!resetSecret || resetSecret.length < 32) {
    throw new Error(
      'FATAL: JWT_RESET_SECRET must be set with minimum 32 characters. ' +
        'Generate with: openssl rand -base64 32'
    );
  }

  if (parseDurationToMilliseconds('JWT_EXPIRES_IN', expiresIn) > MAX_ACCESS_TOKEN_TTL_MS) {
    throw new Error('FATAL: JWT_EXPIRES_IN must not exceed 1 hour');
  }
  if (
    parseDurationToMilliseconds('JWT_REFRESH_EXPIRES_IN', refreshExpiresIn) >
    MAX_REFRESH_TOKEN_TTL_MS
  ) {
    throw new Error('FATAL: JWT_REFRESH_EXPIRES_IN must not exceed 30 days');
  }
  if (
    parseDurationToMilliseconds('JWT_RESET_EXPIRES_IN', resetExpiresIn) > MAX_RESET_TOKEN_TTL_MS
  ) {
    throw new Error('FATAL: JWT_RESET_EXPIRES_IN must not exceed 1 hour');
  }

  return {
    secret,
    refreshSecret,
    expiresIn,
    refreshExpiresIn,
    resetSecret,
    resetExpiresIn,
  };
});
