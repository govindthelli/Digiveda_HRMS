import { registerAs } from '@nestjs/config';
import { getRequiredEnv } from './env.util';

const MIN_SECRET_LENGTH = 32;

/**
 * Centralized validation for application-wide security secrets that were previously checked only
 * later in `bootstrap()` (after AppModule and all providers had already been constructed and opened
 * DB/Redis connections). Loading this factory in `ConfigModule.forRoot` makes COOKIE_SECRET and
 * CONTACT_SEARCH_KEY fail-closed at module-init time, alongside the jwt/email/file-upload secrets,
 * so a misconfigured secret aborts startup before any provider connects (F053).
 */
export default registerAs('security', () => {
  const cookieSecret = getRequiredEnv('COOKIE_SECRET');
  if (cookieSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      'FATAL: COOKIE_SECRET must be set with minimum 32 characters. Generate a strong random secret before startup.'
    );
  }

  const contactSearchKey = getRequiredEnv('CONTACT_SEARCH_KEY');
  if (contactSearchKey.length < MIN_SECRET_LENGTH) {
    throw new Error(
      'FATAL: CONTACT_SEARCH_KEY must be set with minimum 32 characters. Generate a dedicated key for searchable employee contact indexing before startup.'
    );
  }

  return {
    cookieSecret,
    contactSearchKey,
  };
});
