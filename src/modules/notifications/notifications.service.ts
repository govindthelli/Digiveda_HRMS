import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as http2 from 'http2';
import * as crypto from 'crypto';
import { PrismaService } from '../../common/prisma';
import { EmailAttachment } from '../email/interfaces/email.interface';
import { EmailService } from '../email/email.service';
import { agentDebugLog } from '../../common/debug/agent-debug-log';

type NotificationChannel = 'EMAIL' | 'SMS' | 'PUSH' | 'SLACK' | 'TEAMS' | 'WHATSAPP';
type PushProvider = 'EXPO' | 'FCM' | 'APNS';
type JsonRecord = Record<string, unknown>;

type NotificationPayload = {
  subject?: string;
  message?: string;
  emailRecipients?: string[];
  replyTo?: string;
  smsRecipients?: string[];
  email?: string;
  phone?: string;
  pushRecipients?: string[];
  channels?: NotificationChannel[];
  companyId?: string;
  context?: Record<string, unknown>;
  templateCode?: string;
  eventCode?: string;
  templateVariables?: Record<string, unknown>;
  /** Handlebars catalog key. EmailService renders it. The caller passes data, not HTML. */
  emailTemplate?: string;
  attachments?: EmailAttachment[];
  trace?: {
    event: string;
    entityType: string;
    entityId: string;
    companyId?: string;
  };
  /**
   * Who may receive this notification.
   * - DEFAULT (unset): the payload recipients plus any the company's notification rules add.
   * - PAYLOAD_ONLY: the payload recipients only. Rule recipients, the company-wide push
   *   fallback and the shared Slack/Teams webhooks are not used.
   * - ACCOUNT_ONLY: credentials such as reset links and MFA codes. Exactly one email
   *   recipient, email channel only, rule recipients ignored, and the company is never
   *   looked up from the address. A rule's enabled flag still applies.
   */
  recipientPolicy?: NotificationRecipientPolicy;
  /** BULK sends email in Bcc batches. Use it for general announcements only. */
  deliveryMode?: 'INDIVIDUAL' | 'BULK';
};

type NotificationRecipientPolicy = 'DEFAULT' | 'PAYLOAD_ONLY' | 'ACCOUNT_ONLY';

type NotificationDispatchResult = {
  emailSent: number;
  smsSent: number;
  pushSent: number;
  slackSent: number;
  teamsSent: number;
  whatsappSent: number;
  errors: string[];
};

type NotificationTemplate = {
  code: string;
  subject?: string;
  body: string;
  isActive: boolean;
};

type NotificationRule = {
  enabled: boolean;
  channels: NotificationChannel[];
  emailRecipients: string[];
  smsRecipients: string[];
  pushRecipients: string[];
};

type NotificationConfigContext = {
  emailTemplates: NotificationTemplate[];
  smsTemplates: NotificationTemplate[];
  notificationRules: JsonRecord;
  branding: JsonRecord;
  pushSettings: JsonRecord;
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private apnsJwtCache: { token: string; issuedAtSeconds: number } | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
    private readonly prisma: PrismaService
  ) {}

  async sendSystemNotification(payload: NotificationPayload): Promise<NotificationDispatchResult> {
    const accountOnly = payload.recipientPolicy === 'ACCOUNT_ONLY';
    const payloadRecipientsOnly = accountOnly || payload.recipientPolicy === 'PAYLOAD_ONLY';

    // Resolve the company (for branding/templates/rules) even when the caller omits companyId, by
    // looking it up from the recipient — so branded email chrome is not silently dropped.
    // Account-only sends never do this: the same address can exist in another tenant, whose
    // rules must not apply to this account's credentials.
    const resolvedCompanyId = accountOnly
      ? payload.companyId
      : await this.resolveNotificationCompanyId(payload);
    const configContext = resolvedCompanyId
      ? await this.getNotificationConfigContext(resolvedCompanyId)
      : null;
    const rule = this.resolveNotificationRule(
      configContext?.notificationRules || {},
      payload.eventCode || payload.templateCode
    );

    if (rule.enabled === false) {
      agentDebugLog({
        location: 'notifications.service.ts:sendSystemNotification',
        message: 'notification rule disabled',
        hypothesisId: 'C',
        data: {
          eventKey: payload.eventCode || payload.templateCode || payload.emailTemplate || 'unknown',
          companyId: resolvedCompanyId || null,
        },
      });
      return {
        emailSent: 0,
        smsSent: 0,
        pushSent: 0,
        slackSent: 0,
        teamsSent: 0,
        whatsappSent: 0,
        errors: [],
      };
    }

    const templateVariables = {
      ...(payload.context || {}),
      ...(payload.templateVariables || {}),
    };
    const channels: NotificationChannel[] = accountOnly
      ? ['EMAIL']
      : this.normalizeChannels(payload.channels || rule.channels);
    const emailContent = this.resolveChannelContent(
      'EMAIL',
      payload,
      configContext,
      templateVariables
    );
    const smsContent = this.resolveChannelContent('SMS', payload, configContext, templateVariables);
    const pushContent = this.resolveChannelContent(
      'PUSH',
      payload,
      configContext,
      templateVariables
    );

    const dedupedEmailRecipients = this.sanitizeEmails([
      ...this.collectEmailRecipients(payload),
      ...(payloadRecipientsOnly ? [] : rule.emailRecipients),
    ]);
    const dedupedSmsRecipients = this.sanitizePhones([
      ...this.collectSmsRecipients(payload),
      ...(payloadRecipientsOnly ? [] : rule.smsRecipients),
    ]);
    const explicitPushRecipients = this.sanitizePushTokens([
      ...(payload.pushRecipients ?? []),
      ...(payloadRecipientsOnly ? [] : rule.pushRecipients),
    ]);
    const errors: string[] = [];

    let emailSent = 0;
    const accountRecipientInvalid = accountOnly && dedupedEmailRecipients.length !== 1;
    if (accountRecipientInvalid) {
      errors.push('EMAIL: an account-only notification needs exactly one recipient');
    }
    const emailChannelRequested = channels.includes('EMAIL');
    const emailEnabled = this.isEmailEnabled();
    if (!emailChannelRequested || dedupedEmailRecipients.length === 0 || !emailEnabled || accountRecipientInvalid) {
      agentDebugLog({
        location: 'notifications.service.ts:sendSystemNotification',
        message: 'email dispatch skipped',
        hypothesisId: 'D',
        data: {
          eventKey: payload.eventCode || payload.templateCode || payload.emailTemplate || 'unknown',
          emailChannelRequested,
          emailEnabled,
          recipientCount: dedupedEmailRecipients.length,
          accountRecipientInvalid,
          notificationProvider: String(
            this.configService.get<string>('NOTIFICATION_EMAIL_PROVIDER') || 'SMTP'
          ),
        },
      });
    }
    if (
      emailChannelRequested &&
      dedupedEmailRecipients.length > 0 &&
      !accountRecipientInvalid &&
      emailEnabled
    ) {
      try {
        const htmlBody = this.buildEmailHtml(emailContent.body, configContext?.branding || {});
        const result = await this.emailService.sendEmail({
          to: accountOnly ? dedupedEmailRecipients[0] : dedupedEmailRecipients,
          subject: emailContent.subject,
          text: emailContent.body,
          html: htmlBody,
          ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
          ...(payload.emailTemplate
            ? { template: payload.emailTemplate, context: templateVariables }
            : {}),
          ...(payload.attachments?.length ? { attachments: payload.attachments } : {}),
          ...(payload.trace ? { trace: payload.trace } : {}),
          ...(payload.deliveryMode === 'BULK' && !accountOnly
            ? { recipientMode: 'BCC_BATCH' as const }
            : {}),
        });
        emailSent =
          typeof result.sentCount === 'number'
            ? result.sentCount
            : result.success
              ? dedupedEmailRecipients.length
              : 0;
        if (!result.success && result.error) {
          errors.push(`EMAIL: ${result.error}`);
          this.logger.error(
            `Email send failed template=${payload.emailTemplate || payload.templateCode || 'n/a'} entity=${payload.trace?.entityType || 'n/a'}:${payload.trace?.entityId || 'n/a'} companyId=${resolvedCompanyId || 'n/a'}: ${result.error}`
          );
        }
      } catch (error) {
        console.log("Hello",error.message)
        const err = error instanceof Error ? error.message : String(error);
        errors.push(`EMAIL: ${err}`);
        this.logger.error(
          `Email send threw template=${payload.emailTemplate || payload.templateCode || 'n/a'} entity=${payload.trace?.entityType || 'n/a'}:${payload.trace?.entityId || 'n/a'} companyId=${resolvedCompanyId || 'n/a'}: ${err}`
        );
      }
    }

    let smsSent = 0;
    if (channels.includes('SMS') && dedupedSmsRecipients.length > 0 && this.isSmsEnabled()) {
      for (const phone of dedupedSmsRecipients) {
        try {
          await this.sendSms(phone, `${smsContent.subject}\n${smsContent.body}`.trim());
          smsSent += 1;
        } catch (error) {
          const err = error instanceof Error ? error.message : String(error);
          errors.push(`SMS(${phone}): ${err}`);
        }
      }
    }

    let pushSent = 0;
    // Honor the company's Module 25 push notification setting: when explicitly disabled, skip push.
    const pushEnabled = configContext?.pushSettings?.enabled !== false;
    if (channels.includes('PUSH') && !pushEnabled) {
      errors.push('PUSH: Push notifications are disabled in company settings');
    }
    if (channels.includes('PUSH') && pushEnabled) {
      // With no explicit tokens, resolvePushTargets falls back to every device in the company;
      // a payload-only notification must not reach anyone it did not name.
      const targets =
        explicitPushRecipients.length > 0
          ? explicitPushRecipients.map(token => ({
              token,
              provider: this.inferPushProvider(token),
            }))
          : payloadRecipientsOnly
            ? []
            : await this.resolvePushTargets(payload);
      if (targets.length === 0) {
        errors.push('PUSH: No active push recipients found');
      } else {
        const expoTokens = targets.filter(t => t.provider === 'EXPO').map(t => t.token);
        const fcmTokens = targets.filter(t => t.provider === 'FCM').map(t => t.token);
        const apnsTokens = targets.filter(t => t.provider === 'APNS').map(t => t.token);

        if (expoTokens.length > 0) {
          try {
            const result = await this.sendExpoPush(expoTokens, pushContent);
            pushSent += result.sent;
            errors.push(...result.errors);
          } catch (error) {
            errors.push(`PUSH: ${this.errorMessage(error)}`);
          }
        }

        if (fcmTokens.length > 0) {
          if (!this.isFcmEnabled()) {
            errors.push('PUSH: FCM_SERVER_KEY is not configured for FCM tokens');
          } else {
            for (const token of fcmTokens) {
              try {
                await this.sendFcmPush(token, pushContent, payload.context || {});
                pushSent += 1;
              } catch (error) {
                errors.push(`PUSH(${token}): ${this.errorMessage(error)}`);
              }
            }
          }
        }

        if (apnsTokens.length > 0) {
          if (!this.isApnsEnabled()) {
            errors.push('PUSH: APNS credentials are not configured for APNS tokens');
          } else {
            for (const token of apnsTokens) {
              try {
                await this.sendApnsPush(token, pushContent, payload.context || {});
                pushSent += 1;
              } catch (error) {
                errors.push(`PUSH(${token}): ${this.errorMessage(error)}`);
              }
            }
          }
        }
      }
    }

    // Slack and Teams post to one webhook for the whole deployment (SLACK_WEBHOOK_URL /
    // TEAMS_WEBHOOK_URL), shared by every company and read by people the payload never named.
    // Payload-only notifications (leave approvals) skip them until webhooks are per company.
    const sharedWebhooksAllowed = !payloadRecipientsOnly;

    let slackSent = 0;
    if (channels.includes('SLACK') && sharedWebhooksAllowed && this.isSlackEnabled()) {
      try {
        await this.sendSlackMessage(`*${emailContent.subject}*\n${emailContent.body}`.trim());
        slackSent = 1;
      } catch (error) {
        errors.push(`SLACK: ${this.errorMessage(error)}`);
      }
    }

    let teamsSent = 0;
    if (channels.includes('TEAMS') && sharedWebhooksAllowed && this.isTeamsEnabled()) {
      try {
        await this.sendTeamsMessage(emailContent.subject, emailContent.body);
        teamsSent = 1;
      } catch (error) {
        errors.push(`TEAMS: ${this.errorMessage(error)}`);
      }
    }

    let whatsappSent = 0;
    if (
      channels.includes('WHATSAPP') &&
      dedupedSmsRecipients.length > 0 &&
      this.isWhatsappEnabled()
    ) {
      for (const phone of dedupedSmsRecipients) {
        try {
          await this.sendWhatsapp(phone, `${smsContent.subject}\n${smsContent.body}`.trim());
          whatsappSent += 1;
        } catch (error) {
          errors.push(`WHATSAPP(${phone}): ${this.errorMessage(error)}`);
        }
      }
    }

    const emailErrors = errors.filter(entry => String(entry).startsWith('EMAIL'));
    if (emailErrors.length > 0) {
      this.logger.warn(
        `Notification email channel issue event=${payload.emailTemplate || payload.eventCode || payload.templateCode || 'unknown'} entity=${payload.trace?.entityType || 'n/a'}:${payload.trace?.entityId || 'n/a'}: ${emailErrors.join('; ')}`
      );
    } else if (errors.length > 0) {
      this.logger.warn(`Notification dispatch completed with ${errors.length} error(s)`);
    }

    const dispatch = {
      emailSent,
      smsSent,
      pushSent,
      slackSent,
      teamsSent,
      whatsappSent,
      errors,
    };
    agentDebugLog({
      location: 'notifications.service.ts:sendSystemNotification',
      message: 'notification dispatch finished',
      hypothesisId: 'G',
      data: {
        eventKey: payload.eventCode || payload.templateCode || payload.emailTemplate || 'unknown',
        companyId: resolvedCompanyId || null,
        emailSent,
        errorSummary: errors.slice(0, 3).map(entry => String(entry).slice(0, 120)),
      },
    });
    return dispatch;
  }

  private async resolveNotificationCompanyId(
    payload: NotificationPayload
  ): Promise<string | undefined> {
    if (payload.companyId) {
      return payload.companyId;
    }
    const email = (payload.emailRecipients?.[0] || payload.email || '').trim().toLowerCase();
    if (!email) {
      return undefined;
    }
    try {
      const user = await this.prisma.user.findFirst({
        where: { email },
        select: { companyId: true, employee: { select: { companyId: true } } },
      });
      return user?.companyId || user?.employee?.companyId || undefined;
    } catch {
      return undefined;
    }
  }

  private async getNotificationConfigContext(
    companyId: string
  ): Promise<NotificationConfigContext | null> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: {
        settings: true,
      },
    });

    if (
      !company ||
      !company.settings ||
      typeof company.settings !== 'object' ||
      Array.isArray(company.settings)
    ) {
      return null;
    }

    const settings = company.settings as JsonRecord;
    const module25 = this.asRecord(settings.module25);
    const configurationManagement = this.asRecord(module25.configurationManagement);
    const notificationConfiguration = this.asRecord(
      configurationManagement.notificationConfiguration
    );
    const customization = this.asRecord(module25.customization);

    return {
      emailTemplates: this.normalizeTemplates(notificationConfiguration.emailTemplates),
      smsTemplates: this.normalizeTemplates(notificationConfiguration.smsTemplates),
      notificationRules: this.asRecord(notificationConfiguration.notificationRules),
      branding: {
        ...this.asRecord(settings.branding),
        ...this.asRecord(customization.branding),
      },
      pushSettings: this.asRecord(notificationConfiguration.pushSettings),
    };
  }

  private normalizeChannels(channels?: NotificationChannel[]): NotificationChannel[] {
    const base = Array.isArray(channels) && channels.length > 0 ? channels : ['EMAIL', 'SMS'];
    const normalized = Array.from(
      new Set(
        base.map(entry =>
          String(entry || '')
            .trim()
            .toUpperCase()
        )
      )
    );

    const valid = normalized.filter(
      (entry): entry is NotificationChannel =>
        entry === 'EMAIL' ||
        entry === 'SMS' ||
        entry === 'PUSH' ||
        entry === 'SLACK' ||
        entry === 'TEAMS' ||
        entry === 'WHATSAPP'
    );

    return valid.length > 0 ? valid : ['EMAIL', 'SMS'];
  }

  private resolveChannelContent(
    channel: NotificationChannel,
    payload: NotificationPayload,
    configContext: NotificationConfigContext | null,
    templateVariables: Record<string, unknown>
  ) {
    const templateCode = this.normalizeKey(payload.templateCode ?? payload.eventCode);
    const templates =
      channel === 'SMS' ? configContext?.smsTemplates || [] : configContext?.emailTemplates || [];
    const template = templateCode
      ? templates.find(entry => entry.isActive && entry.code === templateCode)
      : undefined;
    const subject = this.renderTemplate(
      template?.subject || payload.subject || 'HRMS Notification',
      templateVariables
    );
    const body = this.renderTemplate(template?.body || payload.message || '', templateVariables);

    return {
      subject,
      body,
    };
  }

  private resolveNotificationRule(source: JsonRecord, code?: string): NotificationRule {
    const defaults = this.findNotificationRule(source, 'DEFAULT');
    const specific = code ? this.findNotificationRule(source, code) : {};
    const merged = {
      ...defaults,
      ...specific,
    };

    return {
      enabled: merged.enabled !== false,
      channels: this.normalizeChannels(
        Array.isArray(merged.channels) ? (merged.channels as NotificationChannel[]) : undefined
      ),
      emailRecipients: this.sanitizeEmails(this.readStringArray(merged.emailRecipients)),
      smsRecipients: this.sanitizePhones(this.readStringArray(merged.smsRecipients)),
      pushRecipients: this.sanitizePushTokens(this.readStringArray(merged.pushRecipients)),
    };
  }

  private findNotificationRule(source: JsonRecord, code: string) {
    const normalizedCode = this.normalizeKey(code);
    for (const [key, value] of Object.entries(source)) {
      if (this.normalizeKey(key) === normalizedCode) {
        return this.asRecord(value);
      }
    }
    return {};
  }

  private buildEmailHtml(body: string, branding: JsonRecord) {
    const header = this.renderEmailFragment(branding.emailHeader);
    const footer = this.renderEmailFragment(branding.emailFooter);
    const primaryColor = this.readString(branding.primaryColor, '#0f172a');
    const accentColor = this.readString(branding.accentColor, '#2563eb');
    // HTML-escape the body before interpolation so script/markup in the
    // notification template or message is rendered as inert text rather than
    // executed by the recipient's mail client. Newlines are converted to <br/>
    // AFTER escaping so the inserted line breaks are preserved.
    const bodyHtml = `<p>${this.escapeHtml(String(body || '')).replace(/\n/g, '<br/>')}</p>`;

    return [
      `<div style="font-family:Arial,sans-serif;background:#f8fafc;padding:24px;color:${primaryColor};">`,
      `<div style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">`,
      header
        ? `<div style="padding:20px 24px;background:${accentColor};color:#ffffff;">${header}</div>`
        : '',
      `<div style="padding:24px;">${bodyHtml}</div>`,
      footer
        ? `<div style="padding:16px 24px;border-top:1px solid #e2e8f0;color:#64748b;">${footer}</div>`
        : '',
      `</div>`,
      `</div>`,
    ].join('');
  }

  private renderEmailFragment(value: unknown) {
    const rendered = this.readString(value, '');
    // emailHeader/emailFooter come from admin-controlled company branding JSON.
    // Escape HTML-significant characters before interpolation so stored markup
    // is not rendered verbatim (HTML/script injection into recipients' mail
    // clients); only the line-break conversion below emits markup.
    return rendered ? this.escapeHtml(rendered).replace(/\n/g, '<br/>') : '';
  }

  /**
   * Escape the five HTML-significant characters so untrusted text (notification
   * body, admin-controlled branding fragments) is rendered inert in the email
   * HTML instead of being interpreted as markup/script. Mirrors the escaping
   * convention used elsewhere in the codebase (social/employee-directory).
   */
  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');
  }

  private collectEmailRecipients(payload: NotificationPayload): string[] {
    const recipients = [...(payload.emailRecipients ?? [])];
    if (payload.email) {
      recipients.push(payload.email);
    }
    return recipients;
  }

  private collectSmsRecipients(payload: NotificationPayload): string[] {
    const recipients = [...(payload.smsRecipients ?? [])];
    if (payload.phone) {
      recipients.push(payload.phone);
    }
    return recipients;
  }

  private sanitizePushTokens(tokens: string[]): string[] {
    const deduped = new Set<string>();
    for (const raw of tokens) {
      const normalized = String(raw || '').trim();
      if (!normalized) continue;
      deduped.add(normalized);
    }
    return Array.from(deduped);
  }

  /** Infer the push provider for a bare token (Expo tokens are prefixed; others default to FCM). */
  private inferPushProvider(token: string): PushProvider {
    return token.startsWith('ExponentPushToken[') ? 'EXPO' : 'FCM';
  }

  /**
   * Resolve company push recipients carrying their stored provider (EXPO/FCM/APNS) so each
   * token is dispatched through the correct transport.
   */
  private async resolvePushTargets(
    payload: NotificationPayload
  ): Promise<Array<{ token: string; provider: PushProvider }>> {
    if (!payload.companyId) {
      return [];
    }

    const tokens = await this.prisma.mobilePushToken.findMany({
      where: {
        isActive: true,
        user: {
          employee: {
            companyId: payload.companyId,
          },
        },
      },
      select: {
        token: true,
        provider: true,
      },
      take: 200,
    });

    const result: Array<{ token: string; provider: PushProvider }> = [];
    for (const entry of tokens) {
      const [sanitized] = this.sanitizePushTokens([entry.token]);
      if (!sanitized) continue;
      const provider = String(entry.provider || '').toUpperCase();
      result.push({
        token: sanitized,
        provider:
          provider === 'APNS' || provider === 'FCM' || provider === 'EXPO'
            ? (provider as PushProvider)
            : this.inferPushProvider(sanitized),
      });
    }
    return result;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private async sendExpoPush(
    tokens: string[],
    content: { subject: string; body: string }
  ): Promise<{ sent: number; errors: string[] }> {
    const endpoint = 'https://exp.host/--/api/v2/push/send';
    const body = tokens.map(token => ({
      to: token,
      title: content.subject,
      body: content.body,
      sound: 'default',
    }));

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Expo push API error (${response.status}): ${text}`);
    }

    const parsed = (await response.json()) as {
      data?: Array<{ status?: string; message?: string }>;
      errors?: Array<{ message?: string }>;
    };

    let sent = 0;
    const errors: string[] = [];

    for (const entry of parsed.data ?? []) {
      if (entry.status === 'ok') {
        sent += 1;
      } else {
        errors.push(`PUSH: ${entry.message || 'Unknown Expo push failure'}`);
      }
    }

    for (const entry of parsed.errors ?? []) {
      errors.push(`PUSH: ${entry.message || 'Unknown Expo push error'}`);
    }

    return { sent, errors };
  }

  private isEmailEnabled(): boolean {
    const provider = String(this.configService.get<string>('NOTIFICATION_EMAIL_PROVIDER') || 'SMTP')
      .trim()
      .toUpperCase();
    return provider !== 'DISABLED';
  }

  private smsProvider(): string {
    return String(this.configService.get<string>('NOTIFICATION_SMS_PROVIDER') || 'DISABLED')
      .trim()
      .toUpperCase();
  }

  private isSmsEnabled(): boolean {
    const provider = this.smsProvider();
    return provider === 'TWILIO' || provider === 'MSG91';
  }

  /** Route an SMS to the configured provider (Twilio or MSG91). */
  private async sendSms(to: string, body: string) {
    if (this.smsProvider() === 'MSG91') {
      await this.sendMsg91Sms(to, body);
      return;
    }
    await this.sendTwilioSms(to, body);
  }

  private async sendMsg91Sms(to: string, body: string) {
    const authKey = String(this.configService.get<string>('MSG91_AUTH_KEY') || '').trim();
    const senderId = String(this.configService.get<string>('MSG91_SENDER_ID') || '').trim();
    if (!authKey || !senderId) {
      throw new Error('MSG91 credentials are not fully configured');
    }
    // MSG91 expects national numbers with country code, no leading '+'.
    const recipient = to.replace(/^\+/, '');
    const baseUrl = String(
      this.configService.get<string>('NOTIFICATION_SMS_BASE_URL') || 'https://api.msg91.com'
    )
      .trim()
      .replace(/\/+$/, '');
    const response = await fetch(`${baseUrl}/api/v5/flow/`, {
      method: 'POST',
      headers: {
        authkey: authKey,
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: senderId,
        // MSG91 flow API: a configured template/flow id carries the message body variable.
        flow_id: String(this.configService.get<string>('MSG91_FLOW_ID') || '').trim() || undefined,
        recipients: [{ mobiles: recipient, body }],
        short_url: 0,
      }),
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`MSG91 API error (${response.status}): ${text}`);
    }
  }

  private isFcmEnabled(): boolean {
    const serverKey = String(this.configService.get<string>('FCM_SERVER_KEY') || '').trim();
    return serverKey.length > 0;
  }

  private sanitizeEmails(emails: string[]): string[] {
    const regex =
      /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
    const deduped = new Set<string>();
    for (const raw of emails) {
      const normalized = String(raw || '')
        .trim()
        .toLowerCase();
      if (!normalized || !regex.test(normalized)) continue;
      deduped.add(normalized);
    }
    return Array.from(deduped);
  }

  private sanitizePhones(phones: string[]): string[] {
    const deduped = new Set<string>();
    for (const raw of phones) {
      const normalized = String(raw || '')
        .trim()
        .replace(/[^\d+]/g, '');
      if (!normalized) continue;
      const looksValid = /^\+?[1-9]\d{7,14}$/.test(normalized);
      if (!looksValid) continue;
      deduped.add(normalized.startsWith('+') ? normalized : `+${normalized}`);
    }
    return Array.from(deduped);
  }

  private async sendFcmPush(
    token: string,
    content: { subject: string; body: string },
    context: Record<string, unknown>
  ): Promise<void> {
    const serverKey = String(this.configService.get<string>('FCM_SERVER_KEY') || '').trim();
    if (!serverKey) {
      throw new Error('FCM_SERVER_KEY is not configured');
    }

    const response = await fetch('https://fcm.googleapis.com/fcm/send', {
      method: 'POST',
      headers: {
        Authorization: `key=${serverKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: token,
        notification: {
          title: content.subject,
          body: content.body,
        },
        data: context || {},
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`FCM API error (${response.status}): ${text}`);
    }

    const parsed = (await response.json()) as {
      failure?: number;
      results?: Array<{ error?: string }>;
    };

    if ((parsed.failure || 0) > 0) {
      const firstError = parsed.results?.find(entry => entry.error)?.error || 'FCM delivery failed';
      throw new Error(firstError);
    }
  }

  private async sendTwilioSms(to: string, body: string) {
    const accountSid = String(this.configService.get<string>('TWILIO_ACCOUNT_SID') || '').trim();
    const authToken = String(this.configService.get<string>('TWILIO_AUTH_TOKEN') || '').trim();
    const from = String(this.configService.get<string>('TWILIO_FROM_NUMBER') || '').trim();

    if (!accountSid || !authToken || !from) {
      throw new Error('Twilio credentials are not fully configured');
    }

    const baseUrl = String(
      this.configService.get<string>('NOTIFICATION_SMS_BASE_URL') || 'https://api.twilio.com'
    )
      .trim()
      .replace(/\/+$/, '');
    const endpoint = `${baseUrl}/2010-04-01/Accounts/${accountSid}/Messages.json`;
    const form = new URLSearchParams({
      To: to,
      From: from,
      Body: body,
    });

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Twilio API error (${response.status}): ${text}`);
    }
  }

  // ─── APNS (Apple Push) ──────────────────────────────────────────────
  private isApnsEnabled(): boolean {
    return Boolean(
      this.envValue('APNS_KEY_ID') &&
      this.envValue('APNS_TEAM_ID') &&
      this.envValue('APNS_BUNDLE_ID') &&
      this.envValue('APNS_PRIVATE_KEY')
    );
  }

  /** Build (and cache for <50 min) the APNS provider JWT signed with ES256 (no external deps). */
  private buildApnsProviderToken(): string {
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (this.apnsJwtCache && nowSeconds - this.apnsJwtCache.issuedAtSeconds < 3000) {
      return this.apnsJwtCache.token;
    }
    const keyId = this.envValue('APNS_KEY_ID');
    const teamId = this.envValue('APNS_TEAM_ID');
    // .env stores the .p8 key with literal \n escapes; restore real newlines.
    const privateKey = this.envValue('APNS_PRIVATE_KEY').replace(/\\n/g, '\n');

    const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' })).toString(
      'base64url'
    );
    const claims = Buffer.from(JSON.stringify({ iss: teamId, iat: nowSeconds })).toString(
      'base64url'
    );
    const signingInput = `${header}.${claims}`;
    // ES256 over P-256; ieee-p1363 yields the 64-byte JOSE signature APNS expects.
    const signature = crypto
      .sign('sha256', Buffer.from(signingInput as any), { key: privateKey, dsaEncoding: 'ieee-p1363' })
      .toString('base64url');
    const token = `${signingInput}.${signature}`;
    this.apnsJwtCache = { token, issuedAtSeconds: nowSeconds };
    return token;
  }

  private async sendApnsPush(
    deviceToken: string,
    content: { subject: string; body: string },
    context: Record<string, unknown>
  ): Promise<void> {
    const jwt = this.buildApnsProviderToken();
    const bundleId = this.envValue('APNS_BUNDLE_ID');
    const production = this.envValue('APNS_PRODUCTION').toLowerCase() === 'true';
    const host = production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
    const body = JSON.stringify({
      aps: { alert: { title: content.subject, body: content.body }, sound: 'default' },
      data: context || {},
    });
    await this.apnsDeliver(host, deviceToken, jwt, bundleId, body);
  }

  /** Isolated APNS HTTP/2 delivery (mockable in tests). Resolves on :status 200. */
  private apnsDeliver(
    host: string,
    deviceToken: string,
    jwt: string,
    bundleId: string,
    body: string
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const client = http2.connect(host);
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        client.close();
        err ? reject(err) : resolve();
      };
      client.on('error', finish);
      const request = client.request({
        ':method': 'POST',
        ':path': `/3/device/${deviceToken}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': bundleId,
        'apns-push-type': 'alert',
        'content-type': 'application/json',
      });
      let status = 0;
      let responseBody = '';
      request.on('response', headers => {
        status = Number(headers[':status']) || 0;
      });
      request.setEncoding('utf8');
      request.on('data', chunk => {
        responseBody += chunk;
      });
      request.on('end', () =>
        finish(status === 200 ? undefined : new Error(`APNS error (${status}): ${responseBody}`))
      );
      request.on('error', finish);
      request.write(body);
      request.end();
    });
  }

  // ─── Slack ──────────────────────────────────────────────────────────
  private isSlackEnabled(): boolean {
    return this.envValue('SLACK_WEBHOOK_URL').length > 0;
  }

  private async sendSlackMessage(text: string): Promise<void> {
    const url = this.envValue('SLACK_WEBHOOK_URL');
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Slack API error (${response.status}): ${errorText}`);
    }
  }

  // ─── Microsoft Teams ────────────────────────────────────────────────
  private isTeamsEnabled(): boolean {
    return this.envValue('TEAMS_WEBHOOK_URL').length > 0;
  }

  private async sendTeamsMessage(subject: string, text: string): Promise<void> {
    const url = this.envValue('TEAMS_WEBHOOK_URL');
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        '@type': 'MessageCard',
        '@context': 'http://schema.org/extensions',
        summary: subject || 'HRMS Notification',
        title: subject || 'HRMS Notification',
        text,
      }),
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Teams API error (${response.status}): ${errorText}`);
    }
  }

  // ─── WhatsApp Business (Meta Cloud API) ─────────────────────────────
  private isWhatsappEnabled(): boolean {
    return Boolean(
      this.envValue('WHATSAPP_PHONE_NUMBER_ID') && this.envValue('WHATSAPP_ACCESS_TOKEN')
    );
  }

  private async sendWhatsapp(to: string, body: string): Promise<void> {
    const phoneNumberId = this.envValue('WHATSAPP_PHONE_NUMBER_ID');
    const accessToken = this.envValue('WHATSAPP_ACCESS_TOKEN');
    const apiVersion = this.envValue('WHATSAPP_API_VERSION') || 'v19.0';
    const recipient = to.replace(/^\+/, '');
    const response = await fetch(
      `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: recipient,
          type: 'text',
          text: { body },
        }),
      }
    );
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`WhatsApp API error (${response.status}): ${errorText}`);
    }
  }

  /** Read a raw environment-driven config value (trimmed). All channel providers are .env-driven. */
  private envValue(key: string): string {
    return String(this.configService.get<string>(key) || '').trim();
  }

  private normalizeTemplates(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as NotificationTemplate[];
    }

    return value
      .map(entry => this.asRecord(entry))
      .map(entry => ({
        code: this.normalizeKey(this.readString(entry.code, '')),
        subject: this.readString(entry.subject, '') || undefined,
        body: this.readString(entry.body, ''),
        isActive: entry.isActive !== false,
      }))
      .filter(entry => entry.code && entry.body);
  }

  private renderTemplate(template: string, variables: Record<string, unknown>) {
    return String(template || '').replace(
      /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g,
      (_, token: string) => {
        const value = token.split('.').reduce<unknown>((acc, key) => {
          if (!acc || typeof acc !== 'object' || Array.isArray(acc)) {
            return undefined;
          }
          return (acc as JsonRecord)[key];
        }, variables);

        return value === undefined || value === null ? '' : String(value);
      }
    );
  }

  private normalizeKey(value?: string | null) {
    return String(value || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_');
  }

  private readString(value: unknown, fallback = '') {
    if (typeof value !== 'string') {
      return fallback;
    }
    return value.trim();
  }

  private readStringArray(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as string[];
    }
    return value.map(entry => String(entry || '').trim()).filter(entry => entry.length > 0);
  }

  private asRecord(value: unknown): JsonRecord {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as JsonRecord;
  }
}
