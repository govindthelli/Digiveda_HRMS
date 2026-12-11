/** Same redaction the exception filter uses for a LinkedIn feed URL. */
const FEED_TOKEN_PATH = /(\/job-portals\/linkedin\/feed\/)[^/?\s]+/gi;

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'code',
  'state',
  'access_token',
  'refresh_token',
  'id_token',
  'client_secret',
  'code_verifier',
]);

export function redactFeedToken(value: string): string {
  return redactSensitiveQuery(value.replace(FEED_TOKEN_PATH, '$1[redacted]'));
}

function redactSensitiveQuery(value: string) {
  return value.replace(/([?&])([^=&#\s]+)=([^&#\s]*)/g, (match, separator, rawKey, _rawValue) => {
    const key = decodeQueryKey(rawKey);
    if (!SENSITIVE_QUERY_KEYS.has(key)) {
      return match;
    }
    return `${separator}${rawKey}=[REDACTED]`;
  });
}

function decodeQueryKey(rawKey: string) {
  try {
    return decodeURIComponent(rawKey.replace(/\+/g, ' ')).trim().toLowerCase();
  } catch {
    return rawKey.trim().toLowerCase();
  }
}
