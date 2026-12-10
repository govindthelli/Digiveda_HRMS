import { AddressInfo, Socket } from 'net';
import * as nodemailer from 'nodemailer';
import { SMTPServer } from 'smtp-server';
import {
  buildTrackedTransportOptions,
  TrackedEmailTransportService,
} from './tracked-email-transport.service';

/**
 * Real SMTP round trips against an in-process smtp-server on 127.0.0.1 (D10). Exercises the
 * installed nodemailer (8.0.10) with the delivery-ledger transport options, so the
 * classification and the no-requeue behaviour are checked against the library, not a mock.
 */

type SmtpReplyError = Error & { responseCode?: number };
type DataMode =
  | 'accept'
  | 'destroy-after-data'
  | 'end-after-data'
  | 'hang-after-data'
  | { code: number; message: string };

interface Behaviour {
  mailFrom?: () => SmtpReplyError | null;
  rcptTo?: (address: string) => SmtpReplyError | null;
  /** Called per received message; the index starts at 0. */
  data?: (index: number) => DataMode;
}

function reply(code: number, message: string): SmtpReplyError {
  const error = new Error(message) as SmtpReplyError;
  error.responseCode = code;
  return error;
}

async function startServer(behaviour: Behaviour = {}) {
  const received: string[] = [];
  const sockets = new Set<Socket>();
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS', 'AUTH'],
    logger: false,
    closeTimeout: 50,
    onMailFrom(_address, _session, callback) {
      const error = behaviour.mailFrom?.() ?? null;
      return error ? callback(error) : callback();
    },
    onRcptTo(address, _session, callback) {
      const error = behaviour.rcptTo?.(address.address) ?? null;
      return error ? callback(error) : callback();
    },
    onData(stream, _session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        const index = received.length;
        received.push(Buffer.concat(chunks).toString('utf8'));
        const mode = behaviour.data?.(index) ?? 'accept';
        if (mode === 'accept') return callback(null, 'Ok: queued as TESTID123');
        if (mode === 'destroy-after-data') {
          for (const socket of sockets) socket.destroy();
          return;
        }
        if (mode === 'end-after-data') {
          for (const socket of sockets) socket.end();
          return;
        }
        if (mode === 'hang-after-data') return;
        return callback(reply(mode.code, mode.message));
      });
    },
  });
  server.server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.server.address() as AddressInfo).port;
  return {
    port,
    received,
    close: () =>
      new Promise<void>(resolve => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

function configFor(port: number, overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    'email.provider': 'SMTP',
    'email.smtp.host': '127.0.0.1',
    'email.smtp.port': port,
    'email.smtp.secure': false,
    'email.smtp.user': '',
    'email.smtp.pass': '',
    'email.from.name': 'HRMS Reports',
    'email.from.email': 'reports@hrms.test',
    SCHEDULED_REPORT_SMTP_CONNECTION_TIMEOUT_MS: 2000,
    SCHEDULED_REPORT_SMTP_GREETING_TIMEOUT_MS: 2000,
    SCHEDULED_REPORT_SMTP_SOCKET_TIMEOUT_MS: 1200,
    ...overrides,
  };
  return { get: (key: string) => values[key] } as never;
}

const message = (overrides: Partial<Parameters<TrackedEmailTransportService['send']>[0]> = {}) => ({
  to: 'jane.doe@example.com',
  subject: '[HRMS Reports] Headcount',
  html: '<p>Report</p>',
  text: 'Report',
  attachments: [
    { filename: 'headcount.csv', content: Buffer.from('a,b\n1,2'), contentType: 'text/csv' },
  ],
  deliveryId: '7d9f1c2e-1111-4222-8333-944455556666',
  attemptNumber: 1,
  ...overrides,
});

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('TrackedEmailTransportService against a real SMTP server', () => {
  jest.setTimeout(20_000);

  let server: Awaited<ReturnType<typeof startServer>> | null = null;
  let transport: TrackedEmailTransportService | null = null;

  afterEach(async () => {
    await transport?.onModuleDestroy();
    transport = null;
    await server?.close();
    server = null;
  });

  async function setup(behaviour: Behaviour = {}, overrides: Record<string, unknown> = {}) {
    server = await startServer(behaviour);
    transport = new TrackedEmailTransportService(configFor(server.port, overrides));
    return { server, transport };
  }

  it('sets maxRequeues to 0 and bounded timeouts on the ledger transport only', () => {
    const options = buildTrackedTransportOptions(configFor(2525));
    expect(options).toEqual(
      expect.objectContaining({
        pool: true,
        maxRequeues: 0,
        connectionTimeout: 2000,
        greetingTimeout: 2000,
        socketTimeout: 1200,
        host: '127.0.0.1',
        port: 2525,
      })
    );
    expect(options).not.toHaveProperty('auth');
  });

  it('accepts a message and sends the X-HRMS-Delivery-Id correlation header', async () => {
    const { server: smtp, transport: tracked } = await setup();

    const result = await tracked.send(message());

    expect(result).toEqual(
      expect.objectContaining({
        outcome: 'ACCEPTED',
        providerMessageId: 'TESTID123',
        messageIdHeader: expect.stringMatching(/^<.+@.+>$/),
      })
    );
    expect(smtp.received).toHaveLength(1);
    // nodemailer normalises header-name case (X-Hrms-Delivery-ID); names are case-insensitive.
    expect(smtp.received[0]).toMatch(
      /^x-hrms-delivery-id: 7d9f1c2e-1111-4222-8333-944455556666\r?$/im
    );
    expect(smtp.received[0]).toMatch(/^x-hrms-delivery-attempt: 1\r?$/im);
    expect(smtp.received[0]).toContain('filename=headcount.csv');
  });

  it('classifies a 4xx recipient refusal as RETRYABLE', async () => {
    const { server: smtp, transport: tracked } = await setup({
      rcptTo: () => reply(450, '4.2.1 Mailbox busy'),
    });

    const result = await tracked.send(message());

    expect(result).toEqual(
      expect.objectContaining({
        outcome: 'RETRYABLE',
        reason: 'RCPT_TEMPORARY',
        smtpResponseCode: 450,
      })
    );
    expect(smtp.received).toHaveLength(0);
  });

  it('classifies a 5xx recipient refusal as FAILED and masks the address in the message', async () => {
    const { transport: tracked } = await setup({
      rcptTo: address => reply(550, `5.1.1 <${address}> User unknown`),
    });

    const result = await tracked.send(message());

    expect(result).toEqual(
      expect.objectContaining({ outcome: 'FAILED', reason: 'RCPT_REJECTED', smtpResponseCode: 550 })
    );
    expect('message' in result && result.message).not.toContain('jane.doe@example.com');
    expect('message' in result && result.message).toContain('ja***@example.com');
  });

  it('classifies a 421 or a rate-limit reply as THROTTLED with the retry hint', async () => {
    const { transport: tracked } = await setup({
      mailFrom: () =>
        reply(454, 'Throttling failure: Maximum sending rate exceeded, try again in 90 seconds'),
    });

    const result = await tracked.send(message());

    expect(result).toEqual(
      expect.objectContaining({ outcome: 'THROTTLED', smtpResponseCode: 454, retryAfterMs: 90_000 })
    );
  });

  it('classifies a 4xx and a 5xx reply to the finished message as RETRYABLE and FAILED', async () => {
    const replies = [
      { code: 451, message: '4.3.0 Temporary local problem' },
      { code: 552, message: '5.3.4 Message rejected' },
    ];
    const { server: smtp, transport: tracked } = await setup({ data: index => replies[index] });

    const first = await tracked.send(message());
    const second = await tracked.send(message({ attemptNumber: 2 }));

    expect(first).toEqual(
      expect.objectContaining({ outcome: 'RETRYABLE', reason: 'MESSAGE_TEMPORARY' })
    );
    expect(second).toEqual(
      expect.objectContaining({ outcome: 'FAILED', reason: 'MESSAGE_REJECTED' })
    );
    expect(smtp.received).toHaveLength(2);
  });

  it('classifies a refused connection as PROVIDER_UNAVAILABLE (nothing was sent)', async () => {
    const probe = await startServer();
    const closedPort = probe.port;
    await probe.close();
    transport = new TrackedEmailTransportService(configFor(closedPort));

    const result = await transport.send(message());

    expect(result).toEqual(
      expect.objectContaining({ outcome: 'PROVIDER_UNAVAILABLE', reason: 'CONNECT_FAILED' })
    );
  });

  it('classifies a connection destroyed after the message was received as UNCERTAIN and does not resend it', async () => {
    const { server: smtp, transport: tracked } = await setup({ data: () => 'destroy-after-data' });

    const result = await tracked.send(message());
    await wait(500);

    expect(result.outcome).toBe('UNCERTAIN');
    expect(smtp.received).toHaveLength(1);
  });

  it('classifies a server that closes after the message without a reply as UNCERTAIN and does not resend it', async () => {
    const { server: smtp, transport: tracked } = await setup({ data: () => 'end-after-data' });

    const result = await tracked.send(message());
    await wait(500);

    expect(result.outcome).toBe('UNCERTAIN');
    expect(smtp.received).toHaveLength(1);
  });

  it('classifies a socket timeout after the message was sent as UNCERTAIN', async () => {
    const { server: smtp, transport: tracked } = await setup({ data: () => 'hang-after-data' });

    const result = await tracked.send(message());

    expect(result).toEqual(
      expect.objectContaining({ outcome: 'UNCERTAIN', reason: 'SOCKET_TIMEOUT' })
    );
    expect(smtp.received).toHaveLength(1);
  });

  it('rejects a delivery id that could inject headers without contacting the server', async () => {
    const { server: smtp, transport: tracked } = await setup();

    const result = await tracked.send(message({ deliveryId: 'abc\r\nBcc: x@evil.test' }));

    expect(result.outcome).toBe('FAILED');
    expect(smtp.received).toHaveLength(0);
  });

  // D7 evidence. In nodemailer 8.0.10 a connection that drops while a message is assigned
  // emits 'error' before 'close', so smtp-pool fails the message instead of requeueing it.
  // The requeue branch (smtp-pool/index.js:385-455) runs only for a close with no error
  // event. These tests pin the observed behaviour of the shared default pool; the ledger
  // transport still sets maxRequeues: 0 so it cannot resend even on that branch.
  describe('observed behaviour of the default pool (no maxRequeues), for the D7 record', () => {
    for (const mode of ['destroy-after-data', 'end-after-data'] as const) {
      it(`fails without resending when the connection ends with "${mode}"`, async () => {
        server = await startServer({ data: index => (index === 0 ? mode : 'accept') });
        const pool = nodemailer.createTransport({
          pool: true,
          host: '127.0.0.1',
          port: server.port,
          secure: false,
          ignoreTLS: true,
          socketTimeout: 1200,
        });
        let outcome = 'accepted';
        try {
          await pool.sendMail({
            from: 'reports@hrms.test',
            to: 'jane.doe@example.com',
            subject: 's',
            text: 't',
          });
        } catch (error) {
          outcome = `error:${(error as { code?: string }).code ?? (error as Error).message}`;
        }
        await wait(700);
        pool.close();
        expect(outcome).toBe('error:ECONNECTION');
        expect(server.received).toHaveLength(1);
      });
    }
  });
});
