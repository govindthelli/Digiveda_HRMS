import { createHash, randomBytes } from 'crypto';
import { BadRequestException } from '@nestjs/common';

const STATE_TTL_MS = 10 * 60 * 1000;

export function createOauthStateToken() {
  return randomBytes(32).toString('base64url');
}

export function createPkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function oauthStateExpiry(now = new Date()) {
  return new Date(now.getTime() + STATE_TTL_MS);
}

export function assertAllowedRedirectUri(uri: string) {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    throw new BadRequestException('Redirect URI is not allowed.');
  }
  const localhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && localhost)) {
    return parsed.toString();
  }
  throw new BadRequestException('Redirect URI is not allowed.');
}
