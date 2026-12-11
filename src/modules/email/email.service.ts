import { randomUUID } from 'crypto';
import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { trace } from '@opentelemetry/api';
import * as nodemailer from 'nodemailer';
import type { SendMailOptions, Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import * as fs from 'fs';
import * as path from 'path';
import * as handlebars from 'handlebars';
import addressparser from 'nodemailer/lib/addressparser';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  DEFAULT_APP_LOCALE,
  formatLocaleCurrency,
  formatLocaleDate,
  normalizeLocaleCode,
  normalizeOptionalCurrencyCode,
} from '../../common/utils/locale.util';
import {
  EmailAttachment,
  EmailOptions,
  EmailRecipientMode,
  EmailSendResult,
  SMTPConfig,
  EmailTemplateType,
} from './interfaces/email.interface';
import { withActiveSpan } from '../../common/observability/tracing.util';
import { agentDebugLog } from '../../common/debug/agent-debug-log';
import { redactFeedToken } from '../../common/utils/redact-feed-token';

type SerializedEmailAttachment = {
  filename: string;
  content?: string;
  path?: string;
  contentType?: string;
  encoding?: string;
  isBase64?: boolean;
};

type EmailQueueSummary = {
  pending: number;
  processing: number;
  sent: number;
  failed: number;
};

export type EmailAdminCheckResult = {
  ok: boolean;
  check: 'connection' | 'send';
  message: string;
};

export type EmailContentTemplateInput = {
  templateKey: string;
  templateName: string;
  subject: string;
  htmlContent: string;
  description?: string;
  variables: string[];
  isActive?: boolean;
};

const FILE_TEMPLATE_VARIABLES: Record<string, string[]> = {
  welcome: ['name', 'companyName', 'email', 'employeeCode'],
  'password-reset': ['name', 'resetLink', 'expiryHours', 'companyName'],
  'leave-approval': [
    'employeeName',
    'leaveType',
    'startDate',
    'endDate',
    'numberOfDays',
    'approverName',
    'companyName',
  ],
  'interview-candidate': [
    'candidateName',
    'jobTitle',
    'interviewRound',
    'interviewDate',
    'startTime',
    'endTime',
    'timeZone',
    'durationMinutes',
    'interviewMode',
    'interviewerName',
    'companyName',
    'emailHeading',
    'emailIntro',
  ],
  'interview-panel': [
    'candidateName',
    'jobTitle',
    'interviewRound',
    'interviewDate',
    'startTime',
    'endTime',
    'timeZone',
    'durationMinutes',
    'interviewMode',
    'interviewerName',
    'companyName',
    'emailHeading',
    'emailIntro',
  ],
  'interview-scheduled': [
    'candidateName',
    'jobTitle',
    'interviewDate',
    'interviewTime',
    'interviewerName',
  ],
  'interview-rescheduled': [
    'candidateName',
    'jobTitle',
    'interviewDate',
    'interviewTime',
    'interviewerName',
  ],
  'interview-cancelled': ['candidateName', 'jobTitle', 'interviewDate', 'interviewerName'],
  'interview-reminder': [
    'candidateName',
    'jobTitle',
    'interviewDate',
    'interviewTime',
    'interviewerName',
  ],
  'application-received': ['candidateName', 'jobTitle'],
  'offer-released': ['candidateName', 'jobTitle', 'joiningDate'],
  'offer-accepted': ['candidateName', 'jobTitle', 'joiningDate'],
  'birthday-wish': ['name'],
  'system-notification': ['subject', 'message'],
};

const PROTECTED_TEMPLATE_KEYS = new Set([
  'welcome',
  'password-reset',
  'leave-approval',
  'interview-candidate',
  'interview-panel',
  'interview-scheduled',
  'interview-rescheduled',
  'interview-cancelled',
  'interview-reminder',
  'application-received',
  'offer-released',
  'offer-accepted',
  'birthday-wish',
  'system-notification',
]);

/** A nodemailer address: bare email or display name plus email. */
type MailAddress = string | { name: string; address: string };

/** Bcc batch size for announcements. AWS SES accepts at most 50 recipients per message. */
const BCC_BATCH_SIZE = 50;

const tracer = trace.getTracer('hrms-api');

@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
  private contentTableMissing = false;
  private transporter: Transporter | null = null;
  private templates = new Map<string, handlebars.TemplateDelegate<Record<string, unknown>>>();

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService
  ) {}

  async onModuleInit() {
    await this.initializeTransporter();
    await this.loadTemplates();

    if (this.isQueueRequested()) {
      this.logger.log(
        'EMAIL_ENABLE_QUEUE is enabled. Durable database-backed email outbox is active.'
      );
    }
  }

  private async initializeTransporter(): Promise<void> {
    try {
      const provider = String(this.configService.get<string>('email.provider') || 'SMTP')
        .trim()
        .toUpperCase();
      const config: SMTPConfig = {
        host: this.configService.getOrThrow<string>('email.smtp.host'),
        port: this.configService.getOrThrow<number>('email.smtp.port'),
        secure: this.configService.getOrThrow<boolean>('email.smtp.secure'),
        auth: {
          user: this.configService.getOrThrow<string>('email.smtp.user'),
          pass: this.configService.getOrThrow<string>('email.smtp.pass'),
        },
        from: {
          name: this.configService.getOrThrow<string>('email.from.name'),
          email: this.configService.getOrThrow<string>('email.from.email'),
        },
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
      };

      if (provider === 'GMAIL') {
        const gmailUser =
          this.configService.get<string>('email.gmail.user') ||
          this.configService.getOrThrow<string>('email.smtp.user');
        const gmailPassword =
          this.configService.get<string>('email.gmail.appPassword') ||
          this.configService.getOrThrow<string>('email.smtp.pass');

        const gmailTransport = {
          service: 'gmail',
          auth: {
            user: gmailUser,
            pass: gmailPassword,
          },
          pool: config.pool,
          maxConnections: config.maxConnections,
          maxMessages: config.maxMessages,
        } as SMTPTransport.Options;

        this.transporter = nodemailer.createTransport(gmailTransport);
      } else if (provider === 'SENDGRID') {
        // SendGrid via its SMTP relay: user is the literal 'apikey', pass is the API key.
        const apiKey =
          this.configService.get<string>('email.sendgrid.apiKey') ||
          this.configService.getOrThrow<string>('email.smtp.pass');
        this.transporter = nodemailer.createTransport({
          host: 'smtp.sendgrid.net',
          port: 587,
          secure: false,
          auth: { user: 'apikey', pass: apiKey },
          pool: config.pool,
          maxConnections: config.maxConnections,
          maxMessages: config.maxMessages,
        } as SMTPTransport.Options);
      } else if (provider === 'AWS_SES' || provider === 'SES') {
        // AWS SES via its SMTP interface (SES SMTP credentials, region-derived host).
        const region = this.configService.get<string>('email.ses.region') || 'us-east-1';
        const host =
          this.configService.get<string>('email.ses.host') || `email-smtp.${region}.amazonaws.com`;
        const sesUser =
          this.configService.get<string>('email.ses.user') ||
          this.configService.getOrThrow<string>('email.smtp.user');
        const sesPass =
          this.configService.get<string>('email.ses.pass') ||
          this.configService.getOrThrow<string>('email.smtp.pass');
        this.transporter = nodemailer.createTransport({
          host,
          port: 587,
          secure: false,
          auth: { user: sesUser, pass: sesPass },
          pool: config.pool,
          maxConnections: config.maxConnections,
          maxMessages: config.maxMessages,
        } as SMTPTransport.Options);
      } else {
        const smtpTransport = {
          host: config.host,
          port: config.port,
          secure: config.secure,
          auth: config.auth,
          pool: config.pool,
          maxConnections: config.maxConnections,
          maxMessages: config.maxMessages,
        } as SMTPTransport.Options;

        this.transporter = nodemailer.createTransport(smtpTransport);
      }

      const transporter = this.transporter;
      if (!transporter) {
        throw new Error('Email transporter could not be created');
      }
      await transporter.verify();
      this.logger.log(`Email service initialized successfully (provider: ${provider})`);
      agentDebugLog({
        location: 'email.service.ts:initializeTransporter',
        message: 'email transporter initialized',
        hypothesisId: 'B',
        data: {
          provider,
          transporterReady: true,
          smtpHost: this.configService.get<string>('email.smtp.host'),
        },
      });
    } catch (error: unknown) {
      this.logger.error('Failed to initialize email service', this.getErrorStack(error));
      this.logSmtpAuthDiagnostics('transporter_init_failed', this.getErrorMessage(error));
      const err = error as { code?: string; message?: string };
      agentDebugLog({
        location: 'email.service.ts:initializeTransporter',
        message: 'email transporter init failed',
        hypothesisId: 'B',
        data: {
          provider: String(this.configService.get<string>('email.provider') || 'SMTP'),
          transporterReady: Boolean(this.transporter),
          errorCode: err?.code || 'unknown',
          errorMessage: err?.message?.slice(0, 160) || 'unknown',
        },
      });
    }
  }

  private resolveTemplatesDirectory(): string | null {
    const configured = this.configService.getOrThrow<string>('email.templatesPath');
    const candidates = [
      path.resolve(__dirname, configured),
      path.resolve(process.cwd(), configured),
      path.resolve(process.cwd(), 'src/modules/email/templates'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  private async loadTemplates(): Promise<void> {
    try {
      const templatesPath = this.resolveTemplatesDirectory();

      if (!templatesPath) {
        this.logger.warn('Templates directory not found for configured email template paths');
        agentDebugLog({
          location: 'email.service.ts:loadTemplates',
          message: 'templates directory missing',
          hypothesisId: 'F',
          data: { loadedCount: 0 },
        });
        return;
      }

      const templateFiles = fs
        .readdirSync(templatesPath)
        .filter(file => file.endsWith('.hbs') || file.endsWith('.html'));

      for (const file of templateFiles) {
        const templateName = path.parse(file).name;
        const templateContent = fs.readFileSync(path.join(templatesPath, file), 'utf-8');
        this.templates.set(templateName, handlebars.compile(templateContent));
      }

      this.registerHandlebarsHelpers();
      agentDebugLog({
        location: 'email.service.ts:loadTemplates',
        message: 'templates loaded',
        hypothesisId: 'F',
        data: { templatesPath, loadedCount: this.templates.size },
      });
    } catch (error: unknown) {
      this.logger.error('Failed to load email templates', this.getErrorStack(error));
    }
  }

  private registerHandlebarsHelpers(): void {
    handlebars.registerHelper('formatDate', function (this: Record<string, unknown>, date: Date) {
      const context = this as Record<string, unknown>;
      const locale = normalizeLocaleCode(
        typeof context.locale === 'string'
          ? context.locale
          : typeof context.language === 'string'
            ? context.language
            : DEFAULT_APP_LOCALE,
        DEFAULT_APP_LOCALE
      );
      return formatLocaleDate(date, locale, undefined, DEFAULT_APP_LOCALE);
    });
    handlebars.registerHelper(
      'formatCurrency',
      function (this: Record<string, unknown>, amount: number, currency?: string) {
        const context = this as Record<string, unknown>;
        const locale = normalizeLocaleCode(
          typeof context.locale === 'string'
            ? context.locale
            : typeof context.language === 'string'
              ? context.language
              : DEFAULT_APP_LOCALE,
          DEFAULT_APP_LOCALE
        );
        const resolvedCurrency = normalizeOptionalCurrencyCode(
          currency ??
            (typeof context.currency === 'string'
              ? context.currency
              : typeof context.currencyCode === 'string'
                ? context.currencyCode
                : typeof context.companyCurrency === 'string'
                  ? context.companyCurrency
                  : undefined)
        );
        return formatLocaleCurrency(
          amount,
          locale,
          resolvedCurrency,
          undefined,
          DEFAULT_APP_LOCALE
        );
      }
    );
    handlebars.registerHelper('eq', (a: unknown, b: unknown) => a === b);
    handlebars.registerHelper('gt', (a: number, b: number) => a > b);
    handlebars.registerHelper('lt', (a: number, b: number) => a < b);
  }

  /**
   * Sends to every distinct address in to, cc and bcc without exposing one recipient to
   * another: one message per address, or Bcc batches when `recipientMode` is BCC_BATCH.
   */
  async sendEmail(options: EmailOptions): Promise<EmailSendResult> {
    return withActiveSpan(tracer, 'email.send', async span => {
      span.setAttribute('email.has_template', Boolean(options.template));
      span.setAttribute('email.has_attachments', Boolean(options.attachments?.length));

      try {
        if (!this.transporter) {
          agentDebugLog({
            location: 'email.service.ts:sendEmail',
            message: 'send blocked - no transporter',
            hypothesisId: 'B',
            data: { template: options.template || null },
          });
          throw new Error('Email transporter not initialized');
        }

        let html = options.html;
        const text = options.text;

        if (options.template) {
          html = await this.renderTemplate(options.template, options.context || {});
        }

        const from = {
          name: this.configService.getOrThrow<string>('email.from.name'),
          address: this.configService.getOrThrow<string>('email.from.email'),
        };
        const recipients = this.collectRecipients(options);
        if (recipients.length === 0) {
          throw new Error('No email recipients defined');
        }

        const baseMail: SendMailOptions = {
          from,
          subject: options.subject,
          text,
          html,
          attachments: options.attachments,
          replyTo: options.replyTo,
          priority: options.priority,
          headers: options.headers,
        };
        const messages = this.buildRecipientMessages(baseMail, from, recipients, options.recipientMode);
        span.setAttribute('email.recipient_count', recipients.length);
        span.setAttribute('email.message_count', messages.length);

        this.logSmtpAuthOnSendStart(options.template, recipients.length);

        const transporter = this.transporter;
        const outcomes = await Promise.allSettled(
          messages.map(message => transporter.sendMail(message.mail))
        );

        let sentCount = 0;
        const failedRecipients: string[] = [];
        let messageId: string | undefined;
        let firstError: string | undefined;
        outcomes.forEach((outcome, index) => {
          const intended = messages[index].recipients;
          if (outcome.status === 'fulfilled') {
            // A provider can accept a message but reject some of its recipients (it lists
            // them in info.rejected). Count only the addresses it accepted.
            const accepted = this.acceptedRecipients(intended, outcome.value);
            sentCount += accepted.length;
            failedRecipients.push(...intended.filter(address => !accepted.includes(address)));
            messageId = messageId ?? outcome.value?.messageId;
            this.logger.log(`Email sent successfully: ${outcome.value?.messageId}`);
            return;
          }
          failedRecipients.push(...intended);
          firstError = firstError ?? this.getErrorMessage(outcome.reason);
          this.logger.error('Failed to send email', this.getErrorStack(outcome.reason));
          this.logSmtpAuthDiagnostics('send_recipient_failed', firstError);
        });
        span.setAttribute('email.message_id_present', Boolean(messageId));

        const success = sentCount === recipients.length;
        const failureReason = firstError ?? 'rejected by the mail provider';
        if (!success) {
          this.logSmtpAuthDiagnostics('send_partial_or_total_failure', failureReason);
        }
        const result = {
          success,
          messageId,
          ...(success
            ? {}
            : {
                error:
                  recipients.length === 1
                    ? failureReason
                    : `${recipients.length - sentCount} of ${recipients.length} recipient(s) failed: ${failureReason}`,
              }),
          timestamp: new Date(),
          recipientCount: recipients.length,
          sentCount,
          failedRecipients,
        };
        await this.recordDeliveryTrace(options, result);
        agentDebugLog({
          location: 'email.service.ts:sendEmail',
          message: 'send completed',
          hypothesisId: 'A',
          data: {
            template: options.template || null,
            recipientCount: recipients.length,
            sentCount: result.sentCount,
            success: result.success,
            error: result.success ? undefined : String(result.error || '').slice(0, 160),
          },
        });
        return result;
      } catch (error: unknown) {
        this.logger.error('Failed to send email', this.getErrorStack(error));
        this.logSmtpAuthDiagnostics('send_threw', this.getErrorMessage(error));
        const result = {
          success: false,
          error: this.getErrorMessage(error),
          timestamp: new Date(),
        };
        await this.recordDeliveryTrace(options, result);
        agentDebugLog({
          location: 'email.service.ts:sendEmail',
          message: 'send threw',
          hypothesisId: 'F',
          data: {
            template: options.template || null,
            success: false,
            error: String(result.error || '').slice(0, 160),
          },
        });
        return result;
      }
    });
  }

  async queueEmail(options: EmailOptions, companyId?: string): Promise<string> {
    return withActiveSpan(tracer, 'email.queue', async span => {
      span.setAttribute('email.company_id_present', Boolean(companyId));
      span.setAttribute('email.has_template', Boolean(options.template));

      if (!this.isQueueRequested()) {
        throw new Error(
          'Durable email queue is disabled. Enable EMAIL_ENABLE_QUEUE or send synchronously.'
        );
      }

      const job = await this.prisma.emailOutboxJob.create({
        data: {
          companyId,
          subject: options.subject,
          payload: this.serializeEmailOptions(options),
          status: 'PENDING',
          maxAttempts: this.configService.getOrThrow<number>('email.maxRetryAttempts'),
          nextAttemptAt: new Date(),
        },
        select: { id: true },
      });

      span.setAttribute('email.outbox_job_id', job.id);
      this.logger.log(`Queued durable email job ${job.id}`);
      return job.id;
    });
  }

  async processPendingQueue(
    limit = 20,
    hooks?: {
      rebuildOfferAttachment?: (offerId: string) => Promise<EmailAttachment | null>;
    }
  ) {
    return withActiveSpan(tracer, 'email.outbox.process', async span => {
      span.setAttribute('email.limit', limit);

      if (!this.isQueueRequested()) {
        return { processed: 0, sent: 0, failed: 0, retried: 0 };
      }

      const now = new Date();
      const workerId = `email-worker-${randomUUID()}`;
      // Jobs whose PROCESSING lock is older than the visibility timeout are
      // considered abandoned (the claiming worker crashed before finalizing)
      // and are eligible to be reclaimed and retried.
      const staleThreshold = new Date(now.getTime() - this.getQueueVisibilityTimeoutMs());
      const jobs = await this.prisma.emailOutboxJob.findMany({
        where: {
          OR: [
            {
              status: { in: ['PENDING', 'RETRY'] },
              OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
            },
            // Stale-lock reclaim: a job stuck in PROCESSING past the visibility
            // timeout (crashed worker / transient DB error after claim) is
            // picked back up instead of being stranded forever.
            { status: 'PROCESSING', lockedAt: { lt: staleThreshold } },
          ],
        },
        orderBy: [{ createdAt: 'asc' }],
        take: limit,
      });

      span.setAttribute('email.pending_jobs', jobs.length);

      let processed = 0;
      let sent = 0;
      let failed = 0;
      let retried = 0;

      for (const job of jobs) {
        // Atomically claim the job: either a fresh PENDING/RETRY job that no
        // worker holds, OR a PROCESSING job whose lock has gone stale. The
        // conditional WHERE ensures only one worker can win the claim under
        // concurrency, so a reclaim cannot double-process a job another worker
        // is still actively handling.
        const claimed = await this.prisma.emailOutboxJob.updateMany({
          where: {
            id: job.id,
            OR: [
              { status: { in: ['PENDING', 'RETRY'] }, lockedAt: null },
              { status: 'PROCESSING', lockedAt: { lt: staleThreshold } },
            ],
          },
          data: {
            status: 'PROCESSING',
            lockedAt: now,
            lockedBy: workerId,
            lastAttemptAt: now,
            attempts: { increment: 1 },
          },
        });

        if (claimed.count === 0) {
          continue;
        }

        processed += 1;
        const currentJob = await this.prisma.emailOutboxJob.findUnique({ where: { id: job.id } });
        if (!currentJob) {
          continue;
        }

        // Wrap send + finalize so any thrown error (transient DB failure on the
        // finalizing update, send throwing, etc.) still transitions the job out
        // of PROCESSING to RETRY/FAILED and releases the lock — the job must
        // never be left stranded in PROCESSING.
        try {
          const payload = (currentJob.payload || {}) as Record<string, unknown>;
          const options = this.deserializeEmailOptions(payload);
          options.skipTrace = true;
          const templateKey = String(payload.template || payload.event || '');
          if (templateKey === 'offer-released' || templateKey === 'offer-accepted') {
            const offerId = typeof payload.entityId === 'string' ? payload.entityId : '';
            const attachment =
              offerId && hooks?.rebuildOfferAttachment
                ? await hooks.rebuildOfferAttachment(offerId)
                : null;
            if (!attachment?.content) {
              await this.prisma.emailOutboxJob.update({
                where: { id: currentJob.id },
                data: {
                  status: 'FAILED',
                  lockedAt: null,
                  lockedBy: null,
                  nextAttemptAt: null,
                  errorMessage: offerId
                    ? `Offer letter PDF could not be rebuilt because offer ${offerId} is no longer available.`
                    : 'Offer letter PDF could not be rebuilt because the offer id is missing.',
                },
              });
              failed += 1;
              continue;
            }
            options.attachments = [
              {
                filename: attachment.filename || 'offer-letter.pdf',
                content: attachment.content,
                contentType: attachment.contentType || 'application/pdf',
              },
            ];
          }
          const result = await this.sendEmail(options);
          if (result.success) {
            await this.prisma.emailOutboxJob.update({
              where: { id: currentJob.id },
              data: {
                status: 'SENT',
                lockedAt: null,
                lockedBy: null,
                sentAt: new Date(),
                providerMessageId: result.messageId,
                errorMessage: null,
              },
            });
            sent += 1;
            continue;
          }

          const canRetry = currentJob.attempts < currentJob.maxAttempts;
          await this.prisma.emailOutboxJob.update({
            where: { id: currentJob.id },
            data: {
              status: canRetry ? 'RETRY' : 'FAILED',
              lockedAt: null,
              lockedBy: null,
              errorMessage: result.error,
              nextAttemptAt: canRetry
                ? new Date(Date.now() + Math.pow(2, currentJob.attempts) * 60_000)
                : null,
            },
          });

          if (canRetry) {
            retried += 1;
          } else {
            failed += 1;
          }
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.error(
            `Email outbox job ${currentJob.id} threw during processing; releasing lock`,
            this.getErrorStack(error)
          );
          const canRetry = currentJob.attempts < currentJob.maxAttempts;
          // Best-effort release of the lock so the job is retried rather than
          // stranded. If this update itself fails, the stale-lock reclaim above
          // will still recover the job on a later poll.
          try {
            await this.prisma.emailOutboxJob.update({
              where: { id: currentJob.id },
              data: {
                status: canRetry ? 'RETRY' : 'FAILED',
                lockedAt: null,
                lockedBy: null,
                errorMessage: message,
                nextAttemptAt: canRetry
                  ? new Date(Date.now() + Math.pow(2, currentJob.attempts) * 60_000)
                  : null,
              },
            });
            if (canRetry) {
              retried += 1;
            } else {
              failed += 1;
            }
          } catch (releaseError: unknown) {
            this.logger.error(
              `Failed to release lock for email outbox job ${currentJob.id}; stale-lock reclaim will recover it`,
              this.getErrorStack(releaseError)
            );
          }
        }
      }

      span.setAttribute('email.processed_jobs', processed);
      span.setAttribute('email.sent_jobs', sent);
      span.setAttribute('email.failed_jobs', failed);
      span.setAttribute('email.retried_jobs', retried);

      return { processed, sent, failed, retried };
    });
  }

  async sendTemplateEmail(
    templateType: EmailTemplateType,
    to: string | string[],
    context: Record<string, unknown>,
    options?: Partial<EmailOptions>
  ): Promise<EmailSendResult> {
    const stored = await this.findActiveContentTemplate(templateType);
    const subject = this.applySubjectTokens(
      stored?.subject || this.getTemplateSubject(templateType, context),
      context
    );
    const emailOptions: EmailOptions = {
      to,
      subject,
      template: templateType,
      context,
      ...options,
    };

    return this.sendEmail(emailOptions);
  }

  /**
   * Renders one Handlebars template. An active catalog row wins. Otherwise the .hbs file is used.
   * Declared variables must be present. Values are HTML-escaped by Handlebars.
   */
  async renderTemplate(
    templateKey: string,
    context: Record<string, unknown> = {}
  ): Promise<string> {
    const stored = await this.findActiveContentTemplate(templateKey);
    const required = stored
      ? this.readVariableNames(stored.variables)
      : FILE_TEMPLATE_VARIABLES[templateKey] || [];
    const missing = required.filter(name => !this.hasTemplateValue(context[name]));
    if (missing.length > 0) {
      throw new Error(
        `Email template "${templateKey}" is missing required variables: ${missing.join(', ')}`
      );
    }

    try {
      if (stored?.htmlContent) {
        return handlebars.compile(stored.htmlContent, { noEscape: false })(context);
      }
      const compiled = this.templates.get(templateKey);
      if (!compiled) {
        throw new Error(`Template not found: ${templateKey}`);
      }
      return compiled(context);
    } catch (error: unknown) {
      if (error instanceof Error && error.message.startsWith('Email template "')) {
        throw error;
      }
      if (error instanceof Error && error.message.startsWith('Template not found:')) {
        throw error;
      }
      throw new Error(
        `Email template "${templateKey}" could not be rendered: ${this.getErrorMessage(error)}`
      );
    }
  }

  async listContentTemplates() {
    const rows = await this.prisma.emailContentTemplate.findMany({
      orderBy: { templateKey: 'asc' },
      select: {
        id: true,
        templateKey: true,
        templateName: true,
        subject: true,
        htmlContent: true,
        description: true,
        variables: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return rows.map(row => ({ ...row, variables: this.readVariableNames(row.variables) }));
  }

  async createContentTemplate(input: EmailContentTemplateInput) {
    this.assertTemplateContent({
      subject: input.subject,
      htmlContent: input.htmlContent,
      isActive: input.isActive !== false,
    });
    try {
      const row = await this.prisma.emailContentTemplate.create({
        data: {
          templateKey: input.templateKey,
          templateName: input.templateName,
          subject: input.subject,
          htmlContent: input.htmlContent,
          description: input.description,
          variables: input.variables,
          isActive: input.isActive !== false,
        },
      });
      return { ...row, variables: this.readVariableNames(row.variables) };
    } catch (error: unknown) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new BadRequestException(`Template key "${input.templateKey}" already exists.`);
      }
      throw error;
    }
  }

  async updateContentTemplate(templateKey: string, input: Partial<EmailContentTemplateInput>) {
    const existing = await this.prisma.emailContentTemplate.findUnique({ where: { templateKey } });
    if (!existing) {
      throw new BadRequestException(`Template key "${templateKey}" was not found.`);
    }
    if (input.templateKey && input.templateKey !== templateKey) {
      throw new BadRequestException('Template key cannot be changed.');
    }
    this.assertTemplateContent(
      {
        subject: input.subject ?? existing.subject,
        htmlContent: input.htmlContent ?? existing.htmlContent,
        isActive: input.isActive ?? existing.isActive,
      },
      PROTECTED_TEMPLATE_KEYS.has(templateKey)
    );
    const row = await this.prisma.emailContentTemplate.update({
      where: { templateKey },
      data: {
        templateName: input.templateName,
        subject: input.subject,
        htmlContent: input.htmlContent,
        description: input.description,
        variables: input.variables,
        isActive: input.isActive,
      },
    });
    return { ...row, variables: this.readVariableNames(row.variables) };
  }

  /**
   * Renders subject and HTML for an admin preview. Does not send mail.
   * A variables object is checked as given. When it is omitted, sample values are used.
   */
  async previewContentTemplate(templateKey: string, variables?: Record<string, unknown>) {
    const row = await this.findContentTemplate(templateKey);
    const required = row
      ? this.readVariableNames(row.variables)
      : FILE_TEMPLATE_VARIABLES[templateKey] || [];
    const provided = variables !== undefined && Object.keys(variables).length > 0;
    const context = provided ? variables : this.sampleContext(required);
    const missing = required.filter(name => !this.hasTemplateValue(context[name]));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Email template "${templateKey}" is missing required variables: ${missing.join(', ')}`
      );
    }
    const subjectSource =
      row?.subject ||
      this.getTemplateSubject(templateKey as EmailTemplateType, context);
    let html: string;
    try {
      if (row?.htmlContent) {
        html = handlebars.compile(row.htmlContent, { noEscape: false })(context);
      } else {
        const compiled = this.templates.get(templateKey);
        if (!compiled) {
          throw new BadRequestException(`Template "${templateKey}" was not found.`);
        }
        html = compiled(context);
      }
    } catch (error: unknown) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        `Email template "${templateKey}" could not be rendered: ${this.getErrorMessage(error)}`
      );
    }
    return {
      templateKey,
      subject: this.applySubjectTokens(subjectSource, context),
      html,
      usedCatalog: Boolean(row?.isActive),
    };
  }

  private getTemplateSubject(
    templateType: EmailTemplateType,
    context: Record<string, unknown>
  ): string {
    const subjects: Record<EmailTemplateType, string> = {
      [EmailTemplateType.WELCOME]: 'Welcome to {companyName}!',
      [EmailTemplateType.PASSWORD_RESET]: 'Reset Your Password',
      [EmailTemplateType.VERIFY_EMAIL]: 'Verify Your Email Address',
      [EmailTemplateType.EMPLOYEE_ONBOARDING]: 'Welcome Aboard - Your Onboarding Details',
      [EmailTemplateType.LEAVE_APPROVAL]: 'Leave Request Approved',
      [EmailTemplateType.LEAVE_REJECTION]: 'Leave Request Status Update',
      [EmailTemplateType.PAYSLIP]: 'Your Payslip for {month} {year}',
      [EmailTemplateType.OFFER_LETTER]: 'Job Offer from {companyName}',
      [EmailTemplateType.INTERVIEW_INVITATION]: 'Interview Invitation - {position}',
      [EmailTemplateType.INTERVIEW_SCHEDULED]: 'Interview Invitation - {jobTitle}',
      [EmailTemplateType.RESIGNATION_ACKNOWLEDGMENT]: 'Resignation Acknowledgment',
      [EmailTemplateType.EXIT_CLEARANCE]: 'Exit Clearance Process',
      [EmailTemplateType.BIRTHDAY_WISH]: 'Happy Birthday {name}!',
      [EmailTemplateType.WORK_ANNIVERSARY]: 'Happy Work Anniversary!',
      [EmailTemplateType.POLICY_UPDATE]: 'Important: Company Policy Update',
      [EmailTemplateType.SYSTEM_NOTIFICATION]: '{subject}',
    };

    const subject = subjects[templateType] || 'Notification';
    // Replace {token} placeholders by looking up the captured token in context.
    // Using a single fixed regex (rather than building one per context key)
    // avoids RegExp SyntaxErrors when a context key contains regex metacharacters.
    return subject.replace(/\{([A-Za-z0-9_]+)\}/g, (match, token: string) =>
      Object.prototype.hasOwnProperty.call(context, token) ? String(context[token]) : match
    );
  }

  async getQueueStatus(): Promise<EmailQueueSummary> {
    const [pending, processing, sent, failed] = await Promise.all([
      this.prisma.emailOutboxJob.count({ where: { status: { in: ['PENDING', 'RETRY'] } } }),
      this.prisma.emailOutboxJob.count({ where: { status: 'PROCESSING' } }),
      this.prisma.emailOutboxJob.count({ where: { status: 'SENT' } }),
      this.prisma.emailOutboxJob.count({ where: { status: 'FAILED' } }),
    ]);

    return { pending, processing, sent, failed };
  }

  async clearCompletedJobs(): Promise<number> {
    const result = await this.prisma.emailOutboxJob.deleteMany({
      where: {
        status: { in: ['SENT', 'FAILED'] },
        updatedAt: { lt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
    });
    return result.count;
  }

  async retryFailedJob(jobId: string): Promise<boolean> {
    const result = await this.prisma.emailOutboxJob.updateMany({
      where: { id: jobId, status: 'FAILED' },
      data: {
        status: 'PENDING',
        nextAttemptAt: new Date(),
        lockedAt: null,
        lockedBy: null,
        errorMessage: null,
      },
    });
    return result.count > 0;
  }

  async testConnection(): Promise<boolean> {
    try {
      if (!this.transporter) {
        return false;
      }
      await this.transporter.verify();
      return true;
    } catch (error: unknown) {
      this.logger.error('Email connection test failed', this.getErrorStack(error));
      return false;
    }
  }

  /**
   * Admin check of the current Nodemailer transport. Reuses testConnection.
   * A timeout or a failed verify does not send a message and does not touch the outbox.
   */
  async verifyAdminConnection(actorId: string): Promise<EmailAdminCheckResult> {
    const configured = Number(this.configService.get('email.verifyTimeoutMs', 15_000));
    const timeoutMs = Number.isFinite(configured) && configured > 0 ? configured : 15_000;
    let ok = false;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      ok = await Promise.race([
        this.testConnection(),
        new Promise<boolean>((_, reject) => {
          timer = setTimeout(() => reject(new Error('email-verify-timeout')), timeoutMs);
        }),
      ]);
    } catch (error: unknown) {
      timedOut = error instanceof Error && error.message === 'email-verify-timeout';
      this.logger.warn(
        `Email connection test for actor ${actorId} ${timedOut ? 'timed out' : 'failed'}`
      );
      ok = false;
    } finally {
      if (timer) clearTimeout(timer);
    }
    this.logger.log(`Email connection test for actor ${actorId}: ok=${ok}`);
    return {
      ok,
      check: 'connection',
      message: ok
        ? 'SMTP connection verified. No message was sent.'
        : timedOut
          ? 'SMTP connection timed out. No message was sent.'
          : 'SMTP connection could not be verified. No message was sent.',
    };
  }

  /**
   * Sends one test message to the signed-in admin. The address comes from the account, not the request.
   * Uses sendEmail, so the message is not written to email_outbox_jobs.
   */
  async sendAdminTest(actorId: string, email: string | undefined): Promise<EmailAdminCheckResult> {
    const recipient = email?.trim() || '';
    if (!recipient || !recipient.includes('@')) {
      throw new BadRequestException('Your account has no email address for a test message.');
    }
    const result = await this.sendEmail({
      to: recipient,
      subject: 'HRMS Email Configuration Test',
      text: 'This is a test message from HRMS. The SMTP server was asked to accept it. This does not confirm that the mailbox received it.',
      html: '<p>This is a test message from HRMS.</p><p>The SMTP server was asked to accept it. This does not confirm that the mailbox received it.</p>',
    });
    this.logger.log(`Email test send for actor ${actorId}: accepted=${result.success}`);
    return {
      ok: result.success,
      check: 'send',
      message: result.success
        ? 'The SMTP server accepted the test message for your account email. This does not confirm inbox delivery.'
        : 'The SMTP server did not accept the test message. No message was queued.',
    };
  }

  private isQueueRequested(): boolean {
    return this.configService.getOrThrow<boolean>('email.enableQueue');
  }

  /**
   * Public view of whether the durable email outbox is active. Lets bulk senders
   * (e.g. newsletter distribution) decide to enqueue (fast, non-blocking) instead of
   * sending synchronously inside a request-scoped DB transaction.
   */
  isQueueEnabled(): boolean {
    return this.isQueueRequested();
  }

  /**
   * Visibility timeout for outbox claims: a job left in PROCESSING longer than
   * this (because the worker that claimed it crashed or hit a transient error
   * before finalizing) is treated as abandoned and reclaimed for retry by a
   * later poll. Defaults to 5 minutes; overridable via
   * EMAIL_QUEUE_VISIBILITY_TIMEOUT_MS for slower SMTP providers.
   */
  private getQueueVisibilityTimeoutMs(): number {
    const raw = this.configService.get<string | number>('EMAIL_QUEUE_VISIBILITY_TIMEOUT_MS');
    const parsed = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 5 * 60_000;
  }

  private serializeEmailOptions(options: EmailOptions): Prisma.InputJsonValue {
    const payload = {
      ...options,
      attachments: options.attachments?.map(attachment => ({
        filename: attachment.filename,
        path: attachment.path,
        contentType: attachment.contentType,
        encoding: attachment.encoding,
        content:
          typeof attachment.content === 'string'
            ? attachment.content
            : attachment.content
              ? Buffer.from((attachment as any).content).toString('base64')
              : undefined,
        isBase64: Buffer.isBuffer(attachment.content),
      })) as SerializedEmailAttachment[] | undefined,
    };

    return JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue;
  }

  private deserializeEmailOptions(payload: Record<string, unknown>): EmailOptions {
    const rawAttachments = Array.isArray(payload.attachments)
      ? (payload.attachments as SerializedEmailAttachment[])
      : undefined;

    return {
      ...(payload as unknown as EmailOptions),
      attachments: rawAttachments?.map(attachment => ({
        filename: attachment.filename,
        path: attachment.path,
        contentType: attachment.contentType,
        encoding: attachment.encoding,
        content:
          attachment.content && attachment.isBase64
            ? Buffer.from(attachment.content, 'base64')
            : attachment.content,
      })),
    };
  }

  /** Logged at the start of each send (confirms which SMTP credentials are passed to nodemailer). */
  private logSmtpAuthOnSendStart(template: string | undefined, recipientCount: number) {
    const snapshot = this.describeSmtpAuthInUse();
    this.logger.log(
      `SMTP send starting template=${template || 'none'} recipients=${recipientCount} provider=${snapshot.provider} user=${snapshot.user} ${snapshot.passLogSummary} host=${snapshot.host} port=${snapshot.port}`
    );
  }

  /**
   * Logs SMTP identity for debugging auth failures. Never logs the full password value.
   */
  private logSmtpAuthDiagnostics(phase: string, providerError?: string) {
    const snapshot = this.describeSmtpAuthInUse();
    const errorSnippet = providerError
      ? String(providerError).replace(/\s+/g, ' ').trim().slice(0, 240)
      : '';
    this.logger.warn(
      `SMTP auth diagnostics phase=${phase} provider=${snapshot.provider} user=${snapshot.user} ${snapshot.passLogSummary} host=${snapshot.host} port=${snapshot.port} secure=${snapshot.secure} from=${snapshot.fromEmail}${errorSnippet ? ` providerError=${errorSnippet}` : ''}`
    );
  }

  private describePassForLog(pass: string): string {
    const debugAuth =
      String(process.env.SMTP_DEBUG_LOG_AUTH || '')
        .trim()
        .toLowerCase() === 'true';
    const trimmed = pass.trim();
    if (!trimmed) {
      return 'passInUse=false passLength=0';
    }
    const normalized = trimmed.replace(/\s+/g, '');
    if (!debugAuth) {
      return `passInUse=true passLength=${normalized.length}`;
    }
    const mask =
      normalized.length <= 4
        ? '****'
        : `${normalized.slice(0, 2)}${'*'.repeat(Math.min(normalized.length - 4, 6))}${normalized.slice(-2)}`;
    return `passInUse=true passLength=${normalized.length} passMasked=${mask}`;
  }

  private describeSmtpAuthInUse(): {
    provider: string;
    user: string;
    passConfigured: boolean;
    passLength: number;
    passLogSummary: string;
    host: string;
    port: number | string;
    secure: boolean;
    fromEmail: string;
  } {
    const provider = String(this.configService.get<string>('email.provider') || 'SMTP')
      .trim()
      .toUpperCase();
    const host =
      provider === 'SENDGRID'
        ? 'smtp.sendgrid.net'
        : provider === 'AWS_SES' || provider === 'SES'
          ? this.configService.get<string>('email.ses.host') ||
            `email-smtp.${this.configService.get<string>('email.ses.region') || 'us-east-1'}.amazonaws.com`
          : provider === 'GMAIL'
            ? 'gmail (service)'
            : this.configService.get<string>('email.smtp.host') || '';
    const port =
      provider === 'SENDGRID' || provider === 'AWS_SES' || provider === 'SES'
        ? 587
        : this.configService.get<number>('email.smtp.port') ?? '';
    const secure = Boolean(this.configService.get<boolean>('email.smtp.secure'));
    let user = '';
    let pass = '';
    if (provider === 'GMAIL') {
      user =
        this.configService.get<string>('email.gmail.user') ||
        this.configService.get<string>('email.smtp.user') ||
        '';
      pass =
        this.configService.get<string>('email.gmail.appPassword') ||
        this.configService.get<string>('email.smtp.pass') ||
        '';
    } else if (provider === 'SENDGRID') {
      user = 'apikey';
      pass =
        this.configService.get<string>('email.sendgrid.apiKey') ||
        this.configService.get<string>('email.smtp.pass') ||
        '';
    } else if (provider === 'AWS_SES' || provider === 'SES') {
      user =
        this.configService.get<string>('email.ses.user') ||
        this.configService.get<string>('email.smtp.user') ||
        '';
      pass =
        this.configService.get<string>('email.ses.pass') ||
        this.configService.get<string>('email.smtp.pass') ||
        '';
    } else {
      user = this.configService.get<string>('email.smtp.user') || '';
      pass = this.configService.get<string>('email.smtp.pass') || '';
    }
    const passLogSummary = this.describePassForLog(pass);
    const normalizedPassLength = pass.trim().replace(/\s+/g, '').length;
    return {
      provider,
      user,
      passConfigured: Boolean(pass.trim()),
      passLength: normalizedPassLength,
      passLogSummary,
      host,
      port,
      secure,
      fromEmail: this.configService.get<string>('email.from.email') || '',
    };
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    return 'Unknown error';
  }

  private getErrorStack(error: unknown): string | undefined {
    if (error instanceof Error) {
      return error.stack;
    }
    return undefined;
  }

  private applySubjectTokens(subject: string, context: Record<string, unknown>): string {
    const fill = (token: string) =>
      Object.prototype.hasOwnProperty.call(context, token) && context[token] != null
        ? String(context[token])
        : null;
    return subject
      .replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, token: string) => fill(token) ?? match)
      .replace(/\{([A-Za-z0-9_]+)\}/g, (match, token: string) => fill(token) ?? match);
  }

  private async recordDeliveryTrace(
    options: EmailOptions,
    result: { success: boolean; messageId?: string; error?: string }
  ): Promise<void> {
    if (options.skipTrace || !options.trace || !this.prisma.emailOutboxJob?.create) return;
    const recipients = (Array.isArray(options.to) ? options.to : [options.to]).map(entry =>
      typeof entry === 'string' ? entry : entry.email
    );
    try {
      await this.prisma.emailOutboxJob.create({
        data: {
          companyId: options.trace.companyId,
          subject: options.subject,
          status: result.success ? 'SENT' : 'FAILED',
          providerMessageId: result.messageId,
          errorMessage: result.success ? null : String(result.error || 'Email was not accepted').slice(0, 500),
          sentAt: result.success ? new Date() : null,
          attempts: 1,
          payload: {
            to: recipients,
            subject: options.subject,
            template: options.template || null,
            context: this.sanitizeTraceContext(options.context || {}) as Prisma.InputJsonValue,
            text: options.text || null,
            event: options.trace.event,
            entityType: options.trace.entityType,
            entityId: options.trace.entityId,
            delivery: 'direct',
            requiresOfferPdf:
              options.template === 'offer-released' || options.template === 'offer-accepted',
          },
        },
      });
    } catch (error: unknown) {
      this.logger.warn(`Email delivery trace was not stored: ${this.getErrorMessage(error)}`);
    }
  }

  private sanitizeTraceContext(value: unknown, key = ''): Prisma.JsonValue {
    const normalizedKey = key.toLowerCase();
    if (
      normalizedKey.includes('token') ||
      normalizedKey.includes('secret') ||
      normalizedKey.includes('code_verifier')
    ) {
      return '[REDACTED]';
    }
    if (value === undefined || value === null) {
      return null;
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (Array.isArray(value)) {
      return value.map(entry => this.sanitizeTraceContext(entry));
    }
    if (typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([entryKey, entryValue]) => [
          entryKey,
          this.sanitizeTraceContext(entryValue, entryKey),
        ])
      ) as Prisma.JsonObject;
    }
    if (typeof value === 'string') {
      return redactFeedToken(value);
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }
    return String(value);
  }

  private hasTemplateValue(value: unknown): boolean {
    if (value === undefined || value === null) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    return true;
  }

  private readVariableNames(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
  }

  private assertTemplateContent(
    input: { subject: string; htmlContent: string; isActive: boolean },
    protectedKey = false
  ): void {
    if (!String(input.subject || '').trim()) {
      throw new BadRequestException('Email template subject cannot be empty.');
    }
    if (!String(input.htmlContent || '').trim()) {
      throw new BadRequestException(
        protectedKey
          ? 'A built-in email template cannot be saved with empty HTML.'
          : 'Email template HTML cannot be empty.'
      );
    }
    if (input.isActive && !String(input.subject).trim()) {
      throw new BadRequestException('An active email template needs a subject.');
    }
    try {
      const compiled = handlebars.compile(input.htmlContent, { noEscape: false });
      compiled({});
    } catch (error: unknown) {
      throw new BadRequestException(
        `Email template HTML is not valid Handlebars: ${this.getErrorMessage(error)}`
      );
    }
  }

  private sampleContext(required: string[]): Record<string, string> {
    const samples: Record<string, string> = {
      name: 'Ada Lovelace',
      companyName: 'HRMS',
      email: 'ada@example.com',
      employeeCode: 'EMP-001',
      resetLink: 'https://example.com/reset',
      expiryHours: '1',
      employeeName: 'Ada Lovelace',
      leaveType: 'Annual Leave',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      numberOfDays: '2',
      approverName: 'Grace Hopper',
      candidateName: 'Ada Lovelace',
      jobTitle: 'Engineer',
      interviewDate: '2026-12-01',
      interviewTime: '09:00 UTC',
      interviewerName: 'Grace Hopper',
    };
    const context: Record<string, string> = {};
    for (const name of required) {
      context[name] = samples[name] || `sample-${name}`;
    }
    return context;
  }

  private async findContentTemplate(templateKey: string) {
    if (this.contentTableMissing || !this.prisma.emailContentTemplate?.findUnique) return null;
    try {
      return await this.prisma.emailContentTemplate.findUnique({
        where: { templateKey },
        select: {
          subject: true,
          htmlContent: true,
          variables: true,
          isActive: true,
        },
      });
    } catch (error: unknown) {
      const code = (error as { code?: string }).code;
      if (code === 'P2021' || code === 'P2022') {
        this.contentTableMissing = true;
        return null;
      }
      throw error;
    }
  }

  private async findActiveContentTemplate(templateKey: string): Promise<{
    subject: string;
    htmlContent: string;
    variables: unknown;
  } | null> {
    if (this.contentTableMissing || !this.prisma.emailContentTemplate?.findUnique) return null;
    try {
      const row = await this.prisma.emailContentTemplate.findUnique({
        where: { templateKey },
        select: { subject: true, htmlContent: true, variables: true, isActive: true },
      });
      if (!row?.isActive) return null;
      return row;
    } catch (error: unknown) {
      const code = (error as { code?: string }).code;
      if (code === 'P2021' || code === 'P2022') {
        this.contentTableMissing = true;
        this.logger.warn(
          'Email content template catalog is not available. File templates will be used.'
        );
        return null;
      }
      throw error;
    }
  }

  /**
   * Every distinct address from to, cc and bcc. A string may hold several addresses
   * ("a@x.com, Name <b@y.com>"), so it is parsed rather than passed through.
   */
  private collectRecipients(options: EmailOptions): MailAddress[] {
    const seen = new Set<string>();
    const recipients: MailAddress[] = [];
    for (const field of [options.to, options.cc, options.bcc]) {
      if (!field) {
        continue;
      }
      for (const entry of Array.isArray(field) ? field : [field]) {
        const parsed =
          typeof entry === 'string'
            ? addressparser(entry, { flatten: true })
            : [{ name: entry?.name || '', address: entry?.email || '' }];
        for (const { name, address } of parsed) {
          const trimmed = String(address || '').trim();
          const key = trimmed.toLowerCase();
          if (!trimmed || seen.has(key)) {
            continue;
          }
          seen.add(key);
          recipients.push(name ? { name, address: trimmed } : trimmed);
        }
      }
    }
    return recipients;
  }

  /**
   * One message per recipient, or Bcc batches for announcements. No message ever lists
   * more than one recipient address in To or Cc.
   */
  private buildRecipientMessages(
    baseMail: SendMailOptions,
    from: { name: string; address: string },
    recipients: MailAddress[],
    mode: EmailRecipientMode | undefined
  ): Array<{ mail: SendMailOptions; recipients: string[] }> {
    if (recipients.length > 1 && mode === 'BCC_BATCH') {
      const batches: Array<{ mail: SendMailOptions; recipients: string[] }> = [];
      for (let start = 0; start < recipients.length; start += BCC_BATCH_SIZE) {
        const batch = recipients.slice(start, start + BCC_BATCH_SIZE);
        batches.push({
          mail: { ...baseMail, to: from, bcc: batch },
          recipients: batch.map(recipient => this.addressKey(recipient)),
        });
      }
      return batches;
    }
    return recipients.map(recipient => ({
      mail: { ...baseMail, to: recipient },
      recipients: [this.addressKey(recipient)],
    }));
  }

  /**
   * The intended recipients the provider accepted. SMTP reports `accepted` and `rejected`;
   * a Bcc batch also lists the sender (the batch's To), which is not an intended recipient.
   * A transport that reports neither is taken to have accepted everyone.
   */
  private acceptedRecipients(intended: string[], info: unknown): string[] {
    const keysOf = (list: unknown): string[] | undefined =>
      Array.isArray(list)
        ? list
            .map(entry =>
              this.addressKey(
                typeof entry === 'string'
                  ? entry
                  : { name: '', address: String((entry as { address?: unknown })?.address ?? '') }
              )
            )
            .filter(Boolean)
        : undefined;
    const result = (info ?? {}) as { accepted?: unknown; rejected?: unknown };
    const accepted = keysOf(result.accepted);
    if (accepted) {
      return intended.filter(address => accepted.includes(address));
    }
    const rejected = keysOf(result.rejected);
    if (rejected) {
      return intended.filter(address => !rejected.includes(address));
    }
    return intended;
  }

  private addressKey(recipient: MailAddress): string {
    return (typeof recipient === 'string' ? recipient : recipient.address).trim().toLowerCase();
  }
}
