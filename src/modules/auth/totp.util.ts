import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';

/**
 * RFC 6238 TOTP (Time-based One-Time Password) + RFC 4648 base32, implemented with the Node
 * crypto module only (no external dependency). Used for per-user authenticator-app MFA.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DEFAULT_DIGITS = 6;
const DEFAULT_PERIOD = 30;

export function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Buffer {
  const cleaned = String(input || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error('Invalid base32 character in TOTP secret');
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Generate a new random base32 TOTP secret (default 20 bytes / 160 bits per RFC 4226). */
export function generateTotpSecret(byteLength = 20): string {
  return encodeBase32(randomBytes(byteLength));
}

function hotp(secret: Buffer, counter: number, digits = DEFAULT_DIGITS): string {
  const counterBuffer = Buffer.alloc(8);
  // 64-bit big-endian counter (high 32 bits are 0 for realistic timestamps).
  counterBuffer.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuffer.writeUInt32BE(counter % 0x100000000, 4);

  const digest = createHmac('sha1', secret).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  const otp = binary % 10 ** digits;
  return otp.toString().padStart(digits, '0');
}

export function generateTotp(
  secretBase32: string,
  atSeconds: number = Math.floor(Date.now() / 1000),
  period = DEFAULT_PERIOD,
  digits = DEFAULT_DIGITS
): string {
  const counter = Math.floor(atSeconds / period);
  return hotp(decodeBase32(secretBase32), counter, digits);
}

/**
 * Verify a candidate token and, when valid, return the matched RFC-6238 time-step
 * (counter). The step lets callers enforce single-use semantics (replay protection)
 * by persisting the highest consumed step and rejecting any step already seen.
 * Tolerates +/- `window` time steps for clock drift; constant-time comparison.
 */
export function verifyTotpWithStep(
  secretBase32: string,
  token: string,
  window = 1,
  atSeconds: number = Math.floor(Date.now() / 1000),
  period = DEFAULT_PERIOD,
  digits = DEFAULT_DIGITS
): { valid: boolean; step: number | null } {
  const normalized = String(token || '').replace(/\s+/g, '');
  if (!/^\d+$/.test(normalized) || normalized.length !== digits) {
    return { valid: false, step: null };
  }
  const secret = decodeBase32(secretBase32);
  const baseCounter = Math.floor(atSeconds / period);
  for (let errorWindow = -window; errorWindow <= window; errorWindow += 1) {
    const step = baseCounter + errorWindow;
    const candidate = hotp(secret, step, digits);
    const a = Buffer.from(candidate);
    const b = Buffer.from(normalized);
    if (a.length === b.length && timingSafeEqual(a, b)) {
      return { valid: true, step };
    }
  }
  return { valid: false, step: null };
}

/**
 * Verify a candidate token against the secret, tolerating +/- `window` time steps for clock
 * drift. Uses constant-time comparison to avoid timing leaks.
 */
export function verifyTotp(
  secretBase32: string,
  token: string,
  window = 1,
  atSeconds: number = Math.floor(Date.now() / 1000),
  period = DEFAULT_PERIOD,
  digits = DEFAULT_DIGITS
): boolean {
  return verifyTotpWithStep(secretBase32, token, window, atSeconds, period, digits).valid;
}

/** Build an otpauth:// provisioning URI consumable by Google Authenticator, Authy, etc. */
export function buildOtpauthUrl(secretBase32: string, accountName: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(DEFAULT_DIGITS),
    period: String(DEFAULT_PERIOD),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** Generate human-friendly single-use recovery codes (e.g. "3F9A-2KD7"). */
export function generateRecoveryCodes(count = 10): string[] {
  const codes: string[] = [];
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let index = 0; index < count; index += 1) {
    let code = '';
    for (let position = 0; position < 8; position += 1) {
      if (position === 4) {
        code += '-';
      }
      code += alphabet[randomInt(0, alphabet.length)];
    }
    codes.push(code);
  }
  return codes;
}

export function normalizeRecoveryCode(code: string): string {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}
