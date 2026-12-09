import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { SentryFilter } from './sentry.filter';

jest.mock('@sentry/node', () => ({
  setContext: jest.fn(),
  setUser: jest.fn(),
  addBreadcrumb: jest.fn(),
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));

describe('SentryFilter', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: 'production' };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  let json: jest.Mock;
  let status: jest.Mock;

  function createHost(request: Record<string, any>): ArgumentsHost {
    json = jest.fn();
    status = jest.fn(() => ({ json }));
    return {
      switchToHttp: () => ({
        getRequest: () => request,
        // SentryFilter now formats the HTTP response by delegating to a composed
        // AllExceptionsFilter (instead of re-throwing), so the host must expose a response.
        getResponse: () => ({ status }),
      }),
    } as unknown as ArgumentsHost;
  }

  it('captures relevant 4xx HttpException with sanitized request context', () => {
    const filter = new SentryFilter();
    const request = {
      method: 'POST',
      url: '/api/v1/employees',
      query: { page: '1' },
      headers: {
        authorization: 'Bearer x',
        cookie: 'session=abc',
        'x-api-key': 'key',
        'x-csrf-token': 'csrf',
        'x-safe': 'ok',
      },
      user: {
        sub: 'user-1',
        email: 'user@example.com',
        username: 'u1',
        companyId: 'company-1',
      },
      body: {
        password: 'secret',
        profile: {
          token: 'token-value',
          city: 'Mumbai',
        },
      },
      get: jest.fn().mockReturnValue('agent'),
    };
    const host = createHost(request);
    const exception = new HttpException({ message: 'Validation failed' }, HttpStatus.BAD_REQUEST);

    filter.catch(exception, host);

    // The composed AllExceptionsFilter formats and sends the HTTP response.
    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(Sentry.setContext).toHaveBeenCalledWith('http', {
      method: 'POST',
      url: '/api/v1/employees',
      query: { page: '1' },
      headers: {
        authorization: '[REDACTED]',
        cookie: '[REDACTED]',
        'x-api-key': '[REDACTED]',
        'x-csrf-token': '[REDACTED]',
        'x-safe': 'ok',
      },
      statusCode: 400,
    });
    expect(Sentry.setUser).toHaveBeenCalledWith({
      id: 'user-1',
      email: 'user@example.com',
      username: 'u1',
      companyId: 'company-1',
    });
    expect(Sentry.setContext).toHaveBeenCalledWith('body', {
      password: '[REDACTED]',
      profile: {
        token: '[REDACTED]',
        city: 'Mumbai',
      },
    });
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: 'http',
      message: 'POST /api/v1/employees',
      level: 'warning',
      data: {
        statusCode: 400,
        userAgent: 'agent',
      },
    });
    expect(Sentry.captureException).toHaveBeenCalledWith(exception);
  });

  it('does not capture expected 404 errors', () => {
    const filter = new SentryFilter();
    const request = {
      method: 'GET',
      url: '/api/v1/unknown',
      query: {},
      headers: {},
      get: jest.fn().mockReturnValue('agent'),
    };
    const host = createHost(request);
    const exception = new HttpException('Not found', HttpStatus.NOT_FOUND);

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(Sentry.setContext).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('does not capture in development environment', () => {
    process.env = { ...originalEnv, NODE_ENV: 'development' };
    const filter = new SentryFilter();
    const request = {
      method: 'GET',
      url: '/api/v1/fail',
      query: {},
      headers: {},
      get: jest.fn().mockReturnValue('agent'),
    };
    const host = createHost(request);
    const exception = new Error('unexpected');

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('captures non-error thrown values as messages', () => {
    const filter = new SentryFilter();
    const request = {
      method: 'PUT',
      url: '/api/v1/items/1',
      query: {},
      headers: {},
      body: 'raw-body',
      get: jest.fn().mockReturnValue('agent'),
    };
    const host = createHost(request);
    const exception = 'boom';

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(Sentry.setContext).toHaveBeenCalledWith('body', {});
    expect(Sentry.captureMessage).toHaveBeenCalledWith('Internal server error', 'error');
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('redacts PII and auth material from query params and nested body fields', () => {
    const filter = new SentryFilter();
    const request = {
      method: 'GET',
      url: '/api/v1/employees',
      query: { search: 'Jane Doe', email: 'jane@acme.com', page: '2' },
      headers: {},
      body: {
        accountNumber: '1234567890',
        iban: 'DE89370400440532013000',
        pan: 'ABCDE1234F',
        aadhaar: '1234 5678 9012',
        mfaCode: '123456',
        salary: 5000000,
        dateOfBirth: '1990-01-01',
        mobile: '+919999999999',
        bank: {
          ifsc: 'HDFC0001234',
        },
        city: 'Mumbai',
      },
      get: jest.fn().mockReturnValue('agent'),
    };
    const host = createHost(request);
    const exception = new HttpException({ message: 'fail' }, HttpStatus.UNPROCESSABLE_ENTITY);

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(Sentry.setContext).toHaveBeenCalledWith(
      'http',
      expect.objectContaining({
        query: { search: '[REDACTED]', email: '[REDACTED]', page: '2' },
      })
    );
    expect(Sentry.setContext).toHaveBeenCalledWith('body', {
      accountNumber: '[REDACTED]',
      iban: '[REDACTED]',
      pan: '[REDACTED]',
      aadhaar: '[REDACTED]',
      mfaCode: '[REDACTED]',
      salary: '[REDACTED]',
      dateOfBirth: '[REDACTED]',
      mobile: '[REDACTED]',
      bank: {
        ifsc: '[REDACTED]',
      },
      city: 'Mumbai',
    });
  });

  it('redacts OAuth query values and nested mixed-case credentials', () => {
    const filter = new SentryFilter();
    const request = {
      method: 'GET',
      url: '/api/v1/calendar/connections/google/callback?code=abc&state=secret',
      query: { code: 'abc123', State: 'secret-state', page: '2' },
      headers: {},
      body: {
        oauth: {
          code_verifier: 'verifier-value',
          access_token: 'access-value',
          refresh_token: 'refresh-value',
          id_token: 'id-value',
          client_secret: 'secret-value',
        },
        note: 'calendar callback',
      },
      get: jest.fn().mockReturnValue('agent'),
    };
    filter.catch(new HttpException({ message: 'fail' }, HttpStatus.BAD_REQUEST), createHost(request));

    expect(Sentry.setContext).toHaveBeenCalledWith(
      'http',
      expect.objectContaining({
        query: { code: '[REDACTED]', State: '[REDACTED]', page: '2' },
      })
    );
    expect(Sentry.setContext).toHaveBeenCalledWith('body', {
      oauth: {
        code_verifier: '[REDACTED]',
        access_token: '[REDACTED]',
        refresh_token: '[REDACTED]',
        id_token: '[REDACTED]',
        client_secret: '[REDACTED]',
      },
      note: 'calendar callback',
    });
  });
});
