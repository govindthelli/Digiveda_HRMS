import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AdminConfigService } from '../../modules/admin-config/admin-config.service';
import { getRequestIpAddress } from '../utils/request-ip.util';
import { isIpAllowed } from '../utils/ip-allowlist.util';
import { getEffectiveRoleCode } from '../utils/access-control.util';

interface CachedPolicy {
  ipWhitelistingEnabled: boolean;
  ipWhitelist: string[];
  expiresAt: number;
}

/**
 * Enforces the company IP whitelist on EVERY authenticated request (Module 25.1 Security),
 * complementing the login-time check so a session cannot continue from a disallowed network.
 * The per-company security policy is cached briefly to avoid a database read on every request.
 * If the policy lookup fails, a previously cached enabled policy is still enforced; otherwise
 * authenticated tenant traffic fails closed so outages do not silently disable this control.
 */
@Injectable()
export class IpWhitelistGuard implements CanActivate {
  private readonly cache = new Map<string, CachedPolicy>();
  private readonly ttlMs = 30_000;

  constructor(private readonly adminConfigService: AdminConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }
    const request = context.switchToHttp().getRequest();
    const user = request?.user;
    // Unauthenticated/public routes have no user; auth is enforced by the JWT guard.
    if (!user) {
      return true;
    }
    if (getEffectiveRoleCode(user.role) === 'SUPER_ADMIN' || user.isSuperAdmin) {
      return true;
    }

    const companyId = user.employee?.companyId || user.companyId;
    if (!companyId) {
      return true;
    }

    const policy = await this.resolvePolicy(companyId);
    if (!policy || !policy.ipWhitelistingEnabled) {
      return true;
    }

    const ipAddress = getRequestIpAddress(request);
    if (!isIpAllowed(ipAddress, policy.ipWhitelist)) {
      throw new ForbiddenException('Access denied from this network');
    }
    return true;
  }

  private async resolvePolicy(companyId: string): Promise<CachedPolicy | null> {
    const cached = this.cache.get(companyId);
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return cached;
    }
    try {
      const policy = await this.adminConfigService.getSecurityPolicy(companyId);
      const entry: CachedPolicy = {
        ipWhitelistingEnabled: Boolean(policy?.ipWhitelistingEnabled),
        ipWhitelist: Array.isArray(policy?.ipWhitelist) ? policy.ipWhitelist : [],
        expiresAt: now + this.ttlMs,
      };
      this.cache.set(companyId, entry);
      return entry;
    } catch {
      if (cached?.ipWhitelistingEnabled) {
        return cached;
      }
      throw new ForbiddenException('Network access policy is temporarily unavailable');
    }
  }
}
