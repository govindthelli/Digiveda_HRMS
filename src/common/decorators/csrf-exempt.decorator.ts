import { SetMetadata } from '@nestjs/common';

/**
 * Marks a route as exempt from CSRF metadata bookkeeping.
 *
 * NOTE: Actual CSRF enforcement is performed by the Express middleware
 * (`createCsrfProtectionMiddleware` in `main.ts`, applied in all non-development environments),
 * whose own `shouldBypassCsrf` logic governs which requests are validated. There is no Nest-layer
 * CSRF guard — this decorator does not, by itself, bypass the middleware. It is retained only as a
 * documentation marker for routes (e.g. the GET `/auth/csrf-token` endpoint) that are inherently
 * outside the middleware's state-changing-method check.
 */
export const CSRF_EXEMPT_KEY = 'csrfExempt';
export const CsrfExempt = () => SetMetadata(CSRF_EXEMPT_KEY, true);
