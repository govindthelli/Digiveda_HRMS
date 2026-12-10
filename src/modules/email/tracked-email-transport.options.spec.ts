import {
  buildTrackedTransportOptions,
  parseProviderMessageId,
} from './tracked-email-transport.service';

const config = (values: Record<string, unknown>) =>
  ({ get: (key: string) => values[key] }) as never;

describe('buildTrackedTransportOptions', () => {
  const shared = { pool: true, maxRequeues: 0, maxConnections: 2 };

  it('uses the SES SMTP endpoint for the region with maxRequeues 0', () => {
    expect(
      buildTrackedTransportOptions(
        config({
          'email.provider': 'aws_ses',
          'email.ses.region': 'ap-south-1',
          'email.ses.user': 'u',
          'email.ses.pass': 'p',
        })
      )
    ).toEqual(
      expect.objectContaining({
        ...shared,
        host: 'email-smtp.ap-south-1.amazonaws.com',
        port: 587,
        auth: { user: 'u', pass: 'p' },
      })
    );
  });

  it('uses the SendGrid relay and Gmail service like EmailService', () => {
    expect(
      buildTrackedTransportOptions(
        config({ 'email.provider': 'SENDGRID', 'email.sendgrid.apiKey': 'k' })
      )
    ).toEqual(
      expect.objectContaining({
        ...shared,
        host: 'smtp.sendgrid.net',
        auth: { user: 'apikey', pass: 'k' },
      })
    );
    expect(
      buildTrackedTransportOptions(
        config({ 'email.provider': 'GMAIL', 'email.smtp.user': 'me', 'email.smtp.pass': 'pw' })
      )
    ).toEqual(
      expect.objectContaining({ ...shared, service: 'gmail', auth: { user: 'me', pass: 'pw' } })
    );
  });

  it('uses bounded default timeouts', () => {
    expect(
      buildTrackedTransportOptions(
        config({ 'email.smtp.host': 'smtp.test', 'email.smtp.port': 2525 })
      )
    ).toEqual(
      expect.objectContaining({
        connectionTimeout: 30_000,
        greetingTimeout: 30_000,
        socketTimeout: 120_000,
      })
    );
  });
});

describe('parseProviderMessageId', () => {
  it.each([
    [
      '250 Ok 0100018c3f1e2a3b-1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d-000000',
      '0100018c3f1e2a3b-1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d-000000',
    ],
    ['250 2.0.0 Ok: queued as 4ABCDEF123', '4ABCDEF123'],
    ['250 Ok: queued as <abc.def@mx>', 'abc.def@mx'],
    ['250 2.0.0 OK  1700000000 a1-20020a05gsmtp', undefined],
    [undefined, undefined],
  ])('%s -> %s', (response, expected) => {
    expect(parseProviderMessageId(response)).toBe(expected);
  });
});
