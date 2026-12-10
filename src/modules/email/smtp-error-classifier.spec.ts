import {
  classifySmtpError,
  maskEmailAddress,
  maskEmailAddresses,
  parseRetryAfterMs,
} from './smtp-error-classifier';

/** Shapes below are the errors nodemailer 8.0.10 lib/smtp-connection and lib/smtp-pool raise. */
const smtpError = (fields: Record<string, unknown>) =>
  Object.assign(new Error(String(fields.message ?? 'error')), fields);

describe('classifySmtpError', () => {
  it.each([
    // Definite replies to this recipient or message.
    [
      { code: 'EENVELOPE', command: 'RCPT TO', responseCode: 450, response: '450 4.2.1 busy' },
      'RETRYABLE',
      'RCPT_TEMPORARY',
    ],
    [
      { code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550, response: '550 5.1.1 unknown' },
      'FAILED',
      'RCPT_REJECTED',
    ],
    [
      {
        code: 'EENVELOPE',
        command: 'DATA',
        responseCode: 554,
        response: '554 no valid recipients',
      },
      'FAILED',
      'DATA_COMMAND_REJECTED',
    ],
    [
      { code: 'EMESSAGE', command: 'DATA', responseCode: 451, response: '451 4.3.0 try later' },
      'RETRYABLE',
      'MESSAGE_TEMPORARY',
    ],
    [
      { code: 'EMESSAGE', command: 'DATA', responseCode: 552, response: '552 5.3.4 rejected' },
      'FAILED',
      'MESSAGE_REJECTED',
    ],
    // Provider-wide: throttling, session, sender and credentials.
    [
      {
        code: 'EENVELOPE',
        command: 'MAIL FROM',
        responseCode: 454,
        response: '454 Throttling failure: Maximum sending rate exceeded.',
      },
      'THROTTLED',
      'THROTTLED_454',
    ],
    [
      {
        code: 'EENVELOPE',
        command: 'RCPT TO',
        responseCode: 421,
        response: '421 4.7.0 Try again later',
      },
      'THROTTLED',
      'THROTTLED_421',
    ],
    [
      {
        code: 'ECONNECTION',
        command: 'CONN',
        responseCode: 421,
        response: '421 too many connections',
      },
      'THROTTLED',
      'THROTTLED_421',
    ],
    [
      {
        code: 'EAUTH',
        command: 'AUTH PLAIN',
        responseCode: 535,
        response: '535 Authentication failed',
      },
      'PROVIDER_UNAVAILABLE',
      'AUTH_REJECTED',
    ],
    [
      {
        code: 'EENVELOPE',
        command: 'MAIL FROM',
        responseCode: 553,
        response: '553 sender not verified',
      },
      'PROVIDER_UNAVAILABLE',
      'SENDER_REFUSED_553',
    ],
    [
      {
        code: 'EENVELOPE',
        command: 'MAIL FROM',
        responseCode: 552,
        response: '552 message size exceeds limit',
      },
      'FAILED',
      'MESSAGE_TOO_LARGE',
    ],
    [
      { code: 'EPROTOCOL', command: 'CONN', responseCode: 554, response: '554 no service' },
      'PROVIDER_UNAVAILABLE',
      'SESSION_REFUSED_554',
    ],
    // No reply, before the message was sent.
    [
      {
        code: 'ESOCKET',
        command: 'CONN',
        syscall: 'connect',
        message: 'connect ECONNREFUSED 127.0.0.1:25',
      },
      'PROVIDER_UNAVAILABLE',
      'CONNECT_FAILED',
    ],
    [
      { code: 'EDNS', command: 'CONN', message: 'getaddrinfo ENOTFOUND smtp.example' },
      'PROVIDER_UNAVAILABLE',
      'DNS_FAILURE',
    ],
    [
      { code: 'ETIMEDOUT', command: 'CONN', message: 'Connection timeout' },
      'PROVIDER_UNAVAILABLE',
      'CONNECT_TIMEOUT',
    ],
    [
      { code: 'ETIMEDOUT', command: 'CONN', message: 'Greeting never received' },
      'PROVIDER_UNAVAILABLE',
      'CONNECT_TIMEOUT',
    ],
    [
      { code: 'ETLS', command: 'STARTTLS', message: 'Error initiating TLS' },
      'PROVIDER_UNAVAILABLE',
      'TLS_FAILURE',
    ],
    [
      { code: 'EAUTH', command: 'API', message: 'Missing credentials for "PLAIN"' },
      'PROVIDER_UNAVAILABLE',
      'AUTH_FAILURE',
    ],
    [
      { code: 'ECONNECTION', command: 'API', message: 'Connection is closed' },
      'PROVIDER_UNAVAILABLE',
      'CONNECTION_CLOSED_BEFORE_SEND',
    ],
    [
      { code: 'EMAIL_TRANSPORT_UNAVAILABLE', message: 'SMTP host is not configured' },
      'PROVIDER_UNAVAILABLE',
      'TRANSPORT_NOT_CONFIGURED',
    ],
    // Local, permanent.
    [
      { code: 'EENVELOPE', command: 'API', message: 'Invalid recipient "x"' },
      'FAILED',
      'INVALID_MESSAGE',
    ],
    [
      { code: 'EMESSAGE', command: 'MAIL FROM', message: 'Message size larger than allowed 1000' },
      'FAILED',
      'INVALID_MESSAGE',
    ],
    [
      { code: 'ESTREAM', command: 'API', message: 'stream error' },
      'FAILED',
      'MESSAGE_BUILD_FAILED',
    ],
    // Unknown outcome: never retried automatically.
    [{ code: 'ETIMEDOUT', command: 'CONN', message: 'Timeout' }, 'UNCERTAIN', 'SOCKET_TIMEOUT'],
    [
      { code: 'ECONNECTION', command: 'CONN', message: 'Connection closed unexpectedly' },
      'UNCERTAIN',
      'CONNECTION_LOST',
    ],
    [
      { code: 'ESOCKET', command: 'CONN', syscall: 'read', message: 'read ECONNRESET' },
      'UNCERTAIN',
      'CONNECTION_LOST',
    ],
    [
      { message: 'Reached maximum number of retries after connection was closed' },
      'UNCERTAIN',
      'CONNECTION_CLOSED_DURING_SEND',
    ],
    [
      { code: 'ECONNECTION', command: 'CONN', responseCode: 250, response: '250 2.0.0 Ok: queued' },
      'UNCERTAIN',
      'UNRECOGNISED_REPLY_250',
    ],
    [
      { code: 'EPROTOCOL', command: 'CONN', message: 'Unexpected Response' },
      'UNCERTAIN',
      'UNRECOGNISED_ERROR',
    ],
    [{ message: 'something else' }, 'UNCERTAIN', 'UNRECOGNISED_ERROR'],
  ])('%j -> %s (%s)', (fields, outcome, reason) => {
    const result = classifySmtpError(smtpError(fields));
    expect(result.outcome).toBe(outcome);
    expect(result.reason).toBe(reason);
  });

  it('treats non-error input as UNCERTAIN', () => {
    expect(classifySmtpError(undefined).outcome).toBe('UNCERTAIN');
    expect(classifySmtpError('boom').outcome).toBe('UNCERTAIN');
  });

  it('keeps the SMTP code and masks addresses in the stored message', () => {
    const result = classifySmtpError(
      smtpError({
        code: 'EENVELOPE',
        command: 'RCPT TO',
        responseCode: 550,
        response: '550 5.1.1 <jane.doe@example.com> unknown',
        message: 'Recipient command failed: 550 5.1.1 <jane.doe@example.com> unknown',
      })
    );
    expect(result).toEqual(
      expect.objectContaining({ errorCode: 'EENVELOPE', command: 'RCPT TO', smtpResponseCode: 550 })
    );
    expect(result.message).not.toContain('jane.doe@example.com');
    expect(result.message).toContain('ja***@example.com');
  });

  it('caps the stored message at 500 characters', () => {
    expect(classifySmtpError(smtpError({ message: 'x'.repeat(2000) })).message).toHaveLength(500);
  });
});

describe('parseRetryAfterMs', () => {
  it.each([
    ['try again in 90 seconds', 90_000],
    ['Please retry after 5 minutes', 300_000],
    ['retry in 2 h', 3_600_000],
    ['retry after 30', 30_000],
    ['no hint here', undefined],
  ])('%s -> %s', (text, expected) => {
    expect(parseRetryAfterMs(text)).toBe(expected);
  });

  it('prefers an explicit retryAfter in seconds and caps it at one hour', () => {
    expect(parseRetryAfterMs('try again in 5 seconds', 120)).toBe(120_000);
    expect(parseRetryAfterMs(undefined, 99_999)).toBe(3_600_000);
  });
});

describe('address masking', () => {
  it('masks single and embedded addresses', () => {
    expect(maskEmailAddress('Jane.Doe@Example.com')).toBe('Ja***@Example.com');
    expect(maskEmailAddress('not-an-address')).toBe('***');
    expect(maskEmailAddresses('to a@x.io and bob@y.org')).toBe('to a***@x.io and bo***@y.org');
  });
});
