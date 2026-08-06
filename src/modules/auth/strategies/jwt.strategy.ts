import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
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

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private prisma: PrismaService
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
    // The JWT guard runs BEFORE the request's RLS scope is established, and looks
    // up the session/user by id across tenants. Run these reads in a system
    // (bypass) scope so they are not RLS-denied under the non-superuser app role.
    return this.prisma.runAsSystem(async () => {
      if (!payload.sid) {
        throw new UnauthorizedException('Session is no longer active');
      }

      const session = await this.prisma.refreshToken.findUnique({
      where: { id: payload.sid },
      select: {
        id: true,
        userId: true,
        isRevoked: true,
        expiresAt: true,
      },
    });

    if (
      !session ||
      session.userId !== payload.sub ||
      session.isRevoked ||
      session.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Session is no longer active');
    }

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

    const permissions = user.role.permissions
      .map(rp => rp.permission?.code)
      .filter((code): code is string => typeof code === 'string' && code.length > 0);

    const effectiveCode = getEffectiveRoleCode(user.role);
    const resolvedCompanyId = user.companyId ?? user.employee?.companyId ?? payload.companyId ?? null;

    // PLATFORM-GLOBAL super admin ONLY. The isSuperAdmin flag disables BOTH the Prisma
    // tenant-isolation middleware (tenant-context.interceptor -> tenant-isolation.middleware)
    // and Postgres RLS (prisma.service app.tenant_bypass), and lets the principal switch to any
    // company. It must therefore be reserved for a principal NOT bound to any tenant
    // (resolvedCompanyId === null). A tenant-bound SUPER_ADMIN is an org's own top admin: it
    // KEEPS its SUPER_ADMIN role (role-based guards still treat it as super WITHIN its tenant)
    // but is scoped to its own company at the data layer. Granting this flag to a tenant-bound
    // SUPER_ADMIN let it read and mutate every other tenant's data (OWASP A01 / CWE-639 —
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
      companyId: resolvedCompanyId,
      employee: user.employee,
      sessionId: payload.sid,
      isSuperAdmin, // platform-global tenant-isolation bypass (tenant-unbound super admin only)
      };
    });
  }
}
