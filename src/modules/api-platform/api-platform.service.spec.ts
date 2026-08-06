import { HttpException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ApiPlatformService } from './api-platform.service';
import { RateLimitUnit } from './dto';

describe('ApiPlatformService', () => {
  let service: ApiPlatformService;

  const prisma = {
    $transaction: jest.fn((operations: any) =>
      Array.isArray(operations) ? Promise.all(operations) : operations(prisma)
    ),
    company: {
      findUnique: jest.fn(),
    },
    apiKey: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    apiKeyUsageLog: {
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      aggregate: jest.fn(),
      groupBy: jest.fn(),
    },
    $queryRaw: jest.fn(),
    apiOauthAccessToken: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.apiOauthAccessToken.findUnique.mockResolvedValue(null);
    prisma.apiOauthAccessToken.deleteMany.mockResolvedValue({ count: 0 });
    prisma.apiOauthAccessToken.upsert.mockResolvedValue({ id: 'oauth-record-1' });
    service = new ApiPlatformService(prisma as any);
  });

  it('creates API key with keyPrefix and returns plaintext key once', async () => {
    prisma.company.findUnique.mockResolvedValue({ id: 'company-1' });
    prisma.apiKey.create.mockImplementation(async ({ data }: any) => ({
      id: 'key-1',
      name: data.name,
      description: data.description,
      companyId: data.companyId,
      environment: data.environment,
      scopes: data.scopes,
      ipWhitelist: data.ipWhitelist,
      rateLimit: data.rateLimit,
      rateLimitUnit: data.rateLimitUnit,
      expiresAt: data.expiresAt,
      isActive: true,
      createdAt: new Date('2026-02-01T00:00:00.000Z'),
    }));

    const result = await service.createKey({
      name: 'Production key',
      companyId: 'company-1',
      scopes: ['employees:read'],
      rateLimit: 1000,
      rateLimitUnit: RateLimitUnit.HOUR,
    });

    expect(prisma.apiKey.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          keyHash: expect.any(String),
          keyPrefix: expect.any(String),
          companyId: 'company-1',
          environment: 'PRODUCTION',
        }),
      })
    );
    expect(result.apiKey).toContain('hrms_k8x_');
    expect(result.warning).toContain('Store this API key securely');
  });

  it('throws NotFoundException when creating key for missing company', async () => {
    prisma.company.findUnique.mockResolvedValue(null);

    await expect(
      service.createKey({
        name: 'Invalid',
        companyId: 'missing-company',
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('applies expired filters in findAll based on includeExpired flag', async () => {
    prisma.apiKey.findMany.mockResolvedValue([{ id: 'key-1' }]);

    const withoutExpired = await service.findAll({
      companyId: 'company-1',
      isActive: true,
      includeExpired: false,
    });

    const withExpired = await service.findAll({
      companyId: 'company-1',
      includeExpired: true,
    });

    expect(withoutExpired.total).toBe(1);
    expect(withExpired.total).toBe(1);

    expect(prisma.apiKey.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          isActive: true,
          OR: expect.any(Array),
        }),
      })
    );
    expect(prisma.apiKey.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('finds one key and sets expired flag', async () => {
    prisma.apiKey.findUnique
      .mockResolvedValueOnce({
        id: 'key-1',
        name: 'Primary',
        expiresAt: new Date(Date.now() - 60_000),
      })
      .mockResolvedValueOnce(null);

    const found = await service.findOne('key-1');
    expect(found.isExpired).toBe(true);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('updates and removes key with existence checks', async () => {
    prisma.apiKey.findUnique
      .mockResolvedValueOnce({ id: 'key-1' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'key-1' })
      .mockResolvedValueOnce(null);
    prisma.apiKey.update.mockResolvedValue({ id: 'key-1', name: 'Updated' });
    prisma.apiKey.delete.mockResolvedValue({ id: 'key-1' });

    const updated = await service.update('key-1', { name: 'Updated' } as any);
    expect(updated.id).toBe('key-1');

    await expect(service.update('missing', { name: 'x' } as any)).rejects.toBeInstanceOf(
      NotFoundException
    );

    const removed = await service.remove('key-1');
    expect(removed.message).toContain('revoked');

    await expect(service.remove('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rotates and toggles key status', async () => {
    prisma.apiKey.findUnique
      .mockResolvedValueOnce({ id: 'key-1', isActive: true })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'key-1', isActive: true })
      .mockResolvedValueOnce(null);

    prisma.apiKey.update
      .mockResolvedValueOnce({ id: 'key-1', name: 'Primary' })
      .mockResolvedValueOnce({ id: 'key-1', name: 'Primary', isActive: false });

    const rotated = await service.rotateKey('key-1');
    expect(rotated.apiKey).toContain('hrms_k8x_');

    await expect(service.rotateKey('missing')).rejects.toBeInstanceOf(NotFoundException);

    const toggled = await service.toggleActive('key-1');
    expect(toggled.isActive).toBe(false);

    await expect(service.toggleActive('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('builds usage stats from database aggregates', async () => {
    prisma.apiKey.findUnique.mockResolvedValue({ id: 'key-1', name: 'Primary key' });
    // total requests + average duration
    prisma.apiKeyUsageLog.aggregate.mockResolvedValue({
      _count: { _all: 2 },
      _avg: { duration: 210 },
    });
    // successful (2xx) request count
    prisma.apiKeyUsageLog.count.mockResolvedValue(1);
    // groupBy is used for top endpoints then error breakdown
    prisma.apiKeyUsageLog.groupBy
      .mockResolvedValueOnce([{ method: 'GET', path: '/employees', _count: { _all: 2 } }])
      .mockResolvedValueOnce([{ statusCode: 500, _count: { _all: 1 } }]);
    // per-day and per-hour raw bucket queries
    prisma.$queryRaw.mockResolvedValue([]);

    const result = await service.getUsageStats('key-1', 30);

    expect(result.summary.totalRequests).toBe(2);
    expect(result.summary.successfulRequests).toBe(1);
    expect(result.summary.failedRequests).toBe(1);
    expect(result.summary.avgResponseTime).toBe(210);
    expect(result.topEndpoints[0].endpoint).toBe('GET /employees');
    expect(result.errorBreakdown[0]).toEqual({ statusCode: 500, count: 1 });
  });

  it('gets usage logs with limit and handles missing key', async () => {
    prisma.apiKey.findUnique
      .mockResolvedValueOnce({ id: 'key-1', name: 'Primary' })
      .mockResolvedValueOnce(null);
    prisma.apiKeyUsageLog.findMany.mockResolvedValue([{ id: 'log-1' }]);

    const result = await service.getUsageLogs('key-1', 10);
    expect(result.total).toBe(1);
    expect(result.limit).toBe(10);

    await expect(service.getUsageLogs('missing', 10)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns scope catalog', () => {
    const result = service.getAvailableScopes();

    expect(result.modules.employees.name).toBe('Employees');
    expect(result.modules.benefits.name).toBe('Benefits');
    expect(result.allScopes).toContain('employees:read');
    expect(result.allScopes).toContain('benefits:read');
    expect(result.allScopes).toContain('reports:export');
  });

  it('computes rate limit status for minute/hour/day windows', async () => {
    prisma.apiKey.findUnique
      .mockResolvedValueOnce({
        id: 'k1',
        name: 'K1',
        rateLimit: 100,
        rateLimitUnit: RateLimitUnit.MINUTE,
      })
      .mockResolvedValueOnce({
        id: 'k2',
        name: 'K2',
        rateLimit: 50,
        rateLimitUnit: RateLimitUnit.HOUR,
      })
      .mockResolvedValueOnce({
        id: 'k3',
        name: 'K3',
        rateLimit: 10,
        rateLimitUnit: RateLimitUnit.DAY,
      })
      .mockResolvedValueOnce(null);

    prisma.apiKeyUsageLog.count
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce(50)
      .mockResolvedValueOnce(3);

    const minute = await service.getRateLimitStatus('k1');
    const hour = await service.getRateLimitStatus('k2');
    const day = await service.getRateLimitStatus('k3');

    expect(minute.rateLimit.remaining).toBe(80);
    expect(hour.rateLimit.remaining).toBe(0);
    expect(hour.rateLimit.isLimited).toBe(true);
    expect(day.rateLimit.remaining).toBe(7);

    await expect(service.getRateLimitStatus('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('resets rate limit and handles missing key', async () => {
    prisma.apiKey.findUnique
      .mockResolvedValueOnce({ id: 'k1', name: 'K1' })
      .mockResolvedValueOnce(null);

    const reset = await service.resetRateLimit('k1');
    expect(reset.message).toContain('reset successfully');

    await expect(service.resetRateLimit('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('logs usage and swallows internal logging errors', async () => {
    prisma.apiKeyUsageLog.create.mockResolvedValue({ id: 'log-1' });
    prisma.apiKey.update.mockResolvedValue({ id: 'key-1' });

    await service.logUsage({
      apiKeyId: 'key-1',
      method: 'GET',
      path: '/employees',
      statusCode: 200,
      duration: 120,
    });

    expect(prisma.apiKeyUsageLog.create).toHaveBeenCalled();
    expect(prisma.apiKeyUsageLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          method: 'GET',
        }),
      })
    );
    expect(prisma.apiKey.update).toHaveBeenCalled();

    prisma.apiKeyUsageLog.create.mockRejectedValueOnce(new Error('db-down'));

    await expect(
      service.logUsage({
        apiKeyId: 'key-1',
        method: 'POST',
        path: '/employees',
        statusCode: 500,
      })
    ).resolves.toBeUndefined();
  });

  it('normalizes unknown HTTP verbs before logging usage', async () => {
    prisma.apiKeyUsageLog.create.mockResolvedValue({ id: 'log-2' });
    prisma.apiKey.update.mockResolvedValue({ id: 'key-1' });

    await service.logUsage({
      apiKeyId: 'key-1',
      method: 'custom-verb',
      path: '/employees',
      statusCode: 200,
    });

    expect(prisma.apiKeyUsageLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          method: 'OTHER',
        }),
      })
    );
  });

  it('covers helper key generation and hashing format', () => {
    const key = (service as any).generateApiKey();
    const hash = (service as any).hashKey('sample-key');

    expect(key.startsWith('hrms_k8x_')).toBe(true);
    expect(key.length).toBeGreaterThan(20);
    expect(hash).toHaveLength(64);
  });

  it('issues, introspects, and revokes OAuth tokens', async () => {
    prisma.apiKey.findUnique.mockResolvedValue({
      id: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read', 'attendance:read'],
      ipWhitelist: ['10.0.0.1'],
      isActive: true,
      expiresAt: null,
    });
    prisma.apiKeyUsageLog.create.mockResolvedValue({ id: 'log-1' });
    prisma.apiKey.update.mockResolvedValue({ id: 'key-1' });
    prisma.apiOauthAccessToken.deleteMany.mockResolvedValue({ count: 1 });

    const issued = await service.issueOauthToken(
      {
        grantType: 'client_credentials',
        apiKey: 'hrms_k8x_test_key_material',
        scope: 'employees:read',
      },
      { ipAddress: '10.0.0.1', userAgent: 'jest' }
    );

    expect(issued.token_type).toBe('Bearer');
    expect(issued.scope).toBe('employees:read');
    expect(prisma.apiOauthAccessToken.upsert).toHaveBeenCalled();

    const owner = { apiKeyId: 'key-1', isSuperAdmin: false };
    const tokenRecord = {
      tokenHash: 'hash',
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
      issuedAt: new Date(Date.now() - 1_000),
      expiresAt: new Date(Date.now() + 60_000),
      ipAddress: '10.0.0.1',
      userAgent: 'jest',
    };
    // introspect (owner), revoke lookup (owner), final introspect (revoked → null)
    prisma.apiOauthAccessToken.findUnique
      .mockResolvedValueOnce(tokenRecord)
      .mockResolvedValueOnce(tokenRecord)
      .mockResolvedValueOnce(null);

    const introspected = await service.introspectOauthToken(issued.access_token, owner);
    expect(introspected.active).toBe(true);
    expect(introspected.api_key_id).toBe('key-1');
    expect(introspected.environment).toBe('PRODUCTION');

    const revoked = await service.revokeOauthToken(issued.access_token, owner);
    expect(revoked.revoked).toBe(true);
    expect(revoked.previouslyActive).toBe(true);
    await expect(service.introspectOauthToken(issued.access_token, owner)).resolves.toEqual({
      active: false,
    });
  });

  it('hides token details and skips revocation for non-owning callers', async () => {
    const tokenRecord = {
      tokenHash: 'hash',
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
      issuedAt: new Date(Date.now() - 1_000),
      expiresAt: new Date(Date.now() + 60_000),
      ipAddress: '10.0.0.1',
      userAgent: 'jest',
    };
    prisma.apiOauthAccessToken.findUnique.mockResolvedValue(tokenRecord);

    const stranger = { apiKeyId: 'key-other', isSuperAdmin: false };

    await expect(service.introspectOauthToken('hrms_oauth_token', stranger)).resolves.toEqual({
      active: false,
    });

    const revoked = await service.revokeOauthToken('hrms_oauth_token', stranger);
    expect(revoked).toEqual({ revoked: true, previouslyActive: false });
    expect(prisma.apiOauthAccessToken.deleteMany).not.toHaveBeenCalled();

    // A super-admin caller is authorized even without a matching apiKeyId.
    const introspectedBySuperAdmin = await service.introspectOauthToken('hrms_oauth_token', {
      isSuperAdmin: true,
    });
    expect(introspectedBySuperAdmin.active).toBe(true);
    expect(introspectedBySuperAdmin.api_key_id).toBe('key-1');
  });

  it('rejects oauth token request when environment does not match api key', async () => {
    prisma.apiKey.findUnique.mockResolvedValue({
      id: 'key-1',
      companyId: 'company-1',
      environment: 'SANDBOX',
      scopes: ['employees:read'],
      ipWhitelist: [],
      isActive: true,
      expiresAt: null,
    });

    await expect(
      service.issueOauthToken({
        grantType: 'client_credentials',
        apiKey: 'hrms_k8x_test_key_material',
        environment: 'PRODUCTION' as any,
      })
    ).rejects.toThrow('environment mismatch');
  });

  it('returns sandbox environment metadata', () => {
    const result = service.getSandboxEnvironment('company-1');

    expect(result.environment).toBe('SANDBOX');
    expect(result.companyId).toBe('company-1');
    expect(result.endpoints.oauthToken).toContain('/api-platform/oauth/token');
  });

  it('rejects disallowed OAuth scope requests', async () => {
    prisma.apiKey.findUnique.mockResolvedValue({
      id: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
      ipWhitelist: [],
      isActive: true,
      expiresAt: null,
    });

    await expect(
      service.issueOauthToken({
        grantType: 'client_credentials',
        apiKey: 'hrms_k8x_test_key_material',
        scope: 'employees:write',
      })
    ).rejects.toThrow('Requested scopes are not allowed');
  });

  it('authenticates API keys and enforces request rate limit', async () => {
    prisma.apiKey.findUnique
      .mockResolvedValueOnce({
        id: 'key-1',
        name: 'Primary',
        companyId: 'company-1',
        environment: 'PRODUCTION',
        scopes: ['employees:read'],
        ipWhitelist: [],
        isActive: true,
        expiresAt: null,
        rateLimit: 2,
        rateLimitUnit: RateLimitUnit.HOUR,
      })
      .mockResolvedValueOnce({
        id: 'key-1',
        name: 'Primary',
        companyId: 'company-1',
        environment: 'PRODUCTION',
        scopes: ['employees:read'],
        ipWhitelist: [],
        isActive: true,
        expiresAt: null,
        rateLimit: 2,
        rateLimitUnit: RateLimitUnit.HOUR,
      });
    prisma.apiKeyUsageLog.count.mockResolvedValueOnce(1).mockResolvedValueOnce(2);

    const success = await service.authenticateApiKey('hrms_k8x_test_key_material', {
      ipAddress: '127.0.0.1',
    });
    expect(success.authType).toBe('api_key');
    expect(success.apiKeyId).toBe('key-1');

    await expect(
      service.authenticateApiKey('hrms_k8x_test_key_material', {
        ipAddress: '127.0.0.1',
      })
    ).rejects.toBeInstanceOf(HttpException);

    prisma.apiKey.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.authenticateApiKey('hrms_k8x_invalid', {
        ipAddress: '127.0.0.1',
      })
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('authenticates OAuth bearer tokens and rejects invalid ones', async () => {
    const token = 'hrms_oauth_valid_token';
    prisma.apiOauthAccessToken.findUnique.mockResolvedValueOnce({
      token,
      apiKeyId: 'key-1',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      ipAddress: null,
      userAgent: null,
    });

    prisma.apiKey.findUnique.mockResolvedValueOnce({
      id: 'key-1',
      name: 'Primary',
      companyId: 'company-1',
      environment: 'PRODUCTION',
      scopes: ['employees:read'],
      ipWhitelist: [],
      isActive: true,
      expiresAt: null,
      rateLimit: 10,
      rateLimitUnit: RateLimitUnit.HOUR,
    });
    prisma.apiKeyUsageLog.count.mockResolvedValueOnce(0);

    const identity = await service.authenticateOauthAccessToken(token, {
      ipAddress: '127.0.0.1',
    });
    expect(identity.authType).toBe('oauth');
    expect(identity.apiKeyId).toBe('key-1');

    await expect(
      service.authenticateOauthAccessToken('hrms_oauth_missing', {
        ipAddress: '127.0.0.1',
      })
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
