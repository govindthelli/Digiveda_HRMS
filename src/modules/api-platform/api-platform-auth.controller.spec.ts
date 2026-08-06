import { ApiPlatformAuthController } from './api-platform-auth.controller';

describe('ApiPlatformAuthController', () => {
  let controller: ApiPlatformAuthController;

  const service = {
    issueOauthToken: jest.fn(),
    introspectOauthToken: jest.fn(),
    revokeOauthToken: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new ApiPlatformAuthController(service as any);
  });

  it('issues token through service with request metadata', async () => {
    service.issueOauthToken.mockResolvedValue({ access_token: 'token-1' });

    const req = {
      ip: '10.0.0.1',
      headers: { 'user-agent': 'jest' },
    } as any;

    const result = await controller.issueToken(
      {
        grantType: 'client_credentials',
        apiKey: 'hrms_k8x_test_key_material',
      } as any,
      req
    );

    expect(service.issueOauthToken).toHaveBeenCalledWith(
      expect.objectContaining({ grantType: 'client_credentials' }),
      { ipAddress: '10.0.0.1', userAgent: 'jest' }
    );
    expect(result).toEqual({ access_token: 'token-1' });
  });

  it('delegates introspect and revoke actions with the resolved caller', async () => {
    service.introspectOauthToken.mockResolvedValue({ active: true });
    service.revokeOauthToken.mockResolvedValue({ revoked: true });

    const req = {
      apiAuth: { apiKeyId: 'key-1' },
      user: { isApiClient: true, apiKeyId: 'key-1' },
    } as any;

    const introspect = await controller.introspect({ token: 'token-1' } as any, req);
    const revoke = await controller.revoke({ token: 'token-1' } as any, req);

    expect(service.introspectOauthToken).toHaveBeenCalledWith('token-1', {
      apiKeyId: 'key-1',
      isSuperAdmin: false,
    });
    expect(service.revokeOauthToken).toHaveBeenCalledWith('token-1', {
      apiKeyId: 'key-1',
      isSuperAdmin: false,
    });
    expect(introspect).toEqual({ active: true });
    expect(revoke).toEqual({ revoked: true });
  });

  it('treats super-admin users as authorized callers', async () => {
    service.introspectOauthToken.mockResolvedValue({ active: true });

    const req = {
      user: { isSuperAdmin: true, role: { code: 'SUPER_ADMIN' } },
    } as any;

    await controller.introspect({ token: 'token-1' } as any, req);

    expect(service.introspectOauthToken).toHaveBeenCalledWith('token-1', {
      apiKeyId: null,
      isSuperAdmin: true,
    });
  });
});
