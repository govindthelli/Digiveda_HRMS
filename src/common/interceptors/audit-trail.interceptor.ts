import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuditLogsService } from '../../modules/audit-logs/audit-logs.service';
import { getRequestIpAddress } from '../utils/request-ip.util';
import { redactFeedToken } from '../utils/redact-feed-token';

@Injectable()
export class AuditTrailInterceptor implements NestInterceptor {
  private readonly maxCapturedCollectionSize = 10;
  private readonly maxCapturedObjectKeys = 20;
  private readonly maxCapturedStringLength = 160;

  constructor(private readonly auditLogsService: AuditLogsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest();
    const response = context.switchToHttp().getResponse();

    return next.handle().pipe(
      tap({
        next: () => {
          this.logRequest(request, response?.statusCode || 200);
        },
        error: error => {
          const statusCode = error?.status || response?.statusCode || 500;
          this.logRequest(request, statusCode, error?.message);
        },
      })
    );
  }

  private logRequest(request: any, statusCode: number, errorMessage?: string) {
    const method = String(request?.method || '').toUpperCase();
    const path = redactFeedToken(request?.originalUrl || request?.url || '');
    if (!path || path.includes('/health') || path.includes('/api/docs')) {
      return;
    }
    const isMutationRequest = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    if (!errorMessage && isMutationRequest) {
      return;
    }

    const ipAddress = getRequestIpAddress(request);

    const sessionId = this.extractSessionId(request);
    const module = this.resolveModuleFromPath(path);
    const action = `${method}_${statusCode >= 400 ? 'FAILED' : 'SUCCESS'}`;
    const activeCompanyId =
      request?.tenantContext?.activeCompanyId ||
      request?.tenantContext?.companyId ||
      request?.user?.employee?.companyId ||
      request?.user?.companyId;
    const actor = request?.user?.isApiClient
      ? {
          actorType: 'API_CLIENT',
          apiKeyId: request?.user?.apiKeyId || request?.apiAuth?.apiKeyId,
          authType: request?.apiAuth?.authType || null,
        }
      : undefined;
    const shouldCaptureDebugContext = Boolean(errorMessage);

    // Fire-and-forget: AuditLogsService.create() is contractually non-rejecting
    // (it diverts database failures to the durable failover sink), because an
    // unhandled rejection here would take the whole process down.
    void this.auditLogsService.create({
      companyId: activeCompanyId,
      userId: request?.user?.isApiClient ? undefined : request?.user?.id,
      action,
      module,
      entityType: 'HTTP_REQUEST',
      entityId: request?.id || request?.params?.id,
      oldValue: undefined,
      newValue: this.safeSerialize({
        method,
        path,
        statusCode,
        requestBodyCaptured: false,
        requestContextCaptured: shouldCaptureDebugContext,
        actor,
        // Truncate/sanitize the raw exception message before persisting: an
        // unbounded 5xx message can embed submitted field values, unique-constraint
        // values, or third-party tokens/identifiers. minimizeCapturedValue caps it
        // at maxCapturedStringLength (160 chars).
        errorMessage: errorMessage ? this.minimizeCapturedValue(String(errorMessage)) : undefined,
        ...(shouldCaptureDebugContext
          ? {
              params: this.minimizeCapturedValue(request?.params),
              query: this.minimizeCapturedValue(request?.query),
            }
          : {}),
      }),
      ipAddress,
      userAgent: request?.headers?.['user-agent'],
      sessionId,
      requestPath: path,
      requestMethod: method,
    });
  }

  private resolveModuleFromPath(path: string) {
    const cleaned = String(path || '').replace(/^\/+/, '');
    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length === 0) {
      return 'root';
    }
    if (parts[0] === 'api' && parts.length > 1) {
      if (parts[1] === 'v1' && parts.length > 2) {
        return parts[2];
      }
      return parts[1];
    }
    return parts[0];
  }

  private extractSessionId(request: any) {
    const headers = request?.headers ?? {};
    const headerSession = headers['x-session-id'] || headers['x-device-id'];
    if (typeof headerSession === 'string' && headerSession.trim()) {
      return headerSession.trim();
    }
    if (Array.isArray(headerSession) && headerSession[0]) {
      return String(headerSession[0]).trim();
    }
    const cookieSession = request?.cookies?.sid || request?.cookies?.sessionId;
    if (typeof cookieSession === 'string' && cookieSession.trim()) {
      return cookieSession.trim();
    }
    return request?.user?.sessionId;
  }

  private isSensitiveKey(key: string) {
    const normalized = String(key || '')
      .trim()
      .toLowerCase();
    if (!normalized) {
      return false;
    }

    return [
      'password',
      'newpassword',
      'currentpassword',
      'confirmpassword',
      'email',
      'phone',
      'mobile',
      'name',
      'search',
      'q',
      'token',
      'refreshtoken',
      'accesstoken',
      'authorization',
      'cookie',
      'secret',
      'clientsecret',
      'apikey',
      'api_key',
    ].includes(normalized);
  }

  private safeSerialize(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    try {
      return JSON.parse(
        JSON.stringify(value, (_key, val) => {
          if (this.isSensitiveKey(_key)) {
            return '[REDACTED]';
          }
          if (val instanceof Date) {
            return val.toISOString();
          }
          if (typeof val === 'bigint') {
            return val.toString();
          }
          return val;
        })
      ) as Prisma.InputJsonValue;
    } catch {
      return { serializationError: true };
    }
  }

  private minimizeCapturedValue(value: unknown, depth = 0): unknown {
    if (value === undefined || value === null) {
      return value;
    }
    if (depth >= 3) {
      return '[TRUNCATED]';
    }
    if (Array.isArray(value)) {
      const limitedItems = value
        .slice(0, this.maxCapturedCollectionSize)
        .map(entry => this.minimizeCapturedValue(entry, depth + 1));
      if (value.length > this.maxCapturedCollectionSize) {
        limitedItems.push(
          `[TRUNCATED ${value.length - this.maxCapturedCollectionSize} MORE ITEMS]`
        );
      }
      return limitedItems;
    }
    if (typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>).slice(
        0,
        this.maxCapturedObjectKeys
      );
      const minimized = entries.reduce<Record<string, unknown>>((acc, [key, entry]) => {
        acc[key] = this.isSensitiveKey(key)
          ? '[REDACTED]'
          : this.minimizeCapturedValue(entry, depth + 1);
        return acc;
      }, {});
      if (Object.keys(value as Record<string, unknown>).length > this.maxCapturedObjectKeys) {
        minimized.__truncatedKeys = true;
      }
      return minimized;
    }
    if (typeof value === 'string') {
      return value.length > this.maxCapturedStringLength
        ? `${value.slice(0, this.maxCapturedStringLength)}...[TRUNCATED]`
        : value;
    }
    return value;
  }
}
