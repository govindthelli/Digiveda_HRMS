import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ScimAuthGuard } from './scim-auth.guard';

describe('ScimAuthGuard', () => {
  const apiPlatformService = {
    authenticateApiKey: jest.fn(),
    authenticateOauthAccessToken: jest.fn(),
  };

  let guard: ScimAuthGuard;

  beforeEach(() => {
    jest.clearAllMocks();
    guard = new ScimAuthGuard(apiPlatformService as any);
  });

  const createContext = (request: any): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    }) as ExecutionContext;

  it('authenticates API keys and stores company-scoped identity', async () => {
    const request = {
      headers: { 'x-api-key': 'hrms_key_123' },
      method: 'GET',
      ip: '127.0.0.1',
      get: jest.fn().mockReturnValue('jest'),
    };
    apiPlatformService.authenticateApiKey.mockResolvedValue({
      companyId: 'company-1',
      scopes: ['employees:read'],
    });

    const result = await guard.canActivate(createContext(request));

    expect(result).toBe(true);
    expect(apiPlatformService.authenticateApiKey).toHaveBeenCalledWith('hrms_key_123', {
      ipAddress: '127.0.0.1',
    });
    expect(request.scimAuth).toEqual({
      companyId: 'company-1',
      scopes: ['employees:read'],
    });
  });

  it('authenticates OAuth bearer tokens for mutating SCIM calls', async () => {
    const request = {
      headers: { authorization: 'Bearer hrms_oauth_token_123' },
      method: 'PATCH',
      ip: '127.0.0.1',
      get: jest.fn().mockReturnValue('jest'),
    };
    apiPlatformService.authenticateOauthAccessToken.mockResolvedValue({
      companyId: 'company-1',
      scopes: ['employees:write'],
    });

    const result = await guard.canActivate(createContext(request));

    expect(result).toBe(true);
    expect(apiPlatformService.authenticateOauthAccessToken).toHaveBeenCalledWith(
      'hrms_oauth_token_123',
      {
        ipAddress: '127.0.0.1',
      }
    );
  });

  it('rejects requests without API client authentication', async () => {
    await expect(
      guard.canActivate(
        createContext({
          headers: {},
          method: 'GET',
        })
      )
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects requests missing the required SCIM scope', async () => {
    apiPlatformService.authenticateApiKey.mockResolvedValue({
      companyId: 'company-1',
      scopes: ['employees:read'],
    });

    await expect(
      guard.canActivate(
        createContext({
          headers: { 'x-api-key': 'hrms_key_123' },
          method: 'PATCH',
          ip: '127.0.0.1',
          get: jest.fn().mockReturnValue('jest'),
        })
      )
    ).rejects.toThrow(ForbiddenException);
  });
});
