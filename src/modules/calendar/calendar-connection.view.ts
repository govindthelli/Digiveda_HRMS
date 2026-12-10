import { CalendarConnection } from '@prisma/client';

const SECRET_KEYS = ['accessToken', 'refreshToken', 'accessTokenCipher', 'refreshTokenCipher', 'codeVerifier', 'codeVerifierCipher', 'clientSecret'];

export type CalendarConnectionView = {
  id: string;
  companyId: string;
  provider: CalendarConnection['provider'];
  ownerType: CalendarConnection['ownerType'];
  employeeId: string | null;
  accountEmail: string;
  externalAccountId: string | null;
  calendarId: string | null;
  scopes: string;
  status: CalendarConnection['status'];
  tokenExpiresAt: Date | null;
  connectedByUserId: string | null;
  lastError: string | null;
  lastRefreshedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export function toCalendarConnectionView(row: CalendarConnection): CalendarConnectionView {
  return {
    id: row.id,
    companyId: row.companyId,
    provider: row.provider,
    ownerType: row.ownerType,
    employeeId: row.employeeId,
    accountEmail: row.accountEmail,
    externalAccountId: row.externalAccountId,
    calendarId: row.calendarId,
    scopes: row.scopes,
    status: row.status,
    tokenExpiresAt: row.tokenExpiresAt,
    connectedByUserId: row.connectedByUserId,
    lastError: row.lastError,
    lastRefreshedAt: row.lastRefreshedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function viewContainsSecret(value: unknown, secret: string) {
  const serialized = JSON.stringify(value);
  if (secret && serialized.includes(secret)) {
    return true;
  }
  if (!value || typeof value !== 'object') {
    return false;
  }
  return SECRET_KEYS.some(key => Object.prototype.hasOwnProperty.call(value, key));
}
