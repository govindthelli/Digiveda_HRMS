import { randomUUID } from 'crypto';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { trace } from '@opentelemetry/api';
import * as nodemailer from 'nodemailer';
import type { SendMailOptions, Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import * as fs from 'fs';
import * as path from 'path';
import * as handlebars from 'handlebars';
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
  EmailOptions,
  EmailRecipient,
  EmailSendResult,
  SMTPConfig,
  EmailTemplateType,
} from './interfaces/email.interface';
import { withActiveSpan } from '../../common/observability/tracing.util';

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

const tracer = trace.getTracer('hrms-api');

@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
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
    } catch (error: unknown) {
      this.logger.error('Failed to initialize email service', this.getErrorStack(error));
    }
  }

  private async loadTemplates(): Promise<void> {
    try {
      const templatesPath = path.resolve(
        __dirname,
        this.configService.getOrThrow<string>('email.templatesPath')
      );

      if (!fs.existsSync(templatesPath)) {
        this.logger.warn(`Templates directory not found: ${templatesPath}`);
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

  async sendEmail(options: EmailOptions): Promise<EmailSendResult> {
    return withActiveSpan(tracer, 'email.send', async span => {
      span.setAttribute('email.has_template', Boolean(options.template));
      span.setAttribute('email.has_attachments', Boolean(options.attachments?.length));

      try {
        if (!this.transporter) {
          throw new Error('Email transporter not initialized');
        }

        let html = options.html;
        const text = options.text;

        if (options.template) {
          const template = this.templates.get(options.template);
          if (!template) {
            throw new Error(`Template not found: ${options.template}`);
          }
          html = template(options.context || {});
        }

        const mailOptions: SendMailOptions = {
          from: {
            name: this.configService.getOrThrow<string>('email.from.name'),
            address: this.configService.getOrThrow<string>('email.from.email'),
          },
          to: this.normalizeAddressField(options.to),
          cc: this.normalizeAddressField(options.cc),
          bcc: this.normalizeAddressField(options.bcc),
          subject: options.subject,
          text,
          html,
          attachments: options.attachments,
          replyTo: options.replyTo,
          priority: options.priority,
          headers: options.headers,
        };

        const info = await this.transporter.sendMail(mailOptions);
        span.setAttribute('email.message_id_present', Boolean(info.messageId));
        this.logger.log(`Email sent successfully: ${info.messageId}`);

        return {
          success: true,
          messageId: info.messageId,
          timestamp: new Date(),
        };
      } catch (error: unknown) {
        this.logger.error('Failed to send email', this.getErrorStack(error));
        return {
          success: false,
          error: this.getErrorMessage(error),
          timestamp: new Date(),
        };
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

  async processPendingQueue(limit = 20) {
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
          const result = await this.sendEmail(
            this.deserializeEmailOptions(currentJob.payload as Record<string, unknown>)
          );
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
    const emailOptions: EmailOptions = {
      to,
      subject: this.getTemplateSubject(templateType, context),
      template: templateType,
      context,
      ...options,
    };

    return this.sendEmail(emailOptions);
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
      [EmailTemplateType.RESIGNATION_ACKNOWLEDGMENT]: 'Resignation Acknowledgment',
      [EmailTemplateType.EXIT_CLEARANCE]: 'Exit Clearance Process',
      [EmailTemplateType.BIRTHDAY_WISH]: 'Happy Birthday {name}!',
      [EmailTemplateType.WORK_ANNIVERSARY]: 'Happy Work Anniversary!',
      [EmailTemplateType.POLICY_UPDATE]: 'Important: Company Policy Update',
      [EmailTemplateType.SYSTEM_NOTIFICATION]: 'System Notification',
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
              ? Buffer.from(attachment.content).toString('base64')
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

  private normalizeAddressField(value?: string | EmailRecipient | Array<string | EmailRecipient>) {
    if (!value) {
      return undefined;
    }

    if (Array.isArray(value)) {
      return value.map(entry => this.normalizeAddress(entry));
    }

    return this.normalizeAddress(value);
  }

  private normalizeAddress(value: string | EmailRecipient) {
    if (typeof value === 'string') {
      return value;
    }

    return value.name ? { name: value.name, address: value.email } : value.email;
  }
}
