import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SsoService } from './sso.service';

jest.mock('../../common/utils/network-security.util', () => ({
  assertSafeOutboundUrl: jest.fn(async (url: string) => url),
  assertHostnameResolvesSafely: jest.fn(async () => undefined),
}));

describe('SsoService', () => {
  let service: SsoService;

  const authService = {
    loginWithUser: jest.fn(),
  };

  const configService = {
    get: jest.fn(),
  };

  const auditLogsService = {
    create: jest.fn(),
  };

  const rateLimitService = {
    increment: jest.fn(),
  };

  const prisma = {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    integrationConfig: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    ssoSession: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
    ssoPendingState: {
      upsert: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    configService.get.mockReturnValue(undefined);
    auditLogsService.create.mockResolvedValue(undefined);
    rateLimitService.increment.mockResolvedValue({ count: 1, resetAt: Date.now() + 60_000 });
    service = new SsoService(
      prisma as any,
      authService as any,
      auditLogsService as any,
      configService as any,
      rateLimitService as any
    );
  });

  it('lists active SSO providers for company', async () => {
    prisma.integrationConfig.findMany.mockResolvedValue([{ id: 'int-1', provider: 'SAML' }]);

    const result = await service.listCompanySsoProviders('company-1');

    expect(result.total).toBe(1);
    expect(result.data[0].id).toBe('int-1');
  });

  it('reports aggregated SSO health from configured integrations', async () => {
    prisma.integrationConfig.findMany.mockResolvedValue([
      { id: 'int-1', isActive: true, status: 'ACTIVE' },
      { id: 'int-2', isActive: true, status: 'ERROR' },
      { id: 'int-3', isActive: false, status: 'INACTIVE' },
    ]);
    prisma.ssoPendingState.count.mockResolvedValue(2);

    await expect(service.getHealthSnapshot()).resolves.toEqual(
      expect.objectContaining({
        configuredProviders: 3,
        activeProviders: 2,
        usableProviders: 1,
        problemProviders: 1,
        pendingStates: 2,
        redisCacheConfigured: false,
        redisCacheReachable: false,
      })
    );
  });

  it('throws when creating session for unknown user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-1',
      ssoEnabled: true,
      isActive: true,
      provider: 'SAML',
    });

    await expect(
      service.createSession({
        userId: 'user-1',
        integrationId: 'integration-1',
        externalId: 'external-user',
      })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects session creation for missing integration and disabled SSO integration', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });
    prisma.integrationConfig.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'integration-1',
      ssoEnabled: false,
      isActive: true,
      provider: 'SAML',
    });

    await expect(
      service.createSession({ userId: 'user-1', integrationId: 'missing', externalId: 'x' })
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.createSession({
        userId: 'user-1',
        integrationId: 'integration-1',
        externalId: 'external-user',
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refreshes existing session and creates a new session when absent', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1' });
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-1',
      ssoEnabled: true,
      isActive: true,
      provider: 'SAML',
    });
    prisma.ssoSession.findFirst
      .mockResolvedValueOnce({ id: 'session-1' })
      .mockResolvedValueOnce(null);
    prisma.ssoSession.update.mockResolvedValue({ id: 'session-1', isActive: true });
    prisma.ssoSession.create.mockResolvedValue({
      id: 'session-2',
      userId: 'user-1',
      provider: 'SAML',
      externalId: 'external-user',
      isActive: true,
    });

    const refreshed = await service.createSession({
      userId: 'user-1',
      integrationId: 'integration-1',
      externalId: 'external-user',
      accessToken: 'token-1',
      refreshToken: 'refresh-1',
    });

    const created = await service.createSession({
      userId: 'user-1',
      integrationId: 'integration-1',
      externalId: 'external-user-2',
      tokenExpiry: '2026-03-30T00:00:00.000Z',
    });

    expect(refreshed.message).toContain('refreshed');
    expect(created.message).toContain('created');
    expect(created.data.id).toBe('session-2');
  });

  it('gets user sessions with includeInactive toggle', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'user-1', companyId: 'company-1' })
      .mockResolvedValueOnce({ id: 'user-1', companyId: 'company-1' });
    prisma.ssoSession.findMany
      .mockResolvedValueOnce([{ id: 'session-active', isActive: true }])
      .mockResolvedValueOnce([
        { id: 'session-active', isActive: true },
        { id: 'session-inactive', isActive: false },
      ]);

    await expect(service.getUserSessions('missing-user')).rejects.toBeInstanceOf(NotFoundException);

    const activeOnly = await service.getUserSessions('user-1');
    const withInactive = await service.getUserSessions('user-1', true);

    expect(activeOnly.total).toBe(1);
    expect(withInactive.total).toBe(2);
  });

  it('rejects cross-company SSO session queries and logs same-company access', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce({ id: 'user-1', companyId: 'company-2' })
      .mockResolvedValueOnce({ id: 'user-1', companyId: 'company-1' });
    prisma.ssoSession.findMany.mockResolvedValue([{ id: 'session-active', isActive: true }]);

    await expect(
      service.getUserSessions('user-1', false, {
        actorUserId: 'admin-1',
        actorCompanyId: 'company-1',
      })
    ).rejects.toBeInstanceOf(ForbiddenException);

    await service.getUserSessions('user-1', true, {
      actorUserId: 'admin-1',
      actorCompanyId: 'company-1',
      ipAddress: '203.0.113.10',
      requestMethod: 'GET',
      requestPath: '/api/v1/sso/sessions/user/user-1',
      userAgent: 'jest',
    });

    expect(auditLogsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        userId: 'admin-1',
        action: 'SSO_SESSION_QUERY',
        module: 'SSO',
        entityId: 'user-1',
      })
    );
  });

  it('validates sessions and reports expiry correctly', async () => {
    prisma.ssoSession.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'session-1',
        userId: 'user-1',
        provider: 'SAML',
        isActive: true,
        tokenExpiry: new Date(Date.now() - 60_000),
      })
      .mockResolvedValueOnce({
        id: 'session-2',
        userId: 'user-1',
        provider: 'SAML',
        isActive: true,
        tokenExpiry: new Date(Date.now() + 60_000),
      });

    await expect(service.validateSession('missing')).rejects.toBeInstanceOf(NotFoundException);

    const expired = await service.validateSession('session-1');
    const valid = await service.validateSession('session-2');

    expect(expired.data.expired).toBe(true);
    expect(expired.data.valid).toBe(false);
    expect(valid.data.expired).toBe(false);
    expect(valid.data.valid).toBe(true);
  });

  it('revokes single session and all sessions for user', async () => {
    prisma.ssoSession.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'session-1' });
    prisma.ssoSession.update.mockResolvedValue({ id: 'session-1', isActive: false });

    await expect(service.revokeSession('missing')).rejects.toBeInstanceOf(NotFoundException);

    const revoked = await service.revokeSession('session-1');
    expect(revoked.data.isActive).toBe(false);

    prisma.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'user-1' });
    prisma.ssoSession.updateMany.mockResolvedValue({ count: 3 });

    await expect(service.revokeAllSessionsForUser('missing-user')).rejects.toBeInstanceOf(
      NotFoundException
    );

    const revokedAll = await service.revokeAllSessionsForUser('user-1');
    expect(revokedAll.affected).toBe(3);
  });

  it('initiates oauth flow and completes callback', async () => {
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'integration-1',
      provider: 'AZURE_AD',
      companyId: 'company-1',
      ssoEnabled: true,
      isActive: true,
      config: {
        authorizationUrl: 'https://idp.example.com/oauth/authorize',
        tokenUrl: 'https://idp.example.com/oauth/token',
        clientId: 'client-id',
        clientSecret: 'client-secret',
        callbackUrl: 'https://app.example.com/auth/sso/oauth/callback',
      },
    });
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-1',
      provider: 'AZURE_AD',
      ssoEnabled: true,
      isActive: true,
      config: {
        authorizationUrl: 'https://idp.example.com/oauth/authorize',
        tokenUrl: 'https://idp.example.com/oauth/token',
        clientId: 'client-id',
        clientSecret: 'client-secret',
        callbackUrl: 'https://app.example.com/auth/sso/oauth/callback',
        userInfoUrl: 'https://idp.example.com/userinfo',
      },
    });

    const fetchMock = jest
      .spyOn(global, 'fetch' as any)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: 'provider-token',
            refresh_token: 'provider-refresh',
          }),
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            sub: 'external-1',
            email: 'user@company.com',
            email_verified: true,
          }),
      } as any);

    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      email: 'user@company.com',
      companyId: 'company-1',
      roleId: 'role-1',
    });
    prisma.ssoSession.findFirst.mockResolvedValue(null);
    prisma.ssoSession.create.mockResolvedValue({ id: 'session-1' });
    authService.loginWithUser.mockResolvedValue({
      accessToken: 'app-token',
      refreshToken: 'app-refresh',
      expiresIn: '15m',
    });

    const initiated = await service.initiateAuthFlow({
      companyId: 'company-1',
      provider: 'AZURE_AD' as any,
    });
    expect(initiated.redirectUrl).toContain('https://idp.example.com/oauth/authorize');
    expect(prisma.ssoPendingState.upsert).toHaveBeenCalled();

    const callbackResult = await service.completeOauthCallback({
      code: 'auth-code',
      state: initiated.state,
    });

    expect(callbackResult.sessionId).toBe('session-1');
    expect(callbackResult.tokens.accessToken).toBe('app-token');

    fetchMock.mockRestore();
  });

  it('initiates saml flow and consumes assertion', async () => {
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'integration-saml',
      provider: 'SAML',
      companyId: 'company-1',
      ssoEnabled: true,
      isActive: true,
      config: {
        ssoUrl: 'https://idp.example.com/saml/login',
        entityId: 'hrms-sp',
      },
    });
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-saml',
      provider: 'SAML',
      ssoEnabled: true,
      isActive: true,
      config: {
        ssoUrl: 'https://idp.example.com/saml/login',
      },
    });
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      email: 'user@company.com',
      companyId: 'company-1',
      roleId: 'role-1',
    });
    prisma.ssoSession.findFirst.mockResolvedValue(null);
    prisma.ssoSession.create.mockResolvedValue({ id: 'session-saml' });
    authService.loginWithUser.mockResolvedValue({
      accessToken: 'app-token',
      refreshToken: 'app-refresh',
      expiresIn: '15m',
    });
    jest.spyOn(service as any, 'validateAndExtractIdentityFromSamlAssertion').mockReturnValue({
      externalId: 'external-saml',
      email: 'user@company.com',
      assertionId: 'assertion-123',
      notOnOrAfter: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    });
    prisma.ssoPendingState.create.mockResolvedValue({ state: 'used' });

    const initiated = await service.initiateAuthFlow({
      companyId: 'company-1',
      provider: 'SAML' as any,
    });
    expect(initiated.redirectUrl).toContain('SAMLRequest=');

    const samlXml = Buffer.from(
      '<Response><Assertion><Subject><NameID>external-saml</NameID></Subject><AttributeStatement><Attribute Name="email"><AttributeValue>user@company.com</AttributeValue></Attribute></AttributeStatement></Assertion></Response>',
      'utf8'
    ).toString('base64');

    const result = await service.consumeSamlAssertion({
      samlResponse: samlXml,
      relayState: initiated.state,
    });

    expect(result.sessionId).toBe('session-saml');
    expect(result.tokens.refreshToken).toBe('app-refresh');
    // The assertion was recorded for single-use replay protection (SEC-M15).
    expect(prisma.ssoPendingState.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ state: expect.stringContaining('assertion-123') }),
      })
    );
  });

  it('rejects a replayed SAML assertion (single-use enforcement, SEC-M15)', async () => {
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-saml',
      provider: 'SAML',
      companyId: 'company-1',
      ssoEnabled: true,
      isActive: true,
      config: { ssoUrl: 'https://idp.example.com/saml/login', entityId: 'hrms-sp' },
    });
    jest.spyOn(service as any, 'validateAndExtractIdentityFromSamlAssertion').mockReturnValue({
      externalId: 'external-saml',
      email: 'user@company.com',
      assertionId: 'assertion-replay',
      notOnOrAfter: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    });
    // Simulate the durable single-use store already holding this assertion id.
    prisma.ssoPendingState.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      })
    );

    const samlXml = Buffer.from(
      '<Response><Assertion ID="assertion-replay"><Subject><NameID>external-saml</NameID></Subject></Assertion></Response>',
      'utf8'
    ).toString('base64');

    await expect(
      service.consumeSamlAssertion({ samlResponse: samlXml, integrationId: 'integration-saml' })
    ).rejects.toThrow(/already been used|replay/i);
  });

  it('authenticates LDAP integration and issues app tokens', async () => {
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-ldap',
      provider: 'LDAP',
      ssoEnabled: true,
      isActive: true,
      config: {
        host: 'ldap.company.local',
        baseDn: 'dc=company,dc=local',
      },
    });
    jest.spyOn(service as any, 'performLdapAuthentication').mockResolvedValue({
      externalId: 'uid=jane.doe,dc=company,dc=local',
      email: 'user@company.com',
    });
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      email: 'user@company.com',
      companyId: 'company-1',
      roleId: 'role-1',
    });
    prisma.ssoSession.findFirst.mockResolvedValue(null);
    prisma.ssoSession.create.mockResolvedValue({ id: 'ldap-session-1' });
    authService.loginWithUser.mockResolvedValue({
      accessToken: 'app-token',
      refreshToken: 'app-refresh',
      expiresIn: '15m',
    });

    const result = await service.authenticateLdap(
      {
        integrationId: 'integration-ldap',
        username: 'jane.doe',
        password: 'secret',
      },
      {
        ipAddress: '127.0.0.1',
        userAgent: 'jest',
      }
    );

    expect(result.sessionId).toBe('ldap-session-1');
    expect(result.tokens.accessToken).toBe('app-token');
  });

  it('rejects LDAP authenticate for non-LDAP integration', async () => {
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-saml',
      provider: 'SAML',
      ssoEnabled: true,
      isActive: true,
      config: {},
    });

    await expect(
      service.authenticateLdap({
        integrationId: 'integration-saml',
        username: 'jane.doe',
        password: 'secret',
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unsupported providers for interactive SSO flow', async () => {
    await expect(
      service.initiateAuthFlow({
        companyId: 'company-1',
        provider: 'SLACK' as any,
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sanitizes redirectAfterLogin and rejects external origins', async () => {
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'integration-1',
      provider: 'AZURE_AD',
      companyId: 'company-1',
      ssoEnabled: true,
      isActive: true,
      config: {
        authorizationUrl: 'https://idp.example.com/oauth/authorize',
        tokenUrl: 'https://idp.example.com/oauth/token',
        clientId: 'client-id',
        clientSecret: 'client-secret',
        callbackUrl: 'https://app.example.com/auth/sso/oauth/callback',
      },
    });
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-1',
      provider: 'AZURE_AD',
      companyId: 'company-1',
      ssoEnabled: true,
      isActive: true,
      config: {
        authorizationUrl: 'https://idp.example.com/oauth/authorize',
        tokenUrl: 'https://idp.example.com/oauth/token',
        clientId: 'client-id',
        clientSecret: 'client-secret',
        callbackUrl: 'https://app.example.com/auth/sso/oauth/callback',
      },
    });
    configService.get.mockImplementation((key: string) => {
      if (key === 'WEB_URL') return 'https://app.example.com';
      if (key === 'APP_BASE_URL') return 'https://app.example.com';
      if (key === 'SSO_ALLOWED_REDIRECT_ORIGINS') return 'https://portal.example.com';
      return undefined;
    });

    const safeResult = await service.initiateAuthFlow({
      integrationId: 'integration-1',
      redirectAfterLogin: 'https://portal.example.com/dashboard',
    } as any);

    expect(safeResult.redirectUrl).toContain('state=');

    await expect(
      service.initiateAuthFlow({
        integrationId: 'integration-1',
        redirectAfterLogin: 'https://evil.example.com/phish',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
