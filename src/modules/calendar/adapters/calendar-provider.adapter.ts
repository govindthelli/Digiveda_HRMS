import { CalendarProvider } from '@prisma/client';
import { CalendarOauthConfig } from '../calendar-oauth.config';

export type AuthorizationUrlInput = {
  config: CalendarOauthConfig;
  state: string;
  codeChallenge: string;
};

export type ProviderTokenRequest = {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
};

export type ProviderTokenSet = {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
};

export interface CalendarProviderAdapter {
  readonly provider: CalendarProvider;
  buildAuthorizationUrl(input: AuthorizationUrlInput): string;
  exchangeAuthorizationCode(input?: ProviderTokenRequest): Promise<ProviderTokenSet>;
}
