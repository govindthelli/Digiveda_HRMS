import { BadRequestException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type OutboundUrlValidationOptions = {
  allowHttp?: boolean;
  allowPrivateHosts?: boolean;
  allowedHosts?: string[];
};

const LOCAL_HOSTS = new Set(['localhost', 'localhost.localdomain', '127.0.0.1', '::1']);

export async function assertSafeOutboundUrl(
  rawUrl: string,
  options: OutboundUrlValidationOptions = {}
): Promise<string> {
  const value = String(rawUrl || '').trim();
  if (!value) {
    throw new BadRequestException('URL is required');
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BadRequestException('Invalid URL');
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!['http:', 'https:'].includes(protocol)) {
    throw new BadRequestException('Only HTTP(S) URLs are allowed');
  }

  if (protocol === 'http:' && !options.allowHttp) {
    throw new BadRequestException('Plain HTTP URLs are not allowed');
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException('Credentialed URLs are not allowed');
  }

  const hostname = parsed.hostname.toLowerCase();

  // Even an allow-listed host is NOT granted an unconditional bypass: it must still not be a
  // literal localhost/loopback/link-local/metadata address, and must not resolve into private
  // space unless `allowPrivateHosts` is explicitly set. This prevents a misconfigured or typo'd
  // allowlist entry (e.g. `localhost`, `127.0.0.1`, `169.254.169.254`) from yielding full SSRF.
  // The allowlist (FILE_UPLOAD_ALLOWED_REMOTE_HOSTS) must contain only public FQDNs.
  await assertPublicHost(hostname, Boolean(options.allowPrivateHosts));

  return parsed.toString();
}

/**
 * Re-validate that a hostname currently resolves only to public addresses.
 *
 * `assertSafeOutboundUrl` validates the hostname's DNS at validation time, but the subsequent
 * `fetch()` performs its own independent DNS lookup, leaving a TOCTOU window for DNS-rebinding
 * (a public name re-pointed to a private/loopback IP between validation and connect). Node's
 * global `fetch` does not expose a custom DNS `lookup`/connect hook without an undici Agent
 * (an extra dependency), so a full connect-time IP pin is out of scope here. Calling this helper
 * immediately before the actual `fetch` narrows the rebinding window to microseconds and is a
 * defence-in-depth complement to `assertSafeOutboundUrl`.
 *
 * Allow-listed hosts are validated identically (no localhost/private bypass); only an explicit
 * `allowPrivateHosts` relaxes the private-space resolution check.
 */
export async function assertHostnameResolvesSafely(
  rawUrl: string,
  options: OutboundUrlValidationOptions = {}
): Promise<void> {
  let hostname: string;
  try {
    hostname = new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
  } catch {
    throw new BadRequestException('Invalid URL');
  }

  // Allow-listed hosts are re-validated identically: the allowlist confers admin trust but never
  // an unconditional bypass of the localhost/loopback/link-local/metadata checks (only an explicit
  // `allowPrivateHosts` relaxes private-space resolution). This closes the SSRF sharp edge where a
  // typo'd/compromised allowlist entry resolving to private/metadata space would be trusted.
  await assertPublicHost(hostname, Boolean(options.allowPrivateHosts));
}

async function assertPublicHost(hostname: string, allowPrivateHosts: boolean): Promise<void> {
  if (LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost')) {
    throw new BadRequestException('Localhost destinations are not allowed');
  }

  if (isIpAddressUnsafe(hostname, allowPrivateHosts)) {
    throw new BadRequestException('Private or loopback destinations are not allowed');
  }

  try {
    const results = await lookup(hostname, { all: true, verbatim: true });
    for (const result of results) {
      if (isIpAddressUnsafe(result.address, allowPrivateHosts)) {
        throw new BadRequestException('Private or loopback destinations are not allowed');
      }
    }
  } catch (error) {
    if (error instanceof BadRequestException) {
      throw error;
    }
    throw new BadRequestException('Unable to resolve outbound destination');
  }
}

function isIpAddressUnsafe(address: string, allowPrivateHosts: boolean): boolean {
  // A URL's `hostname` keeps the surrounding brackets for IPv6 literals (e.g. `[::ffff:127.0.0.1]`),
  // for which `isIP` returns 0. Strip them so bracketed IPv6 literals are classified, not treated
  // as opaque hostnames that slip past the IP checks. DNS-resolved addresses never have brackets,
  // so this is a no-op for them.
  const candidate =
    address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  const family = isIP(candidate);
  if (!family) {
    return false;
  }

  if (family === 4) {
    return isUnsafeIpv4(candidate, allowPrivateHosts);
  }

  return isUnsafeIpv6(candidate, allowPrivateHosts);
}

function isUnsafeIpv4(address: string, allowPrivateHosts: boolean): boolean {
  const parts = address.split('.').map(part => Number(part));
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }

  const [a, b] = parts;
  const isPrivate =
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 0;

  return isPrivate && !allowPrivateHosts;
}

function isUnsafeIpv6(address: string, allowPrivateHosts: boolean): boolean {
  const normalized = address.toLowerCase();

  // Decode any embedded IPv4 (IPv4-mapped `::ffff:a.b.c.d`, the hex form `::ffff:HHHH:HHHH`,
  // and the deprecated IPv4-compatible `::a.b.c.d`) and delegate to the IPv4 classifier so a
  // mapped loopback/metadata/RFC1918 address (e.g. `::ffff:169.254.169.254`, `::ffff:127.0.0.1`)
  // cannot bypass the allow-list by hiding inside an IPv6 literal.
  const embeddedIpv4 = extractEmbeddedIpv4(normalized);
  if (embeddedIpv4) {
    return isUnsafeIpv4(embeddedIpv4, allowPrivateHosts);
  }

  // NAT64 well-known prefix `64:ff9b::/96` (RFC 6052) translates to an arbitrary IPv4 and is a
  // recognised SSRF vector toward internal/metadata IPv4 ranges — always treat as unsafe.
  const isNat64 = normalized.startsWith('64:ff9b:') || normalized === '64:ff9b::';

  const isPrivate =
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb');

  if (isNat64) {
    return true;
  }

  return isPrivate && !allowPrivateHosts;
}

/**
 * Decode the IPv4 address embedded in an IPv4-mapped/compatible IPv6 literal, if present.
 * Handles the dotted-quad form (`::ffff:a.b.c.d`, `::a.b.c.d`) and the hex form
 * (`::ffff:HHHH:HHHH`). Returns the dotted-quad IPv4 string, or `null` when none is embedded.
 */
function extractEmbeddedIpv4(normalized: string): string | null {
  // Dotted-quad form: the final segment is a literal IPv4 (e.g. `::ffff:127.0.0.1`).
  const dottedMatch = normalized.match(/(?:^|:)((?:\d{1,3}\.){3}\d{1,3})$/);
  if (dottedMatch) {
    const candidate = dottedMatch[1];
    if (isIP(candidate) === 4) {
      return candidate;
    }
  }

  // Hex form: `::ffff:HHHH:HHHH` (the trailing 32 bits encode the IPv4 octets).
  const hexMatch = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMatch) {
    const high = parseInt(hexMatch[1], 16);
    const low = parseInt(hexMatch[2], 16);
    if (Number.isInteger(high) && Number.isInteger(low)) {
      const a = (high >> 8) & 0xff;
      const b = high & 0xff;
      const c = (low >> 8) & 0xff;
      const d = low & 0xff;
      return `${a}.${b}.${c}.${d}`;
    }
  }

  return null;
}
