import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { tap } from 'rxjs/operators';
import { ApiPlatformService } from '../../modules/api-platform/api-platform.service';
import { getRequestIpAddress } from '../utils/request-ip.util';

interface ApiAuthRequest {
  method?: string;
  url?: string;
  originalUrl?: string;
  ip?: string;
  headers?: Record<string, unknown>;
  apiAuth?: {
    apiKeyId: string;
  };
}

@Injectable()
export class ApiPlatformUsageInterceptor implements NestInterceptor {
  constructor(private readonly apiPlatformService: ApiPlatformService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<ApiAuthRequest>();
    const response = context.switchToHttp().getResponse<{ statusCode?: number }>();
    const apiKeyId = request?.apiAuth?.apiKeyId;

    if (!apiKeyId) {
      return next.handle();
    }

    const path = request.originalUrl || request.url || '';
    if (path.includes('/api-platform/oauth/token')) {
      return next.handle();
    }

    const startedAt = Date.now();
    const method = request.method || 'GET';
    const ipAddress = getRequestIpAddress(request);
    const userAgent = this.resolveHeaderValue(request.headers?.['user-agent']);

    return next.handle().pipe(
      tap({
        next: () => {
          void this.apiPlatformService.logUsage({
            apiKeyId,
            method,
            path,
            statusCode: this.resolveStatusCode(response.statusCode, 200),
            ipAddress,
            userAgent,
            duration: Date.now() - startedAt,
          });
        },
        error: error => {
          void this.apiPlatformService.logUsage({
            apiKeyId,
            method,
            path,
            statusCode: this.resolveStatusCode(
              this.resolveStatusCode(error?.statusCode, error?.status),
              500
            ),
            ipAddress,
            userAgent,
            duration: Date.now() - startedAt,
          });
        },
      })
    );
  }

  private resolveHeaderValue(value: unknown): string | undefined {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    if (Array.isArray(value) && typeof value[0] === 'string') {
      const trimmed = value[0].trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    return undefined;
  }

  private resolveStatusCode(value: unknown, fallback: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.floor(parsed);
  }
}
