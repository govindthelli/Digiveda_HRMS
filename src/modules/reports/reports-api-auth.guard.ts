import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiClientAuthIdentity, ApiPlatformService } from '../api-platform/api-platform.service';
import { getRequestIpAddress } from '../../common/utils/request-ip.util';

type ReportsExternalRequest = {
  headers?: Record<string, unknown>;
  ip?: string;
  method?: string;
  originalUrl?: string;
  url?: string;
  apiAuth?: ApiClientAuthIdentity;
  user?: {
    isApiClient?: boolean;
  };
};

@Injectable()
export class ReportsApiAuthGuard implements CanActivate {
  constructor(private readonly apiPlatformService: ApiPlatformService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ReportsExternalRequest>();

    if (request.apiAuth && request.user?.isApiClient) {
      this.assertScope(
        request.apiAuth.scopes,
        request.method || 'GET',
        request.originalUrl || request.url || ''
      );
      return true;
    }

    const apiKeyHeader = this.readHeaderValue(request.headers?.['x-api-key']);
    const bearerToken = this.extractBearerToken(
      this.readHeaderValue(request.headers?.authorization)
    );

    if (!apiKeyHeader && !bearerToken) {
      throw new UnauthorizedException('External reports API requires API client authentication');
    }

    const identity = bearerToken?.startsWith('hrms_oauth_')
      ? await this.apiPlatformService.authenticateOauthAccessToken(bearerToken, {
          ipAddress: getRequestIpAddress(request),
        })
      : await this.apiPlatformService.authenticateApiKey(apiKeyHeader || bearerToken || '', {
          ipAddress: getRequestIpAddress(request),
        });

    this.assertScope(
      identity.scopes,
      request.method || 'GET',
      request.originalUrl || request.url || ''
    );
    request.apiAuth = identity;
    request.user = {
      isApiClient: true,
    };
    return true;
  }

  private assertScope(scopes: string[], method: string, path: string) {
    const isExportOperation =
      path.toLowerCase().includes('/export') ||
      !['GET', 'HEAD', 'OPTIONS'].includes(String(method || '').toUpperCase());
    const requiredScope = isExportOperation ? 'reports:export' : 'reports:read';
    if (this.hasScope(scopes, requiredScope)) {
      return;
    }

    throw new ForbiddenException(`Missing required API scope: ${requiredScope}`);
  }

  private hasScope(scopes: string[] | undefined, requiredScope: string) {
    if (!Array.isArray(scopes) || scopes.length === 0) {
      return false;
    }

    if (scopes.includes('*') || scopes.includes(requiredScope)) {
      return true;
    }

    const [domain] = requiredScope.split(':');
    return scopes.includes(`${domain}:*`);
  }

  private readHeaderValue(value: unknown) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }

    if (Array.isArray(value) && typeof value[0] === 'string' && value[0].trim()) {
      return value[0].trim();
    }

    return undefined;
  }

  private extractBearerToken(authorizationHeader?: string) {
    if (!authorizationHeader) {
      return undefined;
    }

    const [scheme, token] = authorizationHeader.split(' ');
    if (!scheme || !token || scheme.toLowerCase() !== 'bearer') {
      return undefined;
    }

    return token.trim();
  }
}
