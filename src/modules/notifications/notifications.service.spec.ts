import * as crypto from 'crypto';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let configValues: Record<string, string>;
  let emailService: { sendEmail: jest.Mock };
  let prisma: any;

  beforeEach(() => {
    configValues = {
      NOTIFICATION_EMAIL_PROVIDER: 'SMTP',
      NOTIFICATION_SMS_PROVIDER: 'DISABLED',
      FCM_SERVER_KEY: '',
    };

    emailService = {
      sendEmail: jest.fn().mockResolvedValue({
        success: true,
      }),
    };

    prisma = {
      company: {
        findUnique: jest.fn(),
      },
      mobilePushToken: {
        findMany: jest.fn(),
      },
    };

    service = new NotificationsService(
      {
        get: jest.fn((key: string) => configValues[key]),
      } as any,
      emailService as any,
      prisma
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('SMS provider routing', () => {
    it('treats both TWILIO and MSG91 as enabled providers', () => {
      configValues.NOTIFICATION_SMS_PROVIDER = 'MSG91';
      expect((service as any).isSmsEnabled()).toBe(true);
      configValues.NOTIFICATION_SMS_PROVIDER = 'TWILIO';
      expect((service as any).isSmsEnabled()).toBe(true);
      configValues.NOTIFICATION_SMS_PROVIDER = 'DISABLED';
      expect((service as any).isSmsEnabled()).toBe(false);
    });

    it('routes to MSG91 (real API call) when provider is MSG91', async () => {
      configValues.NOTIFICATION_SMS_PROVIDER = 'MSG91';
      configValues.NOTIFICATION_SMS_BASE_URL = 'http://sms.test';
      configValues.MSG91_AUTH_KEY = 'auth-key';
      configValues.MSG91_SENDER_ID = 'HRMSORG';
      const fetchMock = jest
        .spyOn(global, 'fetch' as never)
        .mockResolvedValue({ ok: true, text: async () => '' } as never);

      await (service as any).sendSms('+919876543210', 'Hello');

      expect(fetchMock).toHaveBeenCalledWith(
        'http://sms.test/api/v5/flow/',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ authkey: 'auth-key' }),
        })
      );
      fetchMock.mockRestore();
    });

    it('routes to Twilio when provider is TWILIO', async () => {
      configValues.NOTIFICATION_SMS_PROVIDER = 'TWILIO';
      configValues.NOTIFICATION_SMS_BASE_URL = 'http://sms.test';
      configValues.TWILIO_ACCOUNT_SID = 'AC123';
      configValues.TWILIO_AUTH_TOKEN = 'tok';
      configValues.TWILIO_FROM_NUMBER = '+15550000000';
      const fetchMock = jest
        .spyOn(global, 'fetch' as never)
        .mockResolvedValue({ ok: true, text: async () => '' } as never);

      await (service as any).sendSms('+919876543210', 'Hello');

      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('http://sms.test/2010-04-01'),
        expect.objectContaining({ method: 'POST' })
      );
      fetchMock.mockRestore();
    });
  });

  describe('chat + APNS channels (.env driven)', () => {
    it('posts to the Slack webhook when the SLACK channel is enabled', async () => {
      prisma.company.findUnique.mockResolvedValue(null);
      configValues.SLACK_WEBHOOK_URL = 'https://hooks.slack.com/services/T/B/X';
      const fetchMock = jest
        .spyOn(global, 'fetch' as never)
        .mockResolvedValue({ ok: true, text: async () => '' } as never);

      const result = await service.sendSystemNotification({
        companyId: 'c1',
        channels: ['SLACK'],
        subject: 'Hi',
        message: 'Body',
      });

      expect(fetchMock).toHaveBeenCalledWith(
        'https://hooks.slack.com/services/T/B/X',
        expect.objectContaining({ method: 'POST' })
      );
      expect(result.slackSent).toBe(1);
      fetchMock.mockRestore();
    });

    it('posts to the Teams webhook when the TEAMS channel is enabled', async () => {
      prisma.company.findUnique.mockResolvedValue(null);
      configValues.TEAMS_WEBHOOK_URL = 'https://outlook.office.com/webhook/abc';
      const fetchMock = jest
        .spyOn(global, 'fetch' as never)
        .mockResolvedValue({ ok: true, text: async () => '' } as never);

      const result = await service.sendSystemNotification({
        companyId: 'c1',
        channels: ['TEAMS'],
        subject: 'Hi',
        message: 'Body',
      });

      expect(fetchMock).toHaveBeenCalledWith(
        'https://outlook.office.com/webhook/abc',
        expect.objectContaining({ method: 'POST' })
      );
      expect(result.teamsSent).toBe(1);
      fetchMock.mockRestore();
    });

    it('sends WhatsApp via Meta Cloud API when the WHATSAPP channel is enabled', async () => {
      prisma.company.findUnique.mockResolvedValue(null);
      configValues.WHATSAPP_PHONE_NUMBER_ID = '123456';
      configValues.WHATSAPP_ACCESS_TOKEN = 'tok';
      const fetchMock = jest
        .spyOn(global, 'fetch' as never)
        .mockResolvedValue({ ok: true, text: async () => '' } as never);

      const result = await service.sendSystemNotification({
        companyId: 'c1',
        channels: ['WHATSAPP'],
        smsRecipients: ['+919876543210'],
        subject: 'Hi',
        message: 'Body',
      });

      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('graph.facebook.com'),
        expect.objectContaining({ method: 'POST' })
      );
      expect(result.whatsappSent).toBe(1);
      fetchMock.mockRestore();
    });

    it('routes APNS-provider push tokens to the APNS sender', async () => {
      prisma.company.findUnique.mockResolvedValue(null);
      prisma.mobilePushToken.findMany.mockResolvedValue([
        { token: 'apns-token-1', provider: 'APNS' },
      ]);
      configValues.APNS_KEY_ID = 'k';
      configValues.APNS_TEAM_ID = 't';
      configValues.APNS_BUNDLE_ID = 'com.example.app';
      configValues.APNS_PRIVATE_KEY = 'key';
      const apnsSpy = jest.spyOn(service as any, 'sendApnsPush').mockResolvedValue(undefined);

      const result = await service.sendSystemNotification({
        companyId: 'c1',
        channels: ['PUSH'],
        subject: 'S',
        message: 'B',
      });

      expect(apnsSpy).toHaveBeenCalledWith('apns-token-1', expect.any(Object), expect.any(Object));
      expect(result.pushSent).toBe(1);
      apnsSpy.mockRestore();
    });

    it('builds a valid ES256 APNS provider JWT from the .env private key', () => {
      const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      configValues.APNS_KEY_ID = 'KID';
      configValues.APNS_TEAM_ID = 'TID';
      configValues.APNS_PRIVATE_KEY = pem;

      const jwt = (service as any).buildApnsProviderToken();
      const [headerPart, , signaturePart] = jwt.split('.');
      const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString());

      expect(header).toMatchObject({ alg: 'ES256', kid: 'KID', typ: 'JWT' });
      expect(signaturePart.length).toBeGreaterThan(0);
    });
  });

  it('skips delivery entirely when the notification rule is disabled', async () => {
    prisma.company.findUnique.mockResolvedValue({
      settings: {
        module25: {
          configurationManagement: {
            notificationConfiguration: {
              notificationRules: {
                DEFAULT: {
                  enabled: false,
                },
              },
            },
          },
        },
      },
    });

    const result = await service.sendSystemNotification({
      companyId: 'company-1',
      eventCode: 'leave-approved',
      emailRecipients: ['employee@example.com'],
      subject: 'Ignored',
      message: 'Ignored',
    });

    expect(result).toEqual({
      emailSent: 0,
      smsSent: 0,
      pushSent: 0,
      slackSent: 0,
      teamsSent: 0,
      whatsappSent: 0,
      errors: [],
    });
    expect(emailService.sendEmail).not.toHaveBeenCalled();
  });

  it('renders configured templates, branding, and deduplicated email recipients', async () => {
    prisma.company.findUnique.mockResolvedValue({
      settings: {
        branding: {
          primaryColor: '#0f172a',
        },
        module25: {
          configurationManagement: {
            notificationConfiguration: {
              emailTemplates: [
                {
                  code: 'WELCOME_EMPLOYEE',
                  subject: 'Welcome {{employee.name}}',
                  body: 'Hello {{employee.name}}\nYour manager is {{manager.name}}.',
                  isActive: true,
                },
              ],
              notificationRules: {
                WELCOME_EMPLOYEE: {
                  channels: ['EMAIL'],
                  emailRecipients: ['hr@example.com', 'not-an-email'],
                },
              },
            },
          },
          customization: {
            branding: {
              emailHeader: 'ACME HR',
              emailFooter: 'Need help? Reply to this email.',
              accentColor: '#2563eb',
            },
          },
        },
      },
    });

    const result = await service.sendSystemNotification({
      companyId: 'company-1',
      templateCode: 'welcome employee',
      emailRecipients: ['Alice@example.com', 'alice@example.com', 'invalid'],
      email: 'Manager@example.com',
      context: {
        employee: { name: 'Alice' },
        manager: { name: 'Dinesh' },
      },
    });

    expect(result).toEqual({
      emailSent: 3,
      smsSent: 0,
      pushSent: 0,
      slackSent: 0,
      teamsSent: 0,
      whatsappSent: 0,
      errors: [],
    });
    expect(emailService.sendEmail).toHaveBeenCalledWith({
      to: ['alice@example.com', 'manager@example.com', 'hr@example.com'],
      subject: 'Welcome Alice',
      text: 'Hello Alice\nYour manager is Dinesh.',
      html: expect.stringContaining('ACME HR'),
    });
  });

  it('reports a push-delivery error when no active recipients can be resolved', async () => {
    prisma.company.findUnique.mockResolvedValue(null);
    prisma.mobilePushToken.findMany.mockResolvedValue([]);

    const result = await service.sendSystemNotification({
      companyId: 'company-1',
      channels: ['PUSH'],
      subject: 'Payroll updated',
      message: 'Your payslip is ready.',
    });

    expect(result).toEqual({
      emailSent: 0,
      smsSent: 0,
      pushSent: 0,
      slackSent: 0,
      teamsSent: 0,
      whatsappSent: 0,
      errors: ['PUSH: No active push recipients found'],
    });
    expect(prisma.mobilePushToken.findMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
        user: {
          employee: {
            companyId: 'company-1',
          },
        },
      },
      select: {
        token: true,
        provider: true,
      },
      take: 200,
    });
  });
});
