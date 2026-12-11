import { Injectable } from '@nestjs/common';
import { CalendarProvider } from '@prisma/client';
import { readGoogleClientSecret } from '../calendar-oauth.config';
import { FetchGoogleCalendarHttp, googleErrorCode, safeGoogleError } from '../google-calendar.http';
import { googleWallTime } from '../google-calendar.time';
import { AuthorizationUrlInput, CalendarProviderAdapter } from './calendar-provider.adapter';

export type GoogleAuthorizationCode = {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
};

export type GoogleTokenSet = {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
};

export type GoogleEventAttendee = { email: string; displayName?: string };

export type GoogleEventDraft = {
  interviewId: string;
  calendarId: string;
  accessToken: string;
  summary: string;
  description: string;
  location?: string | null;
  start: Date;
  end: Date;
  timeZone: string;
  attendees: GoogleEventAttendee[];
  createConference: boolean;
  /** Set only when recovering a failed Meet conference. Omitted for a normal patch. */
  meetRequestId?: string;
};

export type GoogleEventRecord = {
  id: string;
  htmlLink: string | null;
  meetUrl: string | null;
  conferenceStatus: 'success' | 'pending' | 'failure';
  conferenceRequestId: string | null;
  etag: string | null;
};

export class GoogleCalendarRequestError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'GoogleCalendarRequestError';
  }
}

@Injectable()
export class GoogleCalendarAdapter implements CalendarProviderAdapter {
  readonly provider = CalendarProvider.GOOGLE;

  constructor(private readonly http: FetchGoogleCalendarHttp) {}

  buildAuthorizationUrl(input: AuthorizationUrlInput) {
    const url = new URL(input.config.authorizeUrl);
    url.searchParams.set('client_id', input.config.clientId);
    url.searchParams.set('redirect_uri', input.config.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', input.config.scopes);
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
    url.searchParams.set('state', input.state);
    url.searchParams.set('code_challenge', input.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  async exchangeAuthorizationCode(input?: GoogleAuthorizationCode): Promise<GoogleTokenSet> {
    if (!input?.code || !input.codeVerifier || !input.redirectUri || !input.clientId) {
      throw new GoogleCalendarRequestError('invalid_request', 400, 'Google authorization code is missing.');
    }
    const clientSecret = readGoogleClientSecret();
    if (!clientSecret) {
      throw new GoogleCalendarRequestError('not_configured', 400, 'Calendar provider is not configured.');
    }
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      client_id: input.clientId,
      client_secret: clientSecret,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    });
    return this.readTokenResponse(
      await this.http.request({
        method: 'POST',
        url: 'https://oauth2.googleapis.com/token',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      })
    );
  }

  async refreshAccessToken(refreshToken: string, clientId: string): Promise<GoogleTokenSet> {
    const clientSecret = readGoogleClientSecret();
    if (!clientSecret || !clientId || !refreshToken) {
      throw new GoogleCalendarRequestError('not_configured', 400, 'Calendar provider is not configured.');
    }
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    });
    return this.readTokenResponse(
      await this.http.request({
        method: 'POST',
        url: 'https://oauth2.googleapis.com/token',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      })
    );
  }

  async fetchAccountEmail(accessToken: string) {
    const response = await this.authorized('GET', 'https://www.googleapis.com/oauth2/v2/userinfo', accessToken);
    const email = readString(response, 'email').trim().toLowerCase();
    if (!email) {
      throw new GoogleCalendarRequestError('no_email', 502, 'Google did not return the mailbox address.');
    }
    return email;
  }

  async insertEvent(draft: GoogleEventDraft): Promise<GoogleEventRecord> {
    const response = await this.authorized(
      'POST',
      eventCollectionUrl(draft.calendarId, 'none'),
      draft.accessToken,
      JSON.stringify(eventBody(draft, draft.interviewId))
    );
    return readEvent(response);
  }

  async patchEvent(
    eventId: string,
    draft: GoogleEventDraft,
    sendUpdates: 'all' | 'none' = 'all'
  ): Promise<GoogleEventRecord> {
    const response = await this.authorized(
      'PATCH',
      `${eventResourceUrl(draft.calendarId, eventId)}?conferenceDataVersion=1&sendUpdates=${sendUpdates}`,
      draft.accessToken,
      JSON.stringify(eventBody(draft, draft.meetRequestId))
    );
    return readEvent(response);
  }

  async getEvent(calendarId: string, eventId: string, accessToken: string): Promise<GoogleEventRecord | null> {
    const response = await this.http.request({
      method: 'GET',
      url: eventResourceUrl(calendarId, eventId),
      headers: bearer(accessToken),
    });
    if (response.status === 404 || response.status === 410) {
      return null;
    }
    assertOk(response.status, response.body);
    return readEvent(response.body);
  }

  async findEventByInterview(calendarId: string, interviewId: string, accessToken: string) {
    const url = new URL(eventCollectionUrl(calendarId).split('?')[0]);
    url.searchParams.set('privateExtendedProperty', `hrmsInterviewId=${interviewId}`);
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('maxResults', '2');
    url.searchParams.set('showDeleted', 'false');
    const response = await this.authorized('GET', url.toString(), accessToken);
    const items = Array.isArray((response as { items?: unknown }).items)
      ? ((response as { items: unknown[] }).items)
      : [];
    const first = items.find(item => item && typeof item === 'object');
    return first ? readEvent(first) : null;
  }

  async deleteEvent(calendarId: string, eventId: string, accessToken: string) {
    const url = `${eventResourceUrl(calendarId, eventId)}?sendUpdates=all`;
    const response = await this.http.request({
      method: 'DELETE',
      url,
      headers: bearer(accessToken),
    });
    if (response.status === 204 || response.status === 200 || response.status === 404 || response.status === 410) {
      return;
    }
    assertOk(response.status, response.body);
  }

  private async authorized(method: GoogleEventMethod, url: string, accessToken: string, body?: string) {
    const response = await this.http.request({
      method,
      url,
      headers: { ...bearer(accessToken), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body,
    });
    assertOk(response.status, response.body);
    return response.body;
  }

  private readTokenResponse(response: { status: number; body: unknown }): GoogleTokenSet {
    assertOk(response.status, response.body);
    const accessToken = readString(response.body, 'access_token');
    const refreshToken = readString(response.body, 'refresh_token');
    const expiresIn = Number(readRaw(response.body, 'expires_in') || 3600);
    if (!accessToken) {
      throw new GoogleCalendarRequestError('no_access_token', response.status, 'Google did not return an access token.');
    }
    return {
      accessToken,
      refreshToken: refreshToken || undefined,
      expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
    };
  }
}

type GoogleEventMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

function bearer(accessToken: string) {
  return { Authorization: `Bearer ${accessToken}` };
}

function eventCollectionUrl(calendarId: string, sendUpdates?: 'all' | 'none') {
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId || 'primary')}/events`;
  if (!sendUpdates) {
    return url;
  }
  return `${url}?conferenceDataVersion=1&sendUpdates=${sendUpdates}`;
}

function eventResourceUrl(calendarId: string, eventId: string) {
  return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId || 'primary')}/events/${encodeURIComponent(eventId)}`;
}

function eventBody(draft: GoogleEventDraft, meetRequestId?: string) {
  return {
    summary: draft.summary,
    description: draft.description,
    location: draft.location || undefined,
    start: { dateTime: googleWallTime(draft.start, draft.timeZone), timeZone: draft.timeZone },
    end: { dateTime: googleWallTime(draft.end, draft.timeZone), timeZone: draft.timeZone },
    attendees: draft.attendees.map(attendee => ({
      email: attendee.email,
      displayName: attendee.displayName,
    })),
    extendedProperties: { private: { hrmsInterviewId: draft.interviewId } },
    ...(meetRequestId
      ? {
          conferenceData: {
            createRequest: {
              requestId: meetRequestId,
              conferenceSolutionKey: { type: 'hangoutsMeet' },
            },
          },
        }
      : {}),
  };
}

function readEvent(body: unknown): GoogleEventRecord {
  const id = readString(body, 'id');
  if (!id) {
    throw new GoogleCalendarRequestError('no_event', 502, 'Google did not return an event id.');
  }
  const hangoutLink = readString(body, 'hangoutLink');
  const entryPoints = readRaw(readRaw(body, 'conferenceData'), 'entryPoints');
  const video = Array.isArray(entryPoints)
    ? entryPoints.find(entry => readString(entry, 'entryPointType') === 'video' && readString(entry, 'uri'))
    : undefined;
  const meetUrl = readString(video, 'uri') || hangoutLink || null;
  const conferenceData = readRaw(body, 'conferenceData');
  const createRequest = readRaw(conferenceData, 'createRequest');
  const statusCode = readString(readRaw(createRequest, 'status'), 'statusCode');
  const conferenceStatus = conferenceState(statusCode, meetUrl);
  return {
    id,
    htmlLink: readString(body, 'htmlLink') || null,
    meetUrl: conferenceStatus === 'success' ? meetUrl : null,
    conferenceStatus,
    conferenceRequestId: readString(createRequest, 'requestId') || null,
    etag: readString(body, 'etag') || null,
  };
}

function conferenceState(statusCode: string, meetUrl: string | null): GoogleEventRecord['conferenceStatus'] {
  if (statusCode === 'pending') {
    return 'pending';
  }
  if (statusCode === 'failure') {
    return 'failure';
  }
  if (statusCode === 'success' && meetUrl) {
    return 'success';
  }
  if (!statusCode && meetUrl) {
    return 'success';
  }
  if (statusCode === 'success' && !meetUrl) {
    return 'pending';
  }
  return 'pending';
}

function assertOk(status: number, body: unknown) {
  if (status >= 200 && status < 300) {
    return;
  }
  throw new GoogleCalendarRequestError(googleErrorCode(body) || 'google_error', status, safeGoogleError(body));
}

function readRaw(body: unknown, key: string) {
  if (!body || typeof body !== 'object') {
    return undefined;
  }
  return (body as Record<string, unknown>)[key];
}

function readString(body: unknown, key: string) {
  const value = readRaw(body, key);
  return typeof value === 'string' ? value : '';
}
