import { Injectable, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { Observable, lastValueFrom } from 'rxjs';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ApiPlatformService } from '../../modules/api-platform/api-platform.service';
import { getRequestIpAddress } from '../utils/request-ip.util';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private reflector: Reflector,
    private readonly apiPlatformService: ApiPlatformService
  ) {
    super();
  }

  async canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      await this.tryAttachUser(context);
      return true;
    }

    const request = context.switchToHttp().getRequest();
    if (request?.apiAuth) {
      return true;
    }

    const apiKeyHeader = this.asStringHeader(request?.headers?.['x-api-key']);
    const bearerToken = this.extractBearerToken(request?.headers?.authorization);

    if (apiKeyHeader || (bearerToken && this.isApiClientBearerToken(bearerToken))) {
      const requesterIp = getRequestIpAddress(request);
      const authIdentity = bearerToken?.startsWith('hrms_oauth_')
        ? await this.apiPlatformService.authenticateOauthAccessToken(bearerToken, {
            ipAddress: requesterIp,
          })
        : await this.apiPlatformService.authenticateApiKey(apiKeyHeader || bearerToken || '', {
            ipAddress: requesterIp,
          });

      request.apiAuth = authIdentity;
      request.user = {
        id: `api-client:${authIdentity.apiKeyId}`,
        roleId: 'api-client',
        role: {
          code: 'API_CLIENT',
          name: 'API_CLIENT',
        },
        employee: {
          companyId: authIdentity.companyId,
        },
        companyId: authIdentity.companyId,
        isApiClient: true,
        isSuperAdmin: false,
        apiKeyId: authIdentity.apiKeyId,
        scopes: authIdentity.scopes,
        environment: authIdentity.environment,
      };

      this.assertApiClientScope(request, authIdentity.scopes);
      return true;
    }

    const delegated = super.canActivate(context) as
      | boolean
      | Promise<boolean>
      | Observable<boolean>;
    if (typeof delegated === 'boolean') {
      return delegated;
    }
    if (delegated instanceof Promise) {
      return delegated;
    }
    if (delegated && typeof (delegated as Observable<boolean>).subscribe === 'function') {
      return lastValueFrom(delegated as Observable<boolean>);
    }
    return Boolean(delegated);
  }

  /**
   * A public route stays anonymous when no session is present or the token is
   * rejected. A valid session is attached so a confidential career page can
   * check recruitment.job_posting.read_confidential. An invalid token does not
   * turn the public route into a 401.
   */
  private async tryAttachUser(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const cookieToken = request?.cookies?.accessToken;
    const bearer = this.extractBearerToken(request?.headers?.authorization);
    const token =
      typeof cookieToken === 'string' && cookieToken.trim().length > 0 ? cookieToken.trim() : bearer;
    if (!token || this.isApiClientBearerToken(token)) {
      return;
    }
    try {
      const delegated = super.canActivate(context) as boolean | Promise<boolean> | Observable<boolean>;
      if (typeof delegated === 'boolean') {
        return;
      }
      if (delegated instanceof Promise) {
        await delegated;
        return;
      }
      if (delegated && typeof (delegated as Observable<boolean>).subscribe === 'function') {
        await lastValueFrom(delegated as Observable<boolean>);
      }
    } catch {
      request.user = undefined;
    }
  }

  private extractBearerToken(rawHeader?: string): string | null {
    if (typeof rawHeader !== 'string') {
      return null;
    }
    const [scheme, token] = rawHeader.split(' ');
    if (!scheme || !token || scheme.toLowerCase() !== 'bearer') {
      return null;
    }
    const normalized = token.trim();
    return normalized.length > 0 ? normalized : null;
  }

  private isApiClientBearerToken(token: string): boolean {
    return token.startsWith('hrms_oauth_') || token.startsWith('hrms_k8x_');
  }

  private asStringHeader(value: unknown): string | null {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
    if (Array.isArray(value) && typeof value[0] === 'string' && value[0].trim().length > 0) {
      return value[0].trim();
    }
    return null;
  }

  private assertApiClientScope(request: any, scopes: string[]): void {
    const requiredScope = this.resolveRequiredScope(
      request?.method,
      request?.originalUrl || request?.url
    );
    if (!requiredScope) {
      throw new ForbiddenException('API client access is not configured for this route');
    }

    if (this.hasScope(scopes, requiredScope)) {
      return;
    }

    throw new ForbiddenException(`Missing required API scope: ${requiredScope}`);
  }

  private hasScope(scopes: string[] | undefined, requiredScope: string): boolean {
    if (!Array.isArray(scopes) || scopes.length === 0) {
      return false;
    }

    if (scopes.includes('*')) {
      return true;
    }

    if (scopes.includes(requiredScope)) {
      return true;
    }

    const [domain] = requiredScope.split(':');
    return scopes.includes(`${domain}:*`);
  }

  private resolveRequiredScope(methodRaw: unknown, pathRaw: unknown): string | null {
    const method = typeof methodRaw === 'string' ? methodRaw.toUpperCase() : '';
    const path = typeof pathRaw === 'string' ? pathRaw : '';
    if (!method || !path) {
      return null;
    }

    const resource = this.resolveScopeResource(path);
    if (!resource) {
      return null;
    }

    const action = this.resolveScopeAction(method, path, resource);
    if (!action) {
      return null;
    }

    return `${resource}:${action}`;
  }

  private resolveScopeResource(pathRaw: string): string | null {
    const pathWithoutQuery = pathRaw.split('?')[0] || '';
    const segments = pathWithoutQuery
      .split('/')
      .map(segment => segment.trim())
      .filter(segment => segment.length > 0);

    if (segments.length === 0) {
      return null;
    }

    const first = segments[0] === 'api' ? segments[1] : segments[0];
    const second = first === 'v1' ? segments[2] : first;
    const root = (second || '').toLowerCase();
    if (!root) {
      return null;
    }

    const scopeResourceByRoot: Record<string, string> = {
      employees: 'employees',
      attendance: 'attendance',
      shifts: 'attendance',
      'late-requests': 'attendance',
      regularizations: 'attendance',
      'wfh-requests': 'attendance',
      'client-visits': 'attendance',
      overtime: 'attendance',
      leaves: 'leave',
      'leave-types': 'leave',
      holidays: 'leave',
      'compensatory-off': 'leave',
      payroll: 'payroll',
      'salary-structures': 'payroll',
      'tax-declarations': 'payroll',
      loans: 'payroll',
      reimbursements: 'payroll',
      goals: 'performance',
      feedback: 'performance',
      'one-on-ones': 'performance',
      'review-cycles': 'performance',
      'performance-reviews': 'performance',
      'three-sixty-feedback': 'performance',
      pip: 'performance',
      'talent-matrix': 'performance',
      recruitment: 'recruitment',
      candidates: 'recruitment',
      'job-requisitions': 'recruitment',
      'job-applications': 'recruitment',
      interviews: 'recruitment',
      offers: 'recruitment',
      'background-verification': 'recruitment',
      referrals: 'recruitment',
      training: 'training',
      courses: 'training',
      'learning-paths': 'training',
      skills: 'training',
      certifications: 'training',
      companies: 'company',
      departments: 'company',
      designations: 'company',
      grades: 'company',
      locations: 'company',
      divisions: 'company',
      'organization-units': 'company',
      positions: 'company',
      'multi-entity': 'company',
      integrations: 'company',
      webhooks: 'company',
      sso: 'company',
      'api-platform': 'company',
      reports: 'reports',
      analytics: 'reports',
      dashboards: 'reports',
    };

    if (scopeResourceByRoot[root]) {
      return scopeResourceByRoot[root];
    }

    if (['health', 'docs'].includes(root)) {
      return null;
    }

    return root;
  }

  private resolveScopeAction(
    method: string,
    pathRaw: string,
    scopeResource: string
  ): 'read' | 'write' | 'delete' | 'approve' | 'process' | 'export' | null {
    const path = pathRaw.toLowerCase();
    if (scopeResource === 'leave' && path.includes('/approve')) {
      return 'approve';
    }
    if (scopeResource === 'payroll' && path.includes('/process')) {
      return 'process';
    }
    if (scopeResource === 'reports' && path.includes('/export')) {
      return 'export';
    }

    switch (method) {
      case 'GET':
      case 'HEAD':
      case 'OPTIONS':
        return 'read';
      case 'POST':
      case 'PUT':
      case 'PATCH':
        return 'write';
      case 'DELETE':
        return 'delete';
      default:
        return null;
    }
  }
}
