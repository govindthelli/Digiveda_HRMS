import { BadRequestException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { assertWebhookSecret } from './outbound-integration.util';

describe('assertWebhookSecret (constant-time)', () => {
  const config = { webhookSecret: 'super-secret-value' };

  it('passes when the provided secret matches exactly', () => {
    expect(() =>
      assertWebhookSecret(config, { 'x-hrms-webhook-secret': 'super-secret-value' })
    ).not.toThrow();
  });

  it('accepts a Bearer-prefixed authorization header carrying the secret', () => {
    expect(() =>
      assertWebhookSecret(config, { authorization: 'Bearer super-secret-value' })
    ).not.toThrow();
  });

  it('rejects an incorrect secret', () => {
    expect(() => assertWebhookSecret(config, { 'x-webhook-secret': 'wrong' })).toThrow(
      BadRequestException
    );
  });

  it('rejects when no secret header is supplied', () => {
    expect(() => assertWebhookSecret(config, {})).toThrow(BadRequestException);
  });

  it('rejects a secret that is a prefix of the expected value (no early-exit leak)', () => {
    expect(() => assertWebhookSecret(config, { 'x-signature': 'super-secret-valu' })).toThrow(
      BadRequestException
    );
  });

  it('is a no-op when no webhook secret is configured', () => {
    expect(() => assertWebhookSecret({}, { 'x-webhook-secret': 'anything' })).not.toThrow();
  });
});

describe('assertWebhookSecret (HMAC-over-body + replay)', () => {
  const secret = 'super-secret-value';
  const config = { signingSecret: secret };
  const rawBody = JSON.stringify({ event: 'verification.completed', id: 'abc123' });

  const hmac = (payload: string) =>
    createHmac('sha256', secret).update(payload, 'utf8').digest('hex');

  it('accepts a valid bare-hex HMAC over the raw body when a signature header is present', () => {
    expect(() =>
      assertWebhookSecret(config, { 'x-signature': hmac(rawBody) }, { rawBody })
    ).not.toThrow();
  });

  it('accepts a GitHub-style sha256=<hex> signature header', () => {
    expect(() =>
      assertWebhookSecret(config, { 'x-hub-signature-256': `sha256=${hmac(rawBody)}` }, { rawBody })
    ).not.toThrow();
  });

  it('rejects an HMAC computed over a tampered body (body-binding)', () => {
    const signature = hmac(rawBody);
    const tamperedBody = JSON.stringify({ event: 'verification.completed', id: 'evil' });
    expect(() =>
      assertWebhookSecret(config, { 'x-signature': signature }, { rawBody: tamperedBody })
    ).toThrow(BadRequestException);
  });

  it('binds the timestamp into the signed payload and enforces the skew window', () => {
    const ts = Math.floor(Date.now() / 1000).toString();
    const signature = hmac(`${ts}.${rawBody}`);
    expect(() =>
      assertWebhookSecret(config, { 'x-signature': signature, 'x-timestamp': ts }, { rawBody })
    ).not.toThrow();
  });

  it('rejects a stale timestamp outside the allowed skew', () => {
    const staleTs = (Math.floor(Date.now() / 1000) - 3600).toString();
    const signature = hmac(`${staleTs}.${rawBody}`);
    expect(() =>
      assertWebhookSecret(
        config,
        { 'x-signature': signature, 'x-timestamp': staleTs },
        { rawBody, maxTimestampSkewSeconds: 300 }
      )
    ).toThrow(BadRequestException);
  });

  it('rejects a replayed signature when an isReplay guard reports it as seen', () => {
    const signature = hmac(rawBody);
    const seen = new Set<string>();
    const isReplay = (key: string) => {
      if (seen.has(key)) {
        return true;
      }
      seen.add(key);
      return false;
    };

    expect(() =>
      assertWebhookSecret(config, { 'x-signature': signature }, { rawBody, isReplay })
    ).not.toThrow();
    expect(() =>
      assertWebhookSecret(config, { 'x-signature': signature }, { rawBody, isReplay })
    ).toThrow(BadRequestException);
  });

  it('falls back to the static-secret check when no raw body is supplied (backward compat)', () => {
    expect(() =>
      assertWebhookSecret({ webhookSecret: secret }, { 'x-hrms-webhook-secret': secret })
    ).not.toThrow();
  });
});
