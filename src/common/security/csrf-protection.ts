import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { cookieSecure } from '../../config/env.util';

export type CsrfAwareRequest = Request & {
  csrfToken?: () => string;
};

const CSRF_SECRET_COOKIE = 'csrfSecret';
const CSRF_TOKEN_ROUTE_SUFFIX = '/auth/csrf-token';
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const readHeader = (request: Request, headerName: string) => {
  const raw = request.headers?.[headerName];
  if (Array.isArray(raw)) {
    return raw[0]?.trim() || '';
  }
  return typeof raw === 'string' ? raw.trim() : '';
};

const readCookie = (request: Request, name: string) => {
  const rawCookie = request.cookies?.[name];
  return typeof rawCookie === 'string' ? rawCookie.trim() : '';
};

const isStateChangingMethod = (method?: string) =>
  STATE_CHANGING_METHODS.has((method || '').toUpperCase());

const getRequestPath = (request: Request) =>
  (request.path || request.originalUrl || request.url || '').split('?')[0];

const isCsrfTokenRequest = (request: Request) =>
  getRequestPath(request).endsWith(CSRF_TOKEN_ROUTE_SUFFIX);

/**
 * Derive the value the CSRF token is bound to. NOTE (intentional client contract): the refresh
 * token (and access token) ROTATE on every successful /auth/refresh, so the session binding —
 * and therefore the expected CSRF token — changes after a refresh. SPA clients MUST re-fetch
 * /auth/csrf-token after a token refresh, otherwise the next state-changing request fails with a
 * 403 until the token is re-fetched. A fully stable binding would require a session id that
 * survives refresh-token rotation (an auth-module/cookie change, out of scope for this util);
 * until then this coupling is documented here so refresh flows are known to require a CSRF re-fetch.
 */
const getSessionBinding = (request: Request) => {
  const refreshToken = readCookie(request, 'refreshToken');
  if (refreshToken) {
    return `refresh:${refreshToken}`;
  }

  const accessToken = readCookie(request, 'accessToken');
  if (accessToken) {
    return `access:${accessToken}`;
  }

  const authorizationHeader = readHeader(request, 'authorization');
  if (authorizationHeader.toLowerCase().startsWith('bearer ')) {
    return `bearer:${authorizationHeader.slice(7).trim()}`;
  }

  return 'anonymous';
};

const buildCsrfToken = (secret: string, sessionBinding: string, cookieSecret: string) =>
  createHmac('sha256', cookieSecret)
    .update(`${secret.length}:${secret}|${sessionBinding.length}:${sessionBinding}`)
    .digest('base64url');

const hasValidToken = (providedToken: string, expectedToken: string) => {
  const provided = Buffer.from(providedToken);
  const expected = Buffer.from(expectedToken);

  if (provided.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(provided, expected);
};

const issueCsrfSecretCookie = (response: Response, isProduction: boolean) => {
  const secret = randomBytes(32).toString('base64url');
  response.cookie(CSRF_SECRET_COOKIE, secret, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    path: '/',
    signed: true,
  });
  return secret;
};

const getOrIssueCsrfSecret = (request: Request, response: Response, isProduction: boolean) => {
  const signedSecret = request.signedCookies?.[CSRF_SECRET_COOKIE];
  if (typeof signedSecret === 'string' && signedSecret.trim().length > 0) {
    return signedSecret.trim();
  }

  return issueCsrfSecretCookie(response, isProduction);
};

export function shouldBypassCsrf(request: Request) {
  const hasCookieHeader = readHeader(request, 'cookie').length > 0;
  if (hasCookieHeader) {
    return false;
  }

  const authorizationHeader = readHeader(request, 'authorization');
  const hasBearerAuthorization = authorizationHeader.toLowerCase().startsWith('bearer ');
  const hasApiKey = readHeader(request, 'x-api-key').length > 0;
  const hasNativeDeviceHeaders = [
    'x-device-installation-id',
    'x-device-binding-id',
    'x-mobile-session-id',
    'x-device-platform',
  ].some(headerName => readHeader(request, headerName).length > 0);

  return hasBearerAuthorization || hasApiKey || hasNativeDeviceHeaders;
}

export function createCsrfProtectionMiddleware(options: {
  cookieSecret: string;
  /** Forces the cookie Secure flag. When omitted, Secure follows the request protocol. */
  isProduction?: boolean;
  /** When false, the secret and token are still issued, but mismatched requests are not rejected. */
  enforce?: boolean;
}) {
  const { cookieSecret } = options;
  const enforce = options.enforce !== false;

  return (request: Request, response: Response, next: NextFunction) => {
    const shouldProtectRequest =
      isCsrfTokenRequest(request) || isStateChangingMethod(request.method);
    if (!shouldProtectRequest || shouldBypassCsrf(request)) {
      return next();
    }

    const csrfSecret = getOrIssueCsrfSecret(
      request,
      response,
      options.isProduction ?? cookieSecure(request)
    );
    const csrfAwareRequest = request as CsrfAwareRequest;
    csrfAwareRequest.csrfToken = () =>
      buildCsrfToken(csrfSecret, getSessionBinding(request), cookieSecret);

    if (!enforce || !isStateChangingMethod(request.method)) {
      return next();
    }

    const providedToken = readHeader(request, 'x-csrf-token');
    const expectedToken = csrfAwareRequest.csrfToken();
    if (!providedToken || !hasValidToken(providedToken, expectedToken)) {
      return response.status(403).json({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Invalid or missing CSRF token',
      });
    }

    return next();
  };
}
