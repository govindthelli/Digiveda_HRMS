import { Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import {
  AuthorizationService,
  PermissionGrant,
} from '../../../common/authorization/authorization.service';
import { PrismaService } from '../../../common/prisma';
import { getEffectiveRoleCode } from '../../../common/utils/access-control.util';

interface JwtPayload {
  sub: string;
  email: string;
  roleId: string;
  companyId?: string | null;
  sid?: string;
}

// Custom JWT extractor: tries cookie first, falls back to Authorization header
const cookieExtractor = (req: Request) => {
  let token = null;
  if (req && req.cookies) {
    token = req.cookies['accessToken'];
  }
  // Fallback to Authorization header for backward compatibility
  if (!token && req.headers.authorization) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7);
    }
  }
  return token;
};

/**
 * Every authenticated request used to open a Prisma interactive transaction here, purely to set
 * the transaction-local `app.tenant_bypass` GUC that the `users`/`roles` RLS policies require.
 * That transaction holds a pooled connection for its whole life, and the pool tops out at
 * Prisma's default (physical cores x 2 + 1 = 9 on this host). A page that fires several requests
 * at once therefore starved the pool and failed authentication with P2028 "Unable to start a
 * transaction in the given time" -- surfacing as a random 500 on whichever call lost the race.
 *
 * Two changes remove that from the hot path:
 *   1. The session/revocation lookup runs OUTSIDE any scope. `refresh_tokens` is not a
 *      tenant-scoped model and has RLS disabled, so it never needed the bypass. Revocation is
 *      still checked on EVERY request -- logout stays instant.
 *   2. The user + role + permission lookup (the only part that needs the GUC) is memoised for a
 *      few seconds per user, so a burst of parallel requests opens one transaction, not N.
 *
 * Trade-off, deliberately narrow: a change to the USER record (deactivation, role or permission
 * change) can take up to JWT_USER_CACHE_TTL_MS to take effect. Session revocation is unaffected.
 * Set JWT_USER_CACHE_TTL_MS=0 to disable the cache entirely.
 */
const USER_CACHE_TTL_MS = Number(process.env.JWT_USER_CACHE_TTL_MS ?? 5000);

type CachedAuthUser = { value: unknown; expiresAt: number };

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly userCache = new Map<string, CachedAuthUser>();

  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
    @Optional() private readonly authorizationService?: AuthorizationService
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        cookieExtractor,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      // passport-jwt v4 (Nest 11) types secretOrKey as string | Buffer (no undefined);
      // the secret is required + validated at boot, so resolve it strictly.
      secretOrKey: configService.getOrThrow<string>('jwt.secret'),
      // Pin the accepted signature algorithm so a token cannot be accepted under
      // a different/weaker algorithm (alg-confusion / alg:none defense — CWE-347).
      algorithms: ['HS256'],
    });
  }

  async validate(payload: JwtPayload) {
    if (!payload.sid) {
      throw new UnauthorizedException('Session is no longer active');
    }

    // Revocation check on EVERY request. `RefreshToken` is not a tenant-scoped model and
    // `refresh_tokens` has RLS disabled, so this needs no bypass scope -- and therefore no
    // interactive transaction, which is what used to hold a pooled connection here.
    const session = await this.prisma.refreshToken.findUnique({
      where: { id: payload.sid },
      select: { id: true, userId: true, isRevoked: true, expiresAt: true },
    });

    if (
      !session ||
      session.userId !== payload.sub ||
      session.isRevoked ||
      session.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Session is no longer active');
    }

    return this.resolveAuthUser(payload);
  }

  /** Cached per user for USER_CACHE_TTL_MS; see the note on the constant. */
  private async resolveAuthUser(payload: JwtPayload) {
    const cached = this.userCache.get(payload.sub);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...(cached.value as Record<string, unknown>), sessionId: payload.sid };
    }

    const authUser = await this.loadAuthUser(payload);

    if (USER_CACHE_TTL_MS > 0) {
      // Bounded so a long-lived process cannot accumulate an entry per user seen.
      if (this.userCache.size > 5000) this.userCache.clear();
      this.userCache.set(payload.sub, {
        value: authUser,
        expiresAt: Date.now() + USER_CACHE_TTL_MS,
      });
    }

    return { ...authUser, sessionId: payload.sid };
  }

  private async loadAuthUser(payload: JwtPayload) {
    // Only THIS lookup needs the bypass scope: `users` and `roles` carry RLS policies that
    // pass only when app.tenant_bypass='on' (or the company GUC matches, which is not known
    // yet at guard time).
    return this.prisma.runAsSystem(async () => {
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          email: true,
          isActive: true,
          companyId: true,
          role: {
            include: {
              permissions: {
                include: {
                  permission: true,
                },
              },
            },
          },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              companyId: true,
              departmentId: true,
              locationId: true,
            },
          },
        },
      });

      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      if (!user.isActive) {
        throw new UnauthorizedException('Account is deactivated');
      }

      if (!user.role) {
        throw new UnauthorizedException('User role is not configured');
      }

      if (!user.role.isActive) {
        throw new UnauthorizedException('User role is deactivated');
      }

      let permissions = user.role.permissions
        .map(rp => rp.permission?.code)
        .filter((code): code is string => typeof code === 'string' && code.length > 0);

      const effectiveCode = getEffectiveRoleCode(user.role);
      const resolvedCompanyId =
        user.companyId ?? user.employee?.companyId ?? payload.companyId ?? null;

      let permissionGrants: PermissionGrant[] = [];
      if (this.authorizationService) {
        try {
          permissionGrants = await this.authorizationService.loadGrantsForUser(
            user.id,
            resolvedCompanyId
          );
          permissions = [
            ...new Set([
              ...permissions,
              ...this.authorizationService.permissionCodesFromGrants(permissionGrants),
            ]),
          ];
        } catch {
          permissionGrants = [];
        }
      }

      // PLATFORM-GLOBAL super admin ONLY. The isSuperAdmin flag disables BOTH the Prisma
      // tenant-isolation middleware (tenant-context.interceptor -> tenant-isolation.middleware)
      // and Postgres RLS (prisma.service app.tenant_bypass), and lets the principal switch to any
      // company. It must therefore be reserved for a principal NOT bound to any tenant
      // (resolvedCompanyId === null). A tenant-bound SUPER_ADMIN is an org's own top admin: it
      // KEEPS its SUPER_ADMIN role (role-based guards still treat it as super WITHIN its tenant)
      // but is scoped to its own company at the data layer. Granting this flag to a tenant-bound
      // SUPER_ADMIN let it read and mutate every other tenant's data (OWASP A01 / CWE-639 --
      // a confirmed cross-tenant breach across all multi-tenant models).
      const isSuperAdmin =
        (effectiveCode === 'SUPER_ADMIN' || permissions.includes('super_admin')) &&
        resolvedCompanyId === null;

      return {
        id: user.id,
        email: user.email,
        role: {
          id: user.role.id,
          name: user.role.name,
          code: effectiveCode,
          displayCode: user.role.code,
          systemKey: user.role.systemKey,
          effectiveCode,
        },
        permissions,
        permissionGrants,
        companyId: resolvedCompanyId,
        employee: user.employee,
        isSuperAdmin, // platform-global tenant-isolation bypass (tenant-unbound super admin only)
      };
    });
  }
}
