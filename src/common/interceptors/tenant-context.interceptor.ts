import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
  ForbiddenException,
} from '@nestjs/common';
import { Observable, defer, from, lastValueFrom } from 'rxjs';
import { Reflector } from '@nestjs/core';
import { TenantIsolationMiddleware } from '../middleware/tenant-isolation.middleware';
import { PrismaService } from '../prisma';
import { CompanyHierarchyCacheService } from '../services/company-hierarchy-cache.service';
import { observabilityMetrics } from '../observability/metrics.registry';
import { getRequestIpAddress } from '../utils/request-ip.util';
import { getEffectiveRoleCode } from '../utils/access-control.util';

/**
 * Tenant Context Interceptor
 *
 * Sets the tenant context before each request and clears it after.
 * This ensures that the Prisma middleware has access to the current user's companyId.
 */
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  private readonly logger = new Logger(TenantContextInterceptor.name);

  constructor(
    private readonly tenantMiddleware: TenantIsolationMiddleware,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly companyHierarchyCache: CompanyHierarchyCacheService
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest();
    const bypassTenantIsolation =
      this.reflector.getAllAndOverride<boolean>('bypassTenantIsolation', [
        context.getHandler(),
        context.getClass(),
      ]) || false;

    return defer(() =>
      from(
        this.executeWithinTenantContext(request, bypassTenantIsolation, async () =>
          lastValueFrom(next.handle())
        )
      )
    );
  }

  private async executeWithinTenantContext<T>(
    request: any,
    bypassTenantIsolation: boolean,
    callback: () => Promise<T>
  ) {
    let tenantContext;
    try {
      tenantContext = await this.buildTenantContext(request, bypassTenantIsolation);
      this.attachTenantContextToRequest(request, tenantContext);
      if (process.env.NODE_ENV === 'development' && tenantContext.companyId) {
        this.logger.debug(
          `Setting tenant context - CompanyId: ${tenantContext.companyId}, ` +
            `HomeCompanyId: ${tenantContext.homeCompanyId}, ` +
            `SuperAdmin: ${tenantContext.isSuperAdmin}, ` +
            `Bypass: ${tenantContext.bypassTenantIsolation}`
        );
      }

      observabilityMetrics.observeTenantContext({
        principalType: this.resolvePrincipalType(request?.user),
        scope: this.resolveTenantScope(tenantContext),
        bypass: tenantContext.bypassTenantIsolation,
        accessibleCompanyCount: tenantContext.accessibleCompanyIds?.length ?? 0,
      });
    } catch (error) {
      observabilityMetrics.observeTenantContextFailure(this.resolveTenantFailureReason(error));
      throw error;
    }

    if (this.isDatabaseFreePublicPath(request)) {
      return callback();
    }

    return this.prisma.runInDatabaseRlsScope(tenantContext, callback);
  }

  private isDatabaseFreePublicPath(request: { originalUrl?: string; url?: string }) {
    const path = String(request?.originalUrl || request?.url || '')
      .split('?')[0]
      .replace(/\/+$/, '');
    return path.endsWith('/auth/csrf-token');
  }

  private async buildTenantContext(request: any, bypassTenantIsolation: boolean) {
    const user = request?.user;
    const homeCompanyId = this.getNormalizedString(user?.employee?.companyId ?? user?.companyId);
    const employeeId = this.getNormalizedString(user?.employee?.id);
    const requestedTenantHeader =
      this.getNormalizedString(request?.headers?.['x-active-company-id']) ??
      this.getNormalizedString(request?.headers?.['x-company-id']);
    // Honor an explicit active-entity selection for every principal type. For
    // non-super-admins it is authorized below against their accessible entities
    // (own company hierarchy + inter-company transfer links), so a transferred
    // employee who switches entity is actually re-scoped rather than the switch
    // being cosmetic.
    const requestedActiveCompanyId = requestedTenantHeader;

    let accessibleCompanyIds = homeCompanyId ? [homeCompanyId] : [];
    if (!user?.isSuperAdmin && homeCompanyId) {
      accessibleCompanyIds = await this.resolveAccessibleCompanyIds(homeCompanyId, employeeId);
    }

    if (
      !bypassTenantIsolation &&
      !user?.isSuperAdmin &&
      requestedActiveCompanyId &&
      !accessibleCompanyIds.includes(requestedActiveCompanyId)
    ) {
      throw new ForbiddenException('Requested active entity is not accessible for this user');
    }

    // Super-admins may switch to any entity; everyone else is constrained to the
    // accessible set validated above.
    const activeCompanyId =
      this.getNormalizedString(requestedActiveCompanyId ?? homeCompanyId) ?? homeCompanyId;

    return {
      companyId: activeCompanyId,
      homeCompanyId,
      activeCompanyId,
      accessibleCompanyIds,
      isSuperAdmin: user?.isSuperAdmin || false,
      bypassTenantIsolation,
      userId: user?.isApiClient ? undefined : user?.id,
      employeeId,
      roleCode: this.resolveRoleCode(user),
      ipAddress: this.resolveIpAddress(request),
      userAgent: request?.headers?.['user-agent'],
      sessionId: this.extractSessionId(request, user),
      requestPath: request?.originalUrl || request?.url,
      requestMethod: request?.method,
    };
  }

  private attachTenantContextToRequest(
    request: any,
    tenantContext: {
      companyId?: string;
    }
  ) {
    if (!request || typeof request !== 'object') {
      return;
    }

    request.tenantContext = tenantContext;
  }

  private async resolveAccessibleCompanyIds(homeCompanyId: string, employeeId?: string) {
    const rootCompanyId = await this.companyHierarchyCache.getRootCompanyId(homeCompanyId);
    const hierarchyIds = await this.companyHierarchyCache.getHierarchyIds(rootCompanyId);
    const transferCompanyIds =
      employeeId && employeeId.trim().length > 0
        ? await this.prisma.entityTransfer.findMany({
            where: {
              employeeId,
              status: { in: ['APPROVED', 'IN_PROGRESS', 'COMPLETED'] },
            },
            select: {
              fromCompanyId: true,
              toCompanyId: true,
            },
          })
        : [];

    return Array.from(
      new Set([
        ...hierarchyIds,
        ...transferCompanyIds.flatMap(row => [row.fromCompanyId, row.toCompanyId]),
      ])
    );
  }

  private getNormalizedString(value: unknown): string | undefined {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
    if (Array.isArray(value) && typeof value[0] === 'string' && value[0].trim().length > 0) {
      return value[0].trim();
    }
    return undefined;
  }

  private resolveRoleCode(user: any) {
    const role = user?.role;
    return getEffectiveRoleCode(role) || user?.roleCode;
  }

  private resolveIpAddress(request: any) {
    return getRequestIpAddress(request);
  }

  private extractSessionId(request: any, user: any) {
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
    return user?.sessionId || undefined;
  }

  private resolvePrincipalType(user: any) {
    if (!user) {
      return 'anonymous';
    }
    if (user.isSuperAdmin) {
      return 'super_admin';
    }
    if (user.isApiClient) {
      return 'api_client';
    }
    return 'user';
  }

  private resolveTenantScope(tenantContext: {
    companyId?: string;
    homeCompanyId?: string;
    activeCompanyId?: string;
    isSuperAdmin?: boolean;
  }) {
    if (!tenantContext.companyId) {
      return 'anonymous';
    }
    if (tenantContext.isSuperAdmin) {
      return tenantContext.activeCompanyId &&
        tenantContext.homeCompanyId &&
        tenantContext.activeCompanyId !== tenantContext.homeCompanyId
        ? 'super_admin_cross_company'
        : 'super_admin';
    }
    return tenantContext.activeCompanyId &&
      tenantContext.homeCompanyId &&
      tenantContext.activeCompanyId !== tenantContext.homeCompanyId
      ? 'delegated'
      : 'home';
  }

  private resolveTenantFailureReason(error: unknown) {
    if (error instanceof ForbiddenException) {
      return 'forbidden';
    }
    return 'error';
  }
}
