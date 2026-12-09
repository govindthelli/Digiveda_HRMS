import { Injectable, Logger, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, hkdfSync, randomInt } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { AuthorizationService } from '../../common/authorization/authorization.service';
import { PrismaService } from '../../common/prisma';
import { EncryptionService } from '../../common/utils/encryption.util';
import {
  buildOtpauthUrl,
  generateRecoveryCodes,
  generateTotpSecret,
  normalizeRecoveryCode,
  verifyTotp,
  verifyTotpWithStep,
} from './totp.util';
import { UsersService } from '../users/users.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RegisterPushTokenDto, UnregisterPushTokenDto } from './dto/register-push-token.dto';
import { EnsureMobileDeviceBindingDto } from './dto/ensure-mobile-device-binding.dto';
import { UpdateMobilePreferencesDto } from './dto/update-mobile-preferences.dto';
import { getEffectiveRoleCode } from '../../common/utils/access-control.util';

interface JwtPayload {
  sub: string;
  email: string;
  roleId: string;
  companyId?: string | null;
  sid?: string;
}

interface PasswordResetPayload {
  sub: string;
  type: 'password-reset';
  tokenId: string;
}

export interface TokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  sessionId?: string;
  deviceBindingId?: string | null;
  companyId?: string | null;
  employeeId?: string | null;
}

const MFA_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MFA_CODE_LENGTH = 8;

type MobilePreferences = {
  notificationsEnabled: boolean;
  biometricEnabled: boolean;
  privacyModeEnabled: boolean;
  language: 'EN' | 'HI' | 'AR';
};

type MobileDeviceContext = {
  bindingId?: string;
  installationId?: string;
  platform?: string;
  deviceName?: string;
  deviceModel?: string;
  appVersion?: string;
  userAgent?: string;
  ipAddress?: string;
};

type SecurityPolicy = {
  allowLogin: boolean;
  minPasswordLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
  passwordExpiryDays: number;
  passwordHistoryCount: number;
  mfaEnforced: boolean;
  ipWhitelistingEnabled: boolean;
  ipWhitelist: string[];
  sessionTimeoutMinutes: number;
  concurrentSessionLimit: number;
  loginWindowEnabled: boolean;
  loginWindowStart: string;
  loginWindowEnd: string;
  loginTimezone: string;
};

type UserWithSecurityContext = {
  id: string;
  email: string;
  companyId?: string | null;
  roleId: string;
  password: string;
  passwordChangedAt?: Date | null;
  passwordHistory?: unknown;
  isActive: boolean;
  failedLoginAttempts?: number;
  lastFailedLoginAt?: Date | null;
  lockedUntil?: Date | null;
  totpEnabled?: boolean;
  totpSecret?: string | null;
  totpRecoveryCodes?: unknown;
  role: {
    id: string;
    code: string;
    name: string;
    systemKey?: string | null;
    effectiveCode?: string;
    isActive?: boolean;
  };
  employee: {
    id: string;
    companyId: string;
  } | null;
};

type AuthValidationContext = {
  ipAddress?: string;
  userAgent?: string;
  mfaCode?: string;
  companyCode?: string;
};

/**
 * Generic, non-enumerable failure message returned for every public login
 * rejection (unknown email, wrong password, deactivated, locked, multi-tenant
 * ambiguity, ...). Server-side controls (lockout, MFA) are still enforced; only
 * the externally observable message is collapsed to a single value so an
 * attacker cannot use the response to confirm an account exists or infer its
 * state. See OWASP ASVS V2 / OWASP A07:2021.
 */
const GENERIC_LOGIN_FAILURE_MESSAGE = 'Invalid credentials';

type LoginFailureReason =
  | 'UNKNOWN_EMAIL'
  | 'INACTIVE'
  | 'LOCKED'
  | 'LOGIN_DISABLED'
  | 'IP_DENIED'
  | 'LOGIN_WINDOW_DENIED'
  | 'BAD_PASSWORD'
  | 'PASSWORD_EXPIRED'
  | 'MFA_FAILED'
  | 'MULTIPLE_ACCOUNTS';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  /**
   * Emit a structured, single-line, clearly-named security alert that monitoring
   * can match on and page (SEC-M12). These events are ALSO audit-logged; this is
   * the real-time, alertable signal sitting alongside the durable audit trail.
   * Best-effort: alerting must never alter the authentication outcome.
   */
  private emitSecurityAlert(
    event: 'ACCOUNT_LOCKED' | 'LOGIN_FAILED_THRESHOLD' | 'REFRESH_TOKEN_REUSE',
    details: Record<string, unknown>
  ): void {
    try {
      this.logger.warn(`SECURITY_ALERT event=${event} ${JSON.stringify(details)}`);
    } catch {
      // Alerting must never block or alter the authentication outcome.
    }
  }

  constructor(
    private prisma: PrismaService,
    private usersService: UsersService,
    private jwtService: JwtService,
    private configService: ConfigService,
    private notificationsService: NotificationsService,
    private adminConfigService: AdminConfigService,
    private encryptionService: EncryptionService,
    private authorizationService?: AuthorizationService
  ) {}

  async validateUser(email: string, password: string, context: AuthValidationContext = {}) {
    const resolved = await this.resolveAuthUserByEmail(email, context.companyCode);

    // Multiple accounts across tenants for the same email: do NOT confirm the
    // email exists or that it spans N tenants. Record the event and return the
    // same generic failure as every other branch.
    if (resolved === 'AMBIGUOUS') {
      await this.recordFailedLogin(null, 'MULTIPLE_ACCOUNTS', context, email);
      throw new UnauthorizedException(GENERIC_LOGIN_FAILURE_MESSAGE);
    }

    const user = resolved;

    if (!user) {
      // Unknown email — still audited so password-spraying leaves a trail.
      await this.recordFailedLogin(null, 'UNKNOWN_EMAIL', context, email);
      throw new UnauthorizedException(GENERIC_LOGIN_FAILURE_MESSAGE);
    }

    if (!user.isActive) {
      // Do not disclose "Account is deactivated" on the public response.
      await this.recordFailedLogin(user, 'INACTIVE', context);
      throw new UnauthorizedException(GENERIC_LOGIN_FAILURE_MESSAGE);
    }

    if (user.role?.isActive === false) {
      await this.recordFailedLogin(user, 'INACTIVE', context);
      throw new UnauthorizedException(GENERIC_LOGIN_FAILURE_MESSAGE);
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      // Lockout is still enforced server-side; we just don't leak the countdown.
      await this.recordFailedLogin(user, 'LOCKED', context);
      throw new UnauthorizedException(GENERIC_LOGIN_FAILURE_MESSAGE);
    }

    const securityPolicy = await this.resolveSecurityPolicy(
      user.companyId ?? user.employee?.companyId
    );
    if (!securityPolicy.allowLogin) {
      await this.recordFailedLogin(user, 'LOGIN_DISABLED', context);
      throw new UnauthorizedException(GENERIC_LOGIN_FAILURE_MESSAGE);
    }

    if (
      securityPolicy.ipWhitelistingEnabled &&
      !this.isIpAllowed(context.ipAddress, securityPolicy.ipWhitelist)
    ) {
      await this.recordFailedLogin(user, 'IP_DENIED', context);
      throw new UnauthorizedException('Login denied from this network');
    }

    if (
      securityPolicy.loginWindowEnabled &&
      !this.isWithinLoginWindow(
        securityPolicy.loginWindowStart,
        securityPolicy.loginWindowEnd,
        securityPolicy.loginTimezone
      )
    ) {
      await this.recordFailedLogin(user, 'LOGIN_WINDOW_DENIED', context);
      throw new UnauthorizedException('Login is not allowed at this time');
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      await this.registerFailedLoginAttempt(user, context);
      throw new UnauthorizedException(GENERIC_LOGIN_FAILURE_MESSAGE);
    }

    if (this.isPasswordExpired(user.passwordChangedAt, securityPolicy.passwordExpiryDays)) {
      await this.recordFailedLogin(user, 'PASSWORD_EXPIRED', context);
      throw new UnauthorizedException('Password expired. Please reset your password.');
    }

    // Challenge MFA when the company policy enforces it OR the user has
    // personally enrolled an authenticator (per-user opt-in MFA). Without the
    // `user.totpEnabled` clause a self-enrolled user is never challenged when
    // the default policy ships `mfaEnforced=false` (SEC-006).
    if (securityPolicy.mfaEnforced || user.totpEnabled) {
      try {
        await this.ensureMfaVerified(user, context.mfaCode);
      } catch (error) {
        if (
          error instanceof UnauthorizedException &&
          String(error.message || '').includes('Invalid MFA code')
        ) {
          await this.registerFailedLoginAttempt(user, context, 'MFA_FAILED');
        }
        throw error;
      }
    }

    // Update last login and clear any failed-attempt state
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        lastLoginAt: new Date(),
        failedLoginAttempts: 0,
        lastFailedLoginAt: null,
        lockedUntil: null,
      },
    });

    if (!user.role) {
      return user;
    }

    return {
      ...user,
      role: {
        ...user.role,
        effectiveCode: getEffectiveRoleCode(user.role),
      },
    };
  }

  async login(loginDto: LoginDto, deviceContext?: MobileDeviceContext): Promise<TokenResponse> {
    const user = await this.validateUser(loginDto.email, loginDto.password, {
      mfaCode: loginDto.mfaCode,
      companyCode: loginDto.companyCode,
    });
    return this.loginWithUser(
      {
        id: user.id,
        email: user.email,
        roleId: user.roleId,
        companyId: user.companyId ?? user.employee?.companyId ?? null,
      },
      deviceContext
    );
  }

  /**
   * Issue access + refresh tokens for an already validated user.
   *
   * This avoids validating credentials twice when using AuthGuard('local'),
   * where the LocalStrategy already calls validateUser() and attaches req.user.
   */
  async loginWithUser(
    user: {
      id: string;
      email: string;
      roleId: string;
      companyId?: string | null;
    },
    deviceContext?: MobileDeviceContext
  ): Promise<TokenResponse> {
    const resolvedCompanyId = user.companyId || (await this.resolveUserCompanyId(user.id));
    const securityPolicy = await this.resolveSecurityPolicy(resolvedCompanyId);
    const accessTokenTtlSeconds = this.resolveAccessTokenTtlSeconds(securityPolicy);
    const mobileDeviceBinding = await this.resolveMobileDeviceBindingForSession(
      user.id,
      deviceContext
    );
    await this.enforceConcurrentSessionLimit(user.id, securityPolicy.concurrentSessionLimit);
    const refreshToken = await this.createRefreshToken(
      user.id,
      securityPolicy.sessionTimeoutMinutes,
      {
        deviceBindingId: mobileDeviceBinding?.id,
        sessionLabel: this.buildSessionLabel(deviceContext, mobileDeviceBinding) || undefined,
        platform: this.normalizeNullable(deviceContext?.platform) || undefined,
        userAgent: this.normalizeNullable(deviceContext?.userAgent) || undefined,
        ipAddress: this.normalizeNullable(deviceContext?.ipAddress) || undefined,
      }
    );
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      roleId: user.roleId,
      companyId: resolvedCompanyId ?? null,
      sid: refreshToken.id,
    };
    const accessToken = this.jwtService.sign(payload, {
      expiresIn: accessTokenTtlSeconds,
    });

    // Log the login
    await this.prisma.auditLog.create({
      data: {
        companyId: resolvedCompanyId || undefined,
        userId: user.id,
        action: 'LOGIN',
        module: 'auth',
        entityId: user.id,
        entityType: 'User',
      },
    });

    return {
      accessToken,
      refreshToken: refreshToken.token,
      expiresIn: `${accessTokenTtlSeconds}s`,
      accessTokenTtlSeconds,
      refreshTokenTtlSeconds: refreshToken.ttlSeconds,
      sessionId: refreshToken.id,
      deviceBindingId: mobileDeviceBinding?.id ?? null,
      companyId: resolvedCompanyId ?? null,
    };
  }

  async logout(userId: string, refreshToken?: string) {
    const normalizedRefreshToken = this.normalizeNullable(refreshToken);
    if (normalizedRefreshToken) {
      await this.prisma.refreshToken.updateMany({
        where: {
          userId,
          token: this.hashRefreshToken(normalizedRefreshToken),
        },
        data: { isRevoked: true },
      });
    } else {
      // Revoke all refresh tokens for this user
      await this.prisma.refreshToken.updateMany({
        where: { userId },
        data: { isRevoked: true },
      });
    }

    // Log the logout
    await this.prisma.auditLog.create({
      data: {
        companyId: (await this.resolveUserCompanyId(userId)) || undefined,
        userId,
        action: 'LOGOUT',
        module: 'auth',
        entityId: userId,
        entityType: 'User',
      },
    });

    return { message: 'Logged out successfully' };
  }

  async refreshTokens(
    refreshTokenDto: RefreshTokenDto,
    deviceContext?: MobileDeviceContext
  ): Promise<TokenResponse> {
    const refreshToken = this.normalizeRefreshTokenValue(refreshTokenDto.refreshToken);
    const hashedRefreshToken = this.hashRefreshToken(refreshToken);

    const storedToken = await this.prisma.refreshToken.findFirst({
      where: {
        token: hashedRefreshToken,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            companyId: true,
            roleId: true,
            isActive: true,
            role: {
              select: {
                id: true,
                code: true,
                name: true,
                systemKey: true,
                isActive: true,
              },
            },
            employee: {
              select: {
                id: true,
                companyId: true,
              },
            },
          },
        },
        deviceBinding: {
          select: {
            id: true,
            deviceName: true,
            deviceModel: true,
            installationId: true,
          },
        },
      },
    });

    if (!storedToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (storedToken.isRevoked) {
      // Reuse of an already-rotated refresh token is the classic indicator of
      // token theft (OAuth 2.0 Security BCP / rotation with reuse detection).
      // Contain the incident: revoke every still-active refresh token for this
      // user (the whole lineage) and record a security event so the legitimate
      // and attacker sessions are both invalidated and re-authentication is
      // forced. Best-effort — a failure here must not turn into a 500.
      await this.handleRefreshTokenReuse(storedToken);
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    if (new Date() > storedToken.expiresAt) {
      throw new UnauthorizedException('Refresh token has expired');
    }

    if (!storedToken.user.isActive) {
      throw new UnauthorizedException('Account is deactivated');
    }

    if (storedToken.user.role?.isActive === false) {
      throw new UnauthorizedException('User role is deactivated');
    }

    // Revoke the old refresh token
    await this.prisma.refreshToken.update({
      where: { id: storedToken.id },
      data: { isRevoked: true, lastSeenAt: new Date() },
    });

    // Generate new tokens
    const resolvedCompanyId = storedToken.user.companyId ?? storedToken.user.employee?.companyId;
    const securityPolicy = await this.resolveSecurityPolicy(resolvedCompanyId);
    const accessTokenTtlSeconds = this.resolveAccessTokenTtlSeconds(securityPolicy);

    await this.enforceConcurrentSessionLimit(
      storedToken.user.id,
      securityPolicy.concurrentSessionLimit
    );

    const mobileDeviceBinding = await this.resolveMobileDeviceBindingForSession(
      storedToken.user.id,
      {
        ...deviceContext,
        bindingId:
          this.normalizeNullable(deviceContext?.bindingId) ||
          this.normalizeNullable(storedToken.deviceBindingId) ||
          undefined,
        installationId:
          this.normalizeNullable(deviceContext?.installationId) ||
          this.normalizeNullable(storedToken.deviceBinding?.installationId) ||
          undefined,
      }
    );
    const newRefreshToken = await this.createRefreshToken(
      storedToken.user.id,
      securityPolicy.sessionTimeoutMinutes,
      {
        deviceBindingId:
          mobileDeviceBinding?.id ||
          this.normalizeNullable(storedToken.deviceBindingId) ||
          undefined,
        sessionLabel: this.buildSessionLabel(deviceContext, mobileDeviceBinding) || undefined,
        platform:
          this.normalizeNullable(deviceContext?.platform) ||
          this.normalizeNullable(storedToken.platform) ||
          undefined,
        userAgent:
          this.normalizeNullable(deviceContext?.userAgent) ||
          this.normalizeNullable(storedToken.userAgent) ||
          undefined,
        ipAddress:
          this.normalizeNullable(deviceContext?.ipAddress) ||
          this.normalizeNullable(storedToken.ipAddress) ||
          undefined,
      }
    );
    const payload: JwtPayload = {
      sub: storedToken.user.id,
      email: storedToken.user.email,
      roleId: storedToken.user.roleId,
      companyId: resolvedCompanyId ?? null,
      sid: newRefreshToken.id,
    };
    const accessToken = this.jwtService.sign(payload, {
      expiresIn: accessTokenTtlSeconds,
    });

    return {
      accessToken,
      refreshToken: newRefreshToken.token,
      expiresIn: `${accessTokenTtlSeconds}s`,
      accessTokenTtlSeconds,
      refreshTokenTtlSeconds: newRefreshToken.ttlSeconds,
      sessionId: newRefreshToken.id,
      deviceBindingId:
        mobileDeviceBinding?.id || this.normalizeNullable(storedToken.deviceBindingId) || null,
      companyId: resolvedCompanyId ?? null,
      employeeId: storedToken.user.employee?.id ?? null,
    };
  }

  /**
   * Refresh-token reuse / theft containment. Invoked when a refresh token that
   * has already been rotated (isRevoked) is presented again. Revokes all of the
   * user's remaining active refresh tokens and writes a REFRESH_TOKEN_REUSE
   * security audit event. Best-effort: any failure is swallowed so the caller
   * still returns the standard 401 rather than a 500.
   */
  private async handleRefreshTokenReuse(storedToken: {
    id: string;
    userId: string;
    user?: { companyId?: string | null; employee?: { companyId?: string | null } | null } | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<void> {
    try {
      const revoked = await this.prisma.refreshToken.updateMany({
        where: { userId: storedToken.userId, isRevoked: false },
        data: { isRevoked: true, lastSeenAt: new Date() },
      });

      const companyId =
        storedToken.user?.companyId ?? storedToken.user?.employee?.companyId ?? undefined;

      await this.prisma.auditLog.create({
        data: {
          companyId,
          userId: storedToken.userId,
          action: 'REFRESH_TOKEN_REUSE',
          module: 'auth',
          entityId: storedToken.userId,
          entityType: 'User',
          ipAddress: this.normalizeNullable(storedToken.ipAddress) ?? undefined,
          userAgent: this.normalizeNullable(storedToken.userAgent) ?? undefined,
          newValue: {
            replayedTokenId: storedToken.id,
            revokedActiveSessions: revoked.count,
            detail: 'Rotated refresh token replayed; token family revoked.',
          },
        },
      });

      this.emitSecurityAlert('REFRESH_TOKEN_REUSE', {
        userId: storedToken.userId,
        companyId: companyId ?? null,
        replayedTokenId: storedToken.id,
        revokedActiveSessions: revoked.count,
        ipAddress: this.normalizeNullable(storedToken.ipAddress) ?? null,
      });
    } catch {
      // Containment must never convert the 401 into a server error.
    }
  }

  private async createRefreshToken(
    userId: string,
    sessionTimeoutMinutes?: number,
    sessionMetadata?: {
      deviceBindingId?: string;
      sessionLabel?: string;
      platform?: string;
      userAgent?: string;
      ipAddress?: string;
    }
  ): Promise<{ id: string; token: string; ttlSeconds: number }> {
    const token = uuidv4();
    const tokenHash = this.hashRefreshToken(token);
    const fallbackExpiry = this.configService.get<string>('jwt.refreshExpiresIn') || '7d';
    const fallbackTtl = this.parseDurationToSeconds(fallbackExpiry);
    const ttlSeconds =
      Number.isFinite(sessionTimeoutMinutes) && (sessionTimeoutMinutes || 0) > 0
        ? Math.max(60, Math.round((sessionTimeoutMinutes || 0) * 60))
        : fallbackTtl;

    const expiresAt = new Date();
    expiresAt.setSeconds(expiresAt.getSeconds() + ttlSeconds);

    const created = await this.prisma.refreshToken.create({
      data: {
        token: tokenHash,
        userId,
        expiresAt,
        deviceBindingId: this.normalizeNullable(sessionMetadata?.deviceBindingId),
        sessionLabel: this.normalizeNullable(sessionMetadata?.sessionLabel),
        platform: this.normalizeNullable(sessionMetadata?.platform),
        userAgent: this.normalizeNullable(sessionMetadata?.userAgent),
        ipAddress: this.normalizeNullable(sessionMetadata?.ipAddress),
      },
      select: {
        id: true,
      },
    });

    return { id: created.id, token, ttlSeconds };
  }

  private normalizeRefreshTokenValue(refreshToken: string) {
    const normalized = String(refreshToken || '').trim();
    if (!normalized) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    return normalized;
  }

  private hashRefreshToken(refreshToken: string) {
    return createHash('sha256').update(refreshToken).digest('hex');
  }

  private async resolveUserCompanyId(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        companyId: true,
        employee: {
          select: {
            companyId: true,
          },
        },
      },
    });
    return user?.companyId ?? user?.employee?.companyId;
  }

  async resolveActiveCompanyId(params: {
    homeCompanyId?: string | null;
    employeeId?: string | null;
    requestedCompanyId?: string | null;
  }) {
    const homeCompanyId = this.normalizeNullable(params.homeCompanyId);
    const requestedCompanyId = this.normalizeNullable(params.requestedCompanyId);

    if (!homeCompanyId) {
      return undefined;
    }

    if (!requestedCompanyId || requestedCompanyId === homeCompanyId) {
      return homeCompanyId;
    }

    const accessibleCompanyIds = await this.resolveAccessibleCompanyIds(
      homeCompanyId,
      params.employeeId
    );

    return accessibleCompanyIds.includes(requestedCompanyId) ? requestedCompanyId : homeCompanyId;
  }

  private async resolveAccessibleCompanyIds(homeCompanyId: string, employeeId?: string | null) {
    const rootCompanyId = await this.resolveRootCompanyId(homeCompanyId);
    const hierarchyIds = await this.resolveCompanyHierarchyIds(rootCompanyId);
    const normalizedEmployeeId = this.normalizeNullable(employeeId);
    const transferCompanyIds = normalizedEmployeeId
      ? await this.prisma.entityTransfer.findMany({
          where: {
            employeeId: normalizedEmployeeId,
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
        homeCompanyId,
        ...hierarchyIds,
        ...transferCompanyIds.flatMap(row => [row.fromCompanyId, row.toCompanyId]),
      ])
    );
  }

  private async resolveRootCompanyId(companyId: string) {
    let cursorId = companyId;
    const visited = new Set<string>();

    while (cursorId) {
      if (visited.has(cursorId)) {
        return companyId;
      }
      visited.add(cursorId);

      const company = await this.prisma.company.findUnique({
        where: { id: cursorId },
        select: { id: true, parentCompanyId: true },
      });

      if (!company) {
        return companyId;
      }

      if (!company.parentCompanyId) {
        return company.id;
      }

      cursorId = company.parentCompanyId;
    }

    return companyId;
  }

  private async resolveCompanyHierarchyIds(rootCompanyId: string) {
    const visited = new Set<string>();
    const queue = [rootCompanyId];
    const companyIds: string[] = [];

    while (queue.length > 0) {
      const currentId = queue.shift();
      if (!currentId || visited.has(currentId)) {
        continue;
      }

      visited.add(currentId);
      companyIds.push(currentId);

      const children = await this.prisma.company.findMany({
        where: { parentCompanyId: currentId, isActive: true },
        select: { id: true },
      });

      queue.push(...children.map(child => child.id));
    }

    return companyIds.length > 0 ? companyIds : [rootCompanyId];
  }

  private async resolveSecurityPolicy(companyId?: string | null): Promise<SecurityPolicy> {
    const defaults = await Promise.resolve(this.adminConfigService.getDefaultSecurityPolicy());
    const scopedPolicy = companyId
      ? await this.adminConfigService.getSecurityPolicy(companyId)
      : defaults;
    const policy = {
      ...defaults,
      ...scopedPolicy,
    };

    return {
      allowLogin: Boolean(policy.allowLogin),
      minPasswordLength: Number(policy.minPasswordLength),
      requireUppercase: Boolean(policy.requireUppercase),
      requireLowercase: Boolean(policy.requireLowercase),
      requireNumber: Boolean(policy.requireNumber),
      requireSpecial: Boolean(policy.requireSpecial),
      passwordExpiryDays: Number(policy.passwordExpiryDays),
      passwordHistoryCount: Number(policy.passwordHistoryCount),
      mfaEnforced: Boolean(policy.mfaEnforced),
      ipWhitelistingEnabled: Boolean(policy.ipWhitelistingEnabled),
      ipWhitelist: Array.isArray(policy.ipWhitelist)
        ? policy.ipWhitelist.map(entry => String(entry))
        : [],
      sessionTimeoutMinutes: Number(policy.sessionTimeoutMinutes),
      concurrentSessionLimit: Number(policy.concurrentSessionLimit),
      loginWindowEnabled: Boolean(policy.loginWindowEnabled),
      loginWindowStart: String(policy.loginWindowStart),
      loginWindowEnd: String(policy.loginWindowEnd),
      loginTimezone: String(policy.loginTimezone),
    };
  }

  private parseDurationToSeconds(duration: string) {
    const match = duration.match(/^(\d+)([smhd])$/);
    if (!match) {
      throw new Error('Invalid duration format');
    }
    const value = Number(match[1]);
    const unit = match[2];
    if (unit === 's') return value;
    if (unit === 'm') return value * 60;
    if (unit === 'h') return value * 60 * 60;
    return value * 60 * 60 * 24;
  }

  private resolveAccessTokenTtlSeconds(policy: SecurityPolicy) {
    const configured = this.configService.get<string>('jwt.expiresIn') || '15m';
    const configuredSeconds = this.parseDurationToSeconds(configured);
    const sessionBound = Math.max(300, Math.round(policy.sessionTimeoutMinutes * 60));
    return Math.min(configuredSeconds, sessionBound);
  }

  private async enforceConcurrentSessionLimit(userId: string, limitRaw: number) {
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.round(limitRaw)) : 3;
    const activeTokens = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        isRevoked: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: {
        createdAt: 'asc',
      },
      select: {
        id: true,
      },
    });

    if (activeTokens.length < limit) {
      return;
    }

    const revokeCount = activeTokens.length - limit + 1;
    const toRevokeIds = activeTokens.slice(0, revokeCount).map(entry => entry.id);
    if (toRevokeIds.length === 0) {
      return;
    }

    await this.prisma.refreshToken.updateMany({
      where: { id: { in: toRevokeIds } },
      data: { isRevoked: true },
    });
  }

  private isIpAllowed(ipAddress: string | undefined, whitelist: string[]) {
    if (!whitelist.length) {
      return true;
    }
    if (!ipAddress) {
      return false;
    }
    const normalizedIp = ipAddress.replace(/^::ffff:/, '').trim();
    return whitelist.some(entry => {
      const candidate = entry.trim();
      if (!candidate) {
        return false;
      }
      if (candidate.includes('/')) {
        return this.isIpv4InCidr(normalizedIp, candidate);
      }
      return candidate === normalizedIp;
    });
  }

  private isIpv4InCidr(ipAddress: string, cidr: string) {
    const [network, maskRaw] = cidr.split('/');
    const mask = Number(maskRaw);
    if (!Number.isInteger(mask) || mask < 0 || mask > 32) {
      return false;
    }
    const ipInt = this.ipv4ToInt(ipAddress);
    const networkInt = this.ipv4ToInt(network);
    if (ipInt === null || networkInt === null) {
      return false;
    }
    const maskInt = mask === 0 ? 0 : (~0 << (32 - mask)) >>> 0;
    return (ipInt & maskInt) === (networkInt & maskInt);
  }

  private ipv4ToInt(ipAddress: string) {
    const parts = ipAddress.split('.');
    if (parts.length !== 4) {
      return null;
    }
    const numbers = parts.map(part => Number(part));
    if (numbers.some(entry => !Number.isInteger(entry) || entry < 0 || entry > 255)) {
      return null;
    }
    return (
      (((numbers[0] << 24) >>> 0) +
        ((numbers[1] << 16) >>> 0) +
        ((numbers[2] << 8) >>> 0) +
        (numbers[3] >>> 0)) >>>
      0
    );
  }

  private isWithinLoginWindow(start: string, end: string, timezone: string) {
    try {
      const formatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone || 'UTC',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const current = formatter.format(new Date());
      const toMinutes = (value: string) => {
        const [hour, minute] = value.split(':').map(entry => Number(entry));
        return hour * 60 + minute;
      };
      const currentMinutes = toMinutes(current);
      const startMinutes = toMinutes(start);
      const endMinutes = toMinutes(end);

      if (startMinutes <= endMinutes) {
        return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
      }
      return currentMinutes >= startMinutes || currentMinutes <= endMinutes;
    } catch {
      return true;
    }
  }

  private getMaxFailedLoginAttempts(): number {
    const raw = Number(process.env.AUTH_MAX_FAILED_LOGIN_ATTEMPTS || 5);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 5;
  }

  private getLockoutDurationMinutes(): number {
    const raw = Number(process.env.AUTH_LOCKOUT_MINUTES || 15);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 15;
  }

  private async registerFailedLoginAttempt(
    user: UserWithSecurityContext,
    context: AuthValidationContext = {},
    reason: LoginFailureReason = 'BAD_PASSWORD'
  ): Promise<void> {
    const maxAttempts = this.getMaxFailedLoginAttempts();
    const nextAttempts = Number(user.failedLoginAttempts || 0) + 1;
    const shouldLock = nextAttempts >= maxAttempts;
    const lockedUntil = shouldLock
      ? new Date(Date.now() + this.getLockoutDurationMinutes() * 60 * 1000)
      : null;

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: nextAttempts,
        lastFailedLoginAt: new Date(),
        lockedUntil,
      },
    });

    // Always record the individual failed attempt so brute-force / spraying
    // below the lockout threshold still leaves an auditable, per-actor trail.
    await this.recordFailedLogin(user, reason, context, undefined, nextAttempts);

    // Alert when the failed-attempt count crosses the lockout threshold (the
    // attempt that triggers lockout also passes this test). This is the
    // page-able real-time signal sitting alongside the LOGIN_FAILED audit row.
    if (nextAttempts >= maxAttempts) {
      this.emitSecurityAlert('LOGIN_FAILED_THRESHOLD', {
        userId: user.id,
        companyId: user.companyId ?? user.employee?.companyId ?? null,
        failedLoginAttempts: nextAttempts,
        maxAttempts,
        reason,
        ipAddress: this.normalizeNullable(context.ipAddress) ?? null,
      });
    }

    if (lockedUntil) {
      await this.prisma.auditLog.create({
        data: {
          companyId: user.companyId ?? user.employee?.companyId ?? undefined,
          userId: user.id,
          action: 'ACCOUNT_LOCKED',
          module: 'auth',
          entityId: user.id,
          entityType: 'User',
          ipAddress: this.normalizeNullable(context.ipAddress) ?? undefined,
          userAgent: this.normalizeNullable(context.userAgent) ?? undefined,
          newValue: { failedLoginAttempts: nextAttempts, lockedUntil: lockedUntil.toISOString() },
        },
      });

      this.emitSecurityAlert('ACCOUNT_LOCKED', {
        userId: user.id,
        companyId: user.companyId ?? user.employee?.companyId ?? null,
        failedLoginAttempts: nextAttempts,
        lockedUntil: lockedUntil.toISOString(),
        ipAddress: this.normalizeNullable(context.ipAddress) ?? null,
      });
    }
  }

  /**
   * Write a single LOGIN_FAILED audit entry for any failed authentication
   * branch. Never records the attempted password. For unknown-email / ambiguous
   * cases there is no user row, so userId is left null and only the failure
   * category (plus the attempted email, which is the targeted account) is kept.
   */
  private async recordFailedLogin(
    user: UserWithSecurityContext | null,
    reason: LoginFailureReason,
    context: AuthValidationContext = {},
    attemptedEmail?: string,
    failedAttempts?: number
  ): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          companyId: user?.companyId ?? user?.employee?.companyId ?? undefined,
          userId: user?.id ?? undefined,
          action: 'LOGIN_FAILED',
          module: 'auth',
          entityId: user?.id ?? undefined,
          entityType: 'User',
          ipAddress: this.normalizeNullable(context.ipAddress) ?? undefined,
          userAgent: this.normalizeNullable(context.userAgent) ?? undefined,
          newValue: {
            reason,
            attemptedEmail: user
              ? this.normalizeEmail(user.email)
              : this.normalizeEmail(attemptedEmail ?? ''),
            ...(typeof failedAttempts === 'number' ? { failedAttempts } : {}),
          },
        },
      });
    } catch {
      // Auditing must never block or alter the authentication outcome.
    }
  }

  private async ensureMfaVerified(user: UserWithSecurityContext, mfaCode?: string) {
    // If the user has enrolled an authenticator app, verify the TOTP code (or a recovery code)
    // instead of issuing an email OTP. Email OTP remains the fallback for users without TOTP.
    if (user.totpEnabled && user.totpSecret) {
      if (!mfaCode) {
        throw new UnauthorizedException('MFA_REQUIRED: Enter your authenticator code');
      }
      await this.verifyTotpOrRecovery(user, mfaCode);
      return;
    }

    const existing = await this.prisma.authMfaChallenge.findUnique({
      where: { userId: user.id },
    });
    const now = Date.now();

    if (!mfaCode) {
      await this.issueMfaChallenge(user);
      throw new UnauthorizedException('MFA_REQUIRED: Verification code sent to registered email');
    }

    if (!existing || existing.expiresAt.getTime() <= now) {
      if (existing) {
        await this.prisma.authMfaChallenge.deleteMany({ where: { userId: user.id } });
      }
      await this.issueMfaChallenge(user);
      throw new UnauthorizedException(
        'MFA_REQUIRED: Code expired. A new verification code was sent.'
      );
    }

    if (existing.codeHash !== this.hashMfaCode(mfaCode)) {
      const nextAttempts = existing.attempts + 1;
      if (nextAttempts >= 5) {
        await this.prisma.authMfaChallenge.deleteMany({ where: { userId: user.id } });
      } else {
        await this.prisma.authMfaChallenge.update({
          where: { userId: user.id },
          data: { attempts: nextAttempts },
        });
      }
      throw new UnauthorizedException('Invalid MFA code');
    }

    await this.prisma.authMfaChallenge.deleteMany({ where: { userId: user.id } });
  }

  /** Verify a login code against the user's active TOTP secret or one of their recovery codes. */
  private async verifyTotpOrRecovery(user: UserWithSecurityContext, code: string) {
    let secret: string;
    try {
      secret = await this.encryptionService.decrypt(String(user.totpSecret));
    } catch {
      throw new UnauthorizedException('Invalid MFA code');
    }

    const totpResult = verifyTotpWithStep(secret, code);
    if (totpResult.valid) {
      // Replay protection: a TOTP code is single-use. Reject any code whose time-step
      // was already consumed (equal or older than the highest step seen for this user).
      const current = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { lastTotpStep: true },
      });
      if (
        current?.lastTotpStep != null &&
        totpResult.step != null &&
        totpResult.step <= current.lastTotpStep
      ) {
        throw new UnauthorizedException('Invalid MFA code');
      }
      await this.prisma.user.update({
        where: { id: user.id },
        data: { lastTotpStep: totpResult.step },
      });
      return;
    }

    // Fall back to single-use recovery codes.
    const normalized = normalizeRecoveryCode(code);
    const storedHashes = Array.isArray(user.totpRecoveryCodes)
      ? (user.totpRecoveryCodes as string[])
      : [];
    const candidateHash = this.hashRecoveryCode(normalized);
    if (normalized && storedHashes.includes(candidateHash)) {
      const remaining = storedHashes.filter(hash => hash !== candidateHash);
      await this.prisma.user.update({
        where: { id: user.id },
        data: { totpRecoveryCodes: remaining },
      });
      return;
    }

    throw new UnauthorizedException('Invalid MFA code');
  }

  private hashRecoveryCode(code: string) {
    return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
  }

  /** Begin authenticator enrollment: generate a secret, store it (encrypted) as pending. */
  async setupTotp(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, totpEnabled: true, company: { select: { name: true } } },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    if (user.totpEnabled) {
      throw new BadRequestException('Authenticator app is already enabled');
    }

    const secret = generateTotpSecret();
    const encrypted = await this.encryptionService.encrypt(secret);
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpPendingSecret: encrypted },
    });

    const issuer = user.company?.name?.trim() || 'HRMS';
    return {
      secret,
      otpauthUrl: buildOtpauthUrl(secret, user.email, issuer),
    };
  }

  /** Activate authenticator MFA after the user proves they can produce a valid code. */
  async activateTotp(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, totpEnabled: true, totpPendingSecret: true },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    if (user.totpEnabled) {
      throw new BadRequestException('Authenticator app is already enabled');
    }
    if (!user.totpPendingSecret) {
      throw new BadRequestException('Start authenticator setup before activating');
    }

    const secret = await this.encryptionService.decrypt(user.totpPendingSecret);
    const activation = verifyTotpWithStep(secret, code);
    if (!activation.valid) {
      throw new BadRequestException('Invalid authenticator code');
    }

    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        totpEnabled: true,
        totpSecret: user.totpPendingSecret,
        totpPendingSecret: null,
        totpEnrolledAt: new Date(),
        totpRecoveryCodes: recoveryCodes.map(recoveryCode => this.hashRecoveryCode(recoveryCode)),
        // Seed the consumed-step high-water mark so the activation code cannot be
        // replayed at first login (TOTP replay protection).
        lastTotpStep: activation.step,
      },
    });

    return { recoveryCodes };
  }

  /** Disable authenticator MFA after verifying a current code or recovery code. */
  async disableTotp(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, totpEnabled: true, totpSecret: true, totpRecoveryCodes: true },
    });
    if (!user || !user.totpEnabled || !user.totpSecret) {
      throw new BadRequestException('Authenticator app is not enabled');
    }

    await this.verifyTotpOrRecovery(
      {
        id: user.id,
        totpEnabled: user.totpEnabled,
        totpSecret: user.totpSecret,
        totpRecoveryCodes: user.totpRecoveryCodes,
      } as UserWithSecurityContext,
      code
    );

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        totpEnabled: false,
        totpSecret: null,
        totpPendingSecret: null,
        totpEnrolledAt: null,
        totpRecoveryCodes: Prisma.JsonNull,
      },
    });

    return { message: 'Authenticator app disabled' };
  }

  async getMfaStatus(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { totpEnabled: true, totpPendingSecret: true, totpRecoveryCodes: true },
    });
    const recoveryCodes = Array.isArray(user?.totpRecoveryCodes)
      ? (user?.totpRecoveryCodes as string[])
      : [];
    return {
      totpEnabled: Boolean(user?.totpEnabled),
      setupPending: Boolean(user?.totpPendingSecret) && !user?.totpEnabled,
      recoveryCodesRemaining: recoveryCodes.length,
    };
  }

  private async issueMfaChallenge(user: UserWithSecurityContext) {
    const code = this.generateMfaCode();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    await this.prisma.authMfaChallenge.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        codeHash: this.hashMfaCode(code),
        expiresAt,
        attempts: 0,
      },
      update: {
        codeHash: this.hashMfaCode(code),
        expiresAt,
        attempts: 0,
      },
    });

    try {
      // ACCOUNT_ONLY: the code goes to this account's registered email and nowhere else,
      // whatever recipients or channels the company's notification rules add.
      await this.notificationsService.sendSystemNotification({
        subject: 'Your HRMS verification code',
        message: `Your login verification code is ${code}. It expires in 5 minutes.`,
        channels: ['EMAIL'],
        emailRecipients: [user.email],
        companyId: user.companyId || user.employee?.companyId || undefined,
        recipientPolicy: 'ACCOUNT_ONLY',
        templateCode: 'AUTH_MFA_CODE',
        templateVariables: {
          code,
          expiryMinutes: 5,
          email: user.email,
        },
      });
    } catch {
      await this.prisma.authMfaChallenge.deleteMany({ where: { userId: user.id } });
      throw new UnauthorizedException('MFA_REQUIRED: Failed to deliver verification code');
    }
  }

  private generateMfaCode() {
    let code = '';
    for (let index = 0; index < MFA_CODE_LENGTH; index += 1) {
      code += MFA_CODE_ALPHABET[randomInt(0, MFA_CODE_ALPHABET.length)];
    }
    return code;
  }

  private normalizeMfaCode(code: string) {
    return String(code || '')
      .trim()
      .toUpperCase();
  }

  private hashMfaCode(code: string) {
    return createHash('sha256').update(this.normalizeMfaCode(code)).digest('hex');
  }

  private hashPasswordResetTokenId(tokenId: string) {
    return createHash('sha256')
      .update(String(tokenId || '').trim())
      .digest('hex');
  }

  private async assertPasswordMeetsPolicy(
    password: string,
    userId: string,
    targetUserId: string,
    companyId?: string | null
  ) {
    const policy = await this.resolveSecurityPolicy(companyId);
    const checks = [
      {
        valid: password.length >= policy.minPasswordLength,
        message: `Password must be at least ${policy.minPasswordLength} characters long`,
      },
      {
        valid: !policy.requireUppercase || /[A-Z]/.test(password),
        message: 'Password must contain at least one uppercase character',
      },
      {
        valid: !policy.requireLowercase || /[a-z]/.test(password),
        message: 'Password must contain at least one lowercase character',
      },
      {
        valid: !policy.requireNumber || /\d/.test(password),
        message: 'Password must contain at least one number',
      },
      {
        valid: !policy.requireSpecial || /[^A-Za-z0-9]/.test(password),
        message: 'Password must contain at least one special character',
      },
    ];

    const failed = checks.find(entry => !entry.valid);
    if (failed) {
      throw new BadRequestException(failed.message);
    }

    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        password: true,
        passwordHistory: true,
      },
    });

    if (!user) {
      throw new BadRequestException('User not found');
    }

    const historicalHashes = [
      ...(typeof user.password === 'string' ? [user.password] : []),
      ...this.normalizePasswordHistory(user.passwordHistory),
    ];
    const maxHistory = Math.max(0, Number(policy.passwordHistoryCount || 0));
    for (const hash of historicalHashes.slice(0, maxHistory + 1)) {
      if (await bcrypt.compare(password, hash)) {
        throw new BadRequestException(
          `Password cannot match any of the last ${maxHistory} passwords`
        );
      }
    }
  }

  private getPasswordResetSecret(): string {
    const configuredResetSecret = this.configService.get<string>('jwt.resetSecret');
    if (configuredResetSecret) {
      return configuredResetSecret;
    }

    const jwtSecret = this.configService.get<string>('jwt.secret');
    if (!jwtSecret) {
      throw new BadRequestException('JWT secret is not configured');
    }

    const derived = hkdfSync(
      'sha256',
      Buffer.from(jwtSecret, 'utf8'),
      Buffer.from('hrms-auth-password-reset-salt', 'utf8'),
      Buffer.from('password-reset', 'utf8'),
      32
    );
    return Buffer.from(derived).toString('base64url');
  }

  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    const user = await this.resolvePasswordResetUser(
      forgotPasswordDto.email,
      forgotPasswordDto.companyCode
    );

    const message = 'If the email exists, a password reset link has been sent';

    // Always return success message to prevent email enumeration
    if (!user) {
      return { message };
    }

    const resetTokenId = uuidv4();
    const resetToken = this.jwtService.sign(
      {
        sub: user.id,
        type: 'password-reset',
        tokenId: resetTokenId,
      } satisfies PasswordResetPayload,
      {
        secret: this.getPasswordResetSecret(),
        expiresIn: (this.configService.get<string>('jwt.resetExpiresIn') ||
          '1h') as JwtSignOptions['expiresIn'],
      }
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetTokenHash: this.hashPasswordResetTokenId(resetTokenId),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        companyId: (await this.resolveUserCompanyId(user.id)) || undefined,
        userId: user.id,
        action: 'PASSWORD_RESET_REQUESTED',
        module: 'auth',
        entityId: user.id,
        entityType: 'User',
      },
    });

    const companyId = await this.resolveUserCompanyId(user.id);
    const resetUrl = this.buildPasswordResetUrl(resetToken);
    const expiresIn = this.configService.get<string>('jwt.resetExpiresIn') || '1h';
    const expiryMatch = /^(\d+)\s*h/i.exec(expiresIn);
    const expiryHours = expiryMatch ? expiryMatch[1] : '1';
    let companyName = 'HRMS';
    if (companyId && this.prisma.company?.findUnique) {
      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
        select: { name: true },
      });
      if (company?.name) companyName = company.name;
    }
    const name = user.email.split('@')[0] || user.email;
    // ACCOUNT_ONLY: the link goes to this account's registered email and nowhere else,
    // whatever recipients or channels the company's notification rules add.
    await this.notificationsService.sendSystemNotification({
      channels: ['EMAIL'],
      emailRecipients: [user.email],
      companyId: companyId || undefined,
      recipientPolicy: 'ACCOUNT_ONLY',
      templateCode: 'AUTH_PASSWORD_RESET',
      emailTemplate: 'password-reset',
      templateVariables: {
        resetToken,
        resetUrl,
        resetLink: resetUrl,
        email: user.email,
        name,
        companyName,
        expiryHours,
        year: String(new Date().getFullYear()),
      },
      subject: 'Reset your HRMS password',
      message: `Use this link to reset your password: ${resetUrl}`,
    });

    return { message };
  }

  private async resolveAuthUserByEmail(
    email: string,
    companyCode?: string
  ): Promise<UserWithSecurityContext | null | 'AMBIGUOUS'> {
    const companyId = await this.resolveOptionalCompanyId(companyCode);
    const users = await this.findUsersByEmail(email, companyId);

    if (users.length === 0) {
      return null;
    }

    if (!companyId && users.length > 1) {
      // Email maps to accounts in more than one tenant and no company code was
      // supplied. Signal ambiguity to the caller WITHOUT throwing a message
      // that confirms the email exists (or that it spans multiple tenants).
      return 'AMBIGUOUS';
    }

    return users[0];
  }

  private async resolvePasswordResetUser(email: string, companyCode?: string) {
    const companyId = await this.resolveOptionalCompanyId(companyCode);
    const users = await this.findUsersByEmail(
      email,
      companyId,
      {
        id: true,
        email: true,
        companyId: true,
      },
      2
    );

    if (users.length !== 1) {
      return null;
    }

    return users[0] as {
      id: string;
      email: string;
      companyId?: string | null;
    };
  }

  private async resolveOptionalCompanyId(companyCode?: string) {
    const normalizedCompanyCode = String(companyCode || '').trim();
    if (!normalizedCompanyCode) {
      return null;
    }

    const company = await this.prisma.company.findFirst({
      where: {
        code: {
          equals: normalizedCompanyCode,
          mode: 'insensitive',
        },
        isActive: true,
      },
      select: {
        id: true,
      },
    });

    return company?.id ?? null;
  }

  private getAuthUserSelect(): Prisma.UserSelect {
    return {
      id: true,
      email: true,
      companyId: true,
      password: true,
      passwordChangedAt: true,
      passwordHistory: true,
      isActive: true,
      failedLoginAttempts: true,
      lastFailedLoginAt: true,
      lockedUntil: true,
      totpEnabled: true,
      totpSecret: true,
      totpRecoveryCodes: true,
      roleId: true,
      role: {
        select: {
          id: true,
          code: true,
          name: true,
          systemKey: true,
          isActive: true,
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
    };
  }

  private async findUsersByEmail<TSelect extends Prisma.UserSelect>(
    email: string,
    companyId?: string | null,
    select?: TSelect,
    take = 2
  ) {
    const normalizedEmail = this.normalizeEmail(email);
    return this.prisma.user.findMany({
      where: companyId ? { email: normalizedEmail, companyId } : { email: normalizedEmail },
      select: (select ?? this.getAuthUserSelect()) as TSelect,
      orderBy: [{ companyId: 'asc' }, { createdAt: 'asc' }],
      take,
    });
  }

  private normalizeEmail(email: string) {
    return String(email || '')
      .trim()
      .toLowerCase();
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto) {
    const { token, password } = resetPasswordDto;

    let payload: PasswordResetPayload;
    try {
      payload = this.jwtService.verify<PasswordResetPayload>(token, {
        secret: this.getPasswordResetSecret(),
        algorithms: ['HS256'], // pin algorithm (alg-confusion / alg:none defense, CWE-347)
      });
    } catch {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    if (payload.type !== 'password-reset' || !payload.sub || !payload.tokenId) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });

    if (!user) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    if (
      !user.passwordResetTokenHash ||
      user.passwordResetTokenHash !== this.hashPasswordResetTokenId(payload.tokenId)
    ) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    await this.assertPasswordMeetsPolicy(
      password,
      user.id,
      user.id,
      await this.resolveUserCompanyId(user.id)
    );

    const hashedPassword = await bcrypt.hash(password, 12);

    const userCompanyId = await this.resolveUserCompanyId(user.id);
    const policy = await this.resolveSecurityPolicy(userCompanyId);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          passwordChangedAt: new Date(),
          passwordResetTokenHash: null,
          passwordHistory: this.buildNextPasswordHistory(
            user.password,
            user.passwordHistory,
            policy.passwordHistoryCount
          ),
        },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: user.id, isRevoked: false },
        data: { isRevoked: true },
      }),
      this.prisma.auditLog.create({
        data: {
          companyId: userCompanyId || undefined,
          userId: user.id,
          action: 'PASSWORD_RESET',
          module: 'auth',
          entityId: user.id,
          entityType: 'User',
        },
      }),
    ]);

    return { message: 'Password reset successful' };
  }

  async getProfile(userId: string, requestedCompanyId?: string | null) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        companyId: true,
        isActive: true,
        isVerified: true,
        lastLoginAt: true,
        createdAt: true,
        mobilePreferences: true,
        role: {
          select: {
            id: true,
            name: true,
            code: true,
            systemKey: true,
            permissions: { select: { permission: { select: { code: true } } } },
          },
        },
        employee: {
          select: {
            id: true,
            employeeCode: true,
            companyId: true,
            locationId: true,
            firstName: true,
            lastName: true,
            profilePhoto: true,
            designation: {
              select: {
                id: true,
                name: true,
              },
            },
            department: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const boundCompanyId = user.companyId ?? user.employee?.companyId ?? null;
    const activeCompanyId = await this.resolveActiveCompanyId({
      homeCompanyId: user.employee?.companyId ?? user.companyId,
      employeeId: user.employee?.id,
      requestedCompanyId,
    });
    const grantCompanyId = activeCompanyId ?? boundCompanyId ?? null;
    const rolePermissionCodes = (user.role?.permissions ?? [])
      .map(row => row.permission?.code)
      .filter((code): code is string => typeof code === 'string' && code.length > 0);
    let grantCodes: string[] = [];
    if (this.authorizationService) {
      try {
        const grants = await this.authorizationService.loadGrantsForUser(user.id, grantCompanyId);
        grantCodes = this.authorizationService.permissionCodesFromGrants(grants);
      } catch {
        grantCodes = [];
      }
    }
    const permissions = [...new Set([...rolePermissionCodes, ...grantCodes])];
    const effectiveCode = user.role ? getEffectiveRoleCode(user.role) : '';
    const isSuperAdmin =
      (effectiveCode === 'SUPER_ADMIN' || permissions.includes('super_admin')) && boundCompanyId === null;
    const { companyId: _boundCompanyId, role, ...profile } = user;
    const tenantCompanyId = user.employee
      ? (activeCompanyId ?? user.employee.companyId ?? null)
      : (boundCompanyId ?? null);

    return {
      ...profile,
      companyId: tenantCompanyId,
      role: role
        ? {
            id: role.id,
            name: role.name,
            code: role.code,
            ...(role.systemKey !== undefined ? { systemKey: role.systemKey } : {}),
            effectiveCode,
          }
        : null,
      permissions,
      isSuperAdmin,
      mobilePreferences: this.normalizeMobilePreferences(user.mobilePreferences),
    };
  }

  async registerPushToken(userId: string, dto: RegisterPushTokenDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found');
    }

    const token = dto.token.trim();
    const provider = (dto.provider || 'EXPO').toUpperCase();
    const platform = dto.platform?.toLowerCase();
    const preferences = await this.getMobilePreferences(userId);
    const normalizedBindingId = this.normalizeNullable(dto.deviceBindingId);

    if (normalizedBindingId) {
      const binding = await this.prisma.mobileDeviceBinding.findFirst({
        where: {
          id: normalizedBindingId,
          userId,
        },
        select: {
          id: true,
          remoteWipeRequestedAt: true,
        },
      });

      if (!binding) {
        throw new BadRequestException('Mobile device binding not found');
      }

      if (binding.remoteWipeRequestedAt) {
        throw new BadRequestException('Remote wipe is pending for this mobile device');
      }

      await this.prisma.mobileDeviceBinding.update({
        where: { id: binding.id },
        data: {
          isActive: true,
          lastSeenAt: new Date(),
        },
      });
    }

    if (!preferences.notificationsEnabled) {
      await this.prisma.mobilePushToken.updateMany({
        where: {
          userId,
          ...(normalizedBindingId ? { deviceBindingId: normalizedBindingId } : {}),
        },
        data: {
          isActive: false,
          lastSeenAt: new Date(),
        },
      });

      return {
        message: 'Push notifications are disabled in mobile settings',
        data: {
          token,
          provider,
          platform,
          deviceBindingId: normalizedBindingId,
          isActive: false,
        },
      };
    }

    const record = await this.prisma.mobilePushToken.upsert({
      where: { token },
      update: {
        userId,
        provider,
        platform,
        deviceBindingId: normalizedBindingId,
        isActive: true,
        lastSeenAt: new Date(),
      },
      create: {
        userId,
        token,
        provider,
        platform,
        deviceBindingId: normalizedBindingId,
        isActive: true,
      },
      select: {
        id: true,
        token: true,
        provider: true,
        platform: true,
        deviceBindingId: true,
        isActive: true,
        lastSeenAt: true,
      },
    });

    return {
      message: 'Push token registered successfully',
      data: record,
    };
  }

  async unregisterPushToken(userId: string, dto: UnregisterPushTokenDto) {
    const token = dto.token?.trim();
    const deactivated = await this.prisma.mobilePushToken.updateMany({
      where: {
        userId,
        isActive: true,
        ...(token ? { token } : {}),
      },
      data: {
        isActive: false,
        lastSeenAt: new Date(),
      },
    });

    return {
      message: token
        ? 'Push token unregistered successfully'
        : 'All push tokens unregistered successfully',
      deactivated: deactivated.count,
    };
  }

  async listPushTokens(userId: string) {
    const tokens = await this.prisma.mobilePushToken.findMany({
      where: { userId },
      select: {
        id: true,
        token: true,
        provider: true,
        platform: true,
        deviceBindingId: true,
        deviceBinding: {
          select: {
            deviceName: true,
            deviceModel: true,
            appVersion: true,
            isActive: true,
            remoteWipeRequestedAt: true,
          },
        },
        isActive: true,
        lastSeenAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    return {
      total: tokens.length,
      data: tokens,
    };
  }

  async requestRemoteWipe(userId: string, deviceBindingId?: string) {
    const normalizedBindingId = this.normalizeNullable(deviceBindingId);
    const now = new Date();
    const impactedBindings = await this.prisma.mobileDeviceBinding.updateMany({
      where: {
        userId,
        ...(normalizedBindingId ? { id: normalizedBindingId } : {}),
      },
      data: {
        isActive: false,
        remoteWipeRequestedAt: now,
        lastSeenAt: now,
      },
    });
    const deactivated = await this.prisma.mobilePushToken.updateMany({
      where: {
        userId,
        isActive: true,
        ...(normalizedBindingId ? { deviceBindingId: normalizedBindingId } : {}),
      },
      data: {
        isActive: false,
        lastSeenAt: now,
      },
    });
    await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        isRevoked: false,
        ...(normalizedBindingId ? { deviceBindingId: normalizedBindingId } : {}),
      },
      data: {
        isRevoked: true,
        lastSeenAt: now,
      },
    });

    return {
      message: normalizedBindingId
        ? 'Remote wipe requested for device binding'
        : 'Remote wipe requested for all registered mobile devices',
      requestedDeviceBindingId: normalizedBindingId || null,
      impactedBindings: impactedBindings.count,
      impactedTokens: deactivated.count,
    };
  }

  async getMobileSecurityStatus(userId: string, deviceBindingId?: string) {
    const normalizedBindingId = this.normalizeNullable(deviceBindingId);
    if (!normalizedBindingId) {
      return {
        deviceBindingId: null,
        remoteWipeRequired: false,
        hasActivePushBinding: false,
        isBindingActive: false,
      };
    }

    const binding = await this.prisma.mobileDeviceBinding.findFirst({
      where: {
        id: normalizedBindingId,
        userId,
      },
      select: {
        id: true,
        installationId: true,
        platform: true,
        deviceName: true,
        deviceModel: true,
        appVersion: true,
        isActive: true,
        lastSeenAt: true,
        remoteWipeRequestedAt: true,
      },
    });

    const tokens = await this.prisma.mobilePushToken.findMany({
      where: {
        userId,
        deviceBindingId: normalizedBindingId,
      },
      select: {
        isActive: true,
        updatedAt: true,
      },
      orderBy: {
        updatedAt: 'desc',
      },
      take: 20,
    });

    const hasActivePushBinding = tokens.some(token => token.isActive);

    return {
      deviceBindingId: normalizedBindingId,
      installationId: binding?.installationId || null,
      platform: binding?.platform || null,
      deviceName: binding?.deviceName || null,
      deviceModel: binding?.deviceModel || null,
      appVersion: binding?.appVersion || null,
      remoteWipeRequired: Boolean(binding?.remoteWipeRequestedAt),
      hasActivePushBinding,
      isBindingActive: Boolean(binding?.isActive),
      lastSeenAt: binding?.lastSeenAt || null,
      remoteWipeRequestedAt: binding?.remoteWipeRequestedAt || null,
      lastTokenUpdateAt: tokens[0]?.updatedAt || null,
    };
  }

  async ensureMobileDeviceBinding(
    userId: string,
    dto: EnsureMobileDeviceBindingDto,
    deviceContext?: MobileDeviceContext
  ) {
    const normalizedInstallationId = this.normalizeNullable(dto.installationId);
    if (!normalizedInstallationId) {
      throw new BadRequestException('installationId is required');
    }

    const binding = await this.resolveMobileDeviceBindingForSession(userId, {
      ...deviceContext,
      installationId: normalizedInstallationId,
      platform: this.normalizeNullable(dto.platform) || deviceContext?.platform,
      deviceName: this.normalizeNullable(dto.deviceName) || deviceContext?.deviceName,
      deviceModel: this.normalizeNullable(dto.deviceModel) || deviceContext?.deviceModel,
      appVersion: this.normalizeNullable(dto.appVersion) || deviceContext?.appVersion,
    });

    if (!binding) {
      throw new BadRequestException('Unable to ensure mobile device binding');
    }

    return {
      message: 'Mobile device binding ensured',
      data: binding,
    };
  }

  async getMobilePreferences(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        mobilePreferences: true,
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found');
    }

    return this.normalizeMobilePreferences(user.mobilePreferences);
  }

  async updateMobilePreferences(userId: string, dto: UpdateMobilePreferencesDto) {
    const current = await this.getMobilePreferences(userId);
    const next = this.normalizeMobilePreferences({
      ...current,
      ...(dto.notificationsEnabled !== undefined
        ? { notificationsEnabled: dto.notificationsEnabled }
        : {}),
      ...(dto.biometricEnabled !== undefined ? { biometricEnabled: dto.biometricEnabled } : {}),
      ...(dto.privacyModeEnabled !== undefined
        ? { privacyModeEnabled: dto.privacyModeEnabled }
        : {}),
      ...(dto.language !== undefined ? { language: dto.language } : {}),
    });

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mobilePreferences: next as Prisma.InputJsonValue,
      },
    });

    if (!next.notificationsEnabled) {
      await this.prisma.mobilePushToken.updateMany({
        where: {
          userId,
          isActive: true,
        },
        data: {
          isActive: false,
          lastSeenAt: new Date(),
        },
      });
    }

    return {
      message: 'Mobile preferences updated successfully',
      data: next,
    };
  }

  async listMobileSessions(userId: string, currentSessionId?: string) {
    const sessions = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
        isRevoked: true,
        lastSeenAt: true,
        platform: true,
        sessionLabel: true,
        ipAddress: true,
        deviceBindingId: true,
        deviceBinding: {
          select: {
            installationId: true,
            deviceName: true,
            deviceModel: true,
            appVersion: true,
            isActive: true,
            remoteWipeRequestedAt: true,
            lastSeenAt: true,
          },
        },
      },
      orderBy: [{ isRevoked: 'asc' }, { lastSeenAt: 'desc' }],
    });

    return {
      total: sessions.length,
      data: sessions.map(session => ({
        id: session.id,
        label:
          this.normalizeNullable(session.sessionLabel) ||
          this.buildSessionLabel(
            {
              platform: session.platform || undefined,
            },
            session.deviceBinding || undefined
          ) ||
          'Mobile Session',
        platform: session.platform || null,
        ipAddress: session.ipAddress || null,
        createdAt: session.createdAt,
        lastSeenAt: session.lastSeenAt,
        expiresAt: session.expiresAt,
        isRevoked: session.isRevoked,
        isCurrent: currentSessionId === session.id,
        deviceBindingId: session.deviceBindingId || null,
        device: session.deviceBinding
          ? {
              installationId: session.deviceBinding.installationId,
              deviceName: session.deviceBinding.deviceName || null,
              deviceModel: session.deviceBinding.deviceModel || null,
              appVersion: session.deviceBinding.appVersion || null,
              isActive: session.deviceBinding.isActive,
              remoteWipeRequired: Boolean(session.deviceBinding.remoteWipeRequestedAt),
              lastSeenAt: session.deviceBinding.lastSeenAt,
            }
          : null,
      })),
    };
  }

  async revokeMobileSession(userId: string, sessionId: string) {
    const existing = await this.prisma.refreshToken.findFirst({
      where: {
        id: sessionId,
        userId,
      },
      select: {
        id: true,
      },
    });

    if (!existing) {
      throw new BadRequestException('Mobile session not found');
    }

    await this.prisma.refreshToken.update({
      where: { id: sessionId },
      data: {
        isRevoked: true,
        lastSeenAt: new Date(),
      },
    });

    return {
      message: 'Mobile session revoked successfully',
      sessionId,
    };
  }

  private async resolveMobileDeviceBindingForSession(
    userId: string,
    deviceContext?: MobileDeviceContext
  ) {
    const installationId = this.normalizeNullable(deviceContext?.installationId);
    const bindingId = this.normalizeNullable(deviceContext?.bindingId);
    if (!installationId && !bindingId) {
      return null;
    }

    if (bindingId) {
      const existingById = await this.prisma.mobileDeviceBinding.findFirst({
        where: {
          id: bindingId,
          userId,
        },
        select: {
          id: true,
          installationId: true,
          platform: true,
          deviceName: true,
          deviceModel: true,
          appVersion: true,
          isActive: true,
          remoteWipeRequestedAt: true,
          lastSeenAt: true,
        },
      });

      if (existingById) {
        if (existingById.remoteWipeRequestedAt) {
          throw new UnauthorizedException(
            'This mobile device has been remotely wiped and must be re-registered'
          );
        }

        return this.prisma.mobileDeviceBinding.update({
          where: { id: existingById.id },
          data: {
            installationId: installationId || existingById.installationId,
            platform: this.normalizeNullable(deviceContext?.platform) || existingById.platform,
            deviceName:
              this.normalizeNullable(deviceContext?.deviceName) || existingById.deviceName,
            deviceModel:
              this.normalizeNullable(deviceContext?.deviceModel) || existingById.deviceModel,
            appVersion:
              this.normalizeNullable(deviceContext?.appVersion) || existingById.appVersion,
            isActive: true,
            lastSeenAt: new Date(),
          },
          select: {
            id: true,
            installationId: true,
            platform: true,
            deviceName: true,
            deviceModel: true,
            appVersion: true,
            isActive: true,
            remoteWipeRequestedAt: true,
            lastSeenAt: true,
          },
        });
      }
    }

    if (!installationId) {
      return null;
    }

    const existingByInstallation = await this.prisma.mobileDeviceBinding.findFirst({
      where: {
        userId,
        installationId,
      },
      select: {
        id: true,
        remoteWipeRequestedAt: true,
      },
    });

    if (existingByInstallation?.remoteWipeRequestedAt) {
      throw new UnauthorizedException(
        'This mobile device has been remotely wiped and must be re-registered'
      );
    }

    if (existingByInstallation) {
      return this.prisma.mobileDeviceBinding.update({
        where: { id: existingByInstallation.id },
        data: {
          platform: this.normalizeNullable(deviceContext?.platform),
          deviceName: this.normalizeNullable(deviceContext?.deviceName),
          deviceModel: this.normalizeNullable(deviceContext?.deviceModel),
          appVersion: this.normalizeNullable(deviceContext?.appVersion),
          isActive: true,
          lastSeenAt: new Date(),
        },
        select: {
          id: true,
          installationId: true,
          platform: true,
          deviceName: true,
          deviceModel: true,
          appVersion: true,
          isActive: true,
          remoteWipeRequestedAt: true,
          lastSeenAt: true,
        },
      });
    }

    return this.prisma.mobileDeviceBinding.create({
      data: {
        userId,
        installationId,
        platform: this.normalizeNullable(deviceContext?.platform),
        deviceName: this.normalizeNullable(deviceContext?.deviceName),
        deviceModel: this.normalizeNullable(deviceContext?.deviceModel),
        appVersion: this.normalizeNullable(deviceContext?.appVersion),
        isActive: true,
      },
      select: {
        id: true,
        installationId: true,
        platform: true,
        deviceName: true,
        deviceModel: true,
        appVersion: true,
        isActive: true,
        remoteWipeRequestedAt: true,
        lastSeenAt: true,
      },
    });
  }

  private normalizeMobilePreferences(raw?: unknown): MobilePreferences {
    const record =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

    const language = String(record.language || '')
      .trim()
      .toUpperCase();
    return {
      notificationsEnabled: record.notificationsEnabled !== false,
      biometricEnabled: record.biometricEnabled === true,
      privacyModeEnabled: record.privacyModeEnabled === true,
      language: language === 'AR' ? 'AR' : language === 'HI' ? 'HI' : 'EN',
    };
  }

  private buildSessionLabel(
    deviceContext?: Pick<MobileDeviceContext, 'platform' | 'deviceName' | 'deviceModel'> | null,
    binding?: {
      deviceName?: string | null;
      deviceModel?: string | null;
      platform?: string | null;
    } | null
  ) {
    const deviceName =
      this.normalizeNullable(deviceContext?.deviceName) ||
      this.normalizeNullable(binding?.deviceName);
    const deviceModel =
      this.normalizeNullable(deviceContext?.deviceModel) ||
      this.normalizeNullable(binding?.deviceModel);
    const platform =
      this.normalizeNullable(deviceContext?.platform) || this.normalizeNullable(binding?.platform);

    const base = deviceName || deviceModel || platform;
    if (!base) {
      return undefined;
    }

    if (deviceName && platform) {
      return `${deviceName} (${platform})`;
    }

    if (deviceModel && platform && deviceModel !== platform) {
      return `${deviceModel} (${platform})`;
    }

    return base;
  }

  private normalizeNullable(value?: string | null) {
    const trimmed = String(value || '').trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private isPasswordExpired(passwordChangedAt: Date | null | undefined, expiryDays: number) {
    if (!expiryDays || expiryDays <= 0) {
      return false;
    }

    const baseline = passwordChangedAt instanceof Date ? passwordChangedAt : null;
    if (!baseline) {
      return false;
    }

    const expiresAt = new Date(baseline);
    expiresAt.setDate(expiresAt.getDate() + expiryDays);
    return expiresAt.getTime() <= Date.now();
  }

  private normalizePasswordHistory(raw: unknown) {
    if (!Array.isArray(raw)) {
      return [] as string[];
    }

    return raw.map(entry => String(entry || '').trim()).filter(entry => entry.length > 0);
  }

  private buildNextPasswordHistory(currentHash: string, rawHistory: unknown, maxHistory: number) {
    if (!maxHistory || maxHistory <= 0) {
      return [];
    }
    return [currentHash, ...this.normalizePasswordHistory(rawHistory)].slice(0, maxHistory);
  }

  private buildPasswordResetUrl(resetToken: string) {
    const configuredBaseUrl = [
      this.configService.get<string>('WEB_URL'),
      this.configService.get<string>('APP_BASE_URL'),
    ]
      .map(value => String(value || '').trim())
      .find(value => value.length > 0);

    if (!configuredBaseUrl) {
      throw new BadRequestException(
        'WEB_URL or APP_BASE_URL must be configured for password reset links'
      );
    }

    const baseUrl = configuredBaseUrl.replace(/\/$/, '');
    return `${baseUrl}/reset-password#token=${encodeURIComponent(resetToken)}`;
  }
}
