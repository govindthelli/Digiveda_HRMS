import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { EXACT_ROLES_KEY } from '../decorators/exact-roles.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ALLOW_ANY_AUTHENTICATED_KEY } from '../decorators/allow-any-authenticated.decorator';
import {
  getEffectiveRoleCode,
  getHandlerHttpMethod,
  getHandlerRoutePath,
  getInheritedRoleCodes,
  normalizePermissionCode,
  parseRoleHierarchy,
  resolvePermissionAction,
  resolvePermissionModuleKey,
} from '../utils/access-control.util';
import { getRequestIpAddress } from '../utils/request-ip.util';
import { PrismaService } from '../prisma';
import { AuditLogsService } from '../../modules/audit-logs/audit-logs.service';

@Injectable()
export class PermissionsGuard implements CanActivate {
  private readonly logger = new Logger(PermissionsGuard.name);

  constructor(
    private reflector: Reflector,
    @Optional() private readonly auditLogsService?: AuditLogsService,
    @Optional() private readonly prisma?: PrismaService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Honor @Public() first. A @Public handler on a controller with a class-level
    // @Roles would otherwise have a permission INFERRED from those class roles, and
    // with no req.user (auth skipped on public routes) the check below throws
    // "Access denied" — breaking public career-portal routes and provider webhooks.
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const explicitPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredPermissions =
      explicitPermissions && explicitPermissions.length > 0
        ? explicitPermissions.map(permission => normalizePermissionCode(permission))
        : this.inferRequiredPermissions(context);

    if (!requiredPermissions || requiredPermissions.length === 0) {
      // Fail-closed default-deny (OWASP A01 / CWE-862): a route that resolved to no
      // permission requirement is allowed ONLY if it carries an explicit authorization
      // disposition — @Public, @Roles, @Permissions, or @AllowAnyAuthenticated. A route
      // with NONE of these is denied, so a forgotten decorator can never silently expose
      // an endpoint to every authenticated user. (The companion authz-coverage test
      // asserts every route declares one of these, so this never fires in normal flow.)
      this.assertRouteHasAuthorizationDisposition(context);
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const { user } = request;

    if (user?.isApiClient || user?.isSuperAdmin) {
      return true;
    }

    if (!user || !user.permissions) {
      this.logAuthzDenied(request, 'MISSING_PERMISSIONS', requiredPermissions);
      throw new ForbiddenException('Access denied');
    }

    const userPermissions = new Set<string>(
      Array.isArray(user.permissions)
        ? user.permissions.map((permission: string) => normalizePermissionCode(permission))
        : []
    );
    let hasPermission = requiredPermissions.every(permission => userPermissions.has(permission));

    if (!hasPermission) {
      const exactRoles = this.reflector.getAllAndOverride<boolean>(EXACT_ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      // RolesGuard resolves @Roles through the company's role hierarchy, so a role that
      // reaches a route only by INHERITANCE clears the role gate. Its JWT `permissions`
      // carry just its own role's rows, so checking those alone denied it here — the two
      // gates disagreed and the route was unreachable for that role. Expand the same way,
      // on the miss path only, so the happy path stays a pure in-memory set check.
      if (!exactRoles) {
        await this.collectInheritedPermissions(user, userPermissions);
        hasPermission = requiredPermissions.every(permission => userPermissions.has(permission));
      }
    }

    if (!hasPermission) {
      this.logAuthzDenied(request, 'INSUFFICIENT_PERMISSIONS', requiredPermissions);
      throw new ForbiddenException('Insufficient permissions');
    }

    return true;
  }

  /** Adds the permissions of every role `user` inherits (per company role hierarchy) to `into`. */
  private async collectInheritedPermissions(user: any, into: Set<string>): Promise<void> {
    const companyId = user?.employee?.companyId ?? user?.companyId;
    if (!this.prisma || typeof companyId !== 'string' || !companyId.trim()) {
      return;
    }

    try {
      const roleCode = getEffectiveRoleCode(user.role);
      if (!roleCode) {
        return;
      }

      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
        select: { settings: true },
      });
      const inherited = getInheritedRoleCodes(roleCode, parseRoleHierarchy(company?.settings));
      inherited.delete(roleCode);
      if (inherited.size === 0) {
        return;
      }

      const codes = [...inherited];
      // Reads global (companyId: null) system roles, which sit outside the request's RLS
      // scope — same reason jwt.strategy loads the actor's own role in a system scope.
      const rows = await this.prisma.runAsSystem(() =>
        this.prisma!.rolePermission.findMany({
          where: {
            role: { companyId: null, OR: [{ systemKey: { in: codes } }, { code: { in: codes } }] },
          },
          select: { permission: { select: { code: true } } },
        })
      );

      for (const row of rows) {
        const code = row.permission?.code;
        if (code) {
          into.add(normalizePermissionCode(code));
        }
      }
    } catch (error) {
      // Never let a hierarchy lookup failure turn a deny into an allow, or vice versa.
      this.logger.warn(
        `Role-hierarchy permission expansion failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Best-effort, non-blocking security log of an authorization-denied event so that
   * 403s from this guard are alertable (A09 / CWE-778). Never throws — a failure here
   * must never affect the deny decision.
   */
  private logAuthzDenied(request: any, reason: string, requiredPermissions: string[]): void {
    try {
      const user = request?.user;
      const method = String(request?.method || '').toUpperCase();
      const path = request?.originalUrl || request?.url || '';
      const ipAddress = getRequestIpAddress(request);

      this.logger.warn({
        event: 'AUTHZ_DENIED',
        guard: 'PermissionsGuard',
        reason,
        actorId: user?.id ?? null,
        actorRole: user?.role?.code ?? user?.role?.name ?? null,
        companyId: user?.employee?.companyId ?? user?.companyId ?? null,
        method,
        path,
        requiredPermissions,
        ipAddress: ipAddress ?? null,
      });

      // Persist authenticated-actor denials to the audit trail (A09 / CWE-778).
      // Anonymous probes (no user.id) are WARN-logged only. Fire-and-forget.
      if (user?.id && this.auditLogsService) {
        void this.auditLogsService
          .create({
            action: 'AUTHZ_DENIED',
            module: 'security',
            userId: user.id,
            companyId: user?.employee?.companyId ?? user?.companyId ?? undefined,
            entityType: 'authorization',
            ipAddress: ipAddress ?? undefined,
            requestPath: path || undefined,
            requestMethod: method || undefined,
            newValue: {
              guard: 'PermissionsGuard',
              reason,
              requiredPermissions,
              actorRole: user?.role?.code ?? user?.role?.name ?? null,
            },
          })
          .catch(() => {
            // Audit persistence is best-effort; never affect the deny decision.
          });
      }
    } catch {
      // Logging must never break the request lifecycle.
    }
  }

  /**
   * Enforce that a route with no resolved permission requirement still declares an
   * explicit authorization disposition. Throws ForbiddenException (fail-closed) when a
   * route carries none of @Public / @Roles / @Permissions / @AllowAnyAuthenticated.
   */
  private assertRouteHasAuthorizationDisposition(context: ExecutionContext): void {
    const handlerAndClass = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, handlerAndClass);
    const allowAnyAuthenticated = this.reflector.getAllAndOverride<boolean>(
      ALLOW_ANY_AUTHENTICATED_KEY,
      handlerAndClass
    );
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, handlerAndClass);
    const permissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, handlerAndClass);

    const hasDisposition =
      isPublic === true ||
      allowAnyAuthenticated === true ||
      (Array.isArray(roles) && roles.length > 0) ||
      (Array.isArray(permissions) && permissions.length > 0);

    if (!hasDisposition) {
      const request = context.switchToHttp().getRequest();
      this.logAuthzDenied(request, 'NO_AUTHORIZATION_POLICY', []);
      throw new ForbiddenException('Route has no authorization policy (fail-closed)');
    }
  }

  private inferRequiredPermissions(context: ExecutionContext): string[] {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) {
      return [];
    }

    const moduleKey = resolvePermissionModuleKey(context.getClass());
    const request = context.switchToHttp().getRequest();
    const action = resolvePermissionAction(
      request?.method || getHandlerHttpMethod(context.getHandler()),
      request?.route?.path || getHandlerRoutePath(context.getHandler())
    );

    if (!moduleKey || !action) {
      // A route that carries @Roles but for which no permission could be inferred falls through to
      // "allow" (empty required permissions). That is authorization drift waiting to happen: a
      // module-key/path mismatch silently drops the permission check. Surface it so the gap is
      // observable rather than failing open silently (A09 / CWE-778). Add an explicit @Permissions
      // to the route to make the requirement deterministic.
      this.logger.warn({
        event: 'AUTHZ_PERMISSION_INFERENCE_EMPTY',
        guard: 'PermissionsGuard',
        controller: context.getClass()?.name ?? null,
        handler: (context.getHandler() as { name?: string })?.name ?? null,
        method: String(request?.method || '').toUpperCase() || null,
        path: request?.route?.path ?? request?.originalUrl ?? request?.url ?? null,
        resolvedModuleKey: moduleKey ?? null,
        resolvedAction: action ?? null,
      });
      return [];
    }

    return [`${moduleKey}:${action}`];
  }
}
