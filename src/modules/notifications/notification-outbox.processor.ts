import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma';
import { EmailService } from '../email/email.service';
import { RealtimeService } from '../realtime/realtime.service';
import { DomainEventPayload } from './domain-event.types';
import { asNotificationDb, NotificationDb } from './notification-db';

const BACKOFF_MS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000];
const SENSITIVE_EMAIL_SUBJECT = 'You have a new HR request';
const SENSITIVE_EMAIL_BODY = 'Please sign in to HRMS to view details. This message contains no confidential content.';

type OutboxRow = {
  id: string;
  companyId: string;
  eventKey: string;
  payload: DomainEventPayload & Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
};

type TemplateRow = { subject: string; body: string };

@Injectable()
export class NotificationOutboxProcessor {
  private readonly logger = new Logger(NotificationOutboxProcessor.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    @Optional() private readonly realtime?: RealtimeService
  ) {}

  @Cron('*/15 * * * * *')
  async handleCron(): Promise<void> {
    await this.processPending(40);
  }

  async processPending(limit = 25): Promise<{ processed: number; delivered: number; failed: number }> {
    if (this.running) {
      return { processed: 0, delivered: 0, failed: 0 };
    }
    this.running = true;
    let processed = 0;
    let delivered = 0;
    let failed = 0;
    try {
      const db = asNotificationDb(this.prisma);
      const now = new Date();
      const stale = new Date(now.getTime() - 5 * 60 * 1000);
      const rows = (await db.notificationOutbox.findMany({
        where: {
          OR: [
            {
              status: { in: ['PENDING', 'RETRY'] },
              nextAttemptAt: { lte: now },
            },
            { status: 'PROCESSING', lockedAt: { lt: stale } },
          ],
        },
        orderBy: { createdAt: 'asc' },
        take: limit,
      })) as OutboxRow[];

      for (const row of rows) {
        processed += 1;
        const claimed = await db.notificationOutbox.updateMany({
          where: { id: row.id, status: { in: ['PENDING', 'RETRY', 'PROCESSING'] } },
          data: {
            status: 'PROCESSING',
            lockedAt: now,
            lockedBy: 'notification-outbox',
            attempts: { increment: 1 },
          },
        });
        if (claimed.count === 0) {
          continue;
        }
        try {
          const count = await this.deliver(db, row);
          delivered += count;
          await db.notificationOutbox.update({
            where: { id: row.id },
            data: {
              status: 'COMPLETED',
              processedAt: new Date(),
              lastError: null,
              lockedAt: null,
              lockedBy: null,
            },
          });
        } catch (error) {
          failed += 1;
          const attempts = row.attempts + 1;
          const exhausted = attempts >= (row.maxAttempts || 5);
          const message = error instanceof Error ? error.message : String(error);
          await db.notificationOutbox.update({
            where: { id: row.id },
            data: {
              status: exhausted ? 'FAILED' : 'RETRY',
              lastError: message.slice(0, 1000),
              nextAttemptAt: new Date(Date.now() + (BACKOFF_MS[attempts - 1] || BACKOFF_MS.at(-1) || 30_000)),
              lockedAt: null,
              lockedBy: null,
            },
          });
          this.logger.warn(`Outbox ${row.id} failed (attempt ${attempts}): ${message}`);
        }
      }
    } finally {
      this.running = false;
    }
    return { processed, delivered, failed };
  }

  private async deliver(db: NotificationDb, row: OutboxRow): Promise<number> {
    const payload = (row.payload || {}) as DomainEventPayload;
    const recipientIds = Array.from(new Set(payload.recipientEmployeeIds || [])).filter(Boolean);
    if (recipientIds.length === 0) {
      return 0;
    }
    const employees = await db.employee.findMany({
      where: { id: { in: recipientIds }, companyId: row.companyId },
      select: {
        id: true,
        userId: true,
        firstName: true,
        lastName: true,
        workEmail: true,
        personalEmail: true,
        user: { select: { id: true, email: true } },
      },
    });
    const preferences = (await db.notificationPreference.findMany({
      where: {
        companyId: row.companyId,
        eventKey: row.eventKey,
        userId: { in: employees.map(emp => emp.userId).filter((id): id is string => Boolean(id)) },
      },
    })) as Array<{ userId: string; inApp: boolean; email: boolean }>;
    const prefByUser = new Map(preferences.map(pref => [pref.userId, pref]));
    const actorUserId = payload.actorUserId || null;
    const channels = payload.channels?.length ? payload.channels : (['IN_APP', 'EMAIL'] as const);
    const templates = await this.loadTemplates(db, row.companyId, row.eventKey);
    let delivered = 0;

    for (const employee of employees) {
      const userId = employee.userId || employee.user?.id;
      if (!userId) {
        continue;
      }
      if (actorUserId && userId === actorUserId && !payload.confirmationToActor) {
        continue;
      }
      const pref = prefByUser.get(userId);
      const inAppOn = pref?.inApp !== false;
      const emailOn = pref?.email !== false;
      const vars = {
        title: payload.variables?.title || '',
        status: payload.variables?.status || '',
        assigneeName: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(),
        ...(payload.variables || {}),
      };

      let inboxId: string | undefined;
      if (channels.includes('IN_APP') && inAppOn) {
        const inApp = this.render(templates.IN_APP, vars, payload.privacy === 'SENSITIVE');
        inboxId = await this.upsertInbox(db, {
          companyId: row.companyId,
          recipientUserId: userId,
          eventKey: row.eventKey,
          title: inApp.subject,
          body: inApp.body,
          link: payload.link,
          entityType: payload.entityType || '',
          entityId: payload.entityId || '',
          actorUserId,
        });
        this.realtime?.emitToUser(userId, 'notifications:new', {
          id: inboxId,
          eventKey: row.eventKey,
          title: inApp.subject,
        });
        await db.notificationDelivery.create({
          data: {
            companyId: row.companyId,
            outboxId: row.id,
            inboxNotificationId: inboxId,
            channel: 'IN_APP',
            status: 'SENT',
          },
        });
        delivered += 1;
      }

      if (channels.includes('EMAIL') && emailOn) {
        const address = employee.user?.email || employee.workEmail || employee.personalEmail;
        if (address) {
          const email = this.renderEmail(templates.EMAIL, vars, payload.privacy === 'SENSITIVE');
          await this.sendEmail(address, email.subject, email.body, row.companyId);
          await db.notificationDelivery.create({
            data: {
              companyId: row.companyId,
              outboxId: row.id,
              inboxNotificationId: inboxId,
              channel: 'EMAIL',
              status: 'QUEUED',
            },
          });
          delivered += 1;
        }
      }
    }
    return delivered;
  }

  private async upsertInbox(
    db: NotificationDb,
    data: {
      companyId: string;
      recipientUserId: string;
      eventKey: string;
      title: string;
      body: string;
      link?: string;
      entityType: string;
      entityId: string;
      actorUserId?: string | null;
    }
  ): Promise<string> {
    try {
      const created = (await db.inboxNotification.create({
        data,
        select: { id: true },
      })) as { id: string };
      return created.id;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002'
      ) {
        const existing = (await db.inboxNotification.findFirst?.({
          where: {
            recipientUserId: data.recipientUserId,
            eventKey: data.eventKey,
            entityType: data.entityType,
            entityId: data.entityId,
          },
          select: { id: true },
        })) as { id: string } | undefined;
        if (existing?.id) {
          return existing.id;
        }
      }
      throw error;
    }
  }

  private async loadTemplates(
    db: NotificationDb,
    companyId: string,
    eventKey: string
  ): Promise<Record<'IN_APP' | 'EMAIL', TemplateRow | null>> {
    const rows = (await db.notificationTemplate.findMany({
      where: {
        eventKey,
        language: 'en',
        isActive: true,
        OR: [{ companyId }, { companyId: null }],
      },
    })) as Array<{ channel: 'IN_APP' | 'EMAIL'; companyId: string | null; subject: string; body: string }>;
    const pick = (channel: 'IN_APP' | 'EMAIL') => {
      const companyRow = rows.find(row => row.channel === channel && row.companyId === companyId);
      const globalRow = rows.find(row => row.channel === channel && !row.companyId);
      return companyRow || globalRow || null;
    };
    return { IN_APP: pick('IN_APP'), EMAIL: pick('EMAIL') };
  }

  private render(
    template: TemplateRow | null,
    vars: Record<string, string>,
    sensitive: boolean
  ): TemplateRow {
    const subject = this.fill(template?.subject || vars.title || 'You have a new notification', vars);
    const body = this.fill(template?.body || vars.title || 'Open HRMS to view details.', vars);
    if (sensitive) {
      return {
        subject: subject.replace(/\{\{[^}]+\}\}/g, '').trim() || 'You have a new notification',
        body,
      };
    }
    return { subject, body };
  }

  private renderEmail(
    template: TemplateRow | null,
    vars: Record<string, string>,
    sensitive: boolean
  ): TemplateRow {
    if (sensitive) {
      return { subject: SENSITIVE_EMAIL_SUBJECT, body: SENSITIVE_EMAIL_BODY };
    }
    return this.render(template, vars, false);
  }

  private fill(template: string, vars: Record<string, string>): string {
    return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => vars[key] ?? '');
  }

  private async sendEmail(to: string, subject: string, body: string, companyId: string): Promise<void> {
    const options = {
      to,
      subject,
      text: body,
      html: `<p>${body.replace(/</g, '&lt;')}</p>`,
    };
    try {
      if (this.emailService.isQueueEnabled()) {
        await this.emailService.queueEmail(options, companyId);
        return;
      }
    } catch {
      // Fall through to synchronous send when the durable queue is off.
    }
    await this.emailService.sendEmail(options);
  }
}
