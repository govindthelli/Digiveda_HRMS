import { Injectable, Logger } from '@nestjs/common';

export type GoogleHttpRequest = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type GoogleHttpResponse = {
  status: number;
  body: unknown;
};

const SECRET_PATTERN =
  /(access_token|refresh_token|id_token|code_verifier|client_secret|code)(=|:)\s*[^&\s,"]+/gi;

export function redactGoogleLogText(value: string) {
  return value.replace(SECRET_PATTERN, '$1$2REDACTED');
}

export function googleErrorCode(body: unknown) {
  if (!body || typeof body !== 'object') {
    return '';
  }
  const record = body as { error?: unknown; error_description?: unknown };
  if (typeof record.error === 'string') {
    return record.error;
  }
  return '';
}

export function safeGoogleError(body: unknown) {
  const code = googleErrorCode(body);
  if (code === 'invalid_grant') {
    return 'Google refresh token is no longer valid.';
  }
  if (code) {
    return `Google request failed (${code}).`;
  }
  return 'Google request failed.';
}

@Injectable()
export class FetchGoogleCalendarHttp {
  private readonly logger = new Logger(FetchGoogleCalendarHttp.name);

  async request(input: GoogleHttpRequest): Promise<GoogleHttpResponse> {
    const url = new URL(input.url);
    const target = `${url.origin}${url.pathname}`;
    let response: Response;
    try {
      response = await fetch(input.url, {
        method: input.method,
        headers: input.headers,
        body: input.body,
      });
    } catch (error) {
      this.logger.warn(`${input.method} ${target} network failure`);
      throw error;
    }
    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = null;
      }
    }
    if (!response.ok) {
      this.logger.warn(`${input.method} ${target} status=${response.status} ${safeGoogleError(body)}`);
    }
    return { status: response.status, body };
  }
}
