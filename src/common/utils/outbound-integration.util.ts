import { BadRequestException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { assertHostnameResolvesSafely, assertSafeOutboundUrl } from './network-security.util';

/**
 * Constant-time string equality. Hashes both sides to fixed-length digests first so the
 * comparison length never leaks the expected secret length, mirroring the timing-safe pattern
 * used for signed download tokens (local-storage.provider) and CSRF tokens.
 */
function constantTimeEquals(a: string, b: string): boolean {
  const aDigest = createHash('sha256').update(a, 'utf8').digest();
  const bDigest = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(aDigest, bDigest);
}

export type JsonIntegrationResponse = {
  endpoint: string;
  status: number;
  response: unknown;
  rawBody: string;
};

export function asIntegrationConfig(config: unknown): Record<string, unknown> {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return {};
  }

  return config as Record<string, unknown>;
}

export function readIntegrationString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

export function readIntegrationNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : undefined;
  }
  return undefined;
}

export function resolveIntegrationEndpoint(
  config: unknown,
  keys: string[],
  explicitEndpoint?: string
): string | undefined {
  const explicit = readIntegrationString(explicitEndpoint);
  if (explicit) {
    return explicit;
  }

  const cfg = asIntegrationConfig(config);
  const endpoints = asIntegrationConfig(cfg.endpoints);

  for (const key of keys) {
    const direct = readIntegrationString(cfg[key]);
    if (direct) {
      return direct;
    }

    const nested = readIntegrationString(endpoints[key]);
    if (nested) {
      return nested;
    }
  }

  return undefined;
}

export function resolveIntegrationHeaders(config: unknown): Record<string, string> {
  const cfg = asIntegrationConfig(config);
  const configuredHeaders = asIntegrationConfig(cfg.headers);
  const headers: Record<string, string> = {};

  for (const [key, value] of Object.entries(configuredHeaders)) {
    const headerValue = readIntegrationString(value);
    if (headerValue) {
      headers[key] = headerValue;
    }
  }

  const accessToken = readIntegrationString(
    cfg.accessToken || cfg.oauthAccessToken || cfg.bearerToken || cfg.token
  );
  if (accessToken && !headers.Authorization && !headers.authorization) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const apiKey = readIntegrationString(cfg.apiKey);
  if (apiKey) {
    const apiKeyHeader =
      readIntegrationString(cfg.apiKeyHeaderName || cfg.apiKeyHeader) || 'x-api-key';
    if (!headers[apiKeyHeader]) {
      headers[apiKeyHeader] = apiKey;
    }
  }

  const authHeaderName = readIntegrationString(cfg.authHeaderName);
  const authHeaderValue = readIntegrationString(cfg.authHeaderValue);
  if (authHeaderName && authHeaderValue) {
    headers[authHeaderName] = authHeaderValue;
  }

  const clientId = readIntegrationString(cfg.clientId);
  const clientSecret = readIntegrationString(cfg.clientSecret);
  const authType = readIntegrationString(cfg.authType)?.toLowerCase();
  if (authType === 'basic' && clientId && clientSecret && !headers.Authorization) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  } else {
    if (clientId && !headers['x-client-id']) {
      headers['x-client-id'] = clientId;
    }
    if (clientSecret && !headers['x-client-secret']) {
      headers['x-client-secret'] = clientSecret;
    }
  }

  return headers;
}

export async function sendIntegrationJsonRequest(options: {
  endpoint: string;
  config?: unknown;
  payload?: unknown;
  method?: string;
  label: string;
}): Promise<JsonIntegrationResponse> {
  const method = (options.method || 'POST').trim().toUpperCase();
  const safeEndpoint = await assertSafeOutboundUrl(options.endpoint);
  const headers = {
    'Content-Type': 'application/json',
    ...resolveIntegrationHeaders(options.config),
  };

  const body =
    method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(options.payload || {});

  const { response, finalEndpoint } = await fetchWithValidatedRedirects(safeEndpoint, {
    method,
    headers,
    body,
  });

  const rawBody = await response.text();
  const parsedBody = parseIntegrationResponseBody(rawBody);

  if (!response.ok) {
    throw new BadRequestException(`${options.label} failed (${response.status}): ${rawBody}`);
  }

  return {
    endpoint: finalEndpoint,
    status: response.status,
    response: parsedBody,
    rawBody,
  };
}

const MAX_REDIRECT_HOPS = 5;

/**
 * Perform an outbound fetch with `redirect: 'manual'` so the runtime never silently follows a
 * 3xx to an unvalidated (and potentially private/loopback/metadata) target — closing the SSRF
 * bypass where a public endpoint redirects inward. Each hop's `Location` is re-resolved against
 * the previous URL and re-run through `assertSafeOutboundUrl` + `assertHostnameResolvesSafely`
 * before we follow it. The request body is only re-sent for 307/308 (which preserve the method);
 * 301/302/303 are downgraded to a bodyless GET per fetch/HTTP semantics.
 */
async function fetchWithValidatedRedirects(
  initialEndpoint: string,
  init: { method: string; headers: Record<string, string>; body: string | undefined }
): Promise<{ response: Response; finalEndpoint: string }> {
  let currentEndpoint = initialEndpoint;
  let method = init.method;
  let body = init.body;
  let headers = init.headers;

  // Re-validate the destination's current DNS resolution immediately before connecting to
  // narrow the DNS-rebinding (TOCTOU) window between validation and fetch's own resolution.
  await assertHostnameResolvesSafely(currentEndpoint);

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const response = await fetch(currentEndpoint, {
      method,
      headers,
      body,
      redirect: 'manual',
    });

    if (!isRedirectStatus(response.status)) {
      return { response, finalEndpoint: currentEndpoint };
    }

    const location = response.headers.get('location');
    if (!location) {
      // A 3xx without a Location is not actionable; surface it to the caller as-is.
      return { response, finalEndpoint: currentEndpoint };
    }

    let nextEndpoint: string;
    try {
      nextEndpoint = new URL(location, currentEndpoint).toString();
    } catch {
      throw new BadRequestException('Outbound request redirected to an invalid URL');
    }

    // Re-validate the redirect target exactly like the original destination: reject private/
    // loopback/metadata hosts and re-check current DNS resolution before connecting.
    const safeNext = await assertSafeOutboundUrl(nextEndpoint);
    await assertHostnameResolvesSafely(safeNext);

    // 303 (and, conventionally, 301/302) downgrade to GET and drop the body; 307/308 preserve
    // the original method and body. Strip Content-Type when there is no longer a body.
    if (response.status === 303 || response.status === 301 || response.status === 302) {
      if (method !== 'GET' && method !== 'HEAD') {
        method = 'GET';
        body = undefined;
        headers = stripContentTypeHeader(headers);
      }
    }

    currentEndpoint = safeNext;
  }

  throw new BadRequestException('Outbound request exceeded the maximum number of redirects');
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function stripContentTypeHeader(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => key.toLowerCase() !== 'content-type')
  );
}

export function parseIntegrationResponseBody(rawBody: string): unknown {
  if (!rawBody) {
    return null;
  }

  try {
    return JSON.parse(rawBody);
  } catch {
    return rawBody;
  }
}

export function readPayloadPath(payload: unknown, path?: string): unknown {
  const normalizedPath = readIntegrationString(path);
  if (!normalizedPath) {
    return undefined;
  }

  return normalizedPath.split('.').reduce<unknown>((current, segment) => {
    if (current === undefined || current === null) {
      return undefined;
    }

    if (Array.isArray(current)) {
      const index = Number(segment);
      return Number.isInteger(index) ? current[index] : undefined;
    }

    if (typeof current !== 'object') {
      return undefined;
    }

    return (current as Record<string, unknown>)[segment];
  }, payload);
}

export function readHeaderValue(
  headers: Record<string, unknown> | undefined,
  names: string[]
): string | undefined {
  if (!headers) {
    return undefined;
  }

  const normalizedEntries = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
  );

  for (const name of names) {
    const value = normalizedEntries.get(name.toLowerCase());
    if (Array.isArray(value)) {
      const match = value.map(readIntegrationString).find(Boolean);
      if (match) {
        return match;
      }
    }

    const direct = readIntegrationString(value);
    if (direct) {
      return direct;
    }
  }

  return undefined;
}

/**
 * Optional inbound-webhook verification context. When `rawBody` is supplied AND the request
 * carries a signature header (`x-signature`/`x-hub-signature-256`/etc.), the secret is verified
 * as an **HMAC over the raw body** (with an optional timestamp/nonce replay window) rather than a
 * static shared-secret comparison.
 *
 * Backward compatibility: callers that pass only `(config, headers)` keep the existing static
 * shared-secret behaviour unchanged. Providers that send a static secret header (and no signature
 * header) also keep working. To enable the stronger HMAC mode, callers should forward the raw
 * (unparsed) request body and, ideally, a replay-tracking callback.
 */
export type WebhookVerificationContext = {
  /** Raw, unparsed request body. Required for HMAC-over-body verification. */
  rawBody?: string;
  /**
   * Replay guard. Return `true` if the (timestamp, nonce/signature) tuple has been seen before.
   * Implementations should persist the tuple with a TTL >= the allowed timestamp skew so that a
   * captured request cannot be replayed. When omitted, only the timestamp-skew window is enforced.
   *
   * This callback is invoked synchronously so that `assertWebhookSecret` remains a synchronous,
   * throw-on-failure guard for existing (un-awaited) callers; back it with an in-memory/LRU or a
   * synchronously-readable cache.
   */
  isReplay?: (key: string) => boolean;
  /** Maximum allowed clock skew for the signed timestamp, in seconds. Defaults to 300 (5 min). */
  maxTimestampSkewSeconds?: number;
};

/**
 * Verify an inbound provider webhook.
 *
 * Modes (selected automatically, in order):
 *  1. **HMAC-over-body** — when a signature header is present and `context.rawBody` is supplied.
 *     The signature is `HMAC-SHA256` of either `"{timestamp}.{rawBody}"` (when a timestamp header
 *     is present, Stripe-style) or `rawBody` alone. A timestamp, when present, must be within the
 *     allowed skew, and (if `isReplay` is provided) the signature must not have been seen before.
 *  2. **Static shared-secret** — the original behaviour: a constant-time comparison of a secret
 *     carried in a header. Kept for backward compatibility with providers that only support it.
 *
 * NOTE: A static shared secret offers no body-binding or replay protection. Prefer configuring an
 * HMAC signing secret and forwarding the raw body + a replay-tracking callback where the provider
 * supports signed webhooks.
 */
export function assertWebhookSecret(
  config: unknown,
  headers: Record<string, unknown> | undefined,
  context?: WebhookVerificationContext
): void {
  const cfg = asIntegrationConfig(config);
  const expectedSecret = readIntegrationString(cfg.webhookSecret || cfg.signingSecret);
  if (!expectedSecret) {
    return;
  }

  const signatureHeader = readHeaderValue(headers, [
    'x-signature',
    'x-hub-signature-256',
    'x-hub-signature',
    'x-webhook-signature',
    'x-hmac-signature',
  ]);

  // Prefer HMAC-over-body verification when a signature header is present and a raw body is
  // available to bind it to. This gives integrity + (with a timestamp/nonce) replay protection.
  if (signatureHeader && typeof context?.rawBody === 'string') {
    verifyHmacWebhook(expectedSecret, signatureHeader, headers, context);
    return;
  }

  // Backward-compatible static shared-secret path (no body binding / replay protection).
  const providedSecret = readHeaderValue(headers, [
    'x-hrms-webhook-secret',
    'x-webhook-secret',
    'x-signature',
    'authorization',
  ]);

  const normalizedProvidedSecret = providedSecret?.replace(/^Bearer\s+/i, '').trim();
  if (!normalizedProvidedSecret || !constantTimeEquals(normalizedProvidedSecret, expectedSecret)) {
    throw new BadRequestException('Invalid provider webhook secret');
  }
}

function verifyHmacWebhook(
  secret: string,
  signatureHeader: string,
  headers: Record<string, unknown> | undefined,
  context: WebhookVerificationContext
): void {
  const rawBody = context.rawBody ?? '';
  const timestamp = readHeaderValue(headers, [
    'x-timestamp',
    'x-webhook-timestamp',
    'x-request-timestamp',
    'x-signature-timestamp',
  ]);

  // Enforce the timestamp-skew window when the provider signs a timestamp (replay-narrowing).
  if (timestamp) {
    const skewLimit = context.maxTimestampSkewSeconds ?? 300;
    const tsSeconds = normalizeEpochSeconds(timestamp);
    if (tsSeconds === null) {
      throw new BadRequestException('Invalid provider webhook timestamp');
    }
    const skew = Math.abs(Math.floor(Date.now() / 1000) - tsSeconds);
    if (skew > skewLimit) {
      throw new BadRequestException('Provider webhook timestamp outside allowed window');
    }
  }

  // The signed payload is "{timestamp}.{body}" when a timestamp is present, else the body alone.
  const signedPayload = timestamp ? `${timestamp}.${rawBody}` : rawBody;
  const expectedHex = createHmac('sha256', secret).update(signedPayload, 'utf8').digest('hex');

  const provided = normalizeSignatureValue(signatureHeader);
  if (!provided || !constantTimeEquals(provided, expectedHex)) {
    throw new BadRequestException('Invalid provider webhook signature');
  }

  // Nonce/replay guard: reject a signature (optionally scoped by timestamp) that we've seen before.
  if (context.isReplay) {
    const replayKey = timestamp ? `${timestamp}.${expectedHex}` : expectedHex;
    if (context.isReplay(replayKey)) {
      throw new BadRequestException('Provider webhook replay detected');
    }
  }
}

/**
 * Normalize a signature header value to a bare lowercase hex digest. Handles common provider
 * prefixes such as GitHub's `sha256=...` and Stripe-style `t=...,v1=...` comma lists.
 */
function normalizeSignatureValue(value: string): string | undefined {
  let candidate = value.trim();

  // Stripe-style "t=...,v1=<hex>" — pick the v1 segment.
  if (candidate.includes(',') && candidate.includes('=')) {
    const v1 = candidate
      .split(',')
      .map(part => part.trim())
      .find(part => part.toLowerCase().startsWith('v1='));
    if (v1) {
      candidate = v1.slice(v1.indexOf('=') + 1);
    }
  }

  // GitHub-style "sha256=<hex>".
  const eqIndex = candidate.indexOf('=');
  if (eqIndex >= 0 && /^sha\d+$/i.test(candidate.slice(0, eqIndex))) {
    candidate = candidate.slice(eqIndex + 1);
  }

  candidate = candidate.trim().toLowerCase();
  return /^[0-9a-f]+$/.test(candidate) ? candidate : undefined;
}

/** Parse an epoch timestamp expressed in seconds or milliseconds; return whole seconds or null. */
function normalizeEpochSeconds(value: string): number | null {
  const numeric = Number(value.trim());
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  // Treat 13+ digit values as milliseconds.
  return numeric > 1e12 ? Math.floor(numeric / 1000) : Math.floor(numeric);
}
