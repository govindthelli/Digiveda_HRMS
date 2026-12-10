import { ExecutionContext, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DistributedRateLimitGuard } from './distributed-rate-limit.guard';
import {
  DistributedRateLimitService,
  DistributedRateLimitUnavailableError,
} from '../services/distributed-rate-limit.service';

describe('DistributedRateLimitGuard', () => {
  let guard: DistributedRateLimitGuard;
  const configService = {
    get: jest.fn(),
  };
  const distributedRateLimitService = {
    increment: jest.fn(),
  };
  const prisma = {
    refreshToken: {
      findFirst: jest.fn(),
    },
  };

  beforeEach(() => {
    configService.get.mockImplementation((name: string) => {
      const values: Record<string, string> = {
        RATE_LIMIT_LIMIT: '100',
        RATE_LIMIT_TTL: '60000',
        AUTH_RATE_LIMIT_LIMIT: '5',
        AUTH_RATE_LIMIT_TTL: '60000',
        SSO_RATE_LIMIT_LIMIT: '10',
        SSO_RATE_LIMIT_TTL: '60000',
        DOCUMENT_SHARE_RATE_LIMIT_LIMIT: '20',
        DOCUMENT_SHARE_RATE_LIMIT_TTL: '60000',
        EMPLOYEE_DIRECTORY_RATE_LIMIT_LIMIT: '60',
        EMPLOYEE_DIRECTORY_RATE_LIMIT_TTL: '60000',
        CALENDAR_FEED_RATE_LIMIT_LIMIT: '20',
        CALENDAR_FEED_RATE_LIMIT_TTL: '60000',
      };
      return values[name];
    });
    distributedRateLimitService.increment.mockReset();
    prisma.refreshToken.findFirst.mockReset().mockResolvedValue(null);
    guard = new DistributedRateLimitGuard(
      configService as unknown as ConfigService,
      distributedRateLimitService as unknown as DistributedRateLimitService,
      prisma as never
    );
  });

  function createContext(
    requestOverrides?: Partial<{
      user: { id?: string };
      ip: string;
      originalUrl: string;
      url: string;
      method: string;
      cookies: Record<string, unknown>;
      body: Record<string, unknown>;
    }>
  ) {
    const headers = new Map<string, string>();
    const request = {
      user: requestOverrides?.user,
      ip: requestOverrides?.ip || '127.0.0.1',
      originalUrl: requestOverrides?.originalUrl || '/employees',
      url: requestOverrides?.url || '/employees',
      method: requestOverrides?.method || 'GET',
      cookies: requestOverrides?.cookies,
      body: requestOverrides?.body,
    };
    const response = {
      setHeader: jest.fn((name: string, value: string) => {
        headers.set(name, value);
      }),
    };

    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;

    return { context, request, response, headers };
  }

  it('applies the default distributed limit using the request IP when no user is present', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 1,
      resetAt: Date.now() + 60000,
    });
    const { context, response } = createContext({
      ip: '::ffff:203.0.113.10',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
      'default',
      'ip:203.0.113.10',
      60000,
      { consistency: 'soft' }
    );
    expect(response.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', '100');
    expect(response.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', '99');
  });

  it('uses the authenticated user id for actor scoping', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 2,
      resetAt: Date.now() + 60000,
    });
    const { context } = createContext({
      user: { id: 'user-123' },
      originalUrl: '/reports',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
      'default',
      'user:user-123',
      60000,
      { consistency: 'soft' }
    );
  });

  it('uses the tighter auth policy for sensitive auth endpoints', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 3,
      resetAt: Date.now() + 60000,
    });
    const { context } = createContext({
      originalUrl: '/api/v1/auth/login',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
      'auth',
      'ip:127.0.0.1',
      60000,
      { consistency: 'hard' }
    );
  });

  it('uses a strict document-share policy for public shared downloads', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 1,
      resetAt: Date.now() + 60000,
    });
    const { context } = createContext({
      originalUrl: '/api/v1/documents/shared/token/file',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
      'documents-share',
      'ip:127.0.0.1',
      60000,
      { consistency: 'hard' }
    );
  });

  it('uses a scoped employee-directory policy for directory traffic', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 1,
      resetAt: Date.now() + 60000,
    });
    const { context } = createContext({
      user: { id: 'user-123' },
      originalUrl: '/api/v1/employees/directory?companyId=company-1',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
      'employee-directory',
      'user:user-123',
      60000,
      { consistency: 'soft' }
    );
  });

  it('uses a strict linkedin-feed policy for the public XML feed', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 1,
      resetAt: Date.now() + 60000,
    });
    const { context, response } = createContext({
      originalUrl: '/api/v1/job-portals/linkedin/feed/feed-token.xml',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
      'linkedin-feed',
      'ip:127.0.0.1',
      60000,
      { consistency: 'hard' }
    );
    expect(response.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', '20');
  });

  it('uses a strict calendar-feed policy for the public iCalendar feed', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 1,
      resetAt: Date.now() + 60000,
    });
    const { context, response } = createContext({
      originalUrl: '/api/v1/calendar-feeds/feed.ics?token=feed-token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
      'calendar-feed',
      'ip:127.0.0.1',
      60000,
      { consistency: 'hard' }
    );
    expect(response.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', '20');
  });

  it('uses a higher auth fallback limit outside production when no auth env override exists', async () => {
    configService.get.mockImplementation((name: string) => {
      const values: Record<string, string | undefined> = {
        NODE_ENV: 'development',
        RATE_LIMIT_LIMIT: '100',
        RATE_LIMIT_TTL: '60000',
        AUTH_RATE_LIMIT_LIMIT: undefined,
        AUTH_RATE_LIMIT_TTL: '60000',
        SSO_RATE_LIMIT_LIMIT: '10',
        SSO_RATE_LIMIT_TTL: '60000',
      };
      return values[name];
    });
    distributedRateLimitService.increment.mockResolvedValue({
      count: 1,
      resetAt: Date.now() + 60000,
    });
    const { context, response } = createContext({
      originalUrl: '/api/v1/auth/login',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(response.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', '50');
  });

  it('bypasses health and metrics requests', async () => {
    const { context } = createContext({
      originalUrl: '/api/v1/health/live',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(distributedRateLimitService.increment).not.toHaveBeenCalled();
  });

  it('throws too many requests when the distributed counter exceeds the limit', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 6,
      resetAt: Date.now() + 30000,
    });
    const { context, response } = createContext({
      originalUrl: '/api/v1/auth/reset-password',
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(HttpException);

    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
  });

  it('returns 503 when a hard distributed limiter is unavailable', async () => {
    distributedRateLimitService.increment.mockRejectedValue(
      new DistributedRateLimitUnavailableError('auth', 'Redis unavailable', 'hard', false)
    );
    const { context } = createContext({
      originalUrl: '/api/v1/auth/login',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 503,
      response: 'Request throttling is temporarily unavailable',
    });
  });

  it('allows requests to continue when the soft distributed limiter degrades safely', async () => {
    distributedRateLimitService.increment.mockResolvedValue({
      count: 1,
      resetAt: Date.now() + 30000,
    });
    const { context, response } = createContext({
      originalUrl: '/api/v1/employees',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(response.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', '100');
    expect(response.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', '99');
  });

  describe('/auth/refresh keying', () => {
    // Routine session renewal used to consume the shared per-IP login budget, so a
    // whole office behind one NAT contended for 5/min.
    it('keys a recognised refresh token by its owner, not the caller IP', async () => {
      distributedRateLimitService.increment.mockResolvedValue({
        count: 1,
        resetAt: Date.now() + 60000,
      });
      prisma.refreshToken.findFirst.mockResolvedValue({ userId: 'user-42' });
      const { context } = createContext({
        originalUrl: '/api/v1/auth/refresh',
        url: '/api/v1/auth/refresh',
        method: 'POST',
        ip: '203.0.113.10',
        cookies: { refreshToken: 'a-real-opaque-token' },
      });

      await expect(guard.canActivate(context)).resolves.toBe(true);

      expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
        'auth-refresh',
        'refresh-user:user-42',
        60000,
        expect.objectContaining({ consistency: 'hard' })
      );
      // Looked up by SHA-256 of the presented value, never the raw token.
      expect(prisma.refreshToken.findFirst.mock.calls[0][0].where.token).toMatch(/^[0-9a-f]{64}$/);
    });

    // The brute-force boundary: if an unknown token got its own bucket, an attacker
    // would have an unlimited budget by varying the value each attempt.
    it('falls back to the IP key when the token is not a stored one', async () => {
      distributedRateLimitService.increment.mockResolvedValue({
        count: 1,
        resetAt: Date.now() + 60000,
      });
      prisma.refreshToken.findFirst.mockResolvedValue(null);
      const { context } = createContext({
        originalUrl: '/api/v1/auth/refresh',
        url: '/api/v1/auth/refresh',
        method: 'POST',
        ip: '203.0.113.10',
        cookies: { refreshToken: 'a-guessed-token' },
      });

      await expect(guard.canActivate(context)).resolves.toBe(true);

      expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
        'auth-refresh',
        'ip:203.0.113.10',
        60000,
        expect.objectContaining({ consistency: 'hard' })
      );
    });

    it('falls back to the IP key when no token is presented at all', async () => {
      distributedRateLimitService.increment.mockResolvedValue({
        count: 1,
        resetAt: Date.now() + 60000,
      });
      const { context } = createContext({
        originalUrl: '/api/v1/auth/refresh',
        url: '/api/v1/auth/refresh',
        method: 'POST',
        ip: '203.0.113.10',
      });

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(prisma.refreshToken.findFirst).not.toHaveBeenCalled();
      expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
        'auth-refresh',
        'ip:203.0.113.10',
        60000,
        expect.objectContaining({ consistency: 'hard' })
      );
    });

    it('leaves /auth/login on the shared per-IP credential-guessing budget', async () => {
      distributedRateLimitService.increment.mockResolvedValue({
        count: 1,
        resetAt: Date.now() + 60000,
      });
      const { context } = createContext({
        originalUrl: '/api/v1/auth/login',
        url: '/api/v1/auth/login',
        method: 'POST',
        ip: '203.0.113.10',
        body: { refreshToken: 'irrelevant-here' },
      });

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(distributedRateLimitService.increment).toHaveBeenCalledWith(
        'auth',
        'ip:203.0.113.10',
        60000,
        expect.objectContaining({ consistency: 'hard' })
      );
    });
  });
});
