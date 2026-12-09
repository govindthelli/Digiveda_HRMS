import { BadRequestException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash, hkdfSync } from 'crypto';
import { AuthService } from './auth.service';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { generateTotp } from './totp.util';

jest.mock('bcrypt');
jest.mock('uuid', () => ({
  v4: jest.fn(() => 'refresh-token-uuid'),
}));

describe('AuthService', () => {
  let service: AuthService;
  const hashRefreshToken = (value: string) => createHash('sha256').update(value).digest('hex');
  const hashPasswordResetTokenId = (value: string) =>
    createHash('sha256').update(value).digest('hex');
  const deriveResetSecret = (value: string) =>
    Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(value, 'utf8'),
        Buffer.from('hrms-auth-password-reset-salt', 'utf8'),
        Buffer.from('password-reset', 'utf8'),
        32
      )
    ).toString('base64url');

  const prisma = {
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    company: {
      findFirst: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    refreshToken: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
    mobilePushToken: {
      upsert: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn(),
    },
    mobileDeviceBinding: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    authMfaChallenge: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const authorizationService = {
    loadGrantsForUser: jest.fn(),
    permissionCodesFromGrants: jest.fn(),
  };

  const jwtService = {
    sign: jest.fn(),
    verify: jest.fn(),
  };

  const configMap: Record<string, any> = {
    'jwt.secret': 'unit-test-secret',
    'jwt.expiresIn': '15m',
    'jwt.refreshExpiresIn': '7d',
    'jwt.resetExpiresIn': '1h',
    'jwt.resetSecret': undefined,
    'app.nodeEnv': 'development',
    WEB_URL: 'https://web.example.com',
  };

  const configService = {
    get: jest.fn((key: string, defaultValue?: any) => {
      return configMap[key] ?? defaultValue;
    }),
  };

  const notificationsService = {
    sendSystemNotification: jest.fn(),
  };

  const adminConfigService = {
    getSecurityPolicy: jest.fn(),
    getDefaultSecurityPolicy: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (bcrypt.compare as jest.Mock).mockReset();
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    configMap['jwt.secret'] = 'unit-test-secret';
    configMap['jwt.expiresIn'] = '15m';
    configMap['jwt.refreshExpiresIn'] = '7d';
    configMap['jwt.resetExpiresIn'] = '1h';
    configMap['jwt.resetSecret'] = undefined;
    configMap['app.nodeEnv'] = 'development';
    configMap.WEB_URL = 'https://web.example.com';
    prisma.user.findMany.mockResolvedValue([]);
    prisma.company.findFirst.mockResolvedValue(null);
    prisma.employee.findUnique.mockResolvedValue({ companyId: 'comp-1' });
    prisma.refreshToken.findMany.mockResolvedValue([]);
    prisma.mobileDeviceBinding.findFirst.mockResolvedValue(null);
    prisma.authMfaChallenge.findUnique.mockResolvedValue(null);
    prisma.authMfaChallenge.upsert.mockResolvedValue({});
    prisma.authMfaChallenge.update.mockResolvedValue({});
    prisma.authMfaChallenge.deleteMany.mockResolvedValue({ count: 1 });
    adminConfigService.getSecurityPolicy.mockResolvedValue({
      allowLogin: true,
      minPasswordLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumber: true,
      requireSpecial: true,
      mfaEnforced: false,
      ipWhitelistingEnabled: false,
      ipWhitelist: [],
      sessionTimeoutMinutes: 60,
      concurrentSessionLimit: 3,
      loginWindowEnabled: false,
      loginWindowStart: '00:00',
      loginWindowEnd: '23:59',
      loginTimezone: 'UTC',
    });
    adminConfigService.getDefaultSecurityPolicy.mockResolvedValue({
      allowLogin: true,
      minPasswordLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumber: true,
      requireSpecial: true,
      passwordExpiryDays: 90,
      passwordHistoryCount: 5,
      mfaEnforced: false,
      ipWhitelistingEnabled: false,
      ipWhitelist: [],
      sessionTimeoutMinutes: 60,
      concurrentSessionLimit: 3,
      loginWindowEnabled: false,
      loginWindowStart: '00:00',
      loginWindowEnd: '23:59',
      loginTimezone: 'UTC',
    });
    service = new AuthService(
      prisma as any,
      {} as any,
      jwtService as any,
      configService as any,
      notificationsService as any,
      adminConfigService as any,
      {
        encrypt: jest.fn(async (value: string) => `enc:${value}`),
        decrypt: jest.fn(async (value: string) => String(value).replace(/^enc:/, '')),
      } as any,
      authorizationService as any
    );
    authorizationService.loadGrantsForUser.mockResolvedValue([]);
    authorizationService.permissionCodesFromGrants.mockReturnValue([]);
  });

  describe('TOTP enrollment', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

    it('activates authenticator MFA when a valid code is supplied and returns recovery codes', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        totpEnabled: false,
        totpPendingSecret: `enc:${secret}`,
      });
      prisma.user.update.mockResolvedValue({});

      const result = await service.activateTotp('user-1', generateTotp(secret));

      expect(result.recoveryCodes).toHaveLength(10);
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-1' },
          // The consumed-step high-water mark is seeded on activation so the
          // activation code cannot be replayed at first login.
          data: expect.objectContaining({
            totpEnabled: true,
            totpPendingSecret: null,
            lastTotpStep: expect.any(Number),
          }),
        })
      );
    });

    it('rejects activation when the authenticator code is invalid', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        totpEnabled: false,
        totpPendingSecret: `enc:${secret}`,
      });

      await expect(service.activateTotp('user-1', '000000')).rejects.toThrow(
        'Invalid authenticator code'
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects a replayed TOTP code whose time-step was already consumed', async () => {
      const code = generateTotp(secret);
      prisma.user.findUnique
        // disableTotp loads the user...
        .mockResolvedValueOnce({
          id: 'user-1',
          totpEnabled: true,
          totpSecret: `enc:${secret}`,
          totpRecoveryCodes: [],
        })
        // ...then the replay check finds the step already consumed.
        .mockResolvedValueOnce({ lastTotpStep: 999_999_999 });

      await expect(service.disableTotp('user-1', code)).rejects.toThrow('Invalid MFA code');
    });
  });

  describe('validateUser', () => {
    it('throws when user does not exist', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      await expect(service.validateUser('a@b.com', 'Password123!')).rejects.toThrow(
        new UnauthorizedException('Invalid credentials')
      );
    });

    it('throws a generic error and audits when user is deactivated (no enumeration)', async () => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'u1',
          email: 'a@b.com',
          isActive: false,
        },
      ]);

      // Must NOT disclose "Account is deactivated" on the public response.
      await expect(service.validateUser('a@b.com', 'Password123!')).rejects.toThrow(
        new UnauthorizedException('Invalid credentials')
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'LOGIN_FAILED',
            userId: 'u1',
            newValue: expect.objectContaining({ reason: 'INACTIVE' }),
          }),
        })
      );
    });

    it('throws when password is invalid', async () => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'u1',
          password: 'hash',
          isActive: true,
        },
      ]);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.validateUser('a@b.com', 'wrong')).rejects.toThrow(
        new UnauthorizedException('Invalid credentials')
      );
    });

    it('locks the account after repeated failed logins', async () => {
      process.env.AUTH_MAX_FAILED_LOGIN_ATTEMPTS = '1';
      process.env.AUTH_LOCKOUT_MINUTES = '15';
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'u1',
          email: 'a@b.com',
          password: 'hash',
          isActive: true,
          companyId: 'comp-1',
          roleId: 'role-1',
          failedLoginAttempts: 0,
          employee: { companyId: 'comp-1' },
        },
      ]);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.validateUser('a@b.com', 'wrong')).rejects.toThrow(
        new UnauthorizedException('Invalid credentials')
      );

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: {
          failedLoginAttempts: 1,
          lastFailedLoginAt: expect.any(Date),
          lockedUntil: expect.any(Date),
        },
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'ACCOUNT_LOCKED',
            userId: 'u1',
          }),
        })
      );
      // Every individual failed attempt is also audited (A09 logging).
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'LOGIN_FAILED',
            userId: 'u1',
            newValue: expect.objectContaining({ reason: 'BAD_PASSWORD' }),
          }),
        })
      );

      delete process.env.AUTH_MAX_FAILED_LOGIN_ATTEMPTS;
      delete process.env.AUTH_LOCKOUT_MINUTES;
    });

    it('writes a LOGIN_FAILED audit entry with the source IP for a wrong password below the lockout threshold', async () => {
      process.env.AUTH_MAX_FAILED_LOGIN_ATTEMPTS = '5';
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'u1',
          email: 'a@b.com',
          password: 'hash',
          isActive: true,
          companyId: 'comp-1',
          roleId: 'role-1',
          failedLoginAttempts: 0,
          employee: { companyId: 'comp-1' },
        },
      ]);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(
        service.validateUser('a@b.com', 'wrong', {
          ipAddress: '203.0.113.9',
          userAgent: 'jest-agent',
        })
      ).rejects.toThrow(new UnauthorizedException('Invalid credentials'));

      // No lockout yet, but the attempt must still be recorded.
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'LOGIN_FAILED',
            userId: 'u1',
            ipAddress: '203.0.113.9',
            userAgent: 'jest-agent',
            newValue: expect.objectContaining({ reason: 'BAD_PASSWORD', failedAttempts: 1 }),
          }),
        })
      );
      expect(prisma.auditLog.create).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'ACCOUNT_LOCKED' }),
        })
      );

      delete process.env.AUTH_MAX_FAILED_LOGIN_ATTEMPTS;
    });

    it('returns a generic error (and audits) for an unknown email without confirming existence', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      await expect(service.validateUser('ghost@example.com', 'Password123!')).rejects.toThrow(
        new UnauthorizedException('Invalid credentials')
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'LOGIN_FAILED',
            newValue: expect.objectContaining({
              reason: 'UNKNOWN_EMAIL',
              attemptedEmail: 'ghost@example.com',
            }),
          }),
        })
      );
    });

    it('does not disclose multi-tenant accounts: returns generic error and audits MULTIPLE_ACCOUNTS', async () => {
      // Two tenants, same email, no company code supplied.
      prisma.user.findMany.mockResolvedValue([
        { id: 'u1', email: 'shared@example.com', companyId: 'comp-1', isActive: true },
        { id: 'u2', email: 'shared@example.com', companyId: 'comp-2', isActive: true },
      ]);

      await expect(service.validateUser('shared@example.com', 'Password123!')).rejects.toThrow(
        new UnauthorizedException('Invalid credentials')
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'LOGIN_FAILED',
            newValue: expect.objectContaining({ reason: 'MULTIPLE_ACCOUNTS' }),
          }),
        })
      );
    });

    it('rejects login when the account is already locked', async () => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'u1',
          email: 'a@b.com',
          password: 'hash',
          isActive: true,
          companyId: 'comp-1',
          roleId: 'role-1',
          lockedUntil: new Date(Date.now() + 60_000),
          employee: { companyId: 'comp-1' },
        },
      ]);

      await expect(service.validateUser('a@b.com', 'Password123!')).rejects.toThrow(
        UnauthorizedException
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('issues a persisted MFA challenge when policy requires MFA and code is missing', async () => {
      adminConfigService.getSecurityPolicy.mockResolvedValue({
        allowLogin: true,
        minPasswordLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumber: true,
        requireSpecial: true,
        passwordExpiryDays: 90,
        passwordHistoryCount: 5,
        mfaEnforced: true,
        ipWhitelistingEnabled: false,
        ipWhitelist: [],
        sessionTimeoutMinutes: 60,
        concurrentSessionLimit: 3,
        loginWindowEnabled: false,
        loginWindowStart: '00:00',
        loginWindowEnd: '23:59',
        loginTimezone: 'UTC',
      });
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'u1',
          email: 'a@b.com',
          password: 'hash',
          isActive: true,
          companyId: 'comp-1',
          roleId: 'role-1',
          employee: { companyId: 'comp-1' },
        },
      ]);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(service.validateUser('a@b.com', 'Password123!')).rejects.toThrow(
        new UnauthorizedException('MFA_REQUIRED: Verification code sent to registered email')
      );
      expect(prisma.authMfaChallenge.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'u1' },
          create: expect.objectContaining({
            userId: 'u1',
            codeHash: expect.any(String),
            attempts: 0,
          }),
        })
      );
      expect(notificationsService.sendSystemNotification).toHaveBeenCalled();
    });

    it('validates MFA against persisted challenge state', async () => {
      adminConfigService.getSecurityPolicy.mockResolvedValue({
        allowLogin: true,
        minPasswordLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumber: true,
        requireSpecial: true,
        passwordExpiryDays: 90,
        passwordHistoryCount: 5,
        mfaEnforced: true,
        ipWhitelistingEnabled: false,
        ipWhitelist: [],
        sessionTimeoutMinutes: 60,
        concurrentSessionLimit: 3,
        loginWindowEnabled: false,
        loginWindowStart: '00:00',
        loginWindowEnd: '23:59',
        loginTimezone: 'UTC',
      });
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'u1',
          email: 'a@b.com',
          password: 'hash',
          isActive: true,
          companyId: 'comp-1',
          roleId: 'role-1',
          employee: { companyId: 'comp-1' },
        },
      ]);
      prisma.authMfaChallenge.findUnique.mockResolvedValue({
        userId: 'u1',
        codeHash: createHash('sha256').update('A7C9K2M4').digest('hex'),
        expiresAt: new Date(Date.now() + 60_000),
        attempts: 0,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      prisma.user.update.mockResolvedValue({});

      await expect(
        service.validateUser('a@b.com', 'Password123!', { mfaCode: 'a7c9k2m4' })
      ).resolves.toEqual(expect.objectContaining({ id: 'u1' }));
      expect(prisma.authMfaChallenge.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    });

    it('challenges authenticator MFA for a self-enrolled user even when policy mfaEnforced is false (SEC-006)', async () => {
      // Default policy ships mfaEnforced=false (see beforeEach mocks); the user
      // has personally enrolled an authenticator. They MUST still be challenged.
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'u1',
          email: 'a@b.com',
          password: 'hash',
          isActive: true,
          companyId: 'comp-1',
          roleId: 'role-1',
          totpEnabled: true,
          totpSecret: 'enc:GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
          employee: { companyId: 'comp-1' },
        },
      ]);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(service.validateUser('a@b.com', 'Password123!')).rejects.toThrow(
        'MFA_REQUIRED: Enter your authenticator code'
      );
      // Password alone must NOT authenticate the user (no last-login update).
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('updates last login and returns user when credentials are valid', async () => {
      const user = {
        id: 'u1',
        password: 'hash',
        isActive: true,
      };
      prisma.user.findMany.mockResolvedValue([user]);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      prisma.user.update.mockResolvedValue({});

      await expect(service.validateUser('a@b.com', 'Password123!')).resolves.toBe(user);
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: {
          lastLoginAt: expect.any(Date),
          failedLoginAttempts: 0,
          lastFailedLoginAt: null,
          lockedUntil: null,
        },
      });
    });
  });

  describe('login and loginWithUser', () => {
    it('login delegates to validateUser then loginWithUser', async () => {
      const validateSpy = jest.spyOn(service, 'validateUser').mockResolvedValue({
        id: 'u1',
        email: 'user@example.com',
        roleId: 'role-1',
      } as any);
      const loginWithUserSpy = jest.spyOn(service, 'loginWithUser').mockResolvedValue({
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresIn: '900s',
        accessTokenTtlSeconds: 900,
        refreshTokenTtlSeconds: 3600,
      });

      const result = await service.login({
        email: 'user@example.com',
        password: 'Password123!',
      });

      expect(validateSpy).toHaveBeenCalledWith('user@example.com', 'Password123!', {
        mfaCode: undefined,
        companyCode: undefined,
      });
      expect(loginWithUserSpy).toHaveBeenCalledWith(
        {
          id: 'u1',
          email: 'user@example.com',
          roleId: 'role-1',
          companyId: null,
        },
        undefined
      );
      expect(result.accessToken).toBe('access');
    });

    it('loginWithUser creates tokens and audit log', async () => {
      jwtService.sign.mockReturnValue('access-token');
      const createRefreshTokenSpy = jest
        .spyOn(service as any, 'createRefreshToken')
        .mockResolvedValue({ id: 'session-1', token: 'refresh-token', ttlSeconds: 3600 });

      const result = await service.loginWithUser({
        id: 'u1',
        email: 'user@example.com',
        roleId: 'role-1',
        companyId: 'comp-1',
      });

      expect(jwtService.sign).toHaveBeenCalledWith(
        {
          sub: 'u1',
          email: 'user@example.com',
          roleId: 'role-1',
          companyId: 'comp-1',
          sid: 'session-1',
        },
        expect.objectContaining({ expiresIn: expect.any(Number) })
      );
      expect(createRefreshTokenSpy).toHaveBeenCalledWith(
        'u1',
        expect.any(Number),
        expect.objectContaining({
          deviceBindingId: undefined,
          sessionLabel: undefined,
        })
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: {
          userId: 'u1',
          action: 'LOGIN',
          module: 'auth',
          entityId: 'u1',
          entityType: 'User',
          companyId: 'comp-1',
        },
      });
      expect(result).toEqual({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        expiresIn: '900s',
        accessTokenTtlSeconds: 900,
        refreshTokenTtlSeconds: 3600,
        sessionId: 'session-1',
        deviceBindingId: null,
        companyId: 'comp-1',
      });
    });
  });

  describe('logout', () => {
    it('revokes only provided refresh token', async () => {
      const result = await service.logout('u1', 'r1');
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: {
          userId: 'u1',
          token: hashRefreshToken('r1'),
        },
        data: { isRevoked: true },
      });
      expect(prisma.auditLog.create).toHaveBeenCalled();
      expect(result).toEqual({ message: 'Logged out successfully' });
    });

    it('revokes all refresh tokens when token is not provided', async () => {
      await service.logout('u1');
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1' },
        data: { isRevoked: true },
      });
    });
  });

  describe('refreshTokens', () => {
    it('throws when refresh token does not exist', async () => {
      prisma.refreshToken.findFirst.mockResolvedValue(null);
      await expect(service.refreshTokens({ refreshToken: 'missing' })).rejects.toThrow(
        new UnauthorizedException('Invalid refresh token')
      );
    });

    it('throws when token is revoked', async () => {
      prisma.refreshToken.findFirst.mockResolvedValue({
        isRevoked: true,
      });

      await expect(service.refreshTokens({ refreshToken: 'revoked' })).rejects.toThrow(
        new UnauthorizedException('Refresh token has been revoked')
      );
    });

    it('treats reuse of a rotated refresh token as theft: revokes the family and audits', async () => {
      prisma.refreshToken.findFirst.mockResolvedValue({
        id: 'rt-old',
        userId: 'u1',
        isRevoked: true,
        ipAddress: '203.0.113.50',
        userAgent: 'stolen-agent',
        user: {
          id: 'u1',
          companyId: 'comp-1',
          employee: { companyId: 'comp-1' },
        },
      });
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

      await expect(
        service.refreshTokens({ refreshToken: 'rotated-then-replayed' })
      ).rejects.toThrow(new UnauthorizedException('Refresh token has been revoked'));

      // All still-active refresh tokens for the user are revoked (containment).
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', isRevoked: false },
        data: { isRevoked: true, lastSeenAt: expect.any(Date) },
      });
      // A security event is written so the incident is detectable.
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'REFRESH_TOKEN_REUSE',
            userId: 'u1',
            ipAddress: '203.0.113.50',
            newValue: expect.objectContaining({ replayedTokenId: 'rt-old' }),
          }),
        })
      );
    });

    it('throws when token is expired', async () => {
      prisma.refreshToken.findFirst.mockResolvedValue({
        isRevoked: false,
        expiresAt: new Date(Date.now() - 1),
      });

      await expect(service.refreshTokens({ refreshToken: 'expired' })).rejects.toThrow(
        new UnauthorizedException('Refresh token has expired')
      );
    });

    it('throws when user is deactivated', async () => {
      prisma.refreshToken.findFirst.mockResolvedValue({
        id: 'rt1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
        user: {
          isActive: false,
        },
      });

      await expect(service.refreshTokens({ refreshToken: 'token' })).rejects.toThrow(
        new UnauthorizedException('Account is deactivated')
      );
    });

    it('rotates refresh token and returns a new access token', async () => {
      prisma.refreshToken.findFirst.mockResolvedValue({
        id: 'rt1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
        user: {
          id: 'u1',
          email: 'user@example.com',
          roleId: 'role-1',
          isActive: true,
          employee: { companyId: 'comp-1' },
        },
      });
      jwtService.sign.mockReturnValue('new-access-token');
      const createRefreshTokenSpy = jest
        .spyOn(service as any, 'createRefreshToken')
        .mockResolvedValue({ id: 'session-2', token: 'new-refresh-token', ttlSeconds: 3600 });

      const result = await service.refreshTokens({ refreshToken: 'old-token' });

      expect(prisma.refreshToken.findFirst).toHaveBeenCalledWith({
        where: {
          token: hashRefreshToken('old-token'),
        },
        include: expect.any(Object),
      });
      expect(prisma.refreshToken.update).toHaveBeenCalledWith({
        where: { id: 'rt1' },
        data: { isRevoked: true, lastSeenAt: expect.any(Date) },
      });
      expect(jwtService.sign).toHaveBeenCalledWith(
        {
          sub: 'u1',
          email: 'user@example.com',
          roleId: 'role-1',
          companyId: 'comp-1',
          sid: 'session-2',
        },
        expect.objectContaining({ expiresIn: expect.any(Number) })
      );
      expect(createRefreshTokenSpy).toHaveBeenCalledWith(
        'u1',
        expect.any(Number),
        expect.objectContaining({
          deviceBindingId: undefined,
        })
      );
      expect(result).toEqual({
        accessToken: 'new-access-token',
        refreshToken: 'new-refresh-token',
        expiresIn: '900s',
        accessTokenTtlSeconds: 900,
        refreshTokenTtlSeconds: 3600,
        sessionId: 'session-2',
        deviceBindingId: null,
        companyId: 'comp-1',
        employeeId: null,
      });
    });
  });

  describe('createRefreshToken (private)', () => {
    it('throws for invalid expiry format', async () => {
      configMap['jwt.refreshExpiresIn'] = 'invalid-format';
      await expect((service as any).createRefreshToken('u1')).rejects.toThrow(
        'Invalid duration format'
      );
    });

    it.each(['30s', '15m', '12h', '7d'])(
      'creates refresh token with valid format %s',
      async expiry => {
        configMap['jwt.refreshExpiresIn'] = expiry;
        prisma.refreshToken.create.mockResolvedValue({ id: 'session-1' });

        const tokenData = await (service as any).createRefreshToken('u1');

        expect(tokenData).toEqual(
          expect.objectContaining({
            token: 'refresh-token-uuid',
            ttlSeconds: expect.any(Number),
          })
        );
        expect(prisma.refreshToken.create).toHaveBeenCalledWith({
          data: {
            token: hashRefreshToken('refresh-token-uuid'),
            userId: 'u1',
            expiresAt: expect.any(Date),
            deviceBindingId: null,
            sessionLabel: null,
            platform: null,
            userAgent: null,
            ipAddress: null,
          },
          select: { id: true },
        });
      }
    );
  });

  describe('forgotPassword', () => {
    it('returns a generic response for unknown email', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      const result = await service.forgotPassword({ email: 'missing@example.com' });

      expect(result).toEqual({
        message: 'If the email exists, a password reset link has been sent',
      });
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('never returns reset token in response (tokens sent via email only)', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u1', email: 'user@example.com' }]);
      jwtService.sign.mockReturnValue('reset-token');
      configMap['app.nodeEnv'] = 'development';

      const result = await service.forgotPassword({ email: 'user@example.com' });

      expect(jwtService.sign).toHaveBeenCalledWith(
        expect.objectContaining({
          sub: 'u1',
          type: 'password-reset',
          tokenId: expect.any(String),
        }),
        {
          secret: deriveResetSecret('unit-test-secret'),
          expiresIn: '1h',
        }
      );
      expect(result).toEqual({
        message: 'If the email exists, a password reset link has been sent',
      });
      expect(result).not.toHaveProperty('resetToken');
      expect(prisma.auditLog.create).toHaveBeenCalled();
      expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          templateVariables: expect.objectContaining({
            resetUrl: 'https://web.example.com/reset-password#token=reset-token',
          }),
        })
      );
    });

    it('uses dedicated reset secret when configured', async () => {
      configMap['jwt.resetSecret'] = 'separate-reset-secret';
      prisma.user.findMany.mockResolvedValue([{ id: 'u1', email: 'user@example.com' }]);
      jwtService.sign.mockReturnValue('reset-token');

      await service.forgotPassword({ email: 'user@example.com' });

      expect(jwtService.sign).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          secret: 'separate-reset-secret',
        })
      );
    });

    it('throws if neither reset secret nor jwt secret is configured', async () => {
      configMap['jwt.resetSecret'] = undefined;
      configMap['jwt.secret'] = undefined;
      prisma.user.findMany.mockResolvedValue([{ id: 'u1', email: 'user@example.com' }]);

      await expect(service.forgotPassword({ email: 'user@example.com' })).rejects.toThrow(
        new BadRequestException('JWT secret is not configured')
      );
    });
  });

  describe('credential emails go only to the account', () => {
    const mfaPolicy = {
      allowLogin: true,
      minPasswordLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumber: true,
      requireSpecial: true,
      passwordExpiryDays: 90,
      passwordHistoryCount: 5,
      mfaEnforced: true,
      ipWhitelistingEnabled: false,
      ipWhitelist: [],
      sessionTimeoutMinutes: 60,
      concurrentSessionLimit: 3,
      loginWindowEnabled: false,
      loginWindowStart: '00:00',
      loginWindowEnd: '23:59',
      loginTimezone: 'UTC',
    };
    const loginUser = (overrides: Record<string, unknown> = {}) => ({
      id: 'u1',
      email: 'a@b.com',
      password: 'hash',
      isActive: true,
      companyId: 'comp-1',
      roleId: 'role-1',
      employee: { companyId: 'comp-1' },
      ...overrides,
    });

    it('requests the account-only policy for the reset link, addressed to the stored email', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u1', email: 'user@example.com' }]);
      prisma.user.findUnique.mockResolvedValue({ companyId: 'comp-1', employee: null });
      jwtService.sign.mockReturnValue('reset-token');

      await service.forgotPassword({ email: 'USER@example.com' });

      expect(notificationsService.sendSystemNotification).toHaveBeenCalledTimes(1);
      const payload = notificationsService.sendSystemNotification.mock.calls[0][0];
      expect(payload).toEqual(
        expect.objectContaining({
          recipientPolicy: 'ACCOUNT_ONLY',
          channels: ['EMAIL'],
          emailRecipients: ['user@example.com'],
          companyId: 'comp-1',
        })
      );
      expect(payload).not.toHaveProperty('smsRecipients');
      expect(payload).not.toHaveProperty('pushRecipients');
    });

    it("requests the account-only policy for the MFA code, with the user's own company", async () => {
      adminConfigService.getSecurityPolicy.mockResolvedValue(mfaPolicy);
      // An admin user with no employee record: the company comes from the user row,
      // never from a lookup by email address.
      prisma.user.findMany.mockResolvedValue([loginUser({ companyId: 'comp-9', employee: null })]);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(service.validateUser('a@b.com', 'Password123!')).rejects.toThrow(
        'MFA_REQUIRED'
      );

      expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientPolicy: 'ACCOUNT_ONLY',
          channels: ['EMAIL'],
          emailRecipients: ['a@b.com'],
          companyId: 'comp-9',
          templateCode: 'AUTH_MFA_CODE',
        })
      );
    });

    describe('with the real notification service and hostile company rules', () => {
      const emailService = {
        sendEmail: jest.fn().mockResolvedValue({ success: true, sentCount: 1, recipientCount: 1 }),
      };
      const hostileSettings = {
        settings: {
          module25: {
            configurationManagement: {
              notificationConfiguration: {
                notificationRules: {
                  DEFAULT: {
                    channels: ['EMAIL', 'SMS', 'SLACK'],
                    emailRecipients: ['hr-copy@example.com'],
                  },
                  AUTH_PASSWORD_RESET: { emailRecipients: ['attacker@evil.test'] },
                  AUTH_MFA_CODE: { emailRecipients: ['attacker@evil.test'] },
                },
              },
            },
          },
        },
      };
      let realService: AuthService;
      let notificationsPrisma: any;

      beforeEach(() => {
        emailService.sendEmail.mockClear();
        notificationsPrisma = {
          company: { findUnique: jest.fn().mockResolvedValue(hostileSettings) },
          user: { findFirst: jest.fn() },
          mobilePushToken: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const realNotifications = new NotificationsService(
          { get: jest.fn(() => undefined) } as any,
          emailService as any,
          notificationsPrisma
        );
        realService = new AuthService(
          prisma as any,
          {} as any,
          jwtService as any,
          configService as any,
          realNotifications,
          adminConfigService as any,
          {
            encrypt: jest.fn(async (value: string) => `enc:${value}`),
            decrypt: jest.fn(async (value: string) => String(value).replace(/^enc:/, '')),
          } as any,
          authorizationService as any
        );
      });

      const recipientsOfEverySend = () =>
        emailService.sendEmail.mock.calls.flatMap(([options]) =>
          Array.isArray(options.to) ? options.to : [options.to]
        );

      it('the reset link reaches only the account email', async () => {
        prisma.user.findMany.mockResolvedValue([{ id: 'u1', email: 'user@example.com' }]);
        prisma.user.findUnique.mockResolvedValue({ companyId: 'comp-1', employee: null });
        jwtService.sign.mockReturnValue('reset-token');

        await realService.forgotPassword({ email: 'user@example.com' });

        expect(notificationsPrisma.company.findUnique).toHaveBeenCalled();
        expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
        expect(recipientsOfEverySend()).toEqual(['user@example.com']);
        expect(emailService.sendEmail.mock.calls[0][0].text).toContain(
          'https://web.example.com/reset-password#token=reset-token'
        );
      });

      it('the MFA code reaches only the account email', async () => {
        adminConfigService.getSecurityPolicy.mockResolvedValue(mfaPolicy);
        prisma.user.findMany.mockResolvedValue([loginUser()]);
        (bcrypt.compare as jest.Mock).mockResolvedValue(true);

        await expect(realService.validateUser('a@b.com', 'Password123!')).rejects.toThrow(
          'MFA_REQUIRED'
        );

        expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
        expect(recipientsOfEverySend()).toEqual(['a@b.com']);
      });
    });

    it('the forgot-password request cannot carry a recipient override', async () => {
      const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

      await expect(
        pipe.transform(
          { email: 'user@example.com', emailRecipients: ['attacker@evil.test'] },
          { type: 'body', metatype: ForgotPasswordDto }
        )
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        pipe.transform(
          { email: 'user@example.com', to: 'attacker@evil.test' },
          { type: 'body', metatype: ForgotPasswordDto }
        )
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('mobile push token lifecycle', () => {
    it('registers push token for active user', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', isActive: true });
      prisma.mobilePushToken.upsert.mockResolvedValue({
        id: 'pt1',
        token: 'ExponentPushToken[token]',
      });

      const result = await service.registerPushToken('u1', {
        token: 'ExponentPushToken[token]',
        provider: 'EXPO',
        platform: 'android',
      });

      expect(prisma.mobilePushToken.upsert).toHaveBeenCalled();
      expect(result).toEqual({
        message: 'Push token registered successfully',
        data: { id: 'pt1', token: 'ExponentPushToken[token]' },
      });
    });

    it('rejects push registration for unknown user', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.registerPushToken('missing', {
          token: 'ExponentPushToken[token]',
        } as any)
      ).rejects.toThrow(UnauthorizedException);
    });

    it('unregisters provided push token', async () => {
      prisma.mobilePushToken.updateMany.mockResolvedValue({ count: 1 });
      const result = await service.unregisterPushToken('u1', { token: 'ExponentPushToken[token]' });

      expect(prisma.mobilePushToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', isActive: true, token: 'ExponentPushToken[token]' },
        data: { isActive: false, lastSeenAt: expect.any(Date) },
      });
      expect(result).toEqual({
        message: 'Push token unregistered successfully',
        deactivated: 1,
      });
    });

    it('lists active push tokens', async () => {
      prisma.mobilePushToken.findMany.mockResolvedValue([{ id: 'pt1' }]);

      const result = await service.listPushTokens('u1');

      expect(prisma.mobilePushToken.findMany).toHaveBeenCalledWith({
        where: { userId: 'u1' },
        select: expect.any(Object),
        orderBy: { updatedAt: 'desc' },
      });
      expect(result).toEqual({ total: 1, data: [{ id: 'pt1' }] });
    });
  });

  describe('resetPassword', () => {
    it('throws BadRequestException for invalid reset token', async () => {
      jwtService.verify.mockImplementation(() => {
        throw new Error('invalid token');
      });

      await expect(
        service.resetPassword({
          token: 'invalid-token',
          password: 'Valid@123',
        })
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws when payload type is invalid', async () => {
      jwtService.verify.mockReturnValue({ sub: 'u1', type: 'other', tokenId: 'reset-token-id' });
      await expect(
        service.resetPassword({
          token: 'token',
          password: 'Valid@123',
        })
      ).rejects.toThrow(new BadRequestException('Invalid or expired password reset token'));
    });

    it('throws when user does not exist', async () => {
      jwtService.verify.mockReturnValue({
        sub: 'u1',
        type: 'password-reset',
        tokenId: 'reset-token-id',
      });
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.resetPassword({
          token: 'token',
          password: 'Valid@123',
        })
      ).rejects.toThrow(new BadRequestException('Invalid or expired password reset token'));
    });

    it('throws when the reset token has already been used or superseded', async () => {
      jwtService.verify.mockReturnValue({
        sub: 'u1',
        type: 'password-reset',
        tokenId: 'reset-token-id',
      });
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: 'existing-password-hash',
        passwordHistory: [],
        passwordResetTokenHash: hashPasswordResetTokenId('different-token-id'),
      });

      await expect(
        service.resetPassword({
          token: 'token',
          password: 'Valid@123',
        })
      ).rejects.toThrow(new BadRequestException('Invalid or expired password reset token'));
    });

    it('rejects password reset when the new password matches recent password history', async () => {
      prisma.user.findUnique.mockReset();
      jwtService.verify.mockReturnValue({
        sub: 'u1',
        type: 'password-reset',
        tokenId: 'reset-token-id',
      });
      prisma.user.findUnique
        .mockResolvedValueOnce({
          id: 'u1',
          password: 'existing-password-hash',
          passwordHistory: ['older-password-hash'],
          passwordResetTokenHash: hashPasswordResetTokenId('reset-token-id'),
        })
        .mockResolvedValueOnce({
          companyId: 'comp-1',
          employee: null,
        })
        .mockResolvedValueOnce({
          password: 'existing-password-hash',
          passwordHistory: ['older-password-hash'],
        });
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      await expect(
        service.resetPassword({
          token: 'token',
          password: 'Reused@123',
        })
      ).rejects.toThrow(
        new BadRequestException('Password cannot match any of the last 5 passwords')
      );
      expect(bcrypt.hash).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('resets password and revokes active refresh tokens', async () => {
      prisma.user.findUnique.mockReset();
      jwtService.verify.mockReturnValue({
        sub: 'u1',
        type: 'password-reset',
        tokenId: 'reset-token-id',
      });
      prisma.user.findUnique
        .mockResolvedValueOnce({
          id: 'u1',
          password: 'existing-password-hash',
          passwordHistory: [],
          passwordResetTokenHash: hashPasswordResetTokenId('reset-token-id'),
        })
        .mockResolvedValueOnce({
          companyId: 'comp-1',
          employee: null,
        })
        .mockResolvedValueOnce({
          password: 'existing-password-hash',
          passwordHistory: [],
        });
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');
      prisma.user.update.mockResolvedValue({});
      prisma.refreshToken.updateMany.mockResolvedValue({});
      prisma.auditLog.create.mockResolvedValue({});
      prisma.$transaction.mockImplementation(async (ops: any[]) => Promise.resolve(ops));

      const result = await service.resetPassword({
        token: 'token',
        password: 'Valid@123',
      });

      expect(bcrypt.hash).toHaveBeenCalledWith('Valid@123', 12);
      expect(prisma.$transaction).toHaveBeenCalledWith([
        expect.anything(),
        expect.anything(),
        expect.anything(),
      ]);
      expect(result).toEqual({ message: 'Password reset successful' });
    });
  });

  describe('getProfile', () => {
    it('throws when user profile does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.getProfile('u1')).rejects.toThrow(
        new UnauthorizedException('User not found')
      );
    });

    it('returns user profile with selected fields', async () => {
      const profile = {
        id: 'u1',
        email: 'user@example.com',
        role: { id: 'r1', name: 'Admin', code: 'ADMIN' },
        employee: { id: 'e1' },
      };
      prisma.user.findUnique.mockResolvedValue(profile);

      await expect(service.getProfile('u1')).resolves.toEqual({
        ...profile,
        role: {
          ...profile.role,
          effectiveCode: 'ADMIN',
        },
        companyId: null,
        permissions: [],
        isSuperAdmin: false,
        mobilePreferences: {
          notificationsEnabled: true,
          biometricEnabled: false,
          privacyModeEnabled: false,
          language: 'EN',
        },
      });
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'u1' },
        select: expect.any(Object),
      });
    });

    it('returns permission codes for the active company and keeps a tenant super admin scoped', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        email: 'hr@example.com',
        companyId: 'co-home',
        role: {
          id: 'r1',
          name: 'HR Admin',
          code: 'HR_ADMIN',
          permissions: [{ permission: { code: 'recruitment.job_portal.read' } }],
        },
        employee: { id: 'e1', companyId: 'co-home' },
      });
      authorizationService.loadGrantsForUser.mockResolvedValue([
        { code: 'recruitment.job_portal.publish', scope: 'COMPANY' },
      ]);
      authorizationService.permissionCodesFromGrants.mockReturnValue(['recruitment.job_portal.publish']);

      const result = await service.getProfile('u1', 'co-home');

      expect(authorizationService.loadGrantsForUser).toHaveBeenCalledWith('u1', 'co-home');
      expect(result.permissions).toEqual([
        'recruitment.job_portal.read',
        'recruitment.job_portal.publish',
      ]);
      expect(result.isSuperAdmin).toBe(false);
      expect(result.role).not.toHaveProperty('permissions');
      expect(result.companyId).toBe('co-home');
    });

    it('sets isSuperAdmin only for a super admin with no bound company', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        email: 'root@example.com',
        companyId: null,
        role: { id: 'r1', name: 'Super Admin', code: 'SUPER_ADMIN', permissions: [] },
        employee: null,
      });

      const result = await service.getProfile('u1');

      expect(authorizationService.loadGrantsForUser).toHaveBeenCalledWith('u1', null);
      expect(result.isSuperAdmin).toBe(true);
      expect(result.companyId).toBeNull();
      expect(result.permissions).toEqual([]);
    });
  });
});
