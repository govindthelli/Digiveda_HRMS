import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import {
  CalendarConnection,
  CalendarConnectionStatus,
  CalendarOwnerType,
  CalendarProvider,
} from '@prisma/client';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma';
import { EncryptionService } from '../../common/utils/encryption.util';
import { requireTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { GoogleCalendarAdapter, GoogleCalendarRequestError } from './adapters/google-calendar.adapter';
import { readCalendarOauthConfig, isCalendarOauthConfigured } from './calendar-oauth.config';
import { CalendarConnectionView, toCalendarConnectionView } from './calendar-connection.view';

export type GrantedCalendarConnection = {
  companyId: string;
  provider: CalendarProvider;
  accountEmail: string;
  externalAccountId?: string | null;
  calendarId?: string | null;
  scopes: string;
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: Date;
  connectedByUserId: string;
  ownerType?: CalendarOwnerType;
  employeeId?: string | null;
};

@Injectable()
export class CalendarConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    @Optional() private readonly google?: GoogleCalendarAdapter
  ) {}

  async list(user: AuthenticatedUser) {
    const scope = requireTenantScopeCompanyId(user, 'Company context is required');
    const where = scope ? { companyId: scope } : {};
    const [connections, syncs] = await Promise.all([
      this.prisma.calendarConnection.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.interviewCalendarSync.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        take: 40,
        select: {
          provider: true,
          syncStatus: true,
          lastError: true,
          lastSyncedAt: true,
          updatedAt: true,
        },
      }),
    ]);
    const views = connections.map(row => toCalendarConnectionView(row));
    return {
      connections: views,
      providers: [CalendarProvider.GOOGLE, CalendarProvider.MICROSOFT].map(provider => ({
        provider,
        oauthConfigured: safeConfigured(provider),
        connection: pickConnection(views, provider),
        latestSync: syncs.find(row => row.provider === provider) || null,
      })),
    };
  }

  async get(id: string, user: AuthenticatedUser) {
    return toCalendarConnectionView(await this.findOwned(id, user));
  }

  /**
   * Internal grant writer used after a future token exchange.
   * Not exposed on the controller. Tokens are encrypted before insert.
   */
  async saveGrantedTokens(input: GrantedCalendarConnection): Promise<CalendarConnectionView> {
    const accountEmail = input.accountEmail.trim().toLowerCase();
    if (!accountEmail || !input.accessToken.trim()) {
      throw new BadRequestException('Calendar tokens are incomplete.');
    }
    const existing = await this.prisma.calendarConnection.findUnique({
      where: {
        companyId_provider_accountEmail: {
          companyId: input.companyId,
          provider: input.provider,
          accountEmail,
        },
      },
    });
    const accessTokenCipher = await this.encryption.encrypt(input.accessToken);
    const refreshTokenCipher = input.refreshToken.trim()
      ? await this.encryption.encrypt(input.refreshToken)
      : existing?.refreshTokenCipher || null;
    const status = refreshTokenCipher
      ? CalendarConnectionStatus.ACTIVE
      : CalendarConnectionStatus.PENDING;
    const saved = await this.prisma.calendarConnection.upsert({
      where: {
        companyId_provider_accountEmail: {
          companyId: input.companyId,
          provider: input.provider,
          accountEmail,
        },
      },
      create: {
        companyId: input.companyId,
        provider: input.provider,
        ownerType: input.ownerType || CalendarOwnerType.COMPANY_MAILBOX,
        employeeId: input.employeeId || null,
        accountEmail,
        externalAccountId: input.externalAccountId || null,
        calendarId: input.calendarId || 'primary',
        scopes: input.scopes,
        accessTokenCipher,
        refreshTokenCipher,
        tokenExpiresAt: input.tokenExpiresAt,
        status,
        connectedByUserId: input.connectedByUserId,
        lastError: refreshTokenCipher ? null : 'Google did not return a refresh token.',
      },
      update: {
        externalAccountId: input.externalAccountId || null,
        calendarId: input.calendarId || existing?.calendarId || 'primary',
        scopes: input.scopes,
        accessTokenCipher,
        refreshTokenCipher,
        tokenExpiresAt: input.tokenExpiresAt,
        status,
        connectedByUserId: input.connectedByUserId,
        lastError: refreshTokenCipher ? null : 'Google did not return a refresh token.',
        lastRefreshedAt: new Date(),
      },
    });
    return toCalendarConnectionView(saved);
  }

  async findReadyGoogleConnection(companyId: string) {
    return this.prisma.calendarConnection.findFirst({
      where: {
        companyId,
        provider: CalendarProvider.GOOGLE,
        status: CalendarConnectionStatus.ACTIVE,
        refreshTokenCipher: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async accessTokenForGoogle(connectionId: string) {
    const connection = await this.prisma.calendarConnection.findUnique({ where: { id: connectionId } });
    if (!connection?.refreshTokenCipher || connection.status !== CalendarConnectionStatus.ACTIVE) {
      throw new Error('Google calendar is not connected for background sync.');
    }
    const expiresSoon =
      !connection.tokenExpiresAt || connection.tokenExpiresAt.getTime() <= Date.now() + 60_000;
    if (!expiresSoon && connection.accessTokenCipher) {
      return this.encryption.decrypt(connection.accessTokenCipher);
    }
    if (!this.google) {
      throw new Error('Google calendar is not connected for background sync.');
    }
    const clientId = readCalendarOauthConfig(CalendarProvider.GOOGLE)?.clientId || '';
    try {
      const refreshed = await this.google.refreshAccessToken(
        await this.encryption.decrypt(connection.refreshTokenCipher),
        clientId
      );
      const refreshTokenCipher = refreshed.refreshToken
        ? await this.encryption.encrypt(refreshed.refreshToken)
        : connection.refreshTokenCipher;
      await this.prisma.calendarConnection.update({
        where: { id: connection.id },
        data: {
          accessTokenCipher: await this.encryption.encrypt(refreshed.accessToken),
          refreshTokenCipher,
          tokenExpiresAt: new Date(Date.now() + refreshed.expiresIn * 1000),
          lastRefreshedAt: new Date(),
          status: CalendarConnectionStatus.ACTIVE,
          lastError: null,
        },
      });
      return refreshed.accessToken;
    } catch (error) {
      if (error instanceof GoogleCalendarRequestError && error.code === 'invalid_grant') {
        await this.prisma.calendarConnection.update({
          where: { id: connection.id },
          data: {
            status: CalendarConnectionStatus.REVOKED,
            accessTokenCipher: null,
            refreshTokenCipher: null,
            lastError: 'Google refresh token is no longer valid.',
          },
        });
      }
      throw error;
    }
  }

  async disconnect(id: string, user: AuthenticatedUser) {
    const existing = await this.findOwned(id, user);
    if (existing.status === CalendarConnectionStatus.REVOKED) {
      return toCalendarConnectionView(existing);
    }
    const updated = await this.prisma.calendarConnection.update({
      where: { id: existing.id },
      data: {
        status: CalendarConnectionStatus.REVOKED,
        accessTokenCipher: null,
        refreshTokenCipher: null,
      },
    });
    return toCalendarConnectionView(updated);
  }

  async assertUsable(id: string, user: AuthenticatedUser) {
    const row = await this.findOwned(id, user);
    this.assertActiveRow(row);
    return toCalendarConnectionView(row);
  }

  private assertActiveRow(row: CalendarConnection) {
    if (row.status !== CalendarConnectionStatus.ACTIVE) {
      throw new ConflictException('This calendar connection is disconnected.');
    }
    const accessExpired = !row.tokenExpiresAt || row.tokenExpiresAt.getTime() <= Date.now();
    if (!row.refreshTokenCipher) {
      throw new ConflictException('This calendar connection cannot refresh its access.');
    }
    if (accessExpired && !row.refreshTokenCipher) {
      throw new ConflictException('This calendar connection is disconnected.');
    }
  }

  private async findOwned(id: string, user: AuthenticatedUser) {
    const scope = requireTenantScopeCompanyId(user, 'Company context is required');
    const row = await this.prisma.calendarConnection.findFirst({
      where: {
        id,
        ...(scope ? { companyId: scope } : {}),
      },
    });
    if (!row) {
      throw new NotFoundException('Calendar connection not found');
    }
    return row;
  }
}

function safeConfigured(provider: CalendarProvider) {
  try {
    return isCalendarOauthConfigured(provider);
  } catch {
    return false;
  }
}

function pickConnection(views: CalendarConnectionView[], provider: CalendarProvider) {
  const matches = views.filter(row => row.provider === provider);
  return matches.find(row => row.status === CalendarConnectionStatus.ACTIVE) || matches[0] || null;
}
