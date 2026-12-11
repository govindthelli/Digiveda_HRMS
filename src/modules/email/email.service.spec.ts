import * as fs from 'fs';
import * as path from 'path';
import * as handlebars from 'handlebars';
import * as nodemailer from 'nodemailer';
import { EmailService } from './email.service';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
  readdirSync: jest.fn(),
  readFileSync: jest.fn(),
}));

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));

describe('EmailService', () => {
  let service: EmailService;
  let configService: { get: jest.Mock; getOrThrow: jest.Mock };
  let transporter: { verify: jest.Mock; sendMail: jest.Mock };
  let prisma: any;

  beforeEach(() => {
    jest.clearAllMocks();

    configService = {
      get: jest.fn((key: string, fallback: any) => {
        const values: Record<string, any> = {
          'email.provider': 'SMTP',
          'email.smtp.host': 'smtp.test.local',
          'email.smtp.port': 2525,
          'email.smtp.secure': false,
          'email.smtp.user': 'user',
          'email.smtp.pass': 'pass',
          'email.from.name': 'HRMS',
          'email.from.email': 'noreply@test.local',
          'email.maxRetryAttempts': 2,
          'email.enableQueue': true,
          'email.templatesPath': './templates',
        };
        return key in values ? values[key] : fallback;
      }),
      getOrThrow: jest.fn((key: string) => {
        const value = configService.get(key, undefined);
        if (value === undefined) {
          throw new Error(`Missing config value for ${key}`);
        }
        return value;
      }),
    };

    prisma = {
      emailContentTemplate: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
      },
      emailOutboxJob: {
        create: jest.fn().mockResolvedValue({ id: 'job-1' }),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn(),
        update: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };

    transporter = {
      verify: jest.fn().mockResolvedValue(true),
      sendMail: jest.fn().mockResolvedValue({ messageId: 'm-1' }),
    };

    (nodemailer.createTransport as jest.Mock).mockReturnValue(transporter);
    service = new EmailService(configService as any, prisma);

    const fsMock = fs as unknown as {
      existsSync: jest.Mock;
      readdirSync: jest.Mock;
      readFileSync: jest.Mock;
    };
    fsMock.existsSync.mockReset();
    fsMock.readdirSync.mockReset();
    fsMock.readFileSync.mockReset();
  });

  it('initializes transporter and loads templates on module init', async () => {
    const initSpy = jest
      .spyOn(service as any, 'initializeTransporter')
      .mockResolvedValue(undefined);
    const loadSpy = jest.spyOn(service as any, 'loadTemplates').mockResolvedValue(undefined);

    await service.onModuleInit();

    expect(initSpy).toHaveBeenCalledTimes(1);
    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  it('initializes transporter from config and verifies connection', async () => {
    await (service as any).initializeTransporter();

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.test.local',
        port: 2525,
        secure: false,
        auth: { user: 'user', pass: 'pass' },
      })
    );
    expect(transporter.verify).toHaveBeenCalledTimes(1);
  });

  it('builds a SendGrid SMTP transport when provider is SENDGRID', async () => {
    configService.get.mockImplementation((key: string, fallback: any) => {
      const values: Record<string, any> = {
        'email.provider': 'SENDGRID',
        'email.sendgrid.apiKey': 'SG.test-key',
        'email.smtp.host': 'smtp.test.local',
        'email.smtp.port': 2525,
        'email.smtp.secure': false,
        'email.smtp.user': 'user',
        'email.smtp.pass': 'pass',
        'email.from.name': 'HRMS',
        'email.from.email': 'noreply@test.local',
      };
      return key in values ? values[key] : fallback;
    });

    await (service as any).initializeTransporter();

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.sendgrid.net',
        port: 587,
        auth: { user: 'apikey', pass: 'SG.test-key' },
      })
    );
  });

  it('builds an AWS SES SMTP transport (region-derived host) when provider is AWS_SES', async () => {
    configService.get.mockImplementation((key: string, fallback: any) => {
      const values: Record<string, any> = {
        'email.provider': 'AWS_SES',
        'email.ses.region': 'eu-west-1',
        'email.ses.user': 'ses-user',
        'email.ses.pass': 'ses-pass',
        'email.smtp.host': 'smtp.test.local',
        'email.smtp.port': 2525,
        'email.smtp.secure': false,
        'email.smtp.user': 'user',
        'email.smtp.pass': 'pass',
        'email.from.name': 'HRMS',
        'email.from.email': 'noreply@test.local',
      };
      return key in values ? values[key] : fallback;
    });

    await (service as any).initializeTransporter();

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'email-smtp.eu-west-1.amazonaws.com',
        port: 587,
        auth: { user: 'ses-user', pass: 'ses-pass' },
      })
    );
  });

  it('loads templates and registers handlebars helpers', async () => {
    const fsMock = fs as unknown as {
      existsSync: jest.Mock;
      readdirSync: jest.Mock;
      readFileSync: jest.Mock;
    };
    fsMock.existsSync.mockReturnValue(true);
    fsMock.readdirSync.mockReturnValue(['welcome.hbs'] as any);
    fsMock.readFileSync.mockReturnValue('<h1>Hello {{name}}</h1>' as any);
    const registerHelperSpy = jest.spyOn(handlebars, 'registerHelper');

    await (service as any).loadTemplates();

    expect(registerHelperSpy).toHaveBeenCalledWith('formatDate', expect.any(Function));
    expect((service as any).templates.size).toBe(1);
  });

  it('returns error when transporter is not initialized', async () => {
    (service as any).transporter = null;

    const result = await service.sendEmail({
      to: 'a@test.local',
      subject: 'Hello',
      html: '<p>Hi</p>',
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('not initialized');
  });

  it('records a delivery trace without attachment bytes', async () => {
    (service as any).transporter = transporter;
    const pdf = Buffer.from('%PDF-1.4 secret letter');
    const result = await service.sendEmail({
      to: 'ada@example.com',
      subject: 'Offer released',
      text: 'Joining date: 2026-04-01',
      attachments: [{ filename: 'offer-letter.pdf', content: pdf, contentType: 'application/pdf' }],
      trace: { event: 'offer-released', entityType: 'offer', entityId: 'offer-1', companyId: 'c1' },
    });

    expect(result.success).toBe(true);
    const stored = prisma.emailOutboxJob.create.mock.calls[0][0].data;
    expect(stored.status).toBe('SENT');
    expect(stored.providerMessageId).toBe('m-1');
    expect(stored.payload.event).toBe('offer-released');
    expect(stored.payload.entityId).toBe('offer-1');
    expect(JSON.stringify(stored.payload)).not.toContain('%PDF');
    expect(stored.payload.attachments).toBeUndefined();
    expect(stored.payload.delivery).toBe('direct');
    expect(stored.payload.requiresOfferPdf).toBe(false);
  });

  it('redacts candidate action tokens from stored delivery trace context', async () => {
    (service as any).transporter = transporter;

    await service.sendEmail({
      to: 'ada@example.com',
      subject: 'Interview invitation',
      text: 'Choose a time',
      context: {
        selfScheduleUrl: 'https://hrms.example.com/interviews/self-schedule?token=secret-token',
        nested: { refreshToken: 'refresh-secret' },
      },
      trace: {
        event: 'interview-scheduled:candidate',
        entityType: 'interview',
        entityId: 'iv-1',
      },
    });

    const context = prisma.emailOutboxJob.create.mock.calls[0][0].data.payload.context;
    expect(context.selfScheduleUrl).toContain('token=[REDACTED]');
    expect(context.nested.refreshToken).toBe('[REDACTED]');
    expect(JSON.stringify(context)).not.toContain('secret-token');
    expect(JSON.stringify(context)).not.toContain('refresh-secret');
  });

  it('records a failed send instead of treating it as sent', async () => {
    (service as any).transporter = transporter;
    transporter.sendMail.mockRejectedValue(new Error('smtp down'));
    const result = await service.sendEmail({
      to: 'ada@example.com',
      subject: 'Interview',
      text: 'Tomorrow',
      trace: { event: 'interview-scheduled', entityType: 'interview', entityId: 'iv-1' },
    });

    expect(result.success).toBe(false);
    expect(prisma.emailOutboxJob.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED', errorMessage: expect.stringContaining('smtp down') }),
      })
    );
  });

  it('queues email durably in the database', async () => {
    const id = await service.queueEmail(
      {
        to: 'a@test.local',
        subject: 'Queued',
        html: '<p>Queued</p>',
      },
      'company-1'
    );

    expect(id).toBe('job-1');
    expect(prisma.emailOutboxJob.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          subject: 'Queued',
          status: 'PENDING',
        }),
      })
    );
  });

  it('rejects queueEmail when durable queue is disabled', async () => {
    configService.get.mockImplementation((key: string, fallback: any) => {
      if (key === 'email.enableQueue') return false;
      return fallback;
    });
    configService.getOrThrow.mockImplementation((key: string) => configService.get(key, undefined));

    await expect(service.queueEmail({ to: 'a@test.local', subject: 'Queued' })).rejects.toThrow(
      'Durable email queue is disabled'
    );
  });

  it('processes a pending durable outbox email successfully', async () => {
    prisma.emailOutboxJob.findMany.mockResolvedValue([{ id: 'job-1', createdAt: new Date() }]);
    prisma.emailOutboxJob.findUnique.mockResolvedValue({
      id: 'job-1',
      attempts: 1,
      maxAttempts: 2,
      payload: { to: 'a@test.local', subject: 'Queued', html: '<p>Queued</p>' },
    });
    jest.spyOn(service, 'sendEmail').mockResolvedValue({
      success: true,
      messageId: 'provider-1',
      timestamp: new Date(),
    });

    const result = await service.processPendingQueue(5);

    expect(result.sent).toBe(1);
    expect(prisma.emailOutboxJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-1' },
        data: expect.objectContaining({ status: 'SENT' }),
      })
    );
  });

  describe('recipient privacy', () => {
    const sentMails = () => transporter.sendMail.mock.calls.map(([mail]) => mail);
    const addressesIn = (value: unknown): string[] =>
      (Array.isArray(value) ? value : value ? [value] : []).map((entry: any) =>
        String(typeof entry === 'string' ? entry : entry.address).toLowerCase()
      );

    beforeEach(() => {
      (service as any).transporter = transporter;
    });

    it('sends one message to a single recipient, unchanged', async () => {
      const result = await service.sendEmail({ to: 'a@test.local', subject: 'Hi', text: 'x' });

      expect(transporter.sendMail).toHaveBeenCalledTimes(1);
      expect(sentMails()[0]).toEqual(expect.objectContaining({ to: 'a@test.local' }));
      expect(sentMails()[0].cc).toBeUndefined();
      expect(sentMails()[0].bcc).toBeUndefined();
      expect(result).toEqual(
        expect.objectContaining({ success: true, recipientCount: 1, sentCount: 1 })
      );
    });

    it('sends each of several recipients their own message, so nobody sees another address', async () => {
      const result = await service.sendEmail({
        to: ['a@test.local', 'B@test.local', 'a@TEST.local'],
        cc: { name: 'Carol', email: 'c@test.local' },
        bcc: 'b@test.local',
        subject: 'Leave approved',
        text: 'x',
      });

      const mails = sentMails();
      expect(mails).toHaveLength(3);
      for (const mail of mails) {
        expect(addressesIn(mail.to)).toHaveLength(1);
        expect(mail.cc).toBeUndefined();
        expect(mail.bcc).toBeUndefined();
      }
      expect(mails.flatMap(mail => addressesIn(mail.to)).sort()).toEqual([
        'a@test.local',
        'b@test.local',
        'c@test.local',
      ]);
      expect(result).toEqual(
        expect.objectContaining({ success: true, recipientCount: 3, sentCount: 3 })
      );
    });

    it('splits a comma-separated address string into separate messages', async () => {
      await service.sendEmail({ to: 'a@test.local, Bob <b@test.local>', subject: 'Hi' });

      expect(sentMails().map(mail => addressesIn(mail.to))).toEqual([
        ['a@test.local'],
        ['b@test.local'],
      ]);
    });

    it('uses Bcc batches of 50 for announcements, with only the sender in To', async () => {
      const recipients = Array.from({ length: 120 }, (_, index) => `user${index}@test.local`);

      const result = await service.sendEmail({
        to: recipients,
        subject: 'Company announcement',
        recipientMode: 'BCC_BATCH',
      });

      const mails = sentMails();
      expect(mails.map(mail => (mail.bcc as unknown[]).length)).toEqual([50, 50, 20]);
      for (const mail of mails) {
        expect(addressesIn(mail.to)).toEqual(['noreply@test.local']);
        expect(mail.cc).toBeUndefined();
      }
      expect(mails.flatMap(mail => addressesIn(mail.bcc)).sort()).toEqual([...recipients].sort());
      expect(result).toEqual(
        expect.objectContaining({ success: true, recipientCount: 120, sentCount: 120 })
      );
    });

    it('never batches into Bcc unless asked', async () => {
      const recipients = Array.from({ length: 60 }, (_, index) => `user${index}@test.local`);

      await service.sendEmail({ to: recipients, subject: 'Interview scheduled' });

      expect(transporter.sendMail).toHaveBeenCalledTimes(60);
      expect(sentMails().every(mail => mail.bcc === undefined)).toBe(true);
    });

    it('reports a partial failure with the delivered count', async () => {
      transporter.sendMail
        .mockResolvedValueOnce({ messageId: 'm-1' })
        .mockRejectedValueOnce(new Error('mailbox unavailable'))
        .mockResolvedValueOnce({ messageId: 'm-3' });

      const result = await service.sendEmail({
        to: ['a@test.local', 'b@test.local', 'c@test.local'],
        subject: 'Hi',
      });

      expect(result.success).toBe(false);
      expect(result.sentCount).toBe(2);
      expect(result.recipientCount).toBe(3);
      expect(result.error).toContain('1 of 3 recipient(s) failed: mailbox unavailable');
      expect(result.messageId).toBe('m-1');
    });

    it('fails without sending when there is no recipient', async () => {
      const result = await service.sendEmail({ to: [], subject: 'Hi' });

      expect(result.success).toBe(false);
      expect(result.error).toContain('No email recipients');
      expect(transporter.sendMail).not.toHaveBeenCalled();
    });

    it('names the recipients whose message failed', async () => {
      transporter.sendMail
        .mockResolvedValueOnce({ messageId: 'm-1' })
        .mockRejectedValueOnce(new Error('mailbox unavailable'));

      const result = await service.sendEmail({ to: ['a@test.local', 'B@test.local'], subject: 'Hi' });

      expect(result.failedRecipients).toEqual(['b@test.local']);
      expect(result.sentCount).toBe(1);
    });

    it('counts only the Bcc addresses the provider accepted, not the whole batch', async () => {
      const recipients = Array.from({ length: 120 }, (_, index) => `user${index}@test.local`);
      const refused = new Set(['user7@test.local', 'user99@test.local']);
      // SMTP accepts the message, lists the sender (the batch's To) as accepted, and
      // reports the refused Bcc addresses in `rejected`.
      transporter.sendMail.mockImplementation(async (mail: any) => {
        const bcc = (mail.bcc as string[]).map(address => address.toLowerCase());
        return {
          messageId: `m-${bcc[0]}`,
          accepted: ['noreply@test.local', ...bcc.filter(address => !refused.has(address))],
          rejected: bcc.filter(address => refused.has(address)),
        };
      });

      const result = await service.sendEmail({
        to: recipients,
        subject: 'Company announcement',
        recipientMode: 'BCC_BATCH',
      });

      expect(transporter.sendMail).toHaveBeenCalledTimes(3);
      expect(result.success).toBe(false);
      expect(result.recipientCount).toBe(120);
      expect(result.sentCount).toBe(118);
      expect(result.failedRecipients).toEqual(['user7@test.local', 'user99@test.local']);
      expect(result.error).toBe('2 of 120 recipient(s) failed: rejected by the mail provider');
    });

    it('uses the rejected list when the provider does not report an accepted list', async () => {
      transporter.sendMail.mockResolvedValue({ messageId: 'm-1', rejected: ['B@test.local'] });

      const result = await service.sendEmail({
        to: ['a@test.local', 'b@test.local', 'c@test.local'],
        subject: 'Announcement',
        recipientMode: 'BCC_BATCH',
      });

      expect(result.sentCount).toBe(2);
      expect(result.failedRecipients).toEqual(['b@test.local']);
    });

    it('a fully accepted Bcc batch does not count the sender as a recipient', async () => {
      transporter.sendMail.mockImplementation(async (mail: any) => ({
        messageId: 'm-1',
        accepted: ['noreply@test.local', ...(mail.bcc as string[])],
        rejected: [],
      }));

      const result = await service.sendEmail({
        to: ['a@test.local', 'b@test.local'],
        subject: 'Announcement',
        recipientMode: 'BCC_BATCH',
      });

      expect(result).toEqual(
        expect.objectContaining({ success: true, recipientCount: 2, sentCount: 2, failedRecipients: [] })
      );
    });
  });

  it('reattaches a rebuilt offer PDF and updates the same outbox row', async () => {
    const pdf = Buffer.from('%PDF-1.4 offer');
    prisma.emailOutboxJob.findMany.mockResolvedValue([{ id: 'job-offer', createdAt: new Date() }]);
    prisma.emailOutboxJob.updateMany.mockResolvedValue({ count: 1 });
    prisma.emailOutboxJob.findUnique.mockResolvedValue({
      id: 'job-offer',
      attempts: 1,
      maxAttempts: 3,
      payload: {
        to: ['ada@example.com'],
        subject: 'Offer released',
        template: 'offer-released',
        event: 'offer-released',
        entityId: 'offer-1',
        delivery: 'direct',
      },
    });
    const send = jest.spyOn(service, 'sendEmail').mockResolvedValue({
      success: true,
      messageId: 'provider-offer',
      timestamp: new Date(),
    });

    const result = await service.processPendingQueue(5, {
      rebuildOfferAttachment: async () => ({
        filename: 'offer-letter.pdf',
        content: pdf,
        contentType: 'application/pdf',
      }),
    });

    expect(result.sent).toBe(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        skipTrace: true,
        attachments: [expect.objectContaining({ filename: 'offer-letter.pdf', content: pdf })],
      })
    );
    expect(prisma.emailOutboxJob.create).not.toHaveBeenCalled();
    expect(prisma.emailOutboxJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-offer' },
        data: expect.objectContaining({ status: 'SENT', providerMessageId: 'provider-offer' }),
      })
    );
  });

  it('fails an offer retry without sending when the offer cannot be rebuilt', async () => {
    prisma.emailOutboxJob.findMany.mockResolvedValue([{ id: 'job-offer', createdAt: new Date() }]);
    prisma.emailOutboxJob.updateMany.mockResolvedValue({ count: 1 });
    prisma.emailOutboxJob.findUnique.mockResolvedValue({
      id: 'job-offer',
      attempts: 2,
      maxAttempts: 3,
      payload: {
        to: ['ada@example.com'],
        subject: 'Offer released',
        template: 'offer-released',
        entityId: 'missing-offer',
      },
    });
    const send = jest.spyOn(service, 'sendEmail');

    const result = await service.processPendingQueue(5, {
      rebuildOfferAttachment: async () => null,
    });

    expect(send).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
    expect(prisma.emailOutboxJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-offer' },
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: expect.stringContaining('missing-offer'),
        }),
      })
    );
  });

  it('marks a failed durable outbox email for retry', async () => {
    prisma.emailOutboxJob.findMany.mockResolvedValue([{ id: 'job-2', createdAt: new Date() }]);
    prisma.emailOutboxJob.findUnique.mockResolvedValue({
      id: 'job-2',
      attempts: 1,
      maxAttempts: 3,
      payload: { to: 'a@test.local', subject: 'Retry me' },
    });
    jest.spyOn(service, 'sendEmail').mockResolvedValue({
      success: false,
      error: 'smtp down',
      timestamp: new Date(),
    });

    const result = await service.processPendingQueue(5);

    expect(result.retried).toBe(1);
    expect(prisma.emailOutboxJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-2' },
        data: expect.objectContaining({ status: 'RETRY' }),
      })
    );
  });

  it('verifies SMTP without sending or returning credentials', async () => {
    const verify = jest.spyOn(service, 'testConnection').mockResolvedValue(true);
    const send = jest.spyOn(service, 'sendEmail');

    const result = await service.verifyAdminConnection('actor-1');

    expect(verify).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      check: 'connection',
      message: 'SMTP connection verified. No message was sent.',
    });
    expect(JSON.stringify(result)).not.toMatch(/pass|apiKey|SG\./i);
  });

  it('reports a failed SMTP verify without credentials', async () => {
    jest.spyOn(service, 'testConnection').mockResolvedValue(false);

    const result = await service.verifyAdminConnection('actor-1');

    expect(result.ok).toBe(false);
    expect(result.check).toBe('connection');
    expect(result.message).toContain('No message was sent');
    expect(JSON.stringify(result)).not.toContain('pass');
  });

  it('reports an SMTP verify timeout without credentials', async () => {
    configService.get.mockImplementation((key: string, fallback: any) => {
      if (key === 'email.verifyTimeoutMs') return 20;
      const values: Record<string, any> = {
        'email.provider': 'SMTP',
        'email.smtp.host': 'smtp.test.local',
        'email.smtp.port': 2525,
        'email.smtp.secure': false,
        'email.smtp.user': 'user',
        'email.smtp.pass': 'pass',
        'email.from.name': 'HRMS',
        'email.from.email': 'noreply@test.local',
        'email.maxRetryAttempts': 2,
        'email.enableQueue': true,
        'email.templatesPath': './templates',
      };
      return key in values ? values[key] : fallback;
    });
    jest.spyOn(service, 'testConnection').mockReturnValue(new Promise(() => undefined));

    const result = await service.verifyAdminConnection('actor-1');

    expect(result.ok).toBe(false);
    expect(result.message).toBe('SMTP connection timed out. No message was sent.');
    expect(JSON.stringify(result)).not.toContain('pass');
  });

  it('sends the test message only to the account email and not through the queue', async () => {
    const send = jest.spyOn(service, 'sendEmail').mockResolvedValue({
      success: true,
      messageId: 'm-test',
      timestamp: new Date(),
    });
    const queue = jest.spyOn(service, 'queueEmail');

    const result = await service.sendAdminTest('actor-1', 'admin@test.local');

    expect(queue).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'admin@test.local',
        subject: 'HRMS Email Configuration Test',
      })
    );
    expect(result.check).toBe('send');
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain('admin@test.local');
    expect(JSON.stringify(result)).not.toContain('m-test');
  });

  it('hides SMTP rejection details from the test-send response', async () => {
    jest.spyOn(service, 'sendEmail').mockResolvedValue({
      success: false,
      error: '535 auth failed password=secret-pass',
      timestamp: new Date(),
    });

    const result = await service.sendAdminTest('actor-1', 'admin@test.local');

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('secret-pass');
    expect(JSON.stringify(result)).not.toContain('535');
  });

  it('refuses a test send when the account has no email', async () => {
    const send = jest.spyOn(service, 'sendEmail');
    await expect(service.sendAdminTest('actor-1', '  ')).rejects.toThrow(
      'Your account has no email address'
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('escapes HTML and rejects a template that is missing required variables', async () => {
    (service as any).templates.set(
      'interview-scheduled',
      handlebars.compile('<p>{{candidateName}}</p>')
    );

    await expect(
      service.renderTemplate('interview-scheduled', { candidateName: 'Ada' })
    ).rejects.toThrow('missing required variables: jobTitle, interviewDate, interviewTime, interviewerName');

    const html = await service.renderTemplate('interview-scheduled', {
      candidateName: '<script>',
      jobTitle: 'Engineer',
      interviewDate: '2026-12-01',
      interviewTime: '09:00 UTC',
      interviewerName: 'Grace',
    });
    expect(html).toBe('<p>&lt;script&gt;</p>');
    expect(html).not.toContain('<script>');
  });

  it('renders an active catalog row instead of the file', async () => {
    prisma.emailContentTemplate.findUnique.mockResolvedValue({
      isActive: true,
      subject: 'Hello {jobTitle}',
      htmlContent: '<p>{{candidateName}}</p>',
      variables: ['candidateName'],
    });

    const html = await service.renderTemplate('interview-scheduled', { candidateName: 'Ada' });

    expect(html).toBe('<p>Ada</p>');
  });

  it('keeps the active legacy interview override from replacing the professional template key', async () => {
    (service as any).templates.set(
      'interview-candidate',
      handlebars.compile('<p>{{emailHeading}} {{meetingLink}} {{calendarEventUrl}}</p>')
    );
    prisma.emailContentTemplate.findUnique.mockImplementation(
      async ({ where }: { where: { templateKey: string } }) =>
        where.templateKey === 'interview-scheduled'
          ? {
              isActive: true,
              subject: 'Legacy interview',
              htmlContent: '<p>legacy override</p>',
              variables: ['candidateName'],
            }
          : null
    );

    const html = await service.renderTemplate('interview-candidate', {
      candidateName: 'Ada',
      jobTitle: 'Engineer',
      interviewRound: 'Technical',
      interviewDate: 'Friday, December 18, 2026',
      startTime: '10:00 AM',
      endTime: '10:45 AM',
      timeZone: 'Asia/Kolkata',
      durationMinutes: 45,
      interviewMode: 'Online – Google Meet',
      interviewerName: 'Grace',
      companyName: 'Acme',
      emailHeading: 'Interview confirmed',
      emailIntro: 'Confirmed details',
      meetingLink: 'https://meet.google.com/test',
      calendarEventUrl: 'https://calendar.google.com/event',
    });

    expect(html).toContain('Interview confirmed');
    expect(html).toContain('https://meet.google.com/test');
    expect(html).not.toContain('legacy override');
  });

  it('uses the application file when the catalog row is inactive', async () => {
    (service as any).templates.set(
      'application-received',
      handlebars.compile('<p>{{candidateName}} {{jobTitle}}</p>')
    );
    prisma.emailContentTemplate.findUnique.mockResolvedValue({
      isActive: false,
      htmlContent: '<p>override</p>',
      variables: ['candidateName', 'jobTitle'],
    });
    await expect(
      service.renderTemplate('application-received', { candidateName: 'Ada', jobTitle: 'Engineer' })
    ).resolves.toBe('<p>Ada Engineer</p>');
  });

  it('renders birthday and system notification files while their catalog rows are inactive', async () => {
    const realFs = jest.requireActual('fs') as typeof fs;
    const fsMock = fs as unknown as { existsSync: jest.Mock; readdirSync: jest.Mock; readFileSync: jest.Mock };
    fsMock.existsSync.mockReturnValue(true);
    fsMock.readdirSync.mockReturnValue(['birthday-wish.hbs', 'system-notification.hbs']);
    fsMock.readFileSync.mockImplementation((filePath: string) =>
      realFs.readFileSync(path.join(__dirname, 'templates', path.basename(filePath)), 'utf8')
    );
    await (service as any).loadTemplates();
    prisma.emailContentTemplate.findUnique.mockResolvedValue({
      isActive: false,
      htmlContent: '<p>catalog</p>',
      variables: ['name'],
    });

    const birthdayHtml = await service.renderTemplate('birthday-wish', {
      name: 'Ada Lovelace',
      firstName: 'Ada',
    });
    expect(birthdayHtml).toContain('Ada Lovelace');
    expect(birthdayHtml).not.toContain('catalog');

    const noticeHtml = await service.renderTemplate('system-notification', {
      subject: 'Probation Periods Ending Soon',
      message: '2 employee(s) have probation ending in 7 days',
      employees: [{ name: 'Jane Smith', code: 'E001', endDate: '2026-12-08' }],
    });
    expect(noticeHtml).toContain('Jane Smith');
    expect(noticeHtml).toContain('E001');
    expect(noticeHtml).not.toContain('catalog');
  });

  it('uses an activated catalog row instead of the birthday file', async () => {
    (service as any).templates.set('birthday-wish', handlebars.compile('<p>file {{name}}</p>'));
    prisma.emailContentTemplate.findUnique.mockResolvedValue({
      isActive: true,
      subject: 'Happy Birthday {name}!',
      htmlContent: '<p>catalog {{name}}</p>',
      variables: ['name'],
    });

    await expect(service.renderTemplate('birthday-wish', { name: 'Ada' })).resolves.toBe(
      '<p>catalog Ada</p>'
    );
  });

  it('uses the file template when the catalog table is missing', async () => {
    (service as any).templates.set('welcome', handlebars.compile('<p>{{name}}</p>'));
    prisma.emailContentTemplate.findUnique.mockRejectedValue({ code: 'P2021' });

    await expect(
      service.renderTemplate('welcome', {
        name: 'Ada',
        companyName: 'HRMS',
        email: 'ada@example.com',
        employeeCode: 'EMP-001',
      })
    ).resolves.toBe('<p>Ada</p>');
  });

  it('rejects invalid Handlebars and empty HTML before saving', async () => {
    await expect(
      service.createContentTemplate({
        templateKey: 'custom-note',
        templateName: 'Custom',
        subject: 'Hello',
        htmlContent: '{{#if',
        variables: [],
      })
    ).rejects.toThrow('not valid Handlebars');

    prisma.emailContentTemplate.findUnique.mockResolvedValue({
      templateKey: 'welcome',
      subject: 'Welcome',
      htmlContent: '<p>Hi</p>',
      isActive: false,
      variables: [],
    });
    await expect(service.updateContentTemplate('welcome', { htmlContent: '   ' })).rejects.toThrow(
      'empty HTML'
    );
  });

  it('previews a template without sending and reports missing variables', async () => {
    (service as any).templates.set('welcome', handlebars.compile('<p>{{name}}</p>'));
    const send = jest.spyOn(service, 'sendEmail');

    const preview = await service.previewContentTemplate('welcome');

    expect(send).not.toHaveBeenCalled();
    expect(preview.subject).toContain('HRMS');
    expect(preview.html).toContain('Ada Lovelace');
    expect(JSON.stringify(preview)).not.toMatch(/smtp|password|templates\\/i);

    await expect(
      service.previewContentTemplate('welcome', { name: 'Ada' })
    ).rejects.toThrow('missing required variables');
  });
});
