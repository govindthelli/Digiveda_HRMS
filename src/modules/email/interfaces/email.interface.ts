/**
 * Email Interfaces
 *
 * Defines types and interfaces for email service functionality
 */

export interface EmailRecipient {
  email: string;
  name?: string;
}

export type EmailRecipientMode = 'INDIVIDUAL' | 'BCC_BATCH';

export interface EmailAttachment {
  filename: string;
  content?: Buffer | string;
  path?: string;
  contentType?: string;
  encoding?: string;
}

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
  skipTrace?: boolean;
  trace?: {
    companyId?: string;
    event: string;
    entityType?: string;
    entityId?: string;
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
  messageId?: string;
  error?: string;
  timestamp: Date;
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
