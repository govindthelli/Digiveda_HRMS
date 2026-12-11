import { BadRequestException } from '@nestjs/common';
import { CalendarProvider } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CalendarOauthService } from './calendar-oauth.service';
import { CalendarTokenExchangeNotEnabledError } from './calendar.errors';

describe('CalendarOauthService', () => {
  type ServiceArgs = ConstructorParameters<typeof CalendarOauthService>;
  const encryption = {
    encrypt: jest.fn(async (value: string) => `enc:${value}`),
    decrypt: jest.fn(),
  };
  const connections = {
    upsert: jest.fn(),
    create: jest.fn(),
  };
  const prisma = {
    calendarOAuthState: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'state-row',
        ...data,
        consumedAt: null,
      })),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    calendarConnection: connections,
  };
  const exchangeAuthorizationCode = jest.fn(() => Promise.reject(new CalendarTokenExchangeNotEnabledError()));
  const integrations = {
    adapterFor: jest.fn(),
  };
  const service = new CalendarOauthService(
    prisma as unknown as ServiceArgs[0],
    encryption as unknown as ServiceArgs[1],
    integrations as unknown as ServiceArgs[2]
  );
  const hr = {
    id: 'user-1',
    companyId: 'company-1',
    isSuperAdmin: false,
  } as unknown as AuthenticatedUser;

  function pendingRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'state-row',
      companyId: 'company-1',
      userId: 'user-1',
      provider: CalendarProvider.GOOGLE,
      redirectUri: 'https://hr.example.com/callback',
      scopes: 'calendar',
      codeVerifierCipher: 'enc:pkce-verifier',
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      ...overrides,
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.GOOGLE_CALENDAR_CLIENT_ID = 'google-client';
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET = 'google-secret-should-not-leak';
    process.env.GOOGLE_CALENDAR_REDIRECT_URI = 'https://hr.example.com/api/v1/calendar/connections/google/callback';
    encryption.decrypt.mockImplementation(async (value: string) => String(value).replace(/^enc:/, ''));
    integrations.adapterFor.mockReturnValue({
      buildAuthorizationUrl: (input: { state: string; codeChallenge: string; config: { clientId: string } }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${input.state}&code_challenge=${input.codeChallenge}&client_id=${input.config.clientId}`,
      exchangeAuthorizationCode,
    });
  });

  afterAll(() => {
    delete process.env.GOOGLE_CALENDAR_CLIENT_ID;
    delete process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
    delete process.env.GOOGLE_CALENDAR_REDIRECT_URI;
  });

  it('creates a single-use state without returning the verifier or client secret', async () => {
    const started = await service.start(hr, CalendarProvider.GOOGLE);

    expect(started.state).toEqual(expect.any(String));
    expect(started.authorizationUrl).toContain('code_challenge=');
    expect(started.authorizationUrl).not.toContain('google-secret-should-not-leak');
    expect(JSON.stringify(started)).not.toContain('codeVerifier');
    const created = prisma.calendarOAuthState.create.mock.calls[0][0].data;
    expect(created.companyId).toBe('company-1');
    expect(created.userId).toBe('user-1');
    expect(created.codeVerifierCipher.startsWith('enc:')).toBe(true);
    expect(created.codeVerifierCipher).not.toBe(started.state);
    expect(encryption.decrypt).not.toHaveBeenCalled();
  });

  it('rejects a redirect URI that is not the configured callback', async () => {
    await expect(
      service.start(hr, CalendarProvider.GOOGLE, undefined, 'https://evil.example/callback')
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an expired, reused, or cross-company state and does not exchange a code', async () => {
    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce(null);
    await expect(service.assertPendingState('missing')).rejects.toThrow(
      'Calendar authorization state is not valid.'
    );

    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce({
      id: 'state-row',
      companyId: 'company-1',
      userId: 'user-1',
      provider: CalendarProvider.GOOGLE,
      redirectUri: 'https://hr.example.com/callback',
      scopes: 'calendar',
      expiresAt: new Date(Date.now() - 1000),
      consumedAt: null,
    });
    await expect(service.assertPendingState('expired')).rejects.toThrow(
      'Calendar authorization state has expired.'
    );

    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce({
      id: 'state-row',
      companyId: 'company-1',
      userId: 'user-1',
      provider: CalendarProvider.GOOGLE,
      redirectUri: 'https://hr.example.com/callback',
      scopes: 'calendar',
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: new Date(),
    });
    await expect(service.assertPendingState('used')).rejects.toThrow(
      'Calendar authorization state was already used.'
    );

    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce({
      id: 'state-row',
      companyId: 'company-2',
      userId: 'user-9',
      provider: CalendarProvider.GOOGLE,
      redirectUri: 'https://hr.example.com/callback',
      scopes: 'calendar',
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    });
    await expect(service.assertPendingState('other', { companyId: 'company-1', userId: 'user-1' })).rejects.toThrow(
      'Calendar authorization state belongs to another company.'
    );
    expect(prisma.calendarOAuthState.updateMany).not.toHaveBeenCalled();
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();
    expect(connections.upsert).not.toHaveBeenCalled();
  });

  it('consumes a callback state once, using only the stored company, user, and verifier', async () => {
    prisma.calendarOAuthState.findUnique.mockResolvedValue(pendingRow());
    prisma.calendarOAuthState.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.beginCallback(CalendarProvider.GOOGLE, {
        state: 'pending',
        code: 'auth-code',
        companyId: 'evil-company',
        userId: 'evil-user',
      } as { state: string; code: string })
    ).rejects.toBeInstanceOf(CalendarTokenExchangeNotEnabledError);

    const claim = prisma.calendarOAuthState.updateMany.mock.calls[0][0];
    expect(claim.where).toMatchObject({
      id: 'state-row',
      state: 'pending',
      consumedAt: null,
      provider: CalendarProvider.GOOGLE,
    });
    expect(claim.where.companyId).toBeUndefined();
    expect(claim.where.userId).toBeUndefined();
    expect(JSON.stringify(claim)).not.toContain('evil-company');
    expect(JSON.stringify(claim)).not.toContain('evil-user');
    expect(claim.where.expiresAt.gt).toBeInstanceOf(Date);
    expect(encryption.decrypt).toHaveBeenCalledWith('enc:pkce-verifier');
    expect(integrations.adapterFor).toHaveBeenCalledWith(CalendarProvider.GOOGLE);
    expect(exchangeAuthorizationCode).toHaveBeenCalledTimes(1);
    expect(connections.upsert).not.toHaveBeenCalled();
    expect(connections.create).not.toHaveBeenCalled();
  });

  it('rejects missing or invalid state and missing code without exchanging or storing tokens', async () => {
    await expect(
      service.beginCallback(CalendarProvider.GOOGLE, { code: 'authorization-code' })
    ).rejects.toThrow('Calendar authorization state is not valid.');
    expect(prisma.calendarOAuthState.findUnique).not.toHaveBeenCalled();
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();

    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.beginCallback(CalendarProvider.GOOGLE, {
        state: 'unknown-state',
        code: 'authorization-code',
      })
    ).rejects.toThrow('Calendar authorization state is not valid.');
    expect(prisma.calendarOAuthState.updateMany).not.toHaveBeenCalled();
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();

    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce(pendingRow());
    prisma.calendarOAuthState.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(
      service.beginCallback(CalendarProvider.GOOGLE, { state: 'pending' })
    ).rejects.toThrow('Calendar authorization state is not valid.');
    expect(prisma.calendarOAuthState.updateMany).toHaveBeenCalledTimes(1);
    expect(encryption.decrypt).toHaveBeenCalledWith('enc:pkce-verifier');
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();
    expect(connections.upsert).not.toHaveBeenCalled();
    expect(connections.create).not.toHaveBeenCalled();
  });

  it('handles provider denial before consuming state, exchanging code, or storing tokens', async () => {
    await expect(
      service.beginCallback(CalendarProvider.GOOGLE, {
        state: 'pending',
        error: 'access_denied',
      })
    ).rejects.toThrow('Calendar provider did not authorize this connection.');

    expect(prisma.calendarOAuthState.findUnique).not.toHaveBeenCalled();
    expect(prisma.calendarOAuthState.updateMany).not.toHaveBeenCalled();
    expect(encryption.decrypt).not.toHaveBeenCalled();
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();
    expect(connections.upsert).not.toHaveBeenCalled();
    expect(connections.create).not.toHaveBeenCalled();
  });

  it('exchanges the code with stored PKCE data and persists only stored ownership and scopes', async () => {
    const successfulExchange = jest.fn().mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresIn: 3600,
    });
    const fetchAccountEmail = jest.fn().mockResolvedValue('Recruitment@Example.com');
    const saveGrantedTokens = jest.fn().mockResolvedValue({ id: 'connection-1' });
    const successfulIntegrations = {
      adapterFor: jest.fn().mockReturnValue({ exchangeAuthorizationCode: successfulExchange }),
    };
    const successfulService = new CalendarOauthService(
      prisma as unknown as ServiceArgs[0],
      encryption as unknown as ServiceArgs[1],
      successfulIntegrations as unknown as ServiceArgs[2],
      { saveGrantedTokens } as unknown as ServiceArgs[3],
      { fetchAccountEmail } as unknown as ServiceArgs[4]
    );
    prisma.calendarOAuthState.findUnique.mockResolvedValue(
      pendingRow({
        companyId: 'stored-company',
        userId: 'stored-user',
        redirectUri: 'https://stored.example/callback',
        scopes: 'stored calendar scopes',
      })
    );
    prisma.calendarOAuthState.updateMany.mockResolvedValue({ count: 1 });

    const callbackQuery = {
      state: 'opaque-state',
      code: 'authorization-code',
      scope: 'attacker-controlled-scope',
      iss: 'attacker-controlled-issuer',
      authuser: '99',
    };

    await expect(
      successfulService.beginCallback(CalendarProvider.GOOGLE, callbackQuery)
    ).resolves.toEqual({
      connected: true,
      provider: CalendarProvider.GOOGLE,
      accountEmail: 'Recruitment@Example.com',
    });

    expect(successfulExchange).toHaveBeenCalledWith({
      code: 'authorization-code',
      codeVerifier: 'pkce-verifier',
      redirectUri: 'https://stored.example/callback',
      clientId: 'google-client',
    });
    expect(fetchAccountEmail).toHaveBeenCalledWith('access-token');
    expect(saveGrantedTokens).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'stored-company',
        connectedByUserId: 'stored-user',
        accountEmail: 'Recruitment@Example.com',
        scopes: 'stored calendar scopes',
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      })
    );
    expect(JSON.stringify(saveGrantedTokens.mock.calls)).not.toContain('attacker-controlled');
  });

  it('rejects a second use, an expired state, and the wrong provider before saving tokens', async () => {
    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce(pendingRow({ consumedAt: new Date() }));
    await expect(service.beginCallback(CalendarProvider.GOOGLE, { state: 'used' })).rejects.toThrow(
      'Calendar authorization state was already used.'
    );

    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce(
      pendingRow({ expiresAt: new Date(Date.now() - 1000) })
    );
    await expect(service.beginCallback(CalendarProvider.GOOGLE, { state: 'expired' })).rejects.toThrow(
      'Calendar authorization state has expired.'
    );

    prisma.calendarOAuthState.findUnique.mockResolvedValueOnce(
      pendingRow({ provider: CalendarProvider.MICROSOFT })
    );
    await expect(service.beginCallback(CalendarProvider.GOOGLE, { state: 'microsoft-state' })).rejects.toThrow(
      'Calendar authorization state is not valid.'
    );

    expect(prisma.calendarOAuthState.updateMany).not.toHaveBeenCalled();
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();
    expect(connections.upsert).not.toHaveBeenCalled();
  });

  it('rejects a stored state that does not match the expected company or user', async () => {
    prisma.calendarOAuthState.findUnique.mockResolvedValue(pendingRow({ companyId: 'company-2', userId: 'user-9' }));

    await expect(service.consumeState('pending', { companyId: 'company-1' })).rejects.toThrow(
      'Calendar authorization state belongs to another company.'
    );
    await expect(service.consumeState('pending', { userId: 'user-1' })).rejects.toThrow(
      'Calendar authorization state belongs to another user.'
    );
    expect(prisma.calendarOAuthState.updateMany).not.toHaveBeenCalled();
    expect(connections.upsert).not.toHaveBeenCalled();
  });

  it('lets exactly one of two concurrent callbacks consume the same state', async () => {
    prisma.calendarOAuthState.findUnique.mockResolvedValue(pendingRow());
    let claimed = false;
    prisma.calendarOAuthState.updateMany.mockImplementation(async () => {
      if (claimed) {
        return { count: 0 };
      }
      claimed = true;
      return { count: 1 };
    });

    const results = await Promise.allSettled([
      service.beginCallback(CalendarProvider.GOOGLE, { state: 'same', code: 'auth-code' }),
      service.beginCallback(CalendarProvider.GOOGLE, { state: 'same', code: 'auth-code' }),
    ]);

    const won = results.filter(
      result => result.status === 'rejected' && result.reason instanceof CalendarTokenExchangeNotEnabledError
    );
    const lost = results.filter(
      result => result.status === 'rejected' && result.reason instanceof BadRequestException
    );
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(exchangeAuthorizationCode).toHaveBeenCalledTimes(1);
    expect(encryption.decrypt).toHaveBeenCalledTimes(1);
    expect(connections.upsert).not.toHaveBeenCalled();
  });

  it('uses the same consume-then-stop flow for Microsoft', async () => {
    prisma.calendarOAuthState.findUnique.mockResolvedValue(
      pendingRow({ provider: CalendarProvider.MICROSOFT, companyId: 'company-9', userId: 'user-9' })
    );
    prisma.calendarOAuthState.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.beginCallback(CalendarProvider.MICROSOFT, { state: 'ms' })).rejects.toBeInstanceOf(
      CalendarTokenExchangeNotEnabledError
    );

    expect(prisma.calendarOAuthState.updateMany.mock.calls[0][0].where.provider).toBe(CalendarProvider.MICROSOFT);
    expect(integrations.adapterFor).toHaveBeenCalledWith(CalendarProvider.MICROSOFT);
    expect(connections.create).not.toHaveBeenCalled();
  });
});
