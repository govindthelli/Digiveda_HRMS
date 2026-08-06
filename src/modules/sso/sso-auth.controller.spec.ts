import { SsoAuthController } from './sso-auth.controller';

describe('SsoAuthController', () => {
  let controller: SsoAuthController;

  const service = {
    listPublicCompanySsoProviders: jest.fn(),
    initiateAuthFlow: jest.fn(),
    completeOauthCallback: jest.fn(),
    exchangeOauthToken: jest.fn(),
    consumeSamlAssertion: jest.fn(),
    authenticateLdap: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new SsoAuthController(service as any);
  });

  it('lists public providers for company', async () => {
    service.listPublicCompanySsoProviders.mockResolvedValue({ data: [], total: 0 });

    const result = await controller.listPublicCompanyProviders('company-1');

    expect(service.listPublicCompanySsoProviders).toHaveBeenCalledWith('company-1');
    expect(result).toEqual({ data: [], total: 0 });
  });

  it('delegates initiate endpoints', async () => {
    service.initiateAuthFlow.mockResolvedValue({ redirectUrl: 'https://idp.example.com' });

    const dto = { companyId: 'company-1', provider: 'SAML' };
    await controller.initiate(dto as any);
    await controller.loginWithOauth(dto as any);
    await controller.loginWithSaml(dto as any);

    expect(service.initiateAuthFlow).toHaveBeenCalledTimes(3);
  });

  it('delegates oauth callback and token exchange', async () => {
    service.completeOauthCallback.mockResolvedValue({ message: 'ok' });
    service.exchangeOauthToken.mockResolvedValue({ hasAccessToken: true });
    const response = {
      json: jest.fn().mockImplementation(value => value),
      redirect: jest.fn(),
      cookie: jest.fn(),
    };

    const callbackResult = await controller.completeOauthCallback(
      'code-1',
      'state-1',
      {
        ip: '127.0.0.1',
        headers: { 'user-agent': 'jest' },
      } as any,
      response as any
    );
    await controller.exchangeOauthToken({ integrationId: 'id', code: 'code' });

    expect(service.completeOauthCallback).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'code-1',
        state: 'state-1',
      })
    );
    expect(response.json).toHaveBeenCalledWith({ message: 'ok' });
    expect(callbackResult).toEqual({ message: 'ok' });
    expect(service.exchangeOauthToken).toHaveBeenCalledWith({
      integrationId: 'id',
      code: 'code',
    });
  });

  it('delegates saml assertion consumption with request metadata fallback', async () => {
    service.consumeSamlAssertion.mockResolvedValue({ message: 'ok' });
    const response = {
      json: jest.fn().mockImplementation(value => value),
      redirect: jest.fn(),
      cookie: jest.fn(),
    };

    const result = await controller.consumeSamlAssertion(
      {
        integrationId: 'integration-1',
        samlResponse: 'c2FtbA==',
      },
      {
        ip: '10.0.0.1',
        headers: { 'user-agent': 'jest-agent' },
      } as any,
      response as any
    );

    expect(service.consumeSamlAssertion).toHaveBeenCalledWith(
      expect.objectContaining({
        integrationId: 'integration-1',
        samlResponse: 'c2FtbA==',
        ipAddress: '10.0.0.1',
        userAgent: 'jest-agent',
      })
    );
    expect(response.json).toHaveBeenCalledWith({ message: 'ok' });
    expect(result).toEqual({ message: 'ok' });
  });

  it('delegates ldap authentication with request metadata', async () => {
    service.authenticateLdap.mockResolvedValue({
      message: 'ok',
      tokens: {
        accessToken: 'app-token',
        refreshToken: 'app-refresh',
        accessTokenTtlSeconds: 900,
        refreshTokenTtlSeconds: 1209600,
        companyId: 'company-1',
      },
    });
    const response = {
      json: jest.fn().mockImplementation(value => value),
      redirect: jest.fn(),
      cookie: jest.fn(),
    };

    const result = await controller.authenticateWithLdap(
      {
        integrationId: 'integration-ldap',
        username: 'jane.doe',
        password: 'secret',
      },
      {
        ip: '10.0.0.2',
        headers: { 'user-agent': 'ldap-agent' },
      } as any,
      response as any
    );

    expect(service.authenticateLdap).toHaveBeenCalledWith(
      expect.objectContaining({
        integrationId: 'integration-ldap',
        username: 'jane.doe',
        password: 'secret',
      }),
      expect.objectContaining({
        ipAddress: '10.0.0.2',
        userAgent: 'ldap-agent',
      })
    );
    expect(response.cookie).toHaveBeenCalled();
    expect(response.json).toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        message: 'ok',
      })
    );
  });
});
