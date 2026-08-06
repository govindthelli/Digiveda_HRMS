import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
    | 'calendar-feed';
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
    private readonly distributedRateLimitService: DistributedRateLimitService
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
    const actorKey = this.buildActorKey(request);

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

    const authSensitivePaths = [
      '/auth/login',
      '/auth/refresh',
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

  private buildActorKey(request: RequestWithUser) {
    const userId = request.user?.id;
    if (typeof userId === 'string' && userId.trim().length > 0) {
      return `user:${userId.trim()}`;
    }

    return `ip:${getRequestIpAddress(request) || 'unknown'}`;
  }

  private readNumber(name: string, fallback: number) {
    const value = Number(this.configService.get<string>(name));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }
}
