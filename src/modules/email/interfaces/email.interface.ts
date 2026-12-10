/**
 * Email Interfaces
 *
 * Defines types and interfaces for email service functionality
 */

export interface EmailRecipient {
  email: string;
  name?: string;
}

export interface EmailAttachment {
  filename: string;
  content?: Buffer | string;
  path?: string;
  contentType?: string;
  encoding?: string;
}

/**
 * How a message addressed to more than one person is delivered. Either way, no recipient
 * sees another recipient's address.
 * - INDIVIDUAL (default): one message per address. Use for anything confidential.
 * - BCC_BATCH: general announcements only. Recipients go in Bcc, 50 per message, and the
 *   sender address is the only To.
 */
export type EmailRecipientMode = 'INDIVIDUAL' | 'BCC_BATCH';

export interface EmailOptions {
  to: string | EmailRecipient | Array<string | EmailRecipient>;
  cc?: string | EmailRecipient | Array<string | EmailRecipient>;
  bcc?: string | EmailRecipient | Array<string | EmailRecipient>;
  subject: string;
  text?: string;
  html?: string;
  template?: string;
  context?: Record<string, any>;
  attachments?: EmailAttachment[];
  replyTo?: string;
  priority?: 'high' | 'normal' | 'low';
  headers?: Record<string, string>;
  recipientMode?: EmailRecipientMode;
  /** Worker sends update the existing outbox row and must not insert another trace. */
  skipTrace?: boolean;
  /** Stored on the outbox row without attachment bytes. */
  trace?: {
    event: string;
    entityType?: string;
    entityId?: string;
    companyId?: string;
  };
}

export interface EmailQueueJob {
  id: string;
  options: EmailOptions;
  attempts: number;
  maxAttempts: number;
  createdAt: Date;
  lastAttemptAt?: Date;
  nextRetryAt?: Date;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  error?: string;
}

export interface EmailTemplate {
  name: string;
  subject: string;
  html: string;
  text?: string;
  defaultContext?: Record<string, any>;
}

export interface EmailSendResult {
  success: boolean;
  /** Provider id of the first accepted message. */
  messageId?: string;
  error?: string;
  timestamp: Date;
  /** Distinct addresses across to, cc and bcc. */
  recipientCount?: number;
  /** Addresses the provider accepted. `success` is true only when this equals recipientCount. */
  sentCount?: number;
  /** Addresses (lower-cased) that were not accepted: their message failed or the provider rejected them. */
  failedRecipients?: string[];
}

export interface EmailTrackingInfo {
  id: string;
  recipient: string;
  subject: string;
  sentAt: Date;
  status: 'sent' | 'delivered' | 'opened' | 'clicked' | 'bounced' | 'failed';
  openedAt?: Date;
  clickedAt?: Date;
  bouncedAt?: Date;
  failureReason?: string;
}

export interface SMTPConfig {
  host: string;
  port: number;
  secure: boolean;
  auth: {
    user: string;
    pass: string;
  };
  from: {
    name: string;
    email: string;
  };
  pool?: boolean;
  maxConnections?: number;
  maxMessages?: number;
}

export interface EmailServiceConfig extends SMTPConfig {
  enableQueue: boolean;
  enableRetry: boolean;
  maxRetryAttempts: number;
  retryDelay: number;
  enableTracking: boolean;
  templatesPath: string;
}

export enum EmailTemplateType {
  WELCOME = 'welcome',
  PASSWORD_RESET = 'password-reset',
  VERIFY_EMAIL = 'verify-email',
  EMPLOYEE_ONBOARDING = 'employee-onboarding',
  LEAVE_APPROVAL = 'leave-approval',
  LEAVE_REJECTION = 'leave-rejection',
  PAYSLIP = 'payslip',
  OFFER_LETTER = 'offer-letter',
  INTERVIEW_INVITATION = 'interview-invitation',
  INTERVIEW_SCHEDULED = 'interview-scheduled',
  RESIGNATION_ACKNOWLEDGMENT = 'resignation-acknowledgment',
  EXIT_CLEARANCE = 'exit-clearance',
  BIRTHDAY_WISH = 'birthday-wish',
  WORK_ANNIVERSARY = 'work-anniversary',
  POLICY_UPDATE = 'policy-update',
  SYSTEM_NOTIFICATION = 'system-notification',
}

export interface EmailEvent {
  type: 'sent' | 'delivered' | 'opened' | 'clicked' | 'bounced' | 'failed';
  emailId: string;
  recipient: string;
  timestamp: Date;
  metadata?: Record<string, any>;
}
