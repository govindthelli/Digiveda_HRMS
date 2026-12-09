import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { CalendarOwnerType, CalendarProvider } from '@prisma/client';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma';
import { EncryptionService } from '../../common/utils/encryption.util';
import { resolveScopedCompanyId } from '../../common/utils/tenant-scope.util';
import { GoogleCalendarAdapter } from './adapters/google-calendar.adapter';
import { CalendarConnectionService } from './calendar-connection.service';
import { CalendarIntegrationService } from './calendar-integration.service';
import { readCalendarOauthConfig } from './calendar-oauth.config';
import { createOauthStateToken, createPkcePair, oauthStateExpiry } from './calendar-oauth.util';

type StateChecks = {
  companyId?: string;
  userId?: string;
  provider?: CalendarProvider;
};

type PendingState = {
  id: string;
  companyId: string;
  userId: string;
  provider: CalendarProvider;
  redirectUri: string;
  scopes: string;
  expiresAt: Date;
  consumedAt: Date | null;
  codeVerifierCipher: string;
};

type ConsumedOauthState = {
  id: string;
  companyId: string;
  userId: string;
  provider: CalendarProvider;
  redirectUri: string;
  scopes: string;
  codeVerifier: string;
};

@Injectable()
export class CalendarOauthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly integrations: CalendarIntegrationService,
    @Optional() private readonly connections?: CalendarConnectionService,
    @Optional() private readonly google?: GoogleCalendarAdapter
  ) {}

  async start(
    user: AuthenticatedUser,
    provider: CalendarProvider,
    requestedCompanyId?: string,
    requestedRedirectUri?: string
  ) {
    const companyId = resolveScopedCompanyId(user, requestedCompanyId);
    if (!companyId) {
      throw new BadRequestException('Company context is required.');
    }
    const config = readCalendarOauthConfig(provider);
    if (!config) {
      throw new BadRequestException('Calendar provider is not configured.');
    }
    if (requestedRedirectUri && requestedRedirectUri !== config.redirectUri) {
      throw new BadRequestException('Redirect URI is not allowed.');
    }
    const { verifier, challenge } = createPkcePair();
    const state = createOauthStateToken();
    const expiresAt = oauthStateExpiry();
    await this.prisma.calendarOAuthState.create({
      data: {
        companyId,
        userId: user.id,
        provider,
        state,
        codeVerifierCipher: await this.encryption.encrypt(verifier),
        redirectUri: config.redirectUri,
        scopes: config.scopes,
        expiresAt,
      },
    });
    return {
      provider,
      state,
      expiresAt,
      authorizationUrl: this.integrations.adapterFor(provider).buildAuthorizationUrl({
        config,
        state,
        codeChallenge: challenge,
      }),
    };
  }

  async beginCallback(provider: CalendarProvider, query: { state?: string; error?: string; code?: string }) {
    if (query.error) {
      throw new BadRequestException('Calendar provider did not authorize this connection.');
    }
    const state = query.state?.trim();
    if (!state) {
      throw new BadRequestException('Calendar authorization state is not valid.');
    }
    const consumed = await this.consumeState(state, { provider });
    if (!consumed.codeVerifier || !consumed.companyId || !consumed.userId || consumed.provider !== provider) {
      throw new BadRequestException('Calendar authorization state is not valid.');
    }
    if (consumed.provider !== CalendarProvider.GOOGLE) {
      return this.integrations.adapterFor(consumed.provider).exchangeAuthorizationCode();
    }
    const code = query.code?.trim();
    if (!code) {
      throw new BadRequestException('Calendar authorization state is not valid.');
    }
    const config = readCalendarOauthConfig(CalendarProvider.GOOGLE);
    if (!config) {
      throw new BadRequestException('Calendar provider is not configured.');
    }
    const tokens = await this.integrations.adapterFor(CalendarProvider.GOOGLE).exchangeAuthorizationCode({
      code,
      codeVerifier: consumed.codeVerifier,
      redirectUri: consumed.redirectUri,
      clientId: config.clientId,
    });
    if (!this.google || !this.connections) {
      throw new BadRequestException('Calendar provider is not configured.');
    }
    const accountEmail = await this.google.fetchAccountEmail(tokens.accessToken);
    await this.connections.saveGrantedTokens({
      companyId: consumed.companyId,
      connectedByUserId: consumed.userId,
      provider: CalendarProvider.GOOGLE,
      accountEmail,
      scopes: consumed.scopes,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken || '',
      tokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
      calendarId: 'primary',
      ownerType: CalendarOwnerType.COMPANY_MAILBOX,
    });
    return { connected: true, provider: CalendarProvider.GOOGLE, accountEmail };
  }

  async assertPendingState(state: string, checks: StateChecks = {}): Promise<Omit<PendingState, 'codeVerifierCipher'>> {
    const pending = await this.loadPendingState(state, checks);
    return {
      id: pending.id,
      companyId: pending.companyId,
      userId: pending.userId,
      provider: pending.provider,
      redirectUri: pending.redirectUri,
      scopes: pending.scopes,
      expiresAt: pending.expiresAt,
      consumedAt: pending.consumedAt,
    };
  }

  async consumeState(state: string, checks: StateChecks = {}): Promise<ConsumedOauthState> {
    const pending = await this.loadPendingState(state, checks);
    const claimed = await this.prisma.calendarOAuthState.updateMany({
      where: {
        id: pending.id,
        state,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        ...(checks.provider ? { provider: checks.provider } : {}),
        ...(checks.companyId ? { companyId: checks.companyId } : {}),
        ...(checks.userId ? { userId: checks.userId } : {}),
      },
      data: { consumedAt: new Date() },
    });
    if (claimed.count !== 1) {
      throw new BadRequestException('Calendar authorization state was already used.');
    }
    const codeVerifier = await this.encryption.decrypt(pending.codeVerifierCipher);
    if (!codeVerifier.trim()) {
      throw new BadRequestException('Calendar authorization state is not valid.');
    }
    return {
      id: pending.id,
      companyId: pending.companyId,
      userId: pending.userId,
      provider: pending.provider,
      redirectUri: pending.redirectUri,
      scopes: pending.scopes,
      codeVerifier,
    };
  }

  private async loadPendingState(state: string, checks: StateChecks): Promise<PendingState> {
    const row = await this.prisma.calendarOAuthState.findUnique({ where: { state } });
    if (!row) {
      throw new BadRequestException('Calendar authorization state is not valid.');
    }
    if (row.consumedAt) {
      throw new BadRequestException('Calendar authorization state was already used.');
    }
    if (row.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('Calendar authorization state has expired.');
    }
    if (checks.companyId && checks.companyId !== row.companyId) {
      throw new BadRequestException('Calendar authorization state belongs to another company.');
    }
    if (checks.userId && checks.userId !== row.userId) {
      throw new BadRequestException('Calendar authorization state belongs to another user.');
    }
    if (checks.provider && checks.provider !== row.provider) {
      throw new BadRequestException('Calendar authorization state is not valid.');
    }
    return {
      id: row.id,
      companyId: row.companyId,
      userId: row.userId,
      provider: row.provider,
      redirectUri: row.redirectUri,
      scopes: row.scopes,
      expiresAt: row.expiresAt,
      consumedAt: row.consumedAt,
      codeVerifierCipher: row.codeVerifierCipher,
    };
  }
}
