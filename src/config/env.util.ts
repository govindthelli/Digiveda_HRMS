const getRawEnv = (name: string): string | undefined => {
  return process.env[name];
};

export const getDefinedEnv = (name: string): string => {
  const value = getRawEnv(name);
  if (value === undefined) {
    throw new Error(`FATAL: Missing required environment variable "${name}"`);
  }
  return value;
};

export const getRequiredEnv = (name: string): string => {
  const value = getDefinedEnv(name).trim();
  if (value.length === 0) {
    throw new Error(`FATAL: Environment variable "${name}" cannot be empty`);
  }
  if (value.toUpperCase().includes('CHANGE_ME')) {
    throw new Error(
      `FATAL: Environment variable "${name}" still contains a placeholder value. Replace all CHANGE_ME markers before startup.`
    );
  }
  return value;
};

/**
 * Markers that indicate an unreplaced placeholder / example secret. These are
 * always rejected for secret material regardless of environment.
 */
const PLACEHOLDER_MARKERS = [
  'CHANGE_ME',
  'CHANGEME',
  'REPLACE_ME',
  'REPLACE-ME',
  'REPLACE-THIS',
  'PLACEHOLDER',
  'YOUR_SECRET',
  'YOUR-SECRET',
  'INSECURE',
];

/** Additional markers that must never appear in PRODUCTION secret material. */
const PRODUCTION_FORBIDDEN_MARKERS = ['LOCALDEV', 'EXAMPLE', 'SAMPLE', 'DUMMY', 'TEST_ONLY'];

export const containsPlaceholderMarker = (value: string): boolean => {
  const upper = value.toUpperCase();
  return PLACEHOLDER_MARKERS.some(marker => upper.includes(marker));
};

/**
 * Hard guard for secret material (encryption keys, JWT secrets, salts). Rejects
 * unreplaced placeholders in every environment, and additionally rejects obvious
 * dev/example values and trivially low-entropy strings in production. This closes
 * the gap where secrets read via ConfigService bypassed getRequiredEnv's CHANGE_ME
 * check and let a placeholder key boot in production (CWE-798 / CWE-321).
 */
export const assertStrongSecret = (value: string, name: string): void => {
  if (containsPlaceholderMarker(value)) {
    throw new Error(
      `FATAL: Secret "${name}" still contains a placeholder value. Set a strong unique secret before startup.`
    );
  }
  if (process.env.NODE_ENV === 'production') {
    const upper = value.toUpperCase();
    if (PRODUCTION_FORBIDDEN_MARKERS.some(marker => upper.includes(marker))) {
      throw new Error(
        `FATAL: Secret "${name}" looks like a development/example value and must not be used in production.`
      );
    }
    const uniqueChars = new Set(value).size;
    if (uniqueChars < 8) {
      throw new Error(
        `FATAL: Secret "${name}" has insufficient entropy (only ${uniqueChars} unique characters) for production use.`
      );
    }
  }
};

/**
 * Secure flag for auth and CSRF cookies. Unset follows NODE_ENV: true in
 * production, false otherwise. COOKIE_SECURE=false is only for a temporary
 * plain-HTTP test and must be removed once HTTPS is ready.
 */
export const cookieSecure = (): boolean => {
  const raw = getOptionalEnv('COOKIE_SECURE');
  if (raw === undefined) {
    return process.env.NODE_ENV === 'production';
  }
  const normalized = raw.toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new Error('FATAL: Environment variable "COOKIE_SECURE" must be either "true" or "false"');
};

export const getOptionalEnv = (name: string): string | undefined => {
  const value = getRawEnv(name);
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

export const getRequiredNumberEnv = (name: string): number => {
  const raw = getRequiredEnv(name);
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`FATAL: Environment variable "${name}" must be a valid number`);
  }
  return parsed;
};

export const getRequiredIntegerEnv = (name: string): number => {
  const parsed = getRequiredNumberEnv(name);
  if (!Number.isInteger(parsed)) {
    throw new Error(`FATAL: Environment variable "${name}" must be an integer`);
  }
  return parsed;
};

export const getRequiredBooleanEnv = (name: string): boolean => {
  const raw = getRequiredEnv(name).toLowerCase();
  if (raw === 'true') {
    return true;
  }
  if (raw === 'false') {
    return false;
  }
  throw new Error(`FATAL: Environment variable "${name}" must be either "true" or "false"`);
};
