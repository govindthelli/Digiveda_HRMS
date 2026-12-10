import { CalendarProvider } from '@prisma/client';
import { GoogleCalendarAdapter } from './adapters/google-calendar.adapter';
import { MicrosoftCalendarAdapter } from './adapters/microsoft-calendar.adapter';
import { CalendarTokenExchangeNotEnabledError } from './calendar.errors';
import { GOOGLE_CALENDAR_SCOPES, MICROSOFT_CALENDAR_SCOPES } from './calendar-oauth.config';

describe('calendar provider adapters', () => {
  const google = new GoogleCalendarAdapter({ request: jest.fn() } as any);
  const microsoft = new MicrosoftCalendarAdapter();

  it('builds a Google PKCE authorize URL with offline access and does not include the client secret', async () => {
    const url = new URL(
      google.buildAuthorizationUrl({
        state: 'state-1',
        codeChallenge: 'challenge-1',
        config: {
          provider: CalendarProvider.GOOGLE,
          clientId: 'google-client',
          redirectUri: 'https://hr.example.com/callback',
          authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
          scopes: GOOGLE_CALENDAR_SCOPES,
        },
      })
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('scope')).toContain('calendar.events');
    expect(url.searchParams.get('scope')).toContain('email');
    expect(url.searchParams.get('client_secret')).toBeNull();
    await expect(google.exchangeAuthorizationCode()).rejects.toThrow('Google authorization code is missing.');
  });

  it('builds a Microsoft authorize URL and does not call Graph', async () => {
    const url = new URL(
      microsoft.buildAuthorizationUrl({
        state: 'state-2',
        codeChallenge: 'challenge-2',
        config: {
          provider: CalendarProvider.MICROSOFT,
          clientId: 'ms-client',
          redirectUri: 'https://hr.example.com/callback',
          authorizeUrl: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',
          scopes: MICROSOFT_CALENDAR_SCOPES,
        },
      })
    );
    expect(url.hostname).toBe('login.microsoftonline.com');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('Calendars.ReadWrite');
    expect(url.toString()).not.toContain('/v1.0/me/events');
    await expect(microsoft.exchangeAuthorizationCode()).rejects.toBeInstanceOf(
      CalendarTokenExchangeNotEnabledError
    );
  });
});
