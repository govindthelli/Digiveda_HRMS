import { Injectable } from '@nestjs/common';
import { CalendarProvider } from '@prisma/client';
import { CalendarTokenExchangeNotEnabledError } from '../calendar.errors';
import { AuthorizationUrlInput, CalendarProviderAdapter } from './calendar-provider.adapter';

@Injectable()
export class MicrosoftCalendarAdapter implements CalendarProviderAdapter {
  readonly provider = CalendarProvider.MICROSOFT;

  buildAuthorizationUrl(input: AuthorizationUrlInput) {
    const url = new URL(input.config.authorizeUrl);
    url.searchParams.set('client_id', input.config.clientId);
    url.searchParams.set('redirect_uri', input.config.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('response_mode', 'query');
    url.searchParams.set('scope', input.config.scopes);
    url.searchParams.set('state', input.state);
    url.searchParams.set('code_challenge', input.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  exchangeAuthorizationCode(): Promise<never> {
    return Promise.reject(new CalendarTokenExchangeNotEnabledError());
  }
}
