import { redactFeedToken } from './redact-feed-token';

describe('redactFeedToken', () => {
  it('redacts an OAuth authorization code', () => {
    const redacted = redactFeedToken('/api/v1/calendar/connections/google/callback?code=abc123');
    expect(redacted).toBe('/api/v1/calendar/connections/google/callback?code=[REDACTED]');
    expect(redacted).not.toContain('abc123');
  });

  it('redacts OAuth state', () => {
    const redacted = redactFeedToken('/callback?state=secret456');
    expect(redacted).toBe('/callback?state=[REDACTED]');
    expect(redacted).not.toContain('secret456');
  });

  it('redacts code and state together and keeps other parameters', () => {
    const redacted = redactFeedToken(
      '/api/recruitment/calendar/google/callback?code=abc123&state=secret456&status=success'
    );
    expect(redacted).toBe(
      '/api/recruitment/calendar/google/callback?code=[REDACTED]&state=[REDACTED]&status=success'
    );
  });

  it('still redacts a LinkedIn feed token', () => {
    expect(redactFeedToken('/job-portals/linkedin/feed/super-secret-token?page=1')).toBe(
      '/job-portals/linkedin/feed/[redacted]?page=1'
    );
  });

  it('redacts encoded and mixed-case sensitive parameters', () => {
    const redacted = redactFeedToken(
      '/callback?CoDe=abc123&access%5Ftoken=token-1&Refresh_Token=token-2&id_token=token-3&client_secret=secret&code_verifier=verifier&scope=calendar'
    );
    expect(redacted).not.toContain('abc123');
    expect(redacted).not.toContain('token-1');
    expect(redacted).not.toContain('token-2');
    expect(redacted).not.toContain('token-3');
    expect(redacted).not.toContain('=secret');
    expect(redacted).not.toContain('=verifier');
    expect(redacted).toContain('code_verifier=[REDACTED]');
    expect(redacted).toContain('client_secret=[REDACTED]');
    expect(redacted).toContain('scope=calendar');
    expect(redacted).toContain('CoDe=[REDACTED]');
    expect(redacted).toContain('access%5Ftoken=[REDACTED]');
  });
});
