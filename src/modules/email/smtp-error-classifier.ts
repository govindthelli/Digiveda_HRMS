/**
 * Classifies a nodemailer SMTP failure for the scheduled report delivery ledger.
 *
 * Checked against nodemailer 8.0.10 (lib/smtp-connection, lib/smtp-pool). The rule is
 * conservative: a failure counts as "not delivered" only when it is certain the provider did
 * not accept the message. Anything else is UNCERTAIN and is never resent automatically.
 *
 * - RETRYABLE: the provider gave a definite temporary refusal for this recipient or message
 *   (4xx to RCPT TO, DATA, or the end of the message). Counts against the attempt limit.
 * - THROTTLED: the provider is rate limiting (421, or a 4xx that names a rate or quota). The
 *   run pauses and the attempt does not count.
 * - PROVIDER_UNAVAILABLE: the provider could not be reached, refused the session, or rejected
 *   our credentials or sender before the message was sent. The run pauses; does not count.
 * - FAILED: a permanent refusal (5xx to RCPT TO, DATA, or the message), or a local message
 *   error that will not change on retry.
 * - UNCERTAIN: the connection dropped or timed out after it was established and before a
 *   reply arrived for our message, or the error is not recognised.
 */
export type SmtpFailureOutcome =
  | 'RETRYABLE'
  | 'THROTTLED'
  | 'PROVIDER_UNAVAILABLE'
  | 'FAILED'
  | 'UNCERTAIN';

export interface SmtpFailureClassification {
  outcome: SmtpFailureOutcome;
  /** Short reason code stored on the attempt, e.g. RCPT_TEMPORARY or SOCKET_TIMEOUT. */
  reason: string;
  /** nodemailer error code (EENVELOPE, ETIMEDOUT, ...) or UNKNOWN. */
  errorCode: string;
  command?: string;
  smtpResponseCode?: number;
  /** Provider hint from the response text ("try again in 60 seconds"), capped at one hour. */
  retryAfterMs?: number;
  /** Error text with email addresses masked, at most 500 characters. */
  message: string;
}

type SmtpLikeError = {
  code?: unknown;
  command?: unknown;
  responseCode?: unknown;
  response?: unknown;
  message?: unknown;
  syscall?: unknown;
  retryAfter?: unknown;
};

const THROTTLE_PATTERN =
  /throttl|rate[\s-]?limit|rate exceeded|sending rate|too many|quota|limit exceeded|slow down|try again later/i;
const PRE_CONNECT_PATTERN =
  /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|ECONNABORTED/;
const SIZE_PATTERN = /size|too (big|large)|exceeds/i;
const SESSION_COMMANDS = new Set(['CONN', 'EHLO', 'HELO', 'LHLO', 'STARTTLS', 'RSET']);
const MAX_RETRY_AFTER_MS = 60 * 60 * 1000;
const EMAIL_PATTERN = /([A-Za-z0-9._%+-]{1,64})@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

/** Masks every email address in a string: "jane.doe@example.com" becomes "ja***@example.com". */
export function maskEmailAddresses(value: string): string {
  return value.replace(EMAIL_PATTERN, (_match, local: string, domain: string) => {
    return `${local.slice(0, 2)}***@${domain}`;
  });
}

/** Single address mask for structured logs. */
export function maskEmailAddress(address: string): string {
  const [localPart = '', domain = ''] = String(address || '')
    .trim()
    .split('@');
  return domain ? `${localPart.slice(0, 2)}***@${domain}` : '***';
}

export function parseRetryAfterMs(
  text: string | undefined,
  explicit?: unknown
): number | undefined {
  const explicitSeconds = typeof explicit === 'number' ? explicit : Number(explicit);
  if (Number.isFinite(explicitSeconds) && explicitSeconds > 0) {
    return Math.min(Math.round(explicitSeconds * 1000), MAX_RETRY_AFTER_MS);
  }
  if (!text) return undefined;
  const match = text.match(
    /(?:retry|try again)\s+(?:after|in)\s+(\d{1,5})\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|h)?\b/i
  );
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = (match[2] || 's').toLowerCase();
  const factor = unit.startsWith('h') ? 3_600_000 : unit.startsWith('m') ? 60_000 : 1000;
  const ms = amount * factor;
  return ms > 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : undefined;
}

function readResponseCode(error: SmtpLikeError): number | undefined {
  if (
    typeof error.responseCode === 'number' &&
    error.responseCode >= 200 &&
    error.responseCode < 600
  ) {
    return error.responseCode;
  }
  if (typeof error.response === 'string') {
    const parsed = Number((error.response.match(/^\d{3}/) || [])[0]);
    if (parsed >= 200 && parsed < 600) return parsed;
  }
  return undefined;
}

function cleanMessage(error: SmtpLikeError): string {
  const raw = typeof error.message === 'string' ? error.message : String(error ?? 'Unknown error');
  return maskEmailAddresses(raw).slice(0, 500);
}

export function classifySmtpError(input: unknown): SmtpFailureClassification {
  const error: SmtpLikeError = input && typeof input === 'object' ? (input as SmtpLikeError) : {};
  const errorCode = typeof error.code === 'string' && error.code ? error.code : 'UNKNOWN';
  const command = typeof error.command === 'string' ? error.command.toUpperCase() : undefined;
  const smtpResponseCode = readResponseCode(error);
  const responseText = typeof error.response === 'string' ? error.response : '';
  const message =
    input && typeof input === 'object' ? cleanMessage(error) : String(input ?? 'Unknown error');
  const retryAfterMs = parseRetryAfterMs(responseText || message, error.retryAfter);
  const base = { errorCode, command, smtpResponseCode, retryAfterMs, message };
  const result = (outcome: SmtpFailureOutcome, reason: string): SmtpFailureClassification => ({
    outcome,
    reason,
    ...base,
  });

  // Local configuration: the ledger transport could not be created.
  if (errorCode === 'EMAIL_TRANSPORT_UNAVAILABLE') {
    return result('PROVIDER_UNAVAILABLE', 'TRANSPORT_NOT_CONFIGURED');
  }

  if (smtpResponseCode !== undefined) {
    const temporary = smtpResponseCode >= 400 && smtpResponseCode < 500;
    const permanent = smtpResponseCode >= 500;
    if (smtpResponseCode === 421 || (temporary && THROTTLE_PATTERN.test(responseText || message))) {
      return result('THROTTLED', `THROTTLED_${smtpResponseCode}`);
    }
    if (errorCode === 'EAUTH') {
      return result('PROVIDER_UNAVAILABLE', 'AUTH_REJECTED');
    }
    if (
      (command && SESSION_COMMANDS.has(command)) ||
      errorCode === 'ECONNECTION' ||
      errorCode === 'ETLS' ||
      errorCode === 'EPROTOCOL'
    ) {
      // The server refused the session itself (greeting, EHLO, TLS) or closed it with an
      // error reply. Our message was not accepted, and the cause is not this recipient.
      if (temporary || permanent) {
        return result('PROVIDER_UNAVAILABLE', `SESSION_REFUSED_${smtpResponseCode}`);
      }
    }
    if (command === 'MAIL FROM') {
      if (permanent && SIZE_PATTERN.test(responseText || message)) {
        return result('FAILED', 'MESSAGE_TOO_LARGE');
      }
      if (temporary || permanent) {
        // Sender refused: a configuration problem (unverified sender, suspended account).
        return result('PROVIDER_UNAVAILABLE', `SENDER_REFUSED_${smtpResponseCode}`);
      }
    }
    if (command === 'RCPT TO' || (errorCode === 'EENVELOPE' && command !== 'DATA')) {
      if (temporary) return result('RETRYABLE', 'RCPT_TEMPORARY');
      if (permanent) return result('FAILED', 'RCPT_REJECTED');
    }
    if (command === 'DATA') {
      // Either the DATA command was refused, or the provider replied to the finished message
      // with an error. Both are definite: the message was not accepted.
      const stage = errorCode === 'EMESSAGE' ? 'MESSAGE' : 'DATA_COMMAND';
      if (temporary) return result('RETRYABLE', `${stage}_TEMPORARY`);
      if (permanent) return result('FAILED', `${stage}_REJECTED`);
    }
    return result('UNCERTAIN', `UNRECOGNISED_REPLY_${smtpResponseCode}`);
  }

  // No server reply from here on.
  if (errorCode === 'EDNS') {
    return result('PROVIDER_UNAVAILABLE', 'DNS_FAILURE');
  }
  if (errorCode === 'ETLS') {
    return result('PROVIDER_UNAVAILABLE', 'TLS_FAILURE');
  }
  if (errorCode === 'EAUTH') {
    return result('PROVIDER_UNAVAILABLE', 'AUTH_FAILURE');
  }
  if (
    (errorCode === 'ESOCKET' || errorCode === 'ECONNECTION') &&
    (error.syscall === 'connect' ||
      error.syscall === 'getaddrinfo' ||
      PRE_CONNECT_PATTERN.test(message))
  ) {
    return result('PROVIDER_UNAVAILABLE', 'CONNECT_FAILED');
  }
  if (errorCode === 'ETIMEDOUT' && /connection timeout|greeting never received/i.test(message)) {
    return result('PROVIDER_UNAVAILABLE', 'CONNECT_TIMEOUT');
  }
  if (errorCode === 'EPROTOCOL' && /invalid greeting/i.test(message)) {
    return result('PROVIDER_UNAVAILABLE', 'INVALID_GREETING');
  }
  if (errorCode === 'ECONNECTION' && command === 'API') {
    // The pooled connection was already closed before this message was handed to it.
    return result('PROVIDER_UNAVAILABLE', 'CONNECTION_CLOSED_BEFORE_SEND');
  }
  if (
    (errorCode === 'EENVELOPE' || errorCode === 'EMESSAGE' || errorCode === 'EREQUIRETLS') &&
    (command === 'API' || command === 'MAIL FROM')
  ) {
    // Rejected locally before anything was sent: bad address, empty or oversized message.
    return result('FAILED', 'INVALID_MESSAGE');
  }
  if (errorCode === 'ESTREAM') {
    // The message body could not be produced, so the terminating "." was never sent.
    return result('FAILED', 'MESSAGE_BUILD_FAILED');
  }
  if (errorCode === 'ETIMEDOUT') {
    return result('UNCERTAIN', 'SOCKET_TIMEOUT');
  }
  if (/maximum number of retries after connection was closed/i.test(message)) {
    // smtp-pool with maxRequeues: 0. The connection closed while our message was assigned
    // to it; nodemailer cannot tell how far the transaction got.
    return result('UNCERTAIN', 'CONNECTION_CLOSED_DURING_SEND');
  }
  if (errorCode === 'ECONNECTION' || errorCode === 'ESOCKET') {
    return result('UNCERTAIN', 'CONNECTION_LOST');
  }
  return result('UNCERTAIN', 'UNRECOGNISED_ERROR');
}
