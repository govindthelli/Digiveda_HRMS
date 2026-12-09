import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma';
import type { Request, Response } from 'express';
import {
  DistributedRateLimitService,
  DistributedRateLimitUnavailableError,
} from '../services/distributed-rate-limit.service';
import { getRequestIpAddress } from '../utils/request-ip.util';

type RateLimitPolicy = {
  name:
    | 'default'
    | 'auth'
    | 'mfa'
    | 'sso'
    | 'documents-share'
    | 'employee-directory'
    | 'calendar-feed'
    | 'linkedin-feed'
    | 'auth-refresh';
  limit: number;
  ttlMs: number;
  consistency: 'soft' | 'hard';
};

type RequestWithUser = Request & {
  user?: {
    id?: string;
  };
};

@Injectable()
export class DistributedRateLimitGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly distributedRateLimitService: DistributedRateLimitService,
    private readonly prisma: PrismaService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const response = context.switchToHttp().getResponse<Response>();
    const requestPath = (request.originalUrl || request.url || '').toLowerCase();
    if (
      requestPath.includes('/health/live') ||
      requestPath.includes('/health/ready') ||
      requestPath.includes('/metrics')
    ) {
      return true;
    }

    const policy = this.resolvePolicy(request);
    const actorKey = await this.buildActorKey(request, policy);

    let counter;
    try {
      counter = await this.distributedRateLimitService.increment(
        policy.name,
        actorKey,
        policy.ttlMs,
        { consistency: policy.consistency }
      );
    } catch (error) {
      if (error instanceof DistributedRateLimitUnavailableError) {
        throw new HttpException(
          'Request throttling is temporarily unavailable',
          HttpStatus.SERVICE_UNAVAILABLE
        );
      }
      throw error;
    }
    const remaining = Math.max(policy.limit - counter.count, 0);

    response?.setHeader?.('X-RateLimit-Limit', String(policy.limit));
    response?.setHeader?.('X-RateLimit-Remaining', String(remaining));
    response?.setHeader?.('X-RateLimit-Reset', String(Math.ceil(counter.resetAt / 1000)));

    if (counter.count > policy.limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((counter.resetAt - Date.now()) / 1000));
      response?.setHeader?.('Retry-After', String(retryAfterSeconds));
      throw new HttpException(
        `Rate limit exceeded for ${policy.name} traffic`,
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    return true;
  }

  private resolvePolicy(request: Request): RateLimitPolicy {
    const nodeEnv = String(
      this.configService.get<string>('NODE_ENV') || process.env.NODE_ENV || 'development'
    )
      .trim()
      .toLowerCase();
    const defaultLimitFallback = nodeEnv === 'production' ? 100 : 500;
    const authLimitFallback = nodeEnv === 'production' ? 5 : 50;
    const defaultPolicy = {
      name: 'default' as const,
      limit: this.readNumber('RATE_LIMIT_LIMIT', defaultLimitFallback),
      ttlMs: this.readNumber('RATE_LIMIT_TTL', 60000),
      consistency: 'soft' as const,
    };

    const path = (request.originalUrl || request.url || '').toLowerCase();
    if (path.includes('/auth/sso')) {
      return {
        name: 'sso',
        limit: this.readNumber('SSO_RATE_LIMIT_LIMIT', 10),
        ttlMs: this.readNumber('SSO_RATE_LIMIT_TTL', 60000),
        consistency: 'hard',
      };
    }

    if (path.includes('/documents/shared/')) {
      return {
        name: 'documents-share',
        limit: this.readNumber('DOCUMENT_SHARE_RATE_LIMIT_LIMIT', 20),
        ttlMs: this.readNumber('DOCUMENT_SHARE_RATE_LIMIT_TTL', 60000),
        consistency: 'hard',
      };
    }

    // Public, unauthenticated iCalendar feed (GET /calendar-feeds/feed.ics) is reachable with only
    // a bearer feed token in the query string. Apply a strict, hard per-actor limit so the token
    // space cannot be brute-forced and the feed cannot be hammered under the generic default policy.
    if (path.includes('/job-portals/linkedin/feed/')) {
      return {
        name: 'linkedin-feed',
        limit: this.readNumber('LINKEDIN_FEED_RATE_LIMIT_LIMIT', 20),
        ttlMs: this.readNumber('LINKEDIN_FEED_RATE_LIMIT_TTL', 60000),
        consistency: 'hard',
      };
    }

    if (path.includes('/calendar-feeds')) {
      return {
        name: 'calendar-feed',
        limit: this.readNumber('CALENDAR_FEED_RATE_LIMIT_LIMIT', 20),
        ttlMs: this.readNumber('CALENDAR_FEED_RATE_LIMIT_TTL', 60000),
        consistency: 'hard',
      };
    }

    if (path.includes('/employees/directory')) {
      return {
        name: 'employee-directory',
        limit: this.readNumber('EMPLOYEE_DIRECTORY_RATE_LIMIT_LIMIT', 60),
        ttlMs: this.readNumber('EMPLOYEE_DIRECTORY_RATE_LIMIT_TTL', 60000),
        consistency: 'soft',
      };
    }

    // MFA code-verification endpoints (/auth/mfa/totp/activate, /auth/mfa/totp/disable, etc.)
    // verify a short numeric TOTP/recovery code. Apply a hard, low per-actor limit so the 6-digit
    // code space cannot be brute-forced within the validation skew window under the generic
    // 100/min default policy.
    if (path.includes('/auth/mfa')) {
      return {
        name: 'mfa',
        limit: this.readNumber('MFA_RATE_LIMIT_LIMIT', 10),
        ttlMs: this.readNumber('MFA_RATE_LIMIT_TTL', 60000),
        consistency: 'hard',
      };
    }

    // Token refresh is separated from the credential-guessing endpoints. It is keyed
    // per refresh token holder (see buildActorKey), not per IP, so a whole office
    // behind one NAT no longer shares the login budget for routine session renewal.
    // An unrecognised token still falls back to the IP key, so guessing is bounded.
    if (path.includes('/auth/refresh')) {
      return {
        name: 'auth-refresh',
        limit: this.readNumber('AUTH_REFRESH_RATE_LIMIT_LIMIT', authLimitFallback),
        ttlMs: this.readNumber('AUTH_REFRESH_RATE_LIMIT_TTL', 60000),
        consistency: 'hard',
      };
    }

    const authSensitivePaths = [
      '/auth/login',
      '/auth/forgot-password',
      '/auth/reset-password',
    ];
    if (authSensitivePaths.some(candidate => path.includes(candidate))) {
      return {
        name: 'auth',
        limit: this.readNumber('AUTH_RATE_LIMIT_LIMIT', authLimitFallback),
        ttlMs: this.readNumber('AUTH_RATE_LIMIT_TTL', 60000),
        consistency: 'hard',
      };
    }

    return defaultPolicy;
  }

  private async buildActorKey(request: RequestWithUser, policy: RateLimitPolicy) {
    const userId = request.user?.id;
    if (typeof userId === 'string' && userId.trim().length > 0) {
      return `user:${userId.trim()}`;
    }

    if (policy.name === 'auth-refresh') {
      const ownerId = await this.resolveRefreshTokenOwner(request);
      if (ownerId) {
        return `refresh-user:${ownerId}`;
      }
    }

    return `ip:${getRequestIpAddress(request) || 'unknown'}`;
  }

  /**
   * The user a presented refresh token belongs to, or null.
   *
   * /auth/refresh is @Public, so request.user is unset and the limiter previously
   * fell back to the caller's IP — putting every user behind a shared egress on one
   * small budget. Refresh tokens are opaque random values stored as a SHA-256 hash,
   * so the owner is a single indexed lookup.
   *
   * Crucially this only re-keys a token that ACTUALLY EXISTS. Keying on the
   * presented value itself would hand an attacker a fresh bucket per guess; an
   * unknown token resolves to null here and stays on the shared IP budget.
   */
  private async resolveRefreshTokenOwner(request: RequestWithUser): Promise<string | null> {
    const cookieToken = (request as { cookies?: Record<string, unknown> }).cookies?.refreshToken;
    const bodyToken = (request.body as { refreshToken?: unknown } | undefined)?.refreshToken;
    const presented = typeof cookieToken === 'string' ? cookieToken : bodyToken;
    if (typeof presented !== 'string' || presented.trim().length === 0) {
      return null;
    }

    try {
      const hashed = createHash('sha256').update(presented.trim()).digest('hex');
      const stored = await this.prisma.refreshToken.findFirst({
        where: { token: hashed },
        select: { userId: true },
      });
      return stored?.userId ?? null;
    } catch {
      // Never let limiter bookkeeping fail the request; fall back to the IP key.
      return null;
    }
  }

  private readNumber(name: string, fallback: number) {
    const value = Number(this.configService.get<string>(name));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }
}
