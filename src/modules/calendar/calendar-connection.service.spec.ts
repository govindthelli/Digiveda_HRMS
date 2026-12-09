import { ConflictException, NotFoundException } from '@nestjs/common';
import { CalendarConnectionStatus, CalendarOwnerType, CalendarProvider } from '@prisma/client';
import { CalendarConnectionService } from './calendar-connection.service';
import { viewContainsSecret } from './calendar-connection.view';

const ACCESS = 'access-token-secret';
const REFRESH = 'refresh-token-secret';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'conn-1',
    companyId: 'company-1',
    provider: CalendarProvider.GOOGLE,
    ownerType: CalendarOwnerType.COMPANY_MAILBOX,
    employeeId: null,
    accountEmail: 'recruiting@example.com',
    externalAccountId: 'ext-1',
    calendarId: 'primary',
    scopes: 'calendar.events',
    accessTokenCipher: `enc:${ACCESS}`,
    refreshTokenCipher: `enc:${REFRESH}`,
    tokenExpiresAt: new Date('2026-12-06T00:00:00.000Z'),
    status: CalendarConnectionStatus.ACTIVE,
    connectedByUserId: 'user-1',
    lastError: null,
    lastRefreshedAt: null,
    createdAt: new Date('2026-12-05T00:00:00.000Z'),
    updatedAt: new Date('2026-12-05T00:00:00.000Z'),
    ...overrides,
  };
}

describe('CalendarConnectionService', () => {
  const encryption = {
    encrypt: jest.fn(async (value: string) => `enc:${value}`),
    decrypt: jest.fn(),
  };
  const prisma = {
    calendarConnection: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(),
      update: jest.fn(),
    },
    interviewCalendarSync: {
      findMany: jest.fn(),
    },
  };
  const service = new CalendarConnectionService(prisma as any, encryption as any);
  const hr = { id: 'user-1', companyId: 'company-1', isSuperAdmin: false } as any;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stores ciphertext and returns a redacted connection', async () => {
    prisma.calendarConnection.upsert.mockImplementation(async (args: { create: Record<string, unknown> }) =>
      row({
        accessTokenCipher: args.create.accessTokenCipher,
        refreshTokenCipher: args.create.refreshTokenCipher,
      })
    );

    const saved = await service.saveGrantedTokens({
      companyId: 'company-1',
      provider: CalendarProvider.GOOGLE,
      accountEmail: 'Recruiting@Example.com',
      scopes: 'calendar.events',
      accessToken: ACCESS,
      refreshToken: REFRESH,
      tokenExpiresAt: new Date('2026-12-06T00:00:00.000Z'),
      connectedByUserId: 'user-1',
    });

    expect(encryption.encrypt).toHaveBeenCalledWith(ACCESS);
    expect(encryption.encrypt).toHaveBeenCalledWith(REFRESH);
    const write = prisma.calendarConnection.upsert.mock.calls[0][0];
    expect(write.create.accessTokenCipher).toBe(`enc:${ACCESS}`);
    expect(write.create.refreshTokenCipher).toBe(`enc:${REFRESH}`);
    expect(write.create.accountEmail).toBe('recruiting@example.com');
    expect(write.create.accessTokenCipher).not.toBe(ACCESS);
    expect(viewContainsSecret(saved, ACCESS)).toBe(false);
    expect(viewContainsSecret(saved, REFRESH)).toBe(false);
    expect(saved).not.toHaveProperty('accessTokenCipher');
    expect(saved.status).toBe(CalendarConnectionStatus.ACTIVE);
  });

  it('lists only the actor company and redacts tokens', async () => {
    prisma.calendarConnection.findMany.mockResolvedValue([row()]);
    prisma.interviewCalendarSync.findMany.mockResolvedValue([]);

    const listed = await service.list(hr);

    expect(prisma.calendarConnection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: 'company-1' } })
    );
    expect(viewContainsSecret(listed, ACCESS)).toBe(false);
    expect(listed.providers.map(item => item.provider)).toEqual([
      CalendarProvider.GOOGLE,
      CalendarProvider.MICROSOFT,
    ]);
    expect(listed.providers[0].connection?.accountEmail).toBe('recruiting@example.com');
  });

  it('does not return another company connection', async () => {
    prisma.calendarConnection.findFirst.mockResolvedValue(null);

    await expect(service.get('conn-2', hr)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.calendarConnection.findFirst).toHaveBeenCalledWith({
      where: { id: 'conn-2', companyId: 'company-1' },
    });
  });

  it('disconnect clears ciphertext and marks the connection revoked', async () => {
    prisma.calendarConnection.findFirst.mockResolvedValue(row());
    prisma.calendarConnection.update.mockResolvedValue(
      row({
        status: CalendarConnectionStatus.REVOKED,
        accessTokenCipher: null,
        refreshTokenCipher: null,
      })
    );

    const disconnected = await service.disconnect('conn-1', hr);

    expect(prisma.calendarConnection.update).toHaveBeenCalledWith({
      where: { id: 'conn-1' },
      data: {
        status: CalendarConnectionStatus.REVOKED,
        accessTokenCipher: null,
        refreshTokenCipher: null,
      },
    });
    expect(disconnected.status).toBe(CalendarConnectionStatus.REVOKED);
    expect(viewContainsSecret(disconnected, ACCESS)).toBe(false);
  });

  it('refuses to use a revoked connection', async () => {
    prisma.calendarConnection.findFirst.mockResolvedValue(
      row({ status: CalendarConnectionStatus.REVOKED, refreshTokenCipher: null })
    );

    await expect(service.assertUsable('conn-1', hr)).rejects.toBeInstanceOf(ConflictException);
  });

  it('keeps an existing refresh token when Google does not return a new one', async () => {
    prisma.calendarConnection.findUnique.mockResolvedValue(row());
    prisma.calendarConnection.upsert.mockImplementation(async (args: { update: Record<string, string | null> }) =>
      row({
        accessTokenCipher: args.update.accessTokenCipher,
        refreshTokenCipher: args.update.refreshTokenCipher,
        status: args.update.refreshTokenCipher
          ? CalendarConnectionStatus.ACTIVE
          : CalendarConnectionStatus.PENDING,
      })
    );

    const saved = await service.saveGrantedTokens({
      companyId: 'company-1',
      provider: CalendarProvider.GOOGLE,
      accountEmail: 'recruiting@example.com',
      scopes: 'calendar.events',
      accessToken: 'new-access',
      refreshToken: '',
      tokenExpiresAt: new Date('2026-12-06T00:00:00.000Z'),
      connectedByUserId: 'user-1',
    });

    expect(prisma.calendarConnection.upsert.mock.calls[0][0].update.refreshTokenCipher).toBe(`enc:${REFRESH}`);
    expect(saved.status).toBe(CalendarConnectionStatus.ACTIVE);
    expect(viewContainsSecret(saved, 'new-access')).toBe(false);
  });

  it('does not mark a first connection active when Google omits the refresh token', async () => {
    prisma.calendarConnection.findUnique.mockResolvedValue(null);
    prisma.calendarConnection.upsert.mockImplementation(async (args: { create: Record<string, unknown> }) =>
      row({
        refreshTokenCipher: args.create.refreshTokenCipher,
        status: args.create.status,
      })
    );

    const saved = await service.saveGrantedTokens({
      companyId: 'company-1',
      provider: CalendarProvider.GOOGLE,
      accountEmail: 'recruiting@example.com',
      scopes: 'calendar.events',
      accessToken: 'new-access',
      refreshToken: '',
      tokenExpiresAt: new Date('2026-12-06T00:00:00.000Z'),
      connectedByUserId: 'user-1',
    });

    expect(saved.status).toBe(CalendarConnectionStatus.PENDING);
    expect(prisma.calendarConnection.findFirst).not.toHaveBeenCalled();
  });
});
