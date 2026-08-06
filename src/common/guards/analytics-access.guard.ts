import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminConfigService } from '../../modules/admin-config/admin-config.service';
import {
  ANALYTICS_FEATURE_KEY,
  type AnalyticsFeature,
} from '../decorators/analytics-feature.decorator';
import { getEffectiveRoleCode } from '../utils/access-control.util';

interface CachedAccessControl {
  accessControl: Record<string, unknown>;
  expiresAt: number;
}

/**
 * Enforces the company-configured analytics access-control role overrides (Module 25 Analytics
 * Administration). Runs in addition to the static @Roles guard: when an admin has configured a
 * non-empty viewer-role list for the feature, only those roles (plus SUPER_ADMIN) may access it.
 * When no override is configured, the static @Roles guard governs.
 *
 * The per-company access-control policy is cached briefly so that a transient config-read failure
 * still enforces the last-known overrides (mirroring IpWhitelistGuard) instead of silently
 * neutralizing an admin's restrictions.
 */
@Injectable()
export class AnalyticsAccessGuard implements CanActivate {
  private readonly logger = new Logger(AnalyticsAccessGuard.name);
  private readonly cache = new Map<string, CachedAccessControl>();
  private readonly ttlMs = 30_000;

  constructor(
    private readonly reflector: Reflector,
    private readonly adminConfigService: AdminConfigService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<AnalyticsFeature>(ANALYTICS_FEATURE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!feature) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request?.user;
    if (!user) {
      return true; // Authentication is handled by the global JWT guard.
    }

    const roleCode = getEffectiveRoleCode(user.role);
    if (roleCode === 'SUPER_ADMIN' || user.isSuperAdmin) {
      return true;
    }

    const companyId = user.employee?.companyId || user.companyId;
    if (!companyId) {
      return true; // No company context; the static @Roles guard already applied.
    }

    const accessControl = await this.resolveAccessControl(companyId);
    if (accessControl === null) {
      return true; // No override ever observed and config unavailable → static @Roles governs.
    }

    const featureRoleKey: Record<AnalyticsFeature, string> = {
      dashboards: 'dashboardViewerRoles',
      predictive: 'predictiveViewerRoles',
      chatbot: 'chatbotRoles',
      reports: 'reportAdminRoles',
    };
    const configured = accessControl[featureRoleKey[feature]];
    if (!Array.isArray(configured) || configured.length === 0) {
      return true; // Not configured → static @Roles governs.
    }

    const allowedRoles = configured.map(role => String(role).toUpperCase());
    if (!allowedRoles.includes(roleCode)) {
      throw new ForbiddenException('Your role is not permitted to access this analytics feature');
    }
    return true;
  }

  /**
   * Resolve the company's analytics access-control map, caching it briefly. On a transient
   * config-read failure, fall back to the last-known cached policy so previously-configured
   * overrides remain enforced; only fail open (return null) when no policy was ever observed.
   */
  private async resolveAccessControl(
    companyId: string
  ): Promise<Record<string, unknown> | null> {
    const cached = this.cache.get(companyId);
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return cached.accessControl;
    }

    try {
      const config = await this.adminConfigService.getAnalyticsAdministration(companyId);
      const accessControl = (config?.accessControl || {}) as Record<string, unknown>;
      this.cache.set(companyId, { accessControl, expiresAt: now + this.ttlMs });
      return accessControl;
    } catch (error) {
      if (cached) {
        this.logger.warn(
          `Analytics access-control lookup failed for company ${companyId}; enforcing last-known cached policy. ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return cached.accessControl;
      }
      this.logger.warn(
        `Analytics access-control lookup failed for company ${companyId} with no cached policy; failing open to the static @Roles guard. ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }
}
