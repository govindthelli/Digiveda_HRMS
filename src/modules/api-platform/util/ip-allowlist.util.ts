import { isIP } from 'net';

/**
 * IP allowlist matching utilities for API-key access control.
 *
 * Supports exact IPv4/IPv6 addresses as well as CIDR ranges (e.g. 10.0.0.0/24,
 * 2001:db8::/32). IPv4-mapped IPv6 addresses (::ffff:a.b.c.d) are normalized to
 * their IPv4 form so they compare correctly against IPv4 allowlist entries.
 */

const IPV4_BITS = 32;
const IPV6_BITS = 128;

/** Strip an IPv4-mapped IPv6 prefix so the value compares as plain IPv4. */
function normalizeIp(value: string): string {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const candidate = trimmed.slice('::ffff:'.length);
    if (isIP(candidate) === 4) {
      return candidate;
    }
  }
  return trimmed;
}

/** Convert an IPv4 string into a 32-bit BigInt. */
function ipv4ToBigInt(ip: string): bigint | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let result = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    result = (result << 8n) | BigInt(octet);
  }
  return result;
}

/** Convert an IPv6 string into a 128-bit BigInt. */
function ipv6ToBigInt(ip: string): bigint | null {
  let value = ip;
  // IPv6 addresses may embed a trailing IPv4 (e.g. ::ffff:1.2.3.4).
  const embeddedIpv4Match = value.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (embeddedIpv4Match) {
    const ipv4Value = ipv4ToBigInt(embeddedIpv4Match[1]);
    if (ipv4Value === null) {
      return null;
    }
    const high = (ipv4Value >> 16n) & 0xffffn;
    const low = ipv4Value & 0xffffn;
    value = value.slice(0, embeddedIpv4Match.index) + `${high.toString(16)}:${low.toString(16)}`;
  }

  const halves = value.split('::');
  if (halves.length > 2) {
    return null;
  }

  const head = halves[0] ? halves[0].split(':').filter(part => part.length > 0) : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':').filter(part => part.length > 0) : [];

  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - (head.length + tail.length);
    if (missing < 0) {
      return null;
    }
    groups = [...head, ...new Array(missing).fill('0'), ...tail];
  } else {
    groups = head;
  }

  if (groups.length !== 8) {
    return null;
  }

  let result = 0n;
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) {
      return null;
    }
    result = (result << 16n) | BigInt(parseInt(group, 16));
  }
  return result;
}

/** Validate that an allowlist entry is a well-formed IP address or CIDR range. */
export function isValidIpOrCidr(entry: string): boolean {
  if (typeof entry !== 'string') {
    return false;
  }
  const trimmed = entry.trim();
  if (!trimmed) {
    return false;
  }

  const slashIndex = trimmed.indexOf('/');
  if (slashIndex === -1) {
    return isIP(trimmed) !== 0;
  }

  const address = trimmed.slice(0, slashIndex);
  const prefixRaw = trimmed.slice(slashIndex + 1);
  const family = isIP(address);
  if (family === 0) {
    return false;
  }
  if (!/^\d{1,3}$/.test(prefixRaw)) {
    return false;
  }
  const prefix = Number(prefixRaw);
  const maxBits = family === 4 ? IPV4_BITS : IPV6_BITS;
  return prefix >= 0 && prefix <= maxBits;
}

/** Check whether a single request IP matches one IP/CIDR allowlist entry. */
function matchesEntry(entry: string, requesterIp: string): boolean {
  const trimmedEntry = entry.trim();
  if (!trimmedEntry) {
    return false;
  }

  const normalizedIp = normalizeIp(requesterIp);
  const ipFamily = isIP(normalizedIp);
  if (ipFamily === 0) {
    return false;
  }

  const slashIndex = trimmedEntry.indexOf('/');
  if (slashIndex === -1) {
    // Exact address comparison (after normalization on both sides).
    const normalizedEntry = normalizeIp(trimmedEntry);
    if (isIP(normalizedEntry) === 0) {
      return false;
    }
    if (isIP(normalizedEntry) !== ipFamily) {
      return false;
    }
    const entryValue =
      ipFamily === 4 ? ipv4ToBigInt(normalizedEntry) : ipv6ToBigInt(normalizedEntry);
    const ipValue = ipFamily === 4 ? ipv4ToBigInt(normalizedIp) : ipv6ToBigInt(normalizedIp);
    return entryValue !== null && ipValue !== null && entryValue === ipValue;
  }

  const network = normalizeIp(trimmedEntry.slice(0, slashIndex));
  const prefixRaw = trimmedEntry.slice(slashIndex + 1);
  const networkFamily = isIP(network);
  if (networkFamily === 0 || networkFamily !== ipFamily) {
    return false;
  }
  if (!/^\d{1,3}$/.test(prefixRaw)) {
    return false;
  }
  const prefix = Number(prefixRaw);
  const maxBits = ipFamily === 4 ? IPV4_BITS : IPV6_BITS;
  if (prefix < 0 || prefix > maxBits) {
    return false;
  }

  const networkValue = ipFamily === 4 ? ipv4ToBigInt(network) : ipv6ToBigInt(network);
  const ipValue = ipFamily === 4 ? ipv4ToBigInt(normalizedIp) : ipv6ToBigInt(normalizedIp);
  if (networkValue === null || ipValue === null) {
    return false;
  }

  if (prefix === 0) {
    return true;
  }
  const mask = ((1n << BigInt(prefix)) - 1n) << BigInt(maxBits - prefix);
  return (networkValue & mask) === (ipValue & mask);
}

/**
 * Returns true when the request IP is permitted by the allowlist.
 *
 * Fail-closed semantics: when the allowlist is non-empty the caller must supply
 * a resolvable requester IP that matches at least one entry. An empty/undefined
 * requester IP against a non-empty allowlist is NOT permitted.
 */
export function isIpAllowed(
  allowlist: string[] | null | undefined,
  requesterIp: string | null | undefined
): boolean {
  if (!Array.isArray(allowlist) || allowlist.length === 0) {
    return true;
  }

  const ip = typeof requesterIp === 'string' ? requesterIp.trim() : '';
  if (!ip) {
    // Fail closed: cannot verify an undetectable source against a restriction.
    return false;
  }

  return allowlist.some(entry => matchesEntry(entry, ip));
}
