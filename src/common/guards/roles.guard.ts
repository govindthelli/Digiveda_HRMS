import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { EXACT_ROLES_KEY } from '../decorators/exact-roles.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { PrismaService } from '../prisma';
import { getRequestIpAddress } from '../utils/request-ip.util';
import { redactFeedToken } from '../utils/redact-feed-token';
import { AuditLogsService } from '../../modules/audit-logs/audit-logs.service';
import {
  getEffectiveRoleCode,
  getInheritedRoleCodes,
  normalizeRoleCode,
  parseRoleHierarchy,
} from '../utils/access-control.util';

@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  /**
   * Privileged, human-operator-only roles. API clients (programmatic keys) are
   * never allowed to satisfy a role gate that requires one of these, regardless
   * of scope. Keep in sync with the privileged tier in the role seed.
   */
  private static readonly PRIVILEGED_ROLES: ReadonlySet<string> = new Set([
    'SUPER_ADMIN',
    'ADMIN',
  ]);

  constructor(
    private reflector: Reflector,
    private prisma: PrismaService,
    @Optional() private readonly auditLogsService?: AuditLogsService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Honor @Public() first: a @Public handler on a controller that carries a
    // class-level @Roles must NOT inherit those roles (JwtAuthGuard skips auth on
    // public routes, so there is no req.user to satisfy a role gate). Without this,
    // public career-portal routes / provider webhooks 403 with "Access denied".
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const { user } = request;

    const normalizedRequired = requiredRoles.map(role =>
      String(role || '')
        .trim()
        .toUpperCase()
    );

    // API clients (api-key / OAuth) are authorized by their granted scopes, which
    // JwtAuthGuard.assertApiClientScope already enforced before this guard runs.
    // They must NEVER satisfy a privileged human-operator role gate: routes such as
    // SSO session administration and API-platform key management are gated on
    // SUPER_ADMIN/ADMIN precisely because they are unsafe for programmatic keys.
    // Previously this guard returned `true` for ANY api client, letting a normal
    // tenant's company-scoped key bypass every @Roles('SUPER_ADMIN') gate and reach
    // cross-tenant administrative actions (OWASP A01 / CWE-269 / CWE-639).
    if (user?.isApiClient && request?.apiAuth) {
      const requiresPrivilegedRole = normalizedRequired.some(role =>
        RolesGuard.PRIVILEGED_ROLES.has(role)
      );
      if (requiresPrivilegedRole) {
        this.logAuthzDenied(request, 'API_CLIENT_PRIVILEGED_ROLE_DENIED', normalizedRequired);
        throw new ForbiddenException(
          'API clients cannot access administrator-only routes'
        );
      }
      return true;
    }

    if (!user || !user.role) {
      this.logAuthzDenied(request, 'MISSING_ROLE', requiredRoles);
      throw new ForbiddenException('Access denied');
    }

    const userRoleCode = getEffectiveRoleCode(user.role);
    const userRoleName = normalizeRoleCode(user.role.name || '');

    let hasRole = normalizedRequired.some(
      required => required === userRoleCode || required === userRoleName
    );

    const exactRoles = this.reflector.getAllAndOverride<boolean>(EXACT_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!hasRole && !exactRoles) {
      const companyId = user?.employee?.companyId;
      if (typeof companyId === 'string' && companyId.trim()) {
        const hierarchy = await this.loadRoleHierarchy(companyId);
        const inherited = getInheritedRoleCodes(userRoleCode, hierarchy);
        hasRole = normalizedRequired.some(required => inherited.has(required));
      }
    }

    if (!hasRole) {
      this.logAuthzDenied(request, 'INSUFFICIENT_ROLE', normalizedRequired);
      throw new ForbiddenException('Insufficient role permissions');
    }

    return true;
  }

  /**
   * Best-effort, non-blocking security log of an authorization-denied event so that
   * 403s from this guard are alertable (A09 / CWE-778). Never throws — a failure here
   * must never affect the deny decision.
   */
  private logAuthzDenied(request: any, reason: string, requiredRoles: string[]): void {
    try {
      const user = request?.user;
      const method = String(request?.method || '').toUpperCase();
      const path = redactFeedToken(request?.originalUrl || request?.url || '');
      const ipAddress = getRequestIpAddress(request);

      this.logger.warn({
        event: 'AUTHZ_DENIED',
        guard: 'RolesGuard',
        reason,
        actorId: user?.id ?? null,
        actorRole: user?.role?.code ?? user?.role?.name ?? null,
        companyId: user?.employee?.companyId ?? user?.companyId ?? null,
        method,
        path,
        requiredRoles,
        ipAddress: ipAddress ?? null,
      });

      // Persist authenticated-actor denials to the audit trail (A09 / CWE-778).
      // Anonymous probes (no user.id) are WARN-logged only, to avoid flooding
      // audit_logs from unauthenticated scans. Fire-and-forget — never blocks.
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
              guard: 'RolesGuard',
              reason,
              requiredRoles,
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

  private async loadRoleHierarchy(companyId: string): Promise<Record<string, string[]>> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { settings: true },
    });

    return parseRoleHierarchy(company?.settings);
  }
}
