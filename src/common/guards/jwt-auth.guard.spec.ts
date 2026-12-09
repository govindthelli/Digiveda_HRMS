import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from './jwt-auth.guard';

jest.mock('@nestjs/passport', () => ({
  AuthGuard: jest.fn().mockImplementation(() => {
    return class {
      canActivate(_context: ExecutionContext) {
        return true;
      }
    };
  }),
}));

describe('JwtAuthGuard', () => {
  let reflector: Reflector;
  let guard: JwtAuthGuard;
  const apiPlatformService = {
    authenticateApiKey: jest.fn(),
    authenticateOauthAccessToken: jest.fn(),
  };

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    } as unknown as Reflector;
    apiPlatformService.authenticateApiKey.mockReset();
    apiPlatformService.authenticateOauthAccessToken.mockReset();
    guard = new JwtAuthGuard(reflector, apiPlatformService as any);
  });

  function createContext(
    headers?: Record<string, string>,
    requestOverrides?: {
      method?: string;
      originalUrl?: string;
      url?: string;
      ip?: string;
      socketRemoteAddress?: string;
    }
  ) {
    const request: Record<string, unknown> = {
      headers: headers || {},
      ip: requestOverrides?.ip || '127.0.0.1',
      socket: {
        remoteAddress: requestOverrides?.socketRemoteAddress,
      },
      method: requestOverrides?.method || 'GET',
      originalUrl: requestOverrides?.originalUrl || '/employees',
      url: requestOverrides?.url || '/employees',
    };

    const context = {
      getHandler: () => 'handler',
      getClass: () => class TestController {},
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;

    return { context, request };
  }

  it('keeps a public route open when the bearer token is invalid', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);
    const parent = Object.getPrototypeOf(JwtAuthGuard.prototype);
    const spy = jest.spyOn(parent, 'canActivate').mockImplementation(() => {
      throw new UnauthorizedException();
    });
    const { context, request } = createContext({ authorization: 'Bearer not-a-jwt' });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toBeUndefined();
    spy.mockRestore();
  });

  it('returns 401 for a protected route when the bearer token is invalid', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    const parent = Object.getPrototypeOf(JwtAuthGuard.prototype);
    const spy = jest.spyOn(parent, 'canActivate').mockImplementation(() => {
      throw new UnauthorizedException();
    });
    const { context } = createContext({ authorization: 'Bearer not-a-jwt' });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    spy.mockRestore();
  });

  it('allows public routes without calling parent auth guard', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);
    const { context } = createContext();
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('delegates to parent auth guard for protected routes', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    const { context } = createContext();
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('authenticates with x-api-key when provided', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    apiPlatformService.authenticateApiKey.mockResolvedValue({
      authType: 'api_key',
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
    });

    const { context, request } = createContext({
      'x-api-key': 'hrms_k8x_test',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(apiPlatformService.authenticateApiKey).toHaveBeenCalledWith(
      'hrms_k8x_test',
      expect.objectContaining({ ipAddress: '127.0.0.1' })
    );
    expect(request.user).toEqual(
      expect.objectContaining({
        companyId: 'company-1',
        employee: { companyId: 'company-1' },
      })
    );
  });

  it('normalizes proxy-aware request IP addresses for API client authentication', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    apiPlatformService.authenticateApiKey.mockResolvedValue({
      authType: 'api_key',
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
    });

    const { context } = createContext(
      {
        'x-api-key': 'hrms_k8x_test',
      },
      {
        ip: '::ffff:203.0.113.7',
      }
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(apiPlatformService.authenticateApiKey).toHaveBeenCalledWith(
      'hrms_k8x_test',
      expect.objectContaining({ ipAddress: '203.0.113.7' })
    );
  });

  it('authenticates with OAuth bearer token when provided', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    apiPlatformService.authenticateOauthAccessToken.mockResolvedValue({
      authType: 'oauth',
      apiKeyId: 'key-2',
      companyId: 'company-1',
      environment: 'SANDBOX',
      scopes: ['employees:read'],
    });

    const { context, request } = createContext({
      authorization: 'Bearer hrms_oauth_test',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(apiPlatformService.authenticateOauthAccessToken).toHaveBeenCalledWith(
      'hrms_oauth_test',
      expect.objectContaining({ ipAddress: '127.0.0.1' })
    );
    expect(request.user).toEqual(
      expect.objectContaining({
        companyId: 'company-1',
        employee: { companyId: 'company-1' },
      })
    );
  });

  it('denies API client access when required scope is missing', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    apiPlatformService.authenticateApiKey.mockResolvedValue({
      authType: 'api_key',
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
    });

    const { context } = createContext(
      { 'x-api-key': 'hrms_k8x_test' },
      { method: 'POST', originalUrl: '/employees', url: '/employees' }
    );

    await expect(guard.canActivate(context)).rejects.toThrow(
      'Missing required API scope: employees:write'
    );
  });

  it('allows API client when wildcard scope matches resource', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    apiPlatformService.authenticateApiKey.mockResolvedValue({
      authType: 'api_key',
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:*'],
    });

    const { context } = createContext(
      { 'x-api-key': 'hrms_k8x_test' },
      { method: 'DELETE', originalUrl: '/employees/abc', url: '/employees/abc' }
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('enforces company scopes for integration-hub routes', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    apiPlatformService.authenticateApiKey.mockResolvedValue({
      authType: 'api_key',
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
    });

    const { context } = createContext(
      { 'x-api-key': 'hrms_k8x_test' },
      { method: 'GET', originalUrl: '/integrations', url: '/integrations' }
    );

    await expect(guard.canActivate(context)).rejects.toThrow(
      'Missing required API scope: company:read'
    );
  });

  it('allows integration-hub route access with company scope', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    apiPlatformService.authenticateApiKey.mockResolvedValue({
      authType: 'api_key',
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['company:read'],
    });

    const { context } = createContext(
      { 'x-api-key': 'hrms_k8x_test' },
      { method: 'GET', originalUrl: '/api/v1/webhooks', url: '/api/v1/webhooks' }
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
