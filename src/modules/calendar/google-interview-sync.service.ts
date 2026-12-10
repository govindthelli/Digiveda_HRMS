import { Injectable, Logger } from '@nestjs/common';
import {
  CalendarProvider,
  CalendarSyncJobStatus,
  CalendarSyncOperation,
  CalendarSyncStatus,
  Prisma,
} from '@prisma/client';
import { CalendarConnectionService } from './calendar-connection.service';
import {
  GoogleCalendarAdapter,
  GoogleCalendarRequestError,
  GoogleEventDraft,
  GoogleEventRecord,
} from './adapters/google-calendar.adapter';
import { addMinutes } from './google-calendar.time';
import { PrismaService } from '../../common/prisma';

const MAX_MEET_RECOVERY = 6;
const BACKOFF_MS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000];

/** Google ignores a repeated createRequest id, including one whose conference failed. */
export function nextMeetRequestId(interviewId: string, failedRequestId: string | null) {
  const current = failedRequestId || interviewId;
  const match = current.match(/:meet:(\d+)$/);
  const attempt = match ? Number(match[1]) + 1 : 2;
  if (!Number.isFinite(attempt) || attempt > MAX_MEET_RECOVERY) {
    return null;
  }
  return `${interviewId}:meet:${attempt}`;
}
const CLAIM_STALE_MS = 120_000;
const CLAIM_HEARTBEAT_MS = 15_000;
const POLL_DELAY_MS = 400;
const MAX_POLLS = 2;

export type GoogleSyncAttendee = { email: string; displayName?: string };

export type GoogleSyncCommand = {
  interviewId: string;
  companyId: string;
  operation: 'CREATE' | 'UPDATE' | 'CANCEL';
  scheduledAt: Date;
  durationMinutes: number;
  timeZone: string;
  summary: string;
  description: string;
  location?: string | null;
  attendees: GoogleSyncAttendee[];
};

export type GoogleSyncOutcome = {
  status: 'SYNCED' | 'PENDING' | 'FAILED' | 'CANCELLED';
  meetingLink: string | null;
  htmlLink: string | null;
  calendarEventId: string | null;
  lastError: string | null;
};

@Injectable()
export class GoogleInterviewSyncService {
  private readonly logger = new Logger(GoogleInterviewSyncService.name);
  private readonly workerId = `google-sync-${process.pid}`;
  pollDelayMs = POLL_DELAY_MS;
  maxPolls = MAX_POLLS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: CalendarConnectionService,
    private readonly google: GoogleCalendarAdapter
  ) {}

  async synchronize(command: GoogleSyncCommand): Promise<GoogleSyncOutcome> {
    return this.prisma.runAsSystem(() => this.synchronizeInScope(command));
  }

  async enqueue(interviewId: string, companyId: string, operation: GoogleSyncCommand['operation']) {
    return this.prisma.runAsSystem(() => this.enqueueInScope(interviewId, companyId, operation));
  }

  async claimDue(limit = 10) {
    return this.prisma.runAsSystem(() => this.claimDueInScope(limit));
  }

  async completeJob(id: string) {
    return this.prisma.runAsSystem(() =>
      this.prisma.calendarSyncJob.update({
        where: { id },
        data: { status: CalendarSyncJobStatus.COMPLETED, lockedAt: null, lockedBy: null, lastError: null },
      })
    );
  }

  async failJob(id: string, message: string, attempts: number, maxAttempts: number) {
    return this.prisma.runAsSystem(async () => {
      const exhausted = attempts >= maxAttempts;
      await this.prisma.calendarSyncJob.update({
        where: { id },
        data: {
          status: exhausted ? CalendarSyncJobStatus.FAILED : CalendarSyncJobStatus.RETRY,
          lockedAt: null,
          lockedBy: null,
          lastError: message.slice(0, 500),
          nextAttemptAt: new Date(Date.now() + (BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)] || 60_000)),
        },
      });
    });
  }

  private async synchronizeInScope(command: GoogleSyncCommand): Promise<GoogleSyncOutcome> {
    const connection = await this.connections.findReadyGoogleConnection(command.companyId);
    if (!connection) {
      return this.remember(command, {
        status: 'FAILED',
        meetingLink: null,
        htmlLink: null,
        calendarEventId: null,
        lastError: 'Google calendar is not connected for background sync.',
      });
    }
    let accessToken: string;
    try {
      accessToken = await this.connections.accessTokenForGoogle(connection.id);
    } catch (error) {
      return this.remember(command, {
        status: 'FAILED',
        meetingLink: null,
        htmlLink: null,
        calendarEventId: null,
        lastError: error instanceof Error ? error.message : 'Google token refresh failed.',
      });
    }
    const calendarId = connection.calendarId || 'primary';
    const sync = await this.ensureSyncRow(command, connection.id);
    try {
      if (command.operation === 'CANCEL') {
        return await this.cancelEvent(command, sync.externalEventId, calendarId, accessToken, connection.id);
      }
      const existing = await this.locateEvent(sync.externalEventId, command, calendarId, accessToken);
      if (command.operation === 'UPDATE' && !existing) {
        return this.remember(command, {
          status: 'FAILED',
          meetingLink: sync.meetingUrl,
          htmlLink: sync.htmlLink,
          calendarEventId: sync.externalEventId,
          lastError: 'Google event was not found for this interview.',
        }, connection.id);
      }
      const draft = this.draft(command, calendarId, accessToken);
      const event = existing
        ? await this.google.patchEvent(existing.id, draft)
        : await this.createEventOnce(sync.id, command, draft, calendarId, accessToken);
      if (!event) {
        return this.remember(command, {
          status: 'PENDING',
          meetingLink: sync.meetingUrl,
          htmlLink: sync.htmlLink,
          calendarEventId: sync.externalEventId,
          lastError: 'Another worker is creating this calendar event.',
        }, connection.id);
      }
      let ready = await this.waitForMeet(event, calendarId, accessToken);
      let recoveryAttempts = 0;
      while (ready.conferenceStatus === 'failure' && recoveryAttempts < MAX_MEET_RECOVERY) {
        recoveryAttempts += 1;
        const nextRequestId = await this.allocateRecoveryRequest(
          sync.id,
          command.interviewId,
          ready.conferenceRequestId
        );
        if (!nextRequestId) {
          break;
        }
        const recovered = await this.google.patchEvent(ready.id, { ...draft, meetRequestId: nextRequestId });
        ready = await this.waitForMeet(recovered, calendarId, accessToken);
      }
      if (ready.conferenceStatus === 'success' && ready.meetUrl) {
        await this.markMeetRequest(sync.id, ready.conferenceRequestId || command.interviewId, 'SUCCESS');
      }
      return this.remember(command, {
        status: ready.conferenceStatus === 'success' && ready.meetUrl ? 'SYNCED' : ready.conferenceStatus === 'failure' ? 'FAILED' : 'PENDING',
        meetingLink: ready.conferenceStatus === 'success' ? ready.meetUrl : null,
        htmlLink: ready.htmlLink,
        calendarEventId: ready.id,
        lastError: ready.conferenceStatus === 'success' ? null : ready.conferenceStatus === 'failure' ? 'Google Meet was not created.' : 'Google Meet link is not ready yet.',
      }, connection.id);
    } catch (error) {
      this.logger.warn(`Google interview sync failed interviewId=${command.interviewId} operation=${command.operation}`);
      return this.remember(command, {
        status: 'FAILED',
        meetingLink: sync.meetingUrl,
        htmlLink: sync.htmlLink,
        calendarEventId: sync.externalEventId,
        lastError: error instanceof Error ? error.message : 'Google request failed.',
      }, connection.id);
    }
  }

  private async cancelEvent(
    command: GoogleSyncCommand,
    externalEventId: string | null,
    calendarId: string,
    accessToken: string,
    connectionId: string
  ): Promise<GoogleSyncOutcome> {
    const existing = await this.locateEvent(externalEventId, command, calendarId, accessToken);
    if (!existing) {
      return this.remember(command, {
        status: 'CANCELLED',
        meetingLink: null,
        htmlLink: null,
        calendarEventId: externalEventId,
        lastError: null,
      }, connectionId);
    }
    try {
      await this.google.deleteEvent(calendarId, existing.id, accessToken);
    } catch (error) {
      if (error instanceof GoogleCalendarRequestError && (error.status === 404 || error.status === 410)) {
        return this.remember(command, {
          status: 'CANCELLED',
          meetingLink: null,
          htmlLink: null,
          calendarEventId: existing.id,
          lastError: null,
        }, connectionId);
      }
      throw error;
    }
    return this.remember(command, {
      status: 'CANCELLED',
      meetingLink: null,
      htmlLink: null,
      calendarEventId: existing.id,
      lastError: null,
    }, connectionId);
  }

  private async locateEvent(
    externalEventId: string | null,
    command: GoogleSyncCommand,
    calendarId: string,
    accessToken: string
  ) {
    if (externalEventId) {
      const saved = await this.google.getEvent(calendarId, externalEventId, accessToken);
      if (saved) {
        return saved;
      }
    }
    if (command.operation === 'CREATE') {
      return this.google.findEventByInterview(calendarId, command.interviewId, accessToken);
    }
    return this.google.findEventByInterview(calendarId, command.interviewId, accessToken);
  }

  private async createEventOnce(
    syncId: string,
    command: GoogleSyncCommand,
    draft: GoogleEventDraft,
    calendarId: string,
    accessToken: string
  ) {
    const already = await this.google.findEventByInterview(calendarId, command.interviewId, accessToken);
    if (already) {
      return already;
    }
    const claimed = await this.claimEventCreate(syncId);
    if (!claimed) {
      return this.google.findEventByInterview(calendarId, command.interviewId, accessToken);
    }
    const heartbeat = setInterval(() => {
      void this.prisma
        .$executeRaw`
          UPDATE "interview_calendar_syncs"
          SET "eventClaimedAt" = NOW(), "updatedAt" = NOW()
          WHERE "id" = ${syncId} AND "eventClaimedBy" = ${this.workerId}
        `
        .catch(() => undefined);
    }, CLAIM_HEARTBEAT_MS);
    try {
      await this.markMeetRequest(syncId, command.interviewId, 'ISSUED');
      const created = await this.google.insertEvent(draft);
      await this.prisma.$executeRaw`
        UPDATE "interview_calendar_syncs"
        SET "externalEventId" = ${created.id},
            "eventClaimedAt" = NULL,
            "eventClaimedBy" = NULL,
            "updatedAt" = NOW()
        WHERE "id" = ${syncId}
      `;
      return created;
    } finally {
      clearInterval(heartbeat);
    }
  }

  private async claimEventCreate(syncId: string) {
    const staleBefore = new Date(Date.now() - CLAIM_STALE_MS);
    const claimed = await this.prisma.$executeRaw`
      UPDATE "interview_calendar_syncs"
      SET "eventClaimedAt" = NOW(), "eventClaimedBy" = ${this.workerId}, "updatedAt" = NOW()
      WHERE "id" = ${syncId}
        AND "externalEventId" IS NULL
        AND ("eventClaimedAt" IS NULL OR "eventClaimedAt" < ${staleBefore})
    `;
    return Number(claimed) === 1;
  }

  private async markMeetRequest(syncId: string, requestId: string, status: 'ISSUED' | 'FAILED' | 'SUCCESS') {
    await this.prisma.$executeRaw`
      UPDATE "interview_calendar_syncs"
      SET "meetRequestId" = ${requestId}, "meetRequestStatus" = ${status}, "updatedAt" = NOW()
      WHERE "id" = ${syncId}
    `;
  }

  /**
   * Reuses the stored request id while that attempt is still ISSUED.
   * Allocates the next id only after the stored attempt is marked FAILED.
   * The update is conditional, so two workers cannot allocate two different ids.
   */
  private async allocateRecoveryRequest(syncId: string, interviewId: string, observedRequestId: string | null) {
    const rows = await this.prisma.$queryRaw<Array<{ meetRequestId: string | null; meetRequestStatus: string | null }>>(
      Prisma.sql`
        SELECT "meetRequestId", "meetRequestStatus"
        FROM "interview_calendar_syncs"
        WHERE "id" = ${syncId}
      `
    );
    const row = rows[0];
    if (row?.meetRequestStatus === 'SUCCESS') {
      return null;
    }
    const observed = observedRequestId || row?.meetRequestId || interviewId;
    if (row?.meetRequestStatus === 'ISSUED' && row.meetRequestId && row.meetRequestId !== observed) {
      return row.meetRequestId;
    }
    if (row?.meetRequestStatus === 'ISSUED' && row.meetRequestId === observed) {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE "interview_calendar_syncs"
        SET "meetRequestStatus" = 'FAILED', "updatedAt" = NOW()
        WHERE "id" = ${syncId}
          AND "meetRequestId" = ${observed}
          AND "meetRequestStatus" = 'ISSUED'
      `);
    }
    const nextRequestId = nextMeetRequestId(interviewId, observed);
    if (!nextRequestId) {
      return null;
    }
    const won = await this.prisma.$executeRaw(Prisma.sql`
      UPDATE "interview_calendar_syncs"
      SET "meetRequestId" = ${nextRequestId}, "meetRequestStatus" = 'ISSUED', "updatedAt" = NOW()
      WHERE "id" = ${syncId}
        AND ("meetRequestStatus" = 'FAILED' OR "meetRequestStatus" IS NULL)
    `);
    if (Number(won) === 1) {
      return nextRequestId;
    }
    const current = await this.prisma.$queryRaw<
      Array<{ meetRequestId: string | null; meetRequestStatus: string | null }>
    >(Prisma.sql`
      SELECT "meetRequestId", "meetRequestStatus"
      FROM "interview_calendar_syncs"
      WHERE "id" = ${syncId}
    `);
    return current[0]?.meetRequestStatus === 'ISSUED' ? current[0].meetRequestId : null;
  }

  private async waitForMeet(event: GoogleEventRecord, calendarId: string, accessToken: string) {
    let current = event;
    let polls = 0;
    while (current.conferenceStatus === 'pending' && polls < this.maxPolls) {
      polls += 1;
      if (this.pollDelayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, this.pollDelayMs));
      }
      const next = await this.google.getEvent(calendarId, current.id, accessToken);
      if (!next) {
        return current;
      }
      current = next;
    }
    return current;
  }

  private draft(command: GoogleSyncCommand, calendarId: string, accessToken: string): GoogleEventDraft {
    return {
      interviewId: command.interviewId,
      calendarId,
      accessToken,
      summary: command.summary,
      description: command.description,
      location: command.location,
      start: command.scheduledAt,
      end: addMinutes(command.scheduledAt, command.durationMinutes),
      timeZone: command.timeZone,
      attendees: command.attendees,
      createConference: true,
    };
  }

  private async ensureSyncRow(command: GoogleSyncCommand, connectionId: string) {
    const idempotencyKey = `google:${command.interviewId}`;
    const existing = await this.prisma.interviewCalendarSync.findUnique({ where: { idempotencyKey } });
    if (existing) {
      return existing;
    }
    return this.prisma.interviewCalendarSync.create({
      data: {
        companyId: command.companyId,
        interviewId: command.interviewId,
        connectionId,
        provider: CalendarProvider.GOOGLE,
        idempotencyKey,
        syncStatus: CalendarSyncStatus.PENDING,
      },
    });
  }

  private async remember(
    command: GoogleSyncCommand,
    outcome: GoogleSyncOutcome,
    connectionId?: string
  ): Promise<GoogleSyncOutcome> {
    const idempotencyKey = `google:${command.interviewId}`;
    const status =
      outcome.status === 'SYNCED'
        ? CalendarSyncStatus.SYNCED
        : outcome.status === 'CANCELLED'
          ? CalendarSyncStatus.CANCELLED
          : outcome.status === 'PENDING'
            ? CalendarSyncStatus.PENDING
            : CalendarSyncStatus.FAILED;
    if (connectionId) {
      await this.prisma.interviewCalendarSync.upsert({
        where: { idempotencyKey },
        create: {
          companyId: command.companyId,
          interviewId: command.interviewId,
          connectionId,
          provider: CalendarProvider.GOOGLE,
          idempotencyKey,
          externalEventId: outcome.calendarEventId,
          meetingUrl: outcome.meetingLink,
          htmlLink: outcome.htmlLink,
          syncStatus: status,
          lastError: outcome.lastError,
          lastSyncedAt: outcome.status === 'SYNCED' || outcome.status === 'CANCELLED' ? new Date() : null,
        },
        update: {
          externalEventId: outcome.calendarEventId || undefined,
          meetingUrl: outcome.meetingLink,
          htmlLink: outcome.htmlLink,
          syncStatus: status,
          lastError: outcome.lastError,
          lastSyncedAt: outcome.status === 'SYNCED' || outcome.status === 'CANCELLED' ? new Date() : undefined,
          eventClaimedAt: outcome.calendarEventId ? null : undefined,
          eventClaimedBy: outcome.calendarEventId ? null : undefined,
        },
      });
    }
    return outcome;
  }

  private async enqueueInScope(interviewId: string, companyId: string, operation: GoogleSyncCommand['operation']) {
    const idempotencyKey = `google:${interviewId}:${operation}`;
    const existing = await this.prisma.calendarSyncJob.findUnique({ where: { idempotencyKey } });
    const data = {
      status: CalendarSyncJobStatus.PENDING,
      nextAttemptAt: new Date(),
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      attempts: 0,
      payload: { interviewId, operation } as Prisma.InputJsonValue,
    };
    if (!existing) {
      const connection = await this.connections.findReadyGoogleConnection(companyId);
      return this.prisma.calendarSyncJob.create({
        data: {
          companyId,
          interviewId,
          connectionId: connection?.id,
          operation: operation as CalendarSyncOperation,
          idempotencyKey,
          maxAttempts: 5,
          ...data,
        },
      });
    }
    if (existing.status !== CalendarSyncJobStatus.COMPLETED) {
      return existing;
    }
    return this.prisma.calendarSyncJob.update({
      where: { id: existing.id },
      data: {
        ...data,
        attempts: 0,
      },
    });
  }

  private async claimDueInScope(limit: number) {
    const now = new Date();
    const stale = new Date(now.getTime() - 5 * 60 * 1000);
    const due = await this.prisma.calendarSyncJob.findMany({
      where: {
        status: { in: [CalendarSyncJobStatus.PENDING, CalendarSyncJobStatus.RETRY] },
        nextAttemptAt: { lte: now },
        OR: [{ lockedAt: null }, { lockedAt: { lt: stale } }],
      },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
    });
    const claimed = [];
    for (const job of due) {
      const updated = await this.prisma.calendarSyncJob.updateMany({
        where: {
          id: job.id,
          status: { in: [CalendarSyncJobStatus.PENDING, CalendarSyncJobStatus.RETRY, CalendarSyncJobStatus.PROCESSING] },
          OR: [{ lockedAt: null }, { lockedAt: { lt: stale } }],
        },
        data: {
          status: CalendarSyncJobStatus.PROCESSING,
          lockedAt: now,
          lockedBy: 'google-calendar-sync',
          attempts: { increment: 1 },
        },
      });
      if (updated.count === 1) {
        claimed.push({ ...job, attempts: job.attempts + 1 });
      }
    }
    return claimed;
  }
}
