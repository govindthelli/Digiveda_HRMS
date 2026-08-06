import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { trace } from '@opentelemetry/api';
import { IntegrationProvider, IntegrationStatus, Prisma } from '@prisma/client';
import { randomUUID, X509Certificate, createHash } from 'crypto';
import { deflateRawSync } from 'zlib';
import Redis from 'ioredis';
import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';
import * as xpath from 'xpath';
import { PrismaService } from '../../common/prisma';
import { EncryptionService } from '../../common/utils/encryption.util';
import { AuthService } from '../auth/auth.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import {
  AuthenticateLdapDto,
  CompleteOauthCallbackDto,
  ConsumeSamlAssertionDto,
  CreateSsoSessionDto,
  ExchangeOauthTokenDto,
  InitiateSsoAuthDto,
} from './dto';
import { getRequiredNumberEnv } from '../../config/env.util';
import {
  assertHostnameResolvesSafely,
  assertSafeOutboundUrl,
} from '../../common/utils/network-security.util';
import { withActiveSpan } from '../../common/observability/tracing.util';
import {
  DistributedRateLimitService,
  DistributedRateLimitUnavailableError,
} from '../../common/services/distributed-rate-limit.service';

interface PendingSsoState {
  integrationId: string;
  provider: IntegrationProvider;
  callbackUrl?: string;
  redirectAfterLogin?: string;
  requestId?: string;
  /**
   * OIDC nonce sent to the IdP on the authorization request. Persisted here so the
   * id_token's `nonce` claim can be verified on callback, binding the returned
   * token to this specific login attempt (replay/substitution protection, F066).
   */
  nonce?: string;
  createdAtMs: number;
  expiresAtMs: number;
}

interface OauthTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
  id_token?: string;
}

interface ExternalIdentity {
  externalId: string;
  email?: string;
  /**
   * Whether the IdP asserts the email address is verified. `undefined` means the
   * provider channel itself establishes email trust (e.g. a signature-verified SAML
   * assertion or an authenticated LDAP bind). `false` means the email is unverified
   * and MUST NOT be used to link to an existing internal account (account-takeover
   * guard — see resolveInternalUser).
   */
  emailVerified?: boolean;
}

type SsoConfigObject = Record<string, unknown>;
type XmlDocument = ReturnType<InstanceType<typeof DOMParser>['parseFromString']>;
type XmlTextNode = { textContent?: string | null };
type XmlAttributeNode = XmlTextNode & {
  getAttribute?: (name: string) => string | null;
};
type XmlSignatureInput = Parameters<SignedXml['loadSignature']>[0];

export interface SsoHealthSnapshot {
  configuredProviders: number;
  activeProviders: number;
  usableProviders: number;
  problemProviders: number;
  pendingStates: number;
  redisCacheConfigured: boolean;
  redisCacheReachable: boolean;
  details?: string;
}

const tracer = trace.getTracer('hrms-api');

@Injectable()
export class SsoService implements OnModuleDestroy {
  private readonly logger = new Logger(SsoService.name);
  private readonly pendingStates = new Map<string, PendingSsoState>();
  private readonly stateTtlMs = getRequiredNumberEnv('SSO_STATE_TTL_MS');
  private redisClient: Redis | null = null;
  private redisConfigured =
    process.env.NODE_ENV !== 'test' || process.env.SSO_ENABLE_REDIS_IN_TEST === 'true';
  private readonly oauthProviders = new Set<IntegrationProvider>([
    IntegrationProvider.AZURE_AD,
    IntegrationProvider.GOOGLE_WORKSPACE,
    IntegrationProvider.OKTA,
    IntegrationProvider.ONELOGIN,
    IntegrationProvider.OAUTH2_GENERIC,
  ]);
  private readonly samlProviders = new Set<IntegrationProvider>([IntegrationProvider.SAML]);
  private readonly nonRedirectProviders = new Set<IntegrationProvider>([IntegrationProvider.LDAP]);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly auditLogsService: AuditLogsService,
    private readonly configService: ConfigService,
    private readonly rateLimitService: DistributedRateLimitService,
    @Optional() private readonly injectedEncryptionService?: EncryptionService
  ) {}

  private getPositiveNumberConfig(key: string, fallback: number) {
    const rawValue = this.configService.get<string>(key);
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  async onModuleDestroy() {
    if (this.redisClient) {
      await this.redisClient.quit().catch(() => undefined);
      this.redisClient = null;
    }
  }

  async listCompanySsoProviders(companyId: string) {
    const providers = await this.prisma.integrationConfig.findMany({
      where: {
        companyId,
        provider: { in: this.getSupportedSsoProviders() },
        ssoEnabled: true,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        provider: true,
        status: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    return {
      data: providers,
      total: providers.length,
    };
  }

  async listPublicCompanySsoProviders(companyId: string) {
    const providers = await this.listCompanySsoProviders(companyId);
    return {
      data: providers.data.map(provider => ({
        id: provider.id,
        name: provider.name,
        provider: provider.provider,
      })),
      total: providers.total,
    };
  }

  async getHealthSnapshot(): Promise<SsoHealthSnapshot> {
    const configuredProviders = await this.prisma.integrationConfig.findMany({
      where: {
        provider: { in: this.getSupportedSsoProviders() },
        ssoEnabled: true,
      },
      select: {
        id: true,
        isActive: true,
        status: true,
      },
    });

    const activeProviders = configuredProviders.filter(provider => provider.isActive);
    const usableProviders = activeProviders.filter(
      provider => provider.status === IntegrationStatus.ACTIVE
    );
    const pendingStates = await this.prisma.ssoPendingState.count({
      where: {
        expiresAt: {
          gt: new Date(),
        },
      },
    });

    let redisCacheReachable = false;
    let details: string | undefined;
    const redis = this.getRedisClient();
    if (redis) {
      try {
        if (redis.status !== 'ready' && redis.status !== 'connect') {
          await redis.connect();
        }

        redisCacheReachable = (await redis.ping()) === 'PONG';
      } catch (error) {
        details = `SSO Redis cache unavailable: ${error instanceof Error ? error.message : String(error)}`;
      }
    }

    return {
      configuredProviders: configuredProviders.length,
      activeProviders: activeProviders.length,
      usableProviders: usableProviders.length,
      problemProviders: activeProviders.length - usableProviders.length,
      pendingStates,
      redisCacheConfigured: Boolean(redis),
      redisCacheReachable,
      details,
    };
  }

  async initiateAuthFlow(dto: InitiateSsoAuthDto) {
    return withActiveSpan(tracer, 'sso.initiate', async span => {
      const integration = await this.resolveIntegrationForAuth(dto);
      const protocol = this.getProtocolForProvider(integration.provider);
      span.setAttribute('sso.integration_id', integration.id);
      span.setAttribute('sso.provider', integration.provider);
      span.setAttribute('sso.protocol', protocol);

      const config = await this.getDecryptedConfigObject(integration.config);
      const callbackUrl =
        dto.callbackUrl ??
        this.getOptionalString(config, 'callbackUrl') ??
        this.getOptionalString(config, 'redirectUri') ??
        process.env.SSO_DEFAULT_CALLBACK_URL;

      if (protocol === 'oauth' && !callbackUrl) {
        throw new BadRequestException(
          'OAuth provider requires callbackUrl in integration config or request payload'
        );
      }

      const state = randomUUID();
      const nonce = protocol === 'oauth' ? randomUUID() : undefined;
      const samlRequest =
        protocol === 'saml'
          ? this.buildSamlLoginUrl({
              config,
              state,
              callbackUrl: callbackUrl ?? process.env.SSO_DEFAULT_CALLBACK_URL,
            })
          : null;

      await this.storeSsoState(state, {
        integrationId: integration.id,
        provider: integration.provider,
        callbackUrl: callbackUrl ?? undefined,
        redirectAfterLogin: this.sanitizeRedirectAfterLogin(dto.redirectAfterLogin),
        requestId: samlRequest?.requestId,
        nonce,
        createdAtMs: Date.now(),
        expiresAtMs: Date.now() + this.stateTtlMs,
      });

      const redirectUrl =
        protocol === 'oauth'
          ? this.buildOauthAuthorizationUrl({
              provider: integration.provider,
              config,
              state,
              callbackUrl: callbackUrl || '',
              scopeOverride: dto.scope,
              loginHint: dto.loginHint,
              nonce,
            })
          : samlRequest?.redirectUrl || '';

      const stateRecord = await this.getSsoState(state);
      return {
        message: 'SSO initiation URL generated successfully',
        protocol,
        provider: integration.provider,
        integrationId: integration.id,
        state,
        expiresAt: stateRecord ? new Date(stateRecord.expiresAtMs).toISOString() : null,
        redirectUrl,
      };
    });
  }

  async exchangeOauthToken(dto: ExchangeOauthTokenDto) {
    const integration = await this.ensureSsoIntegrationById(dto.integrationId);
    const protocol = this.getProtocolForProvider(integration.provider);
    if (protocol !== 'oauth') {
      throw new BadRequestException(
        `Token exchange is only supported for OAuth providers. Received ${integration.provider}.`
      );
    }

    const config = await this.getDecryptedConfigObject(integration.config);
    const callbackUrl =
      dto.callbackUrl ??
      this.getOptionalString(config, 'callbackUrl') ??
      this.getOptionalString(config, 'redirectUri') ??
      process.env.SSO_DEFAULT_CALLBACK_URL;

    if (!callbackUrl) {
      throw new BadRequestException('callbackUrl is required for OAuth code exchange');
    }

    const tokenResponse = await this.exchangeAuthorizationCodeForToken(
      integration.provider,
      config,
      dto.code,
      callbackUrl
    );

    return {
      provider: integration.provider,
      tokenType: tokenResponse.token_type ?? 'Bearer',
      scope: tokenResponse.scope ?? null,
      expiresIn: tokenResponse.expires_in ?? null,
      hasAccessToken: Boolean(tokenResponse.access_token),
      hasRefreshToken: Boolean(tokenResponse.refresh_token),
      hasIdToken: Boolean(tokenResponse.id_token),
    };
  }

  async completeOauthCallback(dto: CompleteOauthCallbackDto) {
    return withActiveSpan(tracer, 'sso.oauth.complete', async span => {
      const stateData = await this.consumeSsoState(dto.state);
      const integration = await this.ensureSsoIntegrationById(stateData.integrationId);
      const protocol = this.getProtocolForProvider(integration.provider);
      span.setAttribute('sso.integration_id', integration.id);
      span.setAttribute('sso.provider', integration.provider);

      if (protocol !== 'oauth') {
        throw new BadRequestException(
          `OAuth callback cannot be used for provider ${integration.provider}`
        );
      }

      const config = await this.getDecryptedConfigObject(integration.config);
      const callbackUrl =
        stateData.callbackUrl ??
        this.getOptionalString(config, 'callbackUrl') ??
        this.getOptionalString(config, 'redirectUri') ??
        process.env.SSO_DEFAULT_CALLBACK_URL;
      if (!callbackUrl) {
        throw new BadRequestException('callbackUrl is required for OAuth callback completion');
      }

      const tokenResponse = await this.exchangeAuthorizationCodeForToken(
        integration.provider,
        config,
        dto.code,
        callbackUrl
      );
      const identity = await this.resolveOauthExternalIdentity(
        integration.provider,
        config,
        tokenResponse,
        stateData.nonce
      );

      const user = await this.resolveInternalUser(
        integration.provider,
        identity,
        integration.companyId
      );
      span.setAttribute('sso.user_id', user.id);

      const tokenExpiry = tokenResponse.expires_in
        ? new Date(Date.now() + tokenResponse.expires_in * 1000)
        : undefined;
      const session = await this.upsertSsoSession({
        userId: user.id,
        provider: integration.provider,
        externalId: identity.externalId,
        accessToken: tokenResponse.access_token,
        refreshToken: tokenResponse.refresh_token,
        tokenExpiry,
        ipAddress: dto.ipAddress,
        userAgent: dto.userAgent,
      });

      const appTokens = await this.authService.loginWithUser({
        id: user.id,
        email: user.email,
        roleId: user.roleId,
        companyId: user.companyId ?? integration.companyId,
      });

      return {
        message: 'SSO authentication completed successfully',
        provider: integration.provider,
        user: {
          id: user.id,
          email: user.email,
        },
        sessionId: session.id,
        redirectAfterLogin: stateData.redirectAfterLogin ?? null,
        tokens: appTokens,
      };
    });
  }

  async consumeSamlAssertion(dto: ConsumeSamlAssertionDto) {
    return withActiveSpan(tracer, 'sso.saml.consume_assertion', async span => {
      // Tighter, endpoint-specific per-IP rate limit for the SAML assertion
      // consume path, enforced BEFORE the (CPU-expensive) XML decode + signature
      // verification so a flood of unsigned/garbage assertions cannot amplify
      // into unbounded crypto work. The global /auth/sso limiter also covers this
      // route, but it is shared with cheap discovery endpoints; this adds a
      // dedicated, lower ceiling for assertion POSTs (F072). Hard consistency =>
      // fails closed on a rate-limit backend outage.
      await this.enforceSamlAssertionRateLimit(dto.integrationId, dto.ipAddress);

      const stateData = dto.relayState ? await this.consumeSsoState(dto.relayState) : null;
      const integrationId = stateData?.integrationId ?? dto.integrationId;
      if (!integrationId) {
        throw new BadRequestException(
          'integrationId is required when relayState from initiate flow is not provided'
        );
      }

      const integration = await this.ensureSsoIntegrationById(integrationId);
      const protocol = this.getProtocolForProvider(integration.provider);
      span.setAttribute('sso.integration_id', integration.id);
      span.setAttribute('sso.provider', integration.provider);

      if (protocol !== 'saml') {
        throw new BadRequestException(
          `SAML assertion endpoint is only supported for SAML providers. Received ${integration.provider}.`
        );
      }

      const config = await this.getDecryptedConfigObject(integration.config);
      const xml = this.decodeSamlResponse(dto.samlResponse);
      const identity = this.validateAndExtractIdentityFromSamlAssertion(xml, config, stateData);

      // Single-use enforcement: reject a replayed assertion (same signed
      // Assertion ID) within its validity window (SEC-M15). Scoped per
      // integration so IDs are never confused across IdPs.
      await this.enforceSamlAssertionSingleUse(
        integration.id,
        identity.assertionId,
        identity.notOnOrAfter
      );

      const user = await this.resolveInternalUser(
        integration.provider,
        identity,
        integration.companyId
      );
      span.setAttribute('sso.user_id', user.id);

      const session = await this.upsertSsoSession({
        userId: user.id,
        provider: integration.provider,
        externalId: identity.externalId,
        ipAddress: dto.ipAddress,
        userAgent: dto.userAgent,
      });

      const appTokens = await this.authService.loginWithUser({
        id: user.id,
        email: user.email,
        roleId: user.roleId,
        companyId: user.companyId ?? integration.companyId,
      });

      return {
        message: 'SAML assertion accepted and local session issued',
        provider: integration.provider,
        user: {
          id: user.id,
          email: user.email,
        },
        sessionId: session.id,
        redirectAfterLogin: stateData?.redirectAfterLogin ?? null,
        tokens: appTokens,
      };
    });
  }

  /**
   * Dedicated per-IP throttle for the SAML assertion consume endpoint (F072).
   * Runs before signature verification to blunt CPU amplification from a flood
   * of crafted assertions. Buckets per source IP (and per integration when the
   * caller supplies it explicitly) using a tighter ceiling than the shared
   * /auth/sso limiter. Hard consistency so a backend outage fails closed.
   */
  private async enforceSamlAssertionRateLimit(
    integrationId?: string,
    ipAddress?: string
  ): Promise<void> {
    const limit = this.getPositiveNumberConfig('SSO_SAML_ASSERTION_RATE_LIMIT_LIMIT', 10);
    const ttlMs = this.getPositiveNumberConfig('SSO_SAML_ASSERTION_RATE_LIMIT_TTL', 60 * 1000);

    const scope = (integrationId ?? '').trim() || 'unknown';
    const actorKey = `ip:${ipAddress || 'unknown'}|i:${scope}`;

    let counter;
    try {
      counter = await this.rateLimitService.increment('sso-saml-assertion', actorKey, ttlMs, {
        consistency: 'hard',
      });
    } catch (error) {
      if (error instanceof DistributedRateLimitUnavailableError) {
        throw new HttpException(
          'SAML assertion throttling is temporarily unavailable',
          HttpStatus.SERVICE_UNAVAILABLE
        );
      }
      throw error;
    }

    if (counter.count > limit) {
      throw new HttpException(
        'Too many SAML assertion submissions; please try again later',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  private getSamlAssertionReplayKey(integrationId: string, assertionId: string): string {
    return `sso:saml-assertion:${integrationId}:${assertionId}`;
  }

  /**
   * Enforce single-use of a SAML assertion (replay protection, SEC-M15). The
   * (durable) `sso_pending_states` table doubles as a single-use key store: its
   * `state` column is the primary key, so a second insert of the same assertion
   * id throws a unique-constraint violation which we surface as a rejection. The
   * row is retained only until the assertion's NotOnOrAfter window (plus a small
   * grace), after which the same id can no longer be replayed anyway. Redis is
   * used opportunistically as a fast pre-check, mirroring the SSO-state pattern.
   */
  private async enforceSamlAssertionSingleUse(
    integrationId: string,
    assertionId?: string,
    notOnOrAfter?: string
  ): Promise<void> {
    if (!assertionId) {
      // An assertion with no ID cannot be tracked for single-use; refuse it
      // rather than allow an untrackable (and therefore replayable) assertion.
      throw new BadRequestException('SAML assertion is missing an ID and cannot be replay-checked');
    }

    const key = this.getSamlAssertionReplayKey(integrationId, assertionId);
    const parsedExpiry = notOnOrAfter ? Date.parse(notOnOrAfter) : NaN;
    const graceMs = 5 * 60 * 1000;
    const expiresAtMs = Number.isFinite(parsedExpiry)
      ? parsedExpiry + graceMs
      : Date.now() + graceMs;
    const expiresAt = new Date(expiresAtMs);

    const redis = this.getRedisClient();
    if (redis) {
      try {
        const ttlMs = Math.max(1000, expiresAtMs - Date.now());
        // SET NX returns null when the key already exists => assertion replayed.
        const stored = await redis.set(key, '1', 'PX', ttlMs, 'NX');
        if (stored === null) {
          throw new BadRequestException('SAML assertion has already been used (replay detected)');
        }
      } catch (error) {
        if (error instanceof BadRequestException) {
          throw error;
        }
        this.logger.warn(
          `Failed to record SAML assertion replay key in Redis: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    // Durable, atomic single-use guarantee. A duplicate primary key (the same
    // assertion id) means the assertion was already consumed.
    try {
      await this.prisma.ssoPendingState.create({
        data: {
          state: key,
          payload: { type: 'saml-assertion', integrationId, assertionId } as Prisma.InputJsonValue,
          expiresAt,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('SAML assertion has already been used (replay detected)');
      }
      // A still-valid prior row may persist past its window; treat an existing
      // record for this assertion as a replay regardless of the failure shape.
      const existing = await this.prisma.ssoPendingState.findUnique({ where: { state: key } });
      if (existing) {
        throw new BadRequestException('SAML assertion has already been used (replay detected)');
      }
      throw error;
    }
  }

  async authenticateLdap(
    dto: AuthenticateLdapDto,
    meta?: { ipAddress?: string; userAgent?: string }
  ) {
    return withActiveSpan(tracer, 'sso.ldap.authenticate', async span => {
      const integration = dto.integrationId
        ? await this.ensureSsoIntegrationById(dto.integrationId)
        : await this.resolveIntegrationForAuth({
            companyId: dto.companyId,
            provider: IntegrationProvider.LDAP,
          });

      span.setAttribute('sso.integration_id', integration.id);
      span.setAttribute('sso.provider', integration.provider);

      if (integration.provider !== IntegrationProvider.LDAP) {
        throw new BadRequestException(
          `LDAP authentication requires LDAP integration. Received ${integration.provider}.`
        );
      }

      // Endpoint-specific brute-force throttle/lockout for the LDAP credential
      // submission, mirroring the password-login throttle. The global SSO path
      // limiter only keys on IP; this additionally keys on the submitted username
      // so credential-stuffing against many accounts from rotating IPs is capped,
      // and it runs BEFORE the (latency-heavy) LDAP bind to blunt CPU/bind
      // amplification (F072). Hard consistency => fails closed on backend outage.
      await this.enforceLdapBruteForceGuard(integration.id, dto.username, meta?.ipAddress);

      const config = await this.getDecryptedConfigObject(integration.config);
      const identity = await this.performLdapAuthentication(config, dto.username, dto.password);

      const user = await this.resolveInternalUser(
        integration.provider,
        identity,
        integration.companyId
      );
      span.setAttribute('sso.user_id', user.id);

      const session = await this.upsertSsoSession({
        userId: user.id,
        provider: integration.provider,
        externalId: identity.externalId,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
      });

      const appTokens = await this.authService.loginWithUser({
        id: user.id,
        email: user.email,
        roleId: user.roleId,
        companyId: user.companyId ?? integration.companyId,
      });

      return {
        message: 'LDAP authentication completed successfully',
        provider: integration.provider,
        user: {
          id: user.id,
          email: user.email,
        },
        sessionId: session.id,
        tokens: appTokens,
      };
    });
  }

  /**
   * Strict per-IP + per-username brute-force throttle/lockout for LDAP credential
   * submission (F072). Counts every attempt in a fixed window (mirroring the
   * password-login `auth` rate-limit policy) and rejects once the threshold is
   * exceeded, before the backend LDAP bind runs. Uses hard consistency so a
   * rate-limit backend outage fails closed rather than opening the bind to
   * unbounded credential stuffing.
   */
  private async enforceLdapBruteForceGuard(
    integrationId: string,
    usernameRaw: string,
    ipAddress?: string
  ): Promise<void> {
    const username = (usernameRaw ?? '').trim().toLowerCase();
    const limit = this.getPositiveNumberConfig('SSO_LDAP_RATE_LIMIT_LIMIT', 5);
    const ttlMs = this.getPositiveNumberConfig('SSO_LDAP_RATE_LIMIT_TTL', 15 * 60 * 1000);

    // Hash the username so the rate-limit key never embeds a raw credential
    // identifier, and bucket per integration + source IP.
    const usernameHash = createHash('sha256')
      .update(`${integrationId}:${username}`)
      .digest('hex')
      .slice(0, 32);
    const actorKey = `ip:${ipAddress || 'unknown'}|u:${usernameHash}`;

    let counter;
    try {
      counter = await this.rateLimitService.increment('sso-ldap', actorKey, ttlMs, {
        consistency: 'hard',
      });
    } catch (error) {
      if (error instanceof DistributedRateLimitUnavailableError) {
        throw new HttpException(
          'LDAP authentication throttling is temporarily unavailable',
          HttpStatus.SERVICE_UNAVAILABLE
        );
      }
      throw error;
    }

    if (counter.count > limit) {
      throw new HttpException(
        'Too many LDAP authentication attempts; please try again later',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  async createSession(dto: CreateSsoSessionDto) {
    const [user, integration] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: dto.userId } }),
      this.prisma.integrationConfig.findUnique({
        where: { id: dto.integrationId },
      }),
    ]);

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (!integration) {
      throw new NotFoundException('Integration not found');
    }

    if (!integration.ssoEnabled || !integration.isActive) {
      throw new BadRequestException('Selected integration is not available for SSO');
    }
    if (!this.getSupportedSsoProviders().includes(integration.provider)) {
      throw new BadRequestException(`Provider ${integration.provider} is not supported for SSO`);
    }

    const existingSession = await this.prisma.ssoSession.findFirst({
      where: {
        userId: dto.userId,
        provider: integration.provider,
        externalId: dto.externalId,
      },
    });

    const tokenExpiry = dto.tokenExpiry ? new Date(dto.tokenExpiry) : undefined;

    if (existingSession) {
      const updated = await this.prisma.ssoSession.update({
        where: { id: existingSession.id },
        data: {
          accessToken: dto.accessToken,
          refreshToken: dto.refreshToken,
          tokenExpiry,
          ipAddress: dto.ipAddress,
          userAgent: dto.userAgent,
          isActive: true,
        },
      });

      return {
        message: 'SSO session refreshed successfully',
        data: updated,
      };
    }

    const created = await this.prisma.ssoSession.create({
      data: {
        userId: dto.userId,
        provider: integration.provider,
        externalId: dto.externalId,
        accessToken: dto.accessToken,
        refreshToken: dto.refreshToken,
        tokenExpiry,
        ipAddress: dto.ipAddress,
        userAgent: dto.userAgent,
        isActive: true,
      },
    });

    return {
      message: 'SSO session created successfully',
      data: created,
    };
  }

  async getUserSessions(
    userId: string,
    includeInactive = false,
    actor?: {
      actorUserId?: string;
      actorCompanyId?: string | null;
      ipAddress?: string;
      userAgent?: string;
      requestPath?: string;
      requestMethod?: string;
    }
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, companyId: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (actor?.actorCompanyId && user.companyId && actor.actorCompanyId !== user.companyId) {
      throw new ForbiddenException('Cross-company SSO session access is not allowed');
    }

    const sessions = await this.prisma.ssoSession.findMany({
      where: {
        userId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (actor?.actorUserId) {
      await this.auditLogsService.create({
        companyId: user.companyId || actor.actorCompanyId || undefined,
        userId: actor.actorUserId,
        action: 'SSO_SESSION_QUERY',
        module: 'SSO',
        entityId: userId,
        entityType: 'USER',
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        requestPath: actor.requestPath,
        requestMethod: actor.requestMethod,
        newValue: {
          includeInactive,
          returnedSessionCount: sessions.length,
        },
      });
    }

    return {
      data: sessions,
      total: sessions.length,
    };
  }

  async validateSession(sessionId: string) {
    const session = await this.prisma.ssoSession.findUnique({
      where: { id: sessionId },
    });

    if (!session) {
      throw new NotFoundException('SSO session not found');
    }

    const expired = session.tokenExpiry ? session.tokenExpiry.getTime() <= Date.now() : false;

    return {
      data: {
        sessionId: session.id,
        userId: session.userId,
        provider: session.provider,
        isActive: session.isActive,
        tokenExpiry: session.tokenExpiry,
        expired,
        valid: session.isActive && !expired,
      },
    };
  }

  async revokeSession(sessionId: string) {
    const existing = await this.prisma.ssoSession.findUnique({
      where: { id: sessionId },
    });

    if (!existing) {
      throw new NotFoundException('SSO session not found');
    }

    const updated = await this.prisma.ssoSession.update({
      where: { id: sessionId },
      data: { isActive: false },
    });

    return {
      message: 'SSO session revoked successfully',
      data: updated,
    };
  }

  async revokeAllSessionsForUser(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const result = await this.prisma.ssoSession.updateMany({
      where: { userId, isActive: true },
      data: { isActive: false },
    });

    return {
      message: 'All active SSO sessions revoked for user',
      affected: result.count,
    };
  }

  private async resolveIntegrationForAuth(dto: InitiateSsoAuthDto) {
    if (dto.integrationId) {
      return this.ensureSsoIntegrationById(dto.integrationId);
    }

    if (!dto.companyId || !dto.provider) {
      throw new BadRequestException(
        'Either integrationId or (companyId + provider) must be provided'
      );
    }

    if (!this.getSupportedSsoProviders().includes(dto.provider)) {
      throw new BadRequestException(`Provider ${dto.provider} is not supported for SSO`);
    }

    const integration = await this.prisma.integrationConfig.findFirst({
      where: {
        companyId: dto.companyId,
        provider: dto.provider,
        ssoEnabled: true,
        isActive: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (!integration) {
      throw new NotFoundException(`No active SSO integration found for provider ${dto.provider}`);
    }

    return integration;
  }

  private async ensureSsoIntegrationById(integrationId: string) {
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { id: integrationId },
    });

    if (!integration) {
      throw new NotFoundException('Integration not found');
    }

    if (!integration.ssoEnabled || !integration.isActive) {
      throw new BadRequestException('Integration is not enabled for SSO authentication');
    }

    return integration;
  }

  private async consumeSsoState(state: string): Promise<PendingSsoState> {
    const normalized = state.trim();
    const record = await this.getSsoState(normalized);
    if (!record) {
      throw new BadRequestException('Invalid or expired SSO state');
    }

    await this.deleteSsoState(normalized);
    if (record.expiresAtMs <= Date.now()) {
      throw new BadRequestException('Invalid or expired SSO state');
    }

    return record;
  }

  private getProtocolForProvider(provider: IntegrationProvider): 'oauth' | 'saml' {
    if (this.samlProviders.has(provider)) {
      return 'saml';
    }

    if (this.nonRedirectProviders.has(provider)) {
      throw new BadRequestException(
        'LDAP provider does not support browser redirect SSO protocol flow in this API'
      );
    }

    if (this.oauthProviders.has(provider)) {
      return 'oauth';
    }

    throw new BadRequestException(
      `Provider ${provider} is not supported for SSO authentication flow`
    );
  }

  private getSupportedSsoProviders(): IntegrationProvider[] {
    return [
      ...this.oauthProviders.values(),
      ...this.samlProviders.values(),
      ...this.nonRedirectProviders.values(),
    ];
  }

  private getConfigObject(value: unknown): SsoConfigObject {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('Integration config must be a JSON object');
    }
    return value as SsoConfigObject;
  }

  /**
   * Config field names that hold credentials/secrets, kept in lockstep with the
   * integrations module's encrypt-at-write contract (IntegrationsCrudService.
   * SECRET_CONFIG_FIELDS). The integrations CRUD service stores these fields as
   * ciphertext (schema comment "Configuration (encrypted)"); the SSO read path
   * must therefore decrypt them before use (token exchange / LDAP bind). Matching
   * is case-insensitive and also catches any field whose name contains a secret
   * marker, so it stays correct if new secret-bearing fields are introduced.
   */
  private static readonly SECRET_CONFIG_FIELD_MARKERS = ['secret', 'password', 'token', 'apikey'];

  private isSecretConfigField(field: string): boolean {
    const normalized = field.trim().toLowerCase();
    return SsoService.SECRET_CONFIG_FIELD_MARKERS.some(marker => normalized.includes(marker));
  }

  /**
   * Lazily resolve the EncryptionService. It is normally injected via the @Global
   * PrismaModule; when SsoService is constructed outside Nest (e.g. unit tests with
   * `new SsoService(...)`) fall back to a standalone instance built from process.env
   * so credentials are decrypted with the same key material the writer used.
   */
  private encryptionServiceInstance?: EncryptionService;

  private resolveEncryptionService(): EncryptionService {
    if (this.injectedEncryptionService) {
      return this.injectedEncryptionService;
    }
    if (!this.encryptionServiceInstance) {
      this.encryptionServiceInstance = new EncryptionService(new ConfigService());
    }
    return this.encryptionServiceInstance;
  }

  /**
   * Validate and return the integration config with secret-bearing fields decrypted,
   * centralizing all secret access for the SSO read path (clientSecret, bindPassword,
   * etc.). Tolerant of legacy plaintext rows written before encryption was introduced:
   * if a value is not valid ciphertext, the original value is kept rather than failing
   * authentication. (F073)
   */
  private async getDecryptedConfigObject(value: unknown): Promise<SsoConfigObject> {
    const config = this.getConfigObject(value);
    let encryption: EncryptionService;
    try {
      encryption = this.resolveEncryptionService();
    } catch {
      // Encryption is not configured in this runtime; fall back to the raw config so
      // legacy plaintext deployments keep working.
      return config;
    }

    const result: SsoConfigObject = {};
    for (const [key, raw] of Object.entries(config)) {
      if (this.isSecretConfigField(key) && typeof raw === 'string' && raw.trim().length > 0) {
        try {
          result[key] = await encryption.decrypt(raw);
        } catch {
          // Legacy plaintext (pre-encryption) value: use as-is.
          result[key] = raw;
        }
      } else {
        result[key] = raw;
      }
    }
    return result;
  }

  private getOptionalString(config: SsoConfigObject, key: string): string | undefined {
    const raw = config[key];
    if (typeof raw !== 'string') {
      return undefined;
    }

    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  private buildOauthAuthorizationUrl(params: {
    provider: IntegrationProvider;
    config: SsoConfigObject;
    state: string;
    callbackUrl: string;
    scopeOverride?: string;
    loginHint?: string;
    nonce?: string;
  }): string {
    const authorizationUrl =
      this.getOptionalString(params.config, 'authorizationUrl') ??
      this.getOptionalString(params.config, 'authorizeUrl') ??
      this.getOptionalString(params.config, 'authUrl');
    const clientId = this.getOptionalString(params.config, 'clientId');
    if (!authorizationUrl || !clientId) {
      throw new BadRequestException(
        `Provider ${params.provider} is missing OAuth authorizationUrl or clientId`
      );
    }

    const responseType = this.getOptionalString(params.config, 'responseType') ?? 'code';
    const scope =
      params.scopeOverride ??
      this.getOptionalString(params.config, 'scope') ??
      'openid profile email';

    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: params.callbackUrl,
      response_type: responseType,
      state: params.state,
      scope,
      // Bind the id_token to this login attempt: the same nonce is persisted in
      // the pending SSO state and verified against the id_token on callback (F066).
      nonce: params.nonce ?? randomUUID(),
    });

    const audience = this.getOptionalString(params.config, 'audience');
    if (audience) {
      query.set('audience', audience);
    }

    const tenant = this.getOptionalString(params.config, 'tenantId');
    if (tenant) {
      query.set('tenant', tenant);
    }

    if (params.loginHint) {
      query.set('login_hint', params.loginHint);
    }

    return `${authorizationUrl}${authorizationUrl.includes('?') ? '&' : '?'}${query.toString()}`;
  }

  private buildSamlLoginUrl(params: {
    config: SsoConfigObject;
    state: string;
    callbackUrl?: string;
  }): { redirectUrl: string; requestId: string } {
    const ssoUrl = this.getOptionalString(params.config, 'ssoUrl');
    if (!ssoUrl) {
      throw new BadRequestException('SAML provider is missing ssoUrl in integration config');
    }

    const entityId =
      this.getOptionalString(params.config, 'entityId') ??
      this.getOptionalString(params.config, 'issuer') ??
      'hrms-sp';

    const { xml, requestId } = this.buildSamlAuthnRequest(entityId, params.callbackUrl);
    const compressed = deflateRawSync(Buffer.from(xml, 'utf8'));
    const samlRequest = compressed.toString('base64');

    const query = new URLSearchParams({
      SAMLRequest: samlRequest,
      RelayState: params.state,
    });

    return {
      requestId,
      redirectUrl: `${ssoUrl}${ssoUrl.includes('?') ? '&' : '?'}${query.toString()}`,
    };
  }

  private buildSamlAuthnRequest(entityId: string, callbackUrl?: string) {
    const requestId = `_${randomUUID().replace(/-/g, '')}`;
    const issueInstant = new Date().toISOString();
    const acsAttribute = callbackUrl
      ? ` AssertionConsumerServiceURL="${this.escapeXml(callbackUrl)}"`
      : '';

    return {
      requestId,
      xml:
        `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ` +
        `xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${requestId}" Version="2.0" ` +
        `IssueInstant="${issueInstant}" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"${acsAttribute}>` +
        `<saml:Issuer>${this.escapeXml(entityId)}</saml:Issuer>` +
        `</samlp:AuthnRequest>`,
    };
  }

  private escapeXml(value: string) {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  private async exchangeAuthorizationCodeForToken(
    provider: IntegrationProvider,
    config: SsoConfigObject,
    code: string,
    callbackUrl: string
  ): Promise<OauthTokenResponse> {
    const tokenUrl =
      this.getOptionalString(config, 'tokenUrl') ?? this.getOptionalString(config, 'tokenEndpoint');
    const clientId = this.getOptionalString(config, 'clientId');
    const clientSecret = this.getOptionalString(config, 'clientSecret');

    if (!tokenUrl || !clientId || !clientSecret) {
      throw new BadRequestException(
        `Provider ${provider} is missing tokenUrl, clientId, or clientSecret configuration`
      );
    }

    const safeTokenUrl = await assertSafeOutboundUrl(tokenUrl);

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callbackUrl,
      client_id: clientId,
      client_secret: clientSecret,
    });

    // Re-resolve the hostname immediately before connect to narrow the
    // DNS-rebinding/TOCTOU window left open between assertSafeOutboundUrl's
    // validation and fetch's independent DNS lookup (SEC F071).
    await assertHostnameResolvesSafely(safeTokenUrl);

    const response = await fetch(safeTokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const payload = (await this.safeParseJson(response)) as OauthTokenResponse | null;
    if (!response.ok || !payload?.access_token) {
      throw new BadRequestException(
        `OAuth token exchange failed for ${provider} (status: ${response.status})`
      );
    }

    return payload;
  }

  private async resolveOauthExternalIdentity(
    provider: IntegrationProvider,
    config: SsoConfigObject,
    tokens: OauthTokenResponse,
    expectedNonce?: string
  ): Promise<ExternalIdentity> {
    if (tokens.id_token) {
      const claims = this.parseJwtClaims(tokens.id_token);
      // Bind the id_token to the login attempt: if we issued a nonce on the
      // authorization request, the id_token MUST echo it back. This prevents
      // id_token replay/substitution across login attempts (F066).
      if (expectedNonce) {
        const claimNonce = this.coerceString(claims.nonce);
        if (claimNonce !== expectedNonce) {
          throw new BadRequestException('OAuth id_token nonce does not match the login request');
        }
      }
      const externalId =
        this.coerceString(claims.sub) ??
        this.coerceString(claims.oid) ??
        this.coerceString(claims.user_id);
      const email =
        this.coerceString(claims.email) ??
        this.coerceString(claims.preferred_username) ??
        this.coerceString(claims.upn);

      if (externalId) {
        // OIDC: only treat the email as link-worthy when the IdP explicitly asserts
        // email_verified === true. Absent/false means an attacker could have set an
        // arbitrary email on their IdP account, so email-based linking is unsafe.
        return { externalId, email, emailVerified: this.coerceEmailVerified(claims.email_verified) };
      }
    }

    const userInfoEndpoint =
      this.getOptionalString(config, 'userInfoUrl') ??
      this.getOptionalString(config, 'userinfoEndpoint');
    if (userInfoEndpoint && tokens.access_token) {
      const userInfo = await this.fetchUserInfo(userInfoEndpoint, tokens.access_token);
      const externalId =
        this.coerceString(userInfo.sub) ??
        this.coerceString(userInfo.id) ??
        this.coerceString(userInfo.user_id);
      const email =
        this.coerceString(userInfo.email) ??
        this.coerceString(userInfo.preferred_username) ??
        this.coerceString(userInfo.upn);

      if (externalId) {
        // See OIDC note above: the userinfo email is equally untrusted unless the
        // provider asserts email_verified === true.
        return {
          externalId,
          email,
          emailVerified: this.coerceEmailVerified(userInfo.email_verified),
        };
      }
    }

    throw new BadRequestException(
      `Unable to resolve external identity from ${provider} OAuth response`
    );
  }

  private async fetchUserInfo(endpoint: string, accessToken: string) {
    const safeEndpoint = await assertSafeOutboundUrl(endpoint);
    // Re-resolve immediately before connect to narrow the DNS-rebinding/TOCTOU
    // window between validation and fetch's own DNS lookup (SEC F071).
    await assertHostnameResolvesSafely(safeEndpoint);
    const response = await fetch(safeEndpoint, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      throw new BadRequestException(
        `Failed to fetch OAuth user profile (status: ${response.status})`
      );
    }

    const payload = await this.safeParseJson(response);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('OAuth user profile payload is invalid');
    }

    return payload as Record<string, unknown>;
  }

  private parseJwtClaims(token: string): Record<string, unknown> {
    const [, payload] = token.split('.');
    if (!payload) {
      return {};
    }

    try {
      const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(normalized, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  private decodeSamlResponse(samlResponse: string) {
    try {
      const normalized = decodeURIComponent(samlResponse).trim();
      return Buffer.from(normalized, 'base64').toString('utf8');
    } catch {
      throw new BadRequestException('Invalid base64 SAMLResponse payload');
    }
  }

  private validateAndExtractIdentityFromSamlAssertion(
    xml: string,
    config: SsoConfigObject,
    stateData: PendingSsoState | null
  ): ExternalIdentity & { assertionId?: string; notOnOrAfter?: string } {
    const certificate =
      this.getOptionalString(config, 'idpCertificate') ??
      this.getOptionalString(config, 'certificate') ??
      this.getOptionalString(config, 'x509Certificate');
    if (!certificate) {
      throw new BadRequestException(
        'SAML integration requires idpCertificate/certificate/x509Certificate for signature validation'
      );
    }

    const document = new DOMParser().parseFromString(xml, 'text/xml');
    const signatureNode = xpath.select1(
      "//*[local-name()='Signature' and namespace-uri()='http://www.w3.org/2000/09/xmldsig#']",
      document
    ) as XmlSignatureInput | undefined;
    if (!signatureNode) {
      throw new BadRequestException('SAML response is missing an XML signature');
    }

    const pinnedCertPem = this.normalizePemCertificate(certificate);

    // Compute the SHA-256 thumbprint of the configured IdP certificate for pinning.
    const pinnedThumbprint = this.computeCertThumbprint(pinnedCertPem);

    const verifier = new SignedXml({
      publicCert: pinnedCertPem,
      // Validate that any certificate referenced in the SAML KeyInfo matches
      // the pinned IdP certificate. This prevents an attacker from substituting
      // a different certificate inside the SAML assertion itself.
      getCertFromKeyInfo: (keyInfo?: unknown) => {
        if (!keyInfo) {
          // No embedded cert — fall back to the pinned certificate (typical for
          // IdPs that don't embed the cert in every assertion).
          return pinnedCertPem;
        }
        const embeddedCertificate = this.extractCertificateFromKeyInfo(keyInfo);
        if (!embeddedCertificate) {
          throw new BadRequestException('SAML KeyInfo does not contain a valid X509 certificate');
        }
        const embeddedThumbprint = this.computeCertThumbprint(embeddedCertificate);
        if (embeddedThumbprint !== pinnedThumbprint) {
          throw new BadRequestException(
            'SAML KeyInfo certificate does not match the configured IdP certificate (thumbprint mismatch)'
          );
        }
        return pinnedCertPem;
      },
    });
    verifier.loadSignature(signatureNode);

    let signatureValid = false;
    try {
      signatureValid = verifier.checkSignature(xml);
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException(
        `SAML signature validation failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    if (!signatureValid) {
      throw new BadRequestException('SAML signature validation failed');
    }

    // Additional check: verify the IdP certificate has not expired.
    try {
      const x509 = new X509Certificate(pinnedCertPem);
      const now = new Date();
      if (now < new Date(x509.validFrom) || now > new Date(x509.validTo)) {
        this.logger.warn(
          `SAML IdP certificate is outside its validity period (${x509.validFrom} – ${x509.validTo})`
        );
        throw new BadRequestException('SAML IdP certificate has expired or is not yet valid');
      }
    } catch (certError) {
      if (certError instanceof BadRequestException) {
        throw certError;
      }
      // X509Certificate parsing may fail for non-standard certs — log and continue
      // since signature verification already passed against the pinned cert.
      this.logger.warn(`Could not parse IdP certificate for expiry check: ${certError}`);
    }

    const signedReferences = verifier.getSignedReferences();
    if (!Array.isArray(signedReferences) || signedReferences.length === 0) {
      throw new BadRequestException('SAML response does not contain signed assertion content');
    }

    const authenticatedDoc = new DOMParser().parseFromString(signedReferences[0], 'text/xml');
    this.assertSamlConditions(authenticatedDoc, config, stateData);

    const externalId = this.readSamlText(
      authenticatedDoc,
      "//*[local-name()='Subject']/*[local-name()='NameID']"
    );
    const email =
      this.readSamlAttribute(authenticatedDoc, 'email') ||
      this.readSamlAttribute(authenticatedDoc, 'Email') ||
      this.readSamlAttribute(authenticatedDoc, 'EmailAddress') ||
      this.readSamlAttribute(authenticatedDoc, 'mail');

    if (!externalId) {
      throw new BadRequestException('SAML assertion missing NameID/external identifier');
    }

    // Assertion ID + NotOnOrAfter (the replay window) — read from the SIGNED
    // content so they cannot be tampered with — to enforce single-use (SEC-M15).
    const assertionNode = xpath.select1("//*[local-name()='Assertion']", authenticatedDoc) as
      | XmlAttributeNode
      | undefined;
    const assertionId =
      (assertionNode?.getAttribute ? assertionNode.getAttribute('ID') : undefined)?.trim() ||
      undefined;
    const notOnOrAfter = this.readSamlAttributeValue(authenticatedDoc, 'NotOnOrAfter');

    return { externalId, email, assertionId, notOnOrAfter };
  }

  private async resolveInternalUser(
    provider: IntegrationProvider,
    identity: ExternalIdentity,
    companyId?: string | null
  ) {
    // Email-based linking is only safe when the email is trustworthy. For OIDC/OAuth
    // that requires an explicit `email_verified === true` claim (emailVerified === true);
    // an unverified IdP email (emailVerified === false) could be attacker-controlled and
    // would otherwise allow takeover of a victim's HRMS account (CWE-287). SAML/LDAP
    // flows leave emailVerified undefined because the assertion signature / directory
    // bind already establishes email trust, so they keep linking by email.
    const normalizedEmail = identity.email?.trim().toLowerCase();
    if (normalizedEmail && identity.emailVerified !== false) {
      const byEmail = await this.prisma.user.findFirst({
        where: companyId ? { email: normalizedEmail, companyId } : { email: normalizedEmail },
      });
      if (byEmail) {
        return byEmail;
      }
    }

    const existingSession = await this.prisma.ssoSession.findFirst({
      where: {
        provider,
        externalId: identity.externalId,
      },
    });

    if (existingSession) {
      const bySessionUser = await this.prisma.user.findUnique({
        where: { id: existingSession.userId },
      });
      if (bySessionUser && (!companyId || bySessionUser.companyId === companyId)) {
        return bySessionUser;
      }
    }

    throw new UnauthorizedException('No internal user mapping found for external SSO identity');
  }

  private async upsertSsoSession(params: {
    userId: string;
    provider: IntegrationProvider;
    externalId: string;
    accessToken?: string;
    refreshToken?: string;
    tokenExpiry?: Date;
    ipAddress?: string;
    userAgent?: string;
  }) {
    const existingSession = await this.prisma.ssoSession.findFirst({
      where: {
        userId: params.userId,
        provider: params.provider,
        externalId: params.externalId,
      },
    });

    if (existingSession) {
      return this.prisma.ssoSession.update({
        where: { id: existingSession.id },
        data: {
          accessToken: params.accessToken,
          refreshToken: params.refreshToken,
          tokenExpiry: params.tokenExpiry,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
          isActive: true,
        },
      });
    }

    return this.prisma.ssoSession.create({
      data: {
        userId: params.userId,
        provider: params.provider,
        externalId: params.externalId,
        accessToken: params.accessToken,
        refreshToken: params.refreshToken,
        tokenExpiry: params.tokenExpiry,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        isActive: true,
      },
    });
  }

  private coerceString(value: unknown): string | undefined {
    if (typeof value !== 'string') {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  /**
   * Normalize an OIDC `email_verified` claim to a strict boolean. Providers may emit
   * it as a JSON boolean or as the string "true"/"false". Anything that is not an
   * explicit truthy value is treated as unverified (`false`) so email-based account
   * linking fails closed.
   */
  private coerceEmailVerified(value: unknown): boolean {
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'string') {
      return value.trim().toLowerCase() === 'true';
    }
    return false;
  }

  private async safeParseJson(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) {
      return null;
    }

    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async discoverCompanyProviders(params: { companyCode?: string; email?: string }) {
    const normalizedCode = params.companyCode?.trim().toUpperCase();
    const normalizedEmail = params.email?.trim().toLowerCase();

    if (!normalizedCode && !normalizedEmail) {
      throw new BadRequestException('companyCode or email is required for SSO discovery');
    }

    if (normalizedCode) {
      const company = await this.prisma.company.findUnique({
        where: { code: normalizedCode },
        select: { id: true, name: true, code: true, email: true, website: true, isActive: true },
      });
      if (!company || !company.isActive) {
        throw new NotFoundException('No active company found for the provided company code');
      }

      const providers = await this.listPublicCompanySsoProviders(company.id);
      return {
        company: {
          id: company.id,
          name: company.name,
          code: company.code,
        },
        ...providers,
      };
    }

    const emailDomain = normalizedEmail?.split('@')[1];
    if (!emailDomain) {
      throw new BadRequestException('A valid work email address is required for SSO discovery');
    }

    const integrations = await this.prisma.integrationConfig.findMany({
      where: {
        ssoEnabled: true,
        isActive: true,
        provider: { in: this.getSupportedSsoProviders() },
      },
      select: {
        id: true,
        name: true,
        provider: true,
        status: true,
        updatedAt: true,
        config: true,
        company: {
          select: {
            id: true,
            name: true,
            code: true,
            email: true,
            website: true,
            isActive: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const matched = integrations.filter(integration => {
      if (!integration.company.isActive) {
        return false;
      }

      const config = this.getConfigObject(integration.config);
      const declaredDomains = [
        ...(Array.isArray(config.emailDomains) ? config.emailDomains : []),
        ...(Array.isArray(config.allowedDomains) ? config.allowedDomains : []),
      ]
        .map(entry =>
          String(entry || '')
            .trim()
            .toLowerCase()
        )
        .filter(entry => entry.length > 0);

      if (declaredDomains.includes(emailDomain)) {
        return true;
      }

      const companyEmailDomain = integration.company.email?.split('@')[1]?.trim().toLowerCase();
      const websiteDomain = integration.company.website
        ? this.extractHostname(integration.company.website)
        : undefined;

      return emailDomain === companyEmailDomain || emailDomain === websiteDomain;
    });

    if (matched.length === 0) {
      throw new NotFoundException('No active SSO providers found for the provided email domain');
    }

    const [first] = matched;
    return {
      company: {
        id: first.company.id,
        name: first.company.name,
        code: first.company.code,
      },
      data: matched.map(integration => ({
        id: integration.id,
        name: integration.name,
        provider: integration.provider,
        status: integration.status,
        updatedAt: integration.updatedAt,
      })),
      total: matched.length,
    };
  }

  private assertSamlConditions(
    document: XmlDocument,
    config: SsoConfigObject,
    stateData: PendingSsoState | null
  ) {
    const now = Date.now();
    const allowedClockSkewMs = (this.toFiniteNumber(config.allowedClockSkewSeconds) || 120) * 1000;

    const notBefore = this.readSamlAttributeValue(document, 'NotBefore');
    const notOnOrAfter = this.readSamlAttributeValue(document, 'NotOnOrAfter');
    if (notBefore) {
      const parsed = Date.parse(notBefore);
      if (Number.isFinite(parsed) && parsed - allowedClockSkewMs > now) {
        throw new BadRequestException('SAML assertion is not yet valid');
      }
    }
    if (notOnOrAfter) {
      const parsed = Date.parse(notOnOrAfter);
      if (Number.isFinite(parsed) && parsed + allowedClockSkewMs <= now) {
        throw new BadRequestException('SAML assertion has expired');
      }
    }

    // InResponseTo binding. A response-to-AuthnRequest assertion carries an
    // InResponseTo; it MUST match the request we initiated. Previously this was
    // skipped entirely when relayState (and therefore stateData) was omitted,
    // which let an attacker replay an SP-initiated assertion stripped of its
    // relayState. Now: if the assertion declares an InResponseTo we ALWAYS
    // require a matching initiated request (SEC-M15). A genuinely IdP-initiated
    // assertion has no InResponseTo and is still accepted.
    const inResponseTo = this.readSamlAttributeValue(document, 'InResponseTo');
    if (inResponseTo) {
      if (!stateData?.requestId) {
        throw new BadRequestException(
          'SAML assertion references an authentication request (InResponseTo) but no matching initiated request was found'
        );
      }
      if (inResponseTo !== stateData.requestId) {
        throw new BadRequestException(
          'SAML assertion does not match the initiated authentication request'
        );
      }
    }

    const expectedAudience =
      this.getOptionalString(config, 'entityId') ??
      this.getOptionalString(config, 'issuer') ??
      undefined;
    if (expectedAudience) {
      const audience = this.readSamlText(
        document,
        "//*[local-name()='AudienceRestriction']/*[local-name()='Audience']"
      );
      if (audience && audience !== expectedAudience) {
        throw new BadRequestException('SAML assertion audience is invalid');
      }
    }
  }

  private readSamlText(document: XmlDocument, expression: string): string | undefined {
    const node = xpath.select1(expression, document) as XmlTextNode | undefined;
    const text = node?.textContent?.trim();
    return text && text.length > 0 ? text : undefined;
  }

  private readSamlAttribute(document: XmlDocument, name: string): string | undefined {
    return this.readSamlText(
      document,
      `//*[local-name()='Attribute' and @Name='${name}']/*[local-name()='AttributeValue']`
    );
  }

  private readSamlAttributeValue(document: XmlDocument, attributeName: string): string | undefined {
    const node = xpath.select1(`//*[@${attributeName}]`, document) as XmlAttributeNode | undefined;
    const rawValue = node?.getAttribute ? node.getAttribute(attributeName) : undefined;
    const value = rawValue?.trim();
    return value && value.length > 0 ? value : undefined;
  }

  /**
   * Compute a SHA-256 thumbprint from a certificate (PEM or raw base64).
   * Used for certificate pinning comparison in SAML signature validation.
   */
  private computeCertThumbprint(certData: string): string {
    const raw = certData
      .replace(/-----BEGIN CERTIFICATE-----/g, '')
      .replace(/-----END CERTIFICATE-----/g, '')
      .replace(/\s+/g, '');
    const der = Buffer.from(raw, 'base64');
    return createHash('sha256').update(der).digest('hex');
  }

  private normalizePemCertificate(certificate: string): string {
    const normalized = certificate
      .replace(/-----BEGIN CERTIFICATE-----/g, '')
      .replace(/-----END CERTIFICATE-----/g, '')
      .replace(/\s+/g, '');

    return `-----BEGIN CERTIFICATE-----\n${normalized.match(/.{1,64}/g)?.join('\n') || normalized}\n-----END CERTIFICATE-----`;
  }

  private extractCertificateFromKeyInfo(keyInfo: unknown): string | null {
    if (!keyInfo) {
      return null;
    }

    if (typeof keyInfo === 'string') {
      const normalized = keyInfo.trim();
      return normalized ? this.normalizePemCertificate(normalized) : null;
    }

    const node = keyInfo as {
      textContent?: string | null;
      toString?: () => string;
    };
    const textContent = node.textContent?.replace(/\s+/g, '').trim();
    if (textContent) {
      return this.normalizePemCertificate(textContent);
    }

    const serialized = typeof node.toString === 'function' ? node.toString() : '';
    const match = serialized.match(
      /<[^>]*:?X509Certificate[^>]*>([\s\S]*?)<\/[^>]*:?X509Certificate>/i
    );
    const certificate = match?.[1]?.replace(/\s+/g, '').trim();

    return certificate ? this.normalizePemCertificate(certificate) : null;
  }

  private extractHostname(value: string): string | undefined {
    try {
      const url = /^[a-z]+:\/\//i.test(value) ? value : `https://${value}`;
      return new URL(url).hostname.toLowerCase();
    } catch {
      return undefined;
    }
  }

  private async performLdapAuthentication(
    config: SsoConfigObject,
    usernameRaw: string,
    passwordRaw: string
  ): Promise<ExternalIdentity> {
    const username = usernameRaw.trim();
    const password = passwordRaw.trim();
    if (!username || !password) {
      throw new BadRequestException('LDAP username and password are required');
    }

    const host = this.getOptionalString(config, 'host');
    const explicitUrl = this.getOptionalString(config, 'url');
    const secureFlag = this.getOptionalString(config, 'secure');
    const secure = secureFlag ? secureFlag.toLowerCase() !== 'false' : true;
    const port =
      this.toFiniteNumber(config.port) ??
      this.getPositiveNumberConfig('SSO_LDAP_PORT', secure ? 636 : 389);

    if (!explicitUrl && !host) {
      throw new BadRequestException('LDAP config requires "url" or "host"');
    }
    if (!Number.isInteger(port) || port <= 0) {
      throw new BadRequestException('LDAP config "port" must be a positive integer');
    }

    const url = explicitUrl || `${secure ? 'ldaps' : 'ldap'}://${host}:${port}`;
    const connectTimeoutMs =
      this.toFiniteNumber(config.connectTimeoutMs) ??
      this.getPositiveNumberConfig('SSO_LDAP_CONNECT_TIMEOUT_MS', 5000);
    const timeoutMs =
      this.toFiniteNumber(config.timeoutMs) ??
      this.getPositiveNumberConfig('SSO_LDAP_TIMEOUT_MS', 5000);

    const bindDn = this.getOptionalString(config, 'bindDn');
    const bindPassword = this.getOptionalString(config, 'bindPassword');
    const baseDn = this.getOptionalString(config, 'baseDn');
    const userDnTemplate =
      this.getOptionalString(config, 'userDnTemplate') || this.getOptionalString(config, 'userDn');
    const userFilterTemplate = this.getOptionalString(config, 'userFilter') || '(uid={{username}})';

    const { Client } = await import('ldapts');
    const client = new Client({
      url,
      timeout: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 5000,
      connectTimeout:
        Number.isFinite(connectTimeoutMs) && connectTimeoutMs > 0 ? connectTimeoutMs : 5000,
    });

    try {
      if (bindDn && bindPassword) {
        await client.bind(bindDn, bindPassword);
      }

      let resolvedUserDn = userDnTemplate
        ? userDnTemplate.replace('{{username}}', this.escapeLdapValue(username))
        : undefined;
      let searchEntry: Record<string, unknown> | undefined;

      if (!resolvedUserDn) {
        if (!baseDn) {
          throw new BadRequestException(
            'LDAP config requires "baseDn" when "userDnTemplate" is not provided'
          );
        }

        const filter = userFilterTemplate.replace('{{username}}', this.escapeLdapValue(username));
        const searchResult = await client.search(baseDn, {
          scope: 'sub',
          filter,
          attributes: ['dn', 'mail', 'userPrincipalName', 'uid'],
          sizeLimit: 1,
        });

        const [firstMatch] = searchResult.searchEntries as Record<string, unknown>[];
        if (!firstMatch) {
          throw new UnauthorizedException('Invalid LDAP credentials');
        }

        const dnFromEntry = this.coerceString(firstMatch.dn);
        if (!dnFromEntry) {
          throw new BadRequestException(
            'LDAP search result is missing user distinguished name (dn)'
          );
        }

        resolvedUserDn = dnFromEntry;
        searchEntry = firstMatch;
      }

      if (!resolvedUserDn) {
        throw new UnauthorizedException('Invalid LDAP credentials');
      }

      await client.bind(resolvedUserDn, password);

      let email = searchEntry ? this.resolveLdapEmail(searchEntry) : undefined;
      if (!email) {
        try {
          const userSearch = await client.search(resolvedUserDn, {
            scope: 'base',
            filter: '(objectClass=*)',
            attributes: ['mail', 'userPrincipalName', 'email'],
            sizeLimit: 1,
          });
          const [profileEntry] = userSearch.searchEntries as Record<string, unknown>[];
          if (profileEntry) {
            email = this.resolveLdapEmail(profileEntry);
          }
        } catch {
          // Profile lookup is best-effort after successful bind.
        }
      }

      return {
        externalId: resolvedUserDn,
        email,
      };
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof BadRequestException) {
        throw error;
      }

      const message = error instanceof Error ? error.message : String(error);
      if (/invalidcredentials/i.test(message)) {
        throw new UnauthorizedException('Invalid LDAP credentials');
      }
      throw new BadRequestException(`LDAP authentication failed: ${message}`);
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }

  private resolveLdapEmail(entry: Record<string, unknown>): string | undefined {
    const values = [entry.mail, entry.userPrincipalName, entry.email];
    for (const value of values) {
      if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim().toLowerCase();
      }
      if (Array.isArray(value)) {
        const first = value.find(item => typeof item === 'string' && item.trim().length > 0);
        if (typeof first === 'string') {
          return first.trim().toLowerCase();
        }
      }
    }
    return undefined;
  }

  private getRedisClient(): Redis | null {
    if (!this.redisConfigured) {
      return null;
    }

    if (this.redisClient) {
      return this.redisClient;
    }

    const redisUrl = this.configService.get<string>('REDIS_URL');
    const redisHost = this.configService.get<string>('REDIS_HOST');
    const redisPortRaw = this.configService.get<string>('REDIS_PORT');
    const redisPassword = this.configService.get<string>('REDIS_PASSWORD');

    if (!redisUrl && !redisHost) {
      this.redisConfigured = false;
      return null;
    }

    const redisPort = redisPortRaw
      ? Number(redisPortRaw)
      : this.getPositiveNumberConfig('SSO_REDIS_PORT', 6379);
    this.redisClient = redisUrl
      ? new Redis(redisUrl, {
          lazyConnect: false,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
        })
      : new Redis({
          host: redisHost,
          port: redisPort,
          password: redisPassword,
          lazyConnect: false,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
        });

    this.redisClient.on('error', error => {
      this.logger.warn(`SSO Redis error: ${error.message}`);
    });

    return this.redisClient;
  }

  private isTestRuntime(): boolean {
    return process.env.NODE_ENV === 'test';
  }

  private getSsoStateKey(state: string): string {
    return `sso:pending-state:${state}`;
  }

  private async storeSsoState(state: string, record: PendingSsoState): Promise<void> {
    await this.prisma.ssoPendingState.upsert({
      where: { state },
      create: {
        state,
        payload: this.toJsonValue(record),
        expiresAt: new Date(record.expiresAtMs),
      },
      update: {
        payload: this.toJsonValue(record),
        expiresAt: new Date(record.expiresAtMs),
      },
    });

    const redis = this.getRedisClient();
    if (redis) {
      try {
        await redis.set(
          this.getSsoStateKey(state),
          JSON.stringify(record),
          'PX',
          Math.max(1000, this.stateTtlMs)
        );
      } catch (error) {
        this.logger.warn(
          `Failed to cache SSO state ${state} in Redis: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    if (!redis || this.isTestRuntime()) {
      this.cleanupExpiredStatesInMemory();
      this.pendingStates.set(state, record);
    }
  }

  private async getSsoState(state: string): Promise<PendingSsoState | null> {
    const redis = this.getRedisClient();
    if (redis) {
      try {
        const raw = await redis.get(this.getSsoStateKey(state));
        if (raw) {
          return JSON.parse(raw) as PendingSsoState;
        }
      } catch (error) {
        this.logger.warn(
          `Invalid SSO state payload for ${state}: ${error instanceof Error ? error.message : String(error)}`
        );
        await redis.del(this.getSsoStateKey(state));
      }
    }

    const persisted = await this.prisma.ssoPendingState.findUnique({
      where: { state },
    });
    if (persisted) {
      if (persisted.expiresAt.getTime() <= Date.now()) {
        await this.prisma.ssoPendingState.deleteMany({ where: { state } });
        return null;
      }

      const parsed = this.fromStoredSsoState(persisted.payload);
      if (!parsed) {
        await this.prisma.ssoPendingState.deleteMany({ where: { state } });
        return null;
      }

      return parsed;
    }

    this.cleanupExpiredStatesInMemory();
    return this.pendingStates.get(state) || null;
  }

  private async deleteSsoState(state: string): Promise<void> {
    const redis = this.getRedisClient();
    if (redis) {
      try {
        await redis.del(this.getSsoStateKey(state));
      } catch (error) {
        this.logger.warn(
          `Failed to delete cached SSO state ${state}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    await this.prisma.ssoPendingState.deleteMany({ where: { state } });
    this.pendingStates.delete(state);
  }

  private cleanupExpiredStatesInMemory() {
    const now = Date.now();
    for (const [key, value] of this.pendingStates.entries()) {
      if (value.expiresAtMs <= now) {
        this.pendingStates.delete(key);
      }
    }
  }

  private toJsonValue(value: PendingSsoState): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private fromStoredSsoState(value: Prisma.JsonValue): PendingSsoState | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }

    const payload = value as Record<string, unknown>;
    const integrationId = payload.integrationId;
    const provider = payload.provider;
    const createdAtMs = Number(payload.createdAtMs);
    const expiresAtMs = Number(payload.expiresAtMs);

    if (
      typeof integrationId !== 'string' ||
      typeof provider !== 'string' ||
      !Number.isFinite(createdAtMs) ||
      !Number.isFinite(expiresAtMs)
    ) {
      return null;
    }

    return {
      integrationId,
      provider: provider as IntegrationProvider,
      callbackUrl: typeof payload.callbackUrl === 'string' ? payload.callbackUrl : undefined,
      redirectAfterLogin:
        typeof payload.redirectAfterLogin === 'string'
          ? this.sanitizeRedirectAfterLogin(payload.redirectAfterLogin)
          : undefined,
      requestId: typeof payload.requestId === 'string' ? payload.requestId : undefined,
      nonce: typeof payload.nonce === 'string' ? payload.nonce : undefined,
      createdAtMs,
      expiresAtMs,
    };
  }

  private sanitizeRedirectAfterLogin(value?: string): string | undefined {
    const normalized = this.coerceString(value);
    if (!normalized) {
      return undefined;
    }

    if (normalized.startsWith('/')) {
      if (normalized.startsWith('//')) {
        throw new BadRequestException('redirectAfterLogin must be an approved relative path');
      }
      return normalized;
    }

    let parsed: URL;
    try {
      parsed = new URL(normalized);
    } catch {
      throw new BadRequestException('redirectAfterLogin must be a valid URL or relative path');
    }

    const allowedOrigins = new Set(
      [
        this.configService.get<string>('WEB_URL'),
        this.configService.get<string>('APP_BASE_URL'),
        ...(this.configService
          .get<string>('SSO_ALLOWED_REDIRECT_ORIGINS')
          ?.split(',')
          .map(item => item.trim()) || []),
      ]
        .filter((entry): entry is string => Boolean(entry && entry.trim()))
        .map(entry => {
          const url = new URL(entry);
          return url.origin;
        })
    );

    if (!allowedOrigins.has(parsed.origin)) {
      throw new BadRequestException('redirectAfterLogin origin is not allowlisted');
    }

    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
      throw new BadRequestException('redirectAfterLogin must use HTTPS in production');
    }

    return parsed.toString();
  }

  private escapeLdapValue(value: string): string {
    return value
      .replace(/\\/g, '\\5c')
      .replace(/\*/g, '\\2a')
      .replace(/\(/g, '\\28')
      .replace(/\)/g, '\\29')
      .replaceAll('\0', '\\00');
  }

  private toFiniteNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim().length > 0) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    return undefined;
  }
}
