import { BadRequestException } from '@nestjs/common';
import { CalendarProvider } from '@prisma/client';
import { assertAllowedRedirectUri } from './calendar-oauth.util';

export const GOOGLE_CALENDAR_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
].join(' ');

export const MICROSOFT_CALENDAR_SCOPES = [
  'offline_access',
  'https://graph.microsoft.com/Calendars.ReadWrite',
].join(' ');

export type CalendarOauthConfig = {
  provider: CalendarProvider;
  clientId: string;
  redirectUri: string;
  authorizeUrl: string;
  scopes: string;
};

function readEnv(name: string) {
  return String(process.env[name] || '').trim();
}

export function readCalendarOauthConfig(provider: CalendarProvider): CalendarOauthConfig | null {
  if (provider === CalendarProvider.GOOGLE) {
    const clientId = readEnv('GOOGLE_CALENDAR_CLIENT_ID');
    const redirectUri = readEnv('GOOGLE_CALENDAR_REDIRECT_URI');
    if (!clientId || !redirectUri) {
      return null;
    }
    return {
      provider,
      clientId,
      redirectUri: assertAllowedRedirectUri(redirectUri),
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      scopes: GOOGLE_CALENDAR_SCOPES,
    };
  }

  const clientId = readEnv('MICROSOFT_CALENDAR_CLIENT_ID');
  const redirectUri = readEnv('MICROSOFT_CALENDAR_REDIRECT_URI');
  if (!clientId || !redirectUri) {
    return null;
  }
  const tenant = readEnv('MICROSOFT_CALENDAR_TENANT') || 'organizations';
  if (!/^[A-Za-z0-9.-]+$/.test(tenant)) {
    throw new BadRequestException('Calendar provider is not configured.');
  }
  return {
    provider,
    clientId,
    redirectUri: assertAllowedRedirectUri(redirectUri),
    authorizeUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`,
    scopes: MICROSOFT_CALENDAR_SCOPES,
  };
}

export function readGoogleClientSecret() {
  return String(process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim();
}

export function isCalendarOauthConfigured(provider: CalendarProvider) {
  return readCalendarOauthConfig(provider) !== null;
}
