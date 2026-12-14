import type { Request, Response } from 'express';
import { createCsrfProtectionMiddleware, shouldBypassCsrf } from './csrf-protection';

describe('csrf-protection', () => {
  const cookieSecret = 'c'.repeat(40);

  function createResponse() {
    return {
      cookie: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response & {
      cookie: jest.Mock;
      status: jest.Mock;
      json: jest.Mock;
    };
  }

  function createRequest(partial: Partial<Request> = {}) {
    return {
      method: 'GET',
      path: '/api/v1/auth/csrf-token',
      originalUrl: '/api/v1/auth/csrf-token',
      url: '/api/v1/auth/csrf-token',
      headers: {},
      cookies: {},
      signedCookies: {},
      ...partial,
    } as Request & {
      csrfToken?: () => string;
    };
  }

  it('bypasses csrf for non-cookie bearer and device-auth requests', () => {
    expect(
      shouldBypassCsrf(
        createRequest({
          headers: { authorization: 'Bearer token-value' },
        })
      )
    ).toBe(true);

    expect(
      shouldBypassCsrf(
        createRequest({
          headers: { 'x-device-installation-id': 'install-1' },
        })
      )
    ).toBe(true);

    expect(
      shouldBypassCsrf(
        createRequest({
          headers: { cookie: 'accessToken=abc', authorization: 'Bearer token-value' },
        })
      )
    ).toBe(false);
  });

  it('does NOT bypass csrf when a cookie-authenticated request also carries native-device headers', () => {
    // A cookie-authenticated client cannot opt out of CSRF validation merely by adding a
    // native-device header (x-device-*): the presence of the Cookie header must win.
    expect(
      shouldBypassCsrf(
        createRequest({
          headers: { cookie: 'accessToken=abc', 'x-device-platform': 'ios' },
        })
      )
    ).toBe(false);

    expect(
      shouldBypassCsrf(
        createRequest({
          headers: {
            cookie: 'refreshToken=xyz',
            'x-device-installation-id': 'install-1',
            'x-mobile-session-id': 'session-1',
          },
        })
      )
    ).toBe(false);
  });

  it('issues a signed csrf secret cookie and exposes a token on the csrf endpoint', () => {
    const middleware = createCsrfProtectionMiddleware({ cookieSecret, isProduction: false });
    const request = createRequest();
    const response = createResponse();
    const next = jest.fn();

    middleware(request, response, next);

    expect(response.cookie).toHaveBeenCalledWith(
      'csrfSecret',
      expect.any(String),
      expect.objectContaining({
        httpOnly: true,
        sameSite: 'strict',
        signed: true,
      })
    );
    expect(typeof request.csrfToken).toBe('function');
    expect(request.csrfToken?.()).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('reuses the signed csrf secret and validates a matching token for state-changing requests', () => {
    const middleware = createCsrfProtectionMiddleware({ cookieSecret, isProduction: true });
    const tokenRequest = createRequest({
      cookies: { refreshToken: 'refresh-session-token' },
      signedCookies: { csrfSecret: 'signed-secret' },
      headers: {
        cookie: 'csrfSecret=signed-secret; refreshToken=refresh-session-token',
      },
    });
    const tokenResponse = createResponse();
    const firstNext = jest.fn();

    middleware(tokenRequest, tokenResponse, firstNext);

    const token = tokenRequest.csrfToken?.();
    const mutationRequest = createRequest({
      method: 'POST',
      path: '/api/v1/employees',
      originalUrl: '/api/v1/employees',
      url: '/api/v1/employees',
      signedCookies: { csrfSecret: 'signed-secret' },
      cookies: { refreshToken: 'refresh-session-token' },
      headers: {
        cookie: 'csrfSecret=signed-secret; refreshToken=refresh-session-token',
        'x-csrf-token': token,
      },
    });
    const mutationResponse = createResponse();
    const secondNext = jest.fn();

    middleware(mutationRequest, mutationResponse, secondNext);

    expect(mutationResponse.status).not.toHaveBeenCalled();
    expect(secondNext).toHaveBeenCalledTimes(1);
  });

  it('sets a Secure CSRF cookie only when the request is HTTPS and no override is passed', () => {
    const middleware = createCsrfProtectionMiddleware({ cookieSecret });
    const httpResponse = createResponse();
    middleware(createRequest(), httpResponse, jest.fn());
    expect(httpResponse.cookie).toHaveBeenCalledWith(
      'csrfSecret',
      expect.any(String),
      expect.objectContaining({ secure: false })
    );

    const httpsResponse = createResponse();
    middleware(createRequest({ secure: true } as Partial<Request>), httpsResponse, jest.fn());
    expect(httpsResponse.cookie).toHaveBeenCalledWith(
      'csrfSecret',
      expect.any(String),
      expect.objectContaining({ secure: true })
    );
  });

  it('rejects state-changing requests with invalid csrf tokens', () => {
    const middleware = createCsrfProtectionMiddleware({ cookieSecret, isProduction: true });
    const request = createRequest({
      method: 'PATCH',
      path: '/api/v1/employees/1',
      originalUrl: '/api/v1/employees/1',
      url: '/api/v1/employees/1',
      signedCookies: { csrfSecret: 'signed-secret' },
      cookies: { refreshToken: 'refresh-session-token' },
      headers: {
        cookie: 'csrfSecret=signed-secret; refreshToken=refresh-session-token',
        'x-csrf-token': 'invalid-token',
      },
    });
    const response = createResponse();
    const next = jest.fn();

    middleware(request, response, next);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Invalid or missing CSRF token',
    });
    expect(next).not.toHaveBeenCalled();
  });
});
