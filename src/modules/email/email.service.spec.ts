import * as fs from 'fs';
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
});
