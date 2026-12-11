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

  describe('recipient policies', () => {
    /** Company rules that try to copy every notification, and auth codes in particular, elsewhere. */
    const hostileRules = {
      DEFAULT: {
        channels: ['EMAIL', 'SMS', 'SLACK', 'TEAMS', 'PUSH'],
        emailRecipients: ['hr-copy@example.com'],
        smsRecipients: ['+15550000001'],
        pushRecipients: ['ExponentPushToken[rule-device]'],
      },
      AUTH_PASSWORD_RESET: { emailRecipients: ['attacker@evil.test'] },
      AUTH_MFA_CODE: { emailRecipients: ['attacker@evil.test'], channels: ['EMAIL', 'SLACK'] },
      LEAVE: { emailRecipients: ['leave-copies@example.com'] },
    };
    const settingsWith = (notificationRules: Record<string, unknown>) => ({
      settings: {
        module25: {
          configurationManagement: { notificationConfiguration: { notificationRules } },
        },
      },
    });
    let smsSpy: jest.SpyInstance;
    let slackSpy: jest.SpyInstance;
    let teamsSpy: jest.SpyInstance;
    let expoSpy: jest.SpyInstance;

    beforeEach(() => {
      configValues.NOTIFICATION_SMS_PROVIDER = 'TWILIO';
      configValues.SLACK_WEBHOOK_URL = 'https://hooks.slack.test/T000';
      configValues.TEAMS_WEBHOOK_URL = 'https://teams.test/hook';
      prisma.user = { findFirst: jest.fn().mockResolvedValue({ companyId: 'other-tenant' }) };
      prisma.company.findUnique.mockResolvedValue(settingsWith(hostileRules));
      prisma.mobilePushToken.findMany.mockResolvedValue([
        { token: 'ExponentPushToken[everyone]', provider: 'EXPO' },
      ]);
      smsSpy = jest.spyOn(service as any, 'sendSms').mockResolvedValue(undefined);
      slackSpy = jest.spyOn(service as any, 'sendSlackMessage').mockResolvedValue(undefined);
      teamsSpy = jest.spyOn(service as any, 'sendTeamsMessage').mockResolvedValue(undefined);
      expoSpy = jest
        .spyOn(service as any, 'sendExpoPush')
        .mockResolvedValue({ sent: 1, errors: [] });
    });

    it.each(['AUTH_PASSWORD_RESET', 'AUTH_MFA_CODE'])(
      'admin rules cannot add recipients or channels to %s',
      async templateCode => {
        const result = await service.sendSystemNotification({
          channels: ['EMAIL'],
          emailRecipients: ['User@Example.com'],
          companyId: 'company-1',
          recipientPolicy: 'ACCOUNT_ONLY',
          templateCode,
          subject: 'Reset your HRMS password',
          message: 'Secret link or code',
        });

        expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
        expect(emailService.sendEmail).toHaveBeenCalledWith(
          expect.objectContaining({ to: 'user@example.com' })
        );
        expect(emailService.sendEmail.mock.calls[0][0]).not.toHaveProperty('recipientMode');
        expect(smsSpy).not.toHaveBeenCalled();
        expect(slackSpy).not.toHaveBeenCalled();
        expect(teamsSpy).not.toHaveBeenCalled();
        expect(expoSpy).not.toHaveBeenCalled();
        expect(result.emailSent).toBe(1);
      }
    );

    it('rule recipients still apply to ordinary notifications (existing behaviour)', async () => {
      await service.sendSystemNotification({
        companyId: 'company-1',
        channels: ['EMAIL'],
        emailRecipients: ['user@example.com'],
        subject: 'Policy reminder',
        message: 'Please read the policy.',
      });

      expect(emailService.sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: ['user@example.com', 'hr-copy@example.com'] })
      );
    });

    it('refuses an account-only send addressed to more than one person', async () => {
      const result = await service.sendSystemNotification({
        emailRecipients: ['user@example.com', 'someone-else@example.com'],
        companyId: 'company-1',
        recipientPolicy: 'ACCOUNT_ONLY',
        templateCode: 'AUTH_MFA_CODE',
        subject: 'Your code',
        message: 'ABCD2345',
      });

      expect(emailService.sendEmail).not.toHaveBeenCalled();
      expect(result.emailSent).toBe(0);
      expect(result.errors).toContain(
        'EMAIL: an account-only notification needs exactly one recipient'
      );
    });

    it('never infers the company from the address for an account-only send', async () => {
      await service.sendSystemNotification({
        emailRecipients: ['user@example.com'],
        recipientPolicy: 'ACCOUNT_ONLY',
        templateCode: 'AUTH_PASSWORD_RESET',
        subject: 'Reset',
        message: 'Link',
      });

      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(prisma.company.findUnique).not.toHaveBeenCalled();
      expect(emailService.sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'user@example.com' })
      );
    });

    it('keeps the enabled flag: a disabled reset rule still sends nothing', async () => {
      prisma.company.findUnique.mockResolvedValue(
        settingsWith({ AUTH_PASSWORD_RESET: { enabled: false } })
      );

      const result = await service.sendSystemNotification({
        emailRecipients: ['user@example.com'],
        companyId: 'company-1',
        recipientPolicy: 'ACCOUNT_ONLY',
        templateCode: 'AUTH_PASSWORD_RESET',
        subject: 'Reset',
        message: 'Link',
      });

      expect(emailService.sendEmail).not.toHaveBeenCalled();
      expect(result.emailSent).toBe(0);
    });

    it('PAYLOAD_ONLY drops rule recipients and the company-wide push fallback', async () => {
      await service.sendSystemNotification({
        companyId: 'company-1',
        eventCode: 'LEAVE',
        emailRecipients: ['employee@example.com', 'approver@example.com'],
        smsRecipients: ['+15550000002'],
        recipientPolicy: 'PAYLOAD_ONLY',
        subject: 'Leave approved',
        message: 'Approved',
      });

      expect(emailService.sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: ['employee@example.com', 'approver@example.com'] })
      );
      expect(smsSpy).toHaveBeenCalledTimes(1);
      expect(smsSpy).toHaveBeenCalledWith('+15550000002', expect.any(String));
      expect(prisma.mobilePushToken.findMany).not.toHaveBeenCalled();
      expect(expoSpy).not.toHaveBeenCalled();
    });

    it('PAYLOAD_ONLY never posts to the shared Slack or Teams webhook, even when a rule asks for it', async () => {
      const result = await service.sendSystemNotification({
        companyId: 'company-1',
        channels: ['EMAIL', 'SLACK', 'TEAMS'],
        emailRecipients: ['employee@example.com'],
        recipientPolicy: 'PAYLOAD_ONLY',
        subject: 'Leave Approved (Sick Leave)',
        message: "Asha Rao's leave has been approved.",
      });

      expect(slackSpy).not.toHaveBeenCalled();
      expect(teamsSpy).not.toHaveBeenCalled();
      expect(result.slackSent).toBe(0);
      expect(result.teamsSent).toBe(0);
      expect(emailService.sendEmail).toHaveBeenCalledTimes(1);
    });

    it('other notifications still post to Slack and Teams when a rule enables them (unchanged)', async () => {
      const result = await service.sendSystemNotification({
        companyId: 'company-1',
        channels: ['SLACK', 'TEAMS'],
        subject: 'Payroll run approved',
        message: 'October payroll is approved.',
      });

      expect(slackSpy).toHaveBeenCalledTimes(1);
      expect(teamsSpy).toHaveBeenCalledTimes(1);
      expect(result.slackSent).toBe(1);
      expect(result.teamsSent).toBe(1);
    });

    it('asks for Bcc batches only when the caller marks the send as BULK', async () => {
      await service.sendSystemNotification({
        companyId: 'company-1',
        channels: ['EMAIL'],
        emailRecipients: ['a@example.com', 'b@example.com'],
        recipientPolicy: 'PAYLOAD_ONLY',
        deliveryMode: 'BULK',
        subject: 'Announcement',
        message: 'Office closed on Friday',
      });

      expect(emailService.sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({ recipientMode: 'BCC_BATCH' })
      );
    });

    it('passes an explicit recruitment reply-to address to EmailService', async () => {
      await service.sendSystemNotification({
        companyId: 'company-1',
        channels: ['EMAIL'],
        emailRecipients: ['candidate@example.com'],
        recipientPolicy: 'PAYLOAD_ONLY',
        replyTo: 'recruitment@example.com',
        subject: 'Interview confirmed',
        message: 'Details',
      });

      expect(emailService.sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: ['candidate@example.com'],
          replyTo: 'recruitment@example.com',
        })
      );
    });

    it('counts only the recipients the provider accepted', async () => {
      emailService.sendEmail.mockResolvedValue({
        success: false,
        sentCount: 1,
        recipientCount: 2,
        error: '1 of 2 recipient(s) failed: mailbox unavailable',
      });

      const result = await service.sendSystemNotification({
        companyId: 'company-1',
        channels: ['EMAIL'],
        emailRecipients: ['a@example.com', 'b@example.com'],
        recipientPolicy: 'PAYLOAD_ONLY',
        subject: 'Interview scheduled',
        message: 'Details',
      });

      expect(result.emailSent).toBe(1);
      expect(result.errors).toContain('EMAIL: 1 of 2 recipient(s) failed: mailbox unavailable');
    });
  });
});
