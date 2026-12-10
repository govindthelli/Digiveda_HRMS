import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { SendMailOptions, SentMessageInfo, Transporter } from 'nodemailer';
import type SMTPPool from 'nodemailer/lib/smtp-pool';
import {
  classifySmtpError,
  maskEmailAddress,
  maskEmailAddresses,
  SmtpFailureClassification,
} from './smtp-error-classifier';

/**
 * One message to one recipient, sent through the delivery-ledger transport.
 * `deliveryId` is written to the X-HRMS-Delivery-Id header so provider logs and future
 * webhook events can be matched to the ledger row. Do not rely on Message-ID: Amazon SES
 * replaces it.
 */
export interface TrackedEmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
  deliveryId: string;
  attemptNumber: number;
}

export type TrackedSendResult =
  | {
      outcome: 'ACCEPTED';
      /** Message-ID header nodemailer generated. SES may replace it. */
      messageIdHeader?: string;
      /** Provider id parsed from the 250 reply when the provider includes one. */
      providerMessageId?: string;
      /** The 250 reply, truncated, email addresses masked. */
      providerResponse?: string;
    }
  | (SmtpFailureClassification & { messageIdHeader?: string });

const HEADER_TOKEN = /^[A-Za-z0-9-]{1,64}$/;
const DEFAULT_CONNECTION_TIMEOUT_MS = 30_000;
const DEFAULT_GREETING_TIMEOUT_MS = 30_000;
const DEFAULT_SOCKET_TIMEOUT_MS = 120_000;

function readPositiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * SMTP options for the ledger transport. Same provider resolution as EmailService, plus:
 * - maxRequeues: 0, so the pool never resends a message on its own after a connection drop
 *   (nodemailer requeues without limit when this is unset);
 * - explicit timeouts, so one SMTP call always ends well inside the 10-minute delivery lease.
 * EmailService and every other email path keep their current transport unchanged (D7).
 */
/** nodemailer's typings omit maxRequeues; lib/smtp-pool/index.js reads it (line 413). */
export type LedgerPoolOptions = SMTPPool.Options & { maxRequeues: number };

export function buildTrackedTransportOptions(config: ConfigService): LedgerPoolOptions {
  const provider = String(config.get<string>('email.provider') || 'SMTP')
    .trim()
    .toUpperCase();
  const smtpUser = String(config.get<string>('email.smtp.user') || '');
  const smtpPass = String(config.get<string>('email.smtp.pass') || '');
  const common = {
    pool: true as const,
    maxConnections: 2,
    maxMessages: 100,
    maxRequeues: 0,
    connectionTimeout: readPositiveInt(
      config.get('SCHEDULED_REPORT_SMTP_CONNECTION_TIMEOUT_MS'),
      DEFAULT_CONNECTION_TIMEOUT_MS
    ),
    greetingTimeout: readPositiveInt(
      config.get('SCHEDULED_REPORT_SMTP_GREETING_TIMEOUT_MS'),
      DEFAULT_GREETING_TIMEOUT_MS
    ),
    socketTimeout: readPositiveInt(
      config.get('SCHEDULED_REPORT_SMTP_SOCKET_TIMEOUT_MS'),
      DEFAULT_SOCKET_TIMEOUT_MS
    ),
  };
  const auth = (user: string, pass: string) => (user ? { auth: { user, pass } } : {});

  if (provider === 'GMAIL') {
    const user = String(config.get<string>('email.gmail.user') || smtpUser);
    const pass = String(config.get<string>('email.gmail.appPassword') || smtpPass);
    return { ...common, service: 'gmail', ...auth(user, pass) };
  }
  if (provider === 'SENDGRID') {
    const apiKey = String(config.get<string>('email.sendgrid.apiKey') || smtpPass);
    return {
      ...common,
      host: 'smtp.sendgrid.net',
      port: 587,
      secure: false,
      auth: { user: 'apikey', pass: apiKey },
    };
  }
  if (provider === 'AWS_SES' || provider === 'SES') {
    const region = String(config.get<string>('email.ses.region') || 'us-east-1');
    const host = String(
      config.get<string>('email.ses.host') || `email-smtp.${region}.amazonaws.com`
    );
    const user = String(config.get<string>('email.ses.user') || smtpUser);
    const pass = String(config.get<string>('email.ses.pass') || smtpPass);
    return { ...common, host, port: 587, secure: false, ...auth(user, pass) };
  }
  return {
    ...common,
    host: config.get<string>('email.smtp.host'),
    port: Number(config.get('email.smtp.port')),
    secure: config.get<boolean>('email.smtp.secure') === true,
    ...auth(smtpUser, smtpPass),
  };
}

/** Pulls a provider id out of a 250 reply, e.g. SES "250 Ok <id>" or Postfix "queued as <id>". */
export function parseProviderMessageId(response: unknown): string | undefined {
  if (typeof response !== 'string') return undefined;
  const queued = response.match(/queued as\s+<?([A-Za-z0-9._@-]{4,200})>?/i);
  if (queued) return queued[1];
  const ses = response.match(/^250\s+Ok\s+([0-9a-f][0-9a-f-]{20,200})\s*$/i);
  if (ses) return ses[1];
  return undefined;
}

@Injectable()
export class TrackedEmailTransportService implements OnModuleDestroy {
  private readonly logger = new Logger(TrackedEmailTransportService.name);
  private transporter: Transporter<SentMessageInfo> | null = null;

  constructor(private readonly config: ConfigService) {}

  async onModuleDestroy() {
    this.transporter?.close();
    this.transporter = null;
  }

  /** Never throws. Every failure comes back classified. */
  async send(message: TrackedEmailMessage): Promise<TrackedSendResult> {
    if (!HEADER_TOKEN.test(message.deliveryId)) {
      return {
        ...classifySmtpError({ code: 'EENVELOPE', command: 'API', message: 'Invalid delivery id' }),
      };
    }

    let transporter: Transporter<SentMessageInfo>;
    try {
      transporter = this.getTransporter();
    } catch (error) {
      this.logger.error(
        `Delivery-ledger email transport unavailable: ${maskEmailAddresses(
          error instanceof Error ? error.message : String(error)
        )}`
      );
      return classifySmtpError({
        code: 'EMAIL_TRANSPORT_UNAVAILABLE',
        message: error instanceof Error ? error.message : String(error),
      });
    }

    const mail: SendMailOptions = {
      from: {
        name: String(this.config.get<string>('email.from.name') || 'HRMS'),
        address: String(this.config.get<string>('email.from.email') || ''),
      },
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      attachments: message.attachments,
      headers: {
        'X-HRMS-Delivery-Id': message.deliveryId,
        'X-HRMS-Delivery-Attempt': String(message.attemptNumber),
      },
    };

    try {
      const info = (await transporter.sendMail(mail)) as {
        messageId?: string;
        response?: string;
        accepted?: Array<string | { address?: string }>;
        rejected?: Array<string | { address?: string }>;
        rejectedErrors?: unknown[];
      };
      const accepted = (info.accepted || []).map(entry =>
        String(typeof entry === 'string' ? entry : entry?.address || '').toLowerCase()
      );
      if (!accepted.includes(message.to.trim().toLowerCase())) {
        // The provider answered 250 for the session but refused this recipient.
        const rejection = Array.isArray(info.rejectedErrors) ? info.rejectedErrors[0] : undefined;
        return {
          ...classifySmtpError(
            rejection ?? {
              code: 'EENVELOPE',
              command: 'RCPT TO',
              message: 'Recipient was not accepted',
            }
          ),
          messageIdHeader: info.messageId,
        };
      }
      return {
        outcome: 'ACCEPTED',
        messageIdHeader: info.messageId,
        providerMessageId: parseProviderMessageId(info.response),
        providerResponse:
          typeof info.response === 'string'
            ? maskEmailAddresses(info.response).slice(0, 300)
            : undefined,
      };
    } catch (error) {
      const classification = classifySmtpError(error);
      this.logger.warn(
        JSON.stringify({
          event: 'scheduled_report_delivery.smtp_error',
          deliveryId: message.deliveryId,
          attempt: message.attemptNumber,
          recipient: maskEmailAddress(message.to),
          outcome: classification.outcome,
          reason: classification.reason,
          errorCode: classification.errorCode,
          smtpResponseCode: classification.smtpResponseCode ?? null,
        })
      );
      return classification;
    }
  }

  private getTransporter(): Transporter<SentMessageInfo> {
    if (this.transporter) return this.transporter;
    const options = buildTrackedTransportOptions(this.config);
    if (!('service' in options && options.service) && !options.host) {
      throw new Error('SMTP host is not configured for the delivery-ledger transport');
    }
    this.transporter = nodemailer.createTransport(options);
    return this.transporter;
  }
}
