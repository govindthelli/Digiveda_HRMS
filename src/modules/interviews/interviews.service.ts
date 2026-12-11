import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { IntegrationProvider, InterviewStatus, Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import { NotificationsService } from '../notifications/notifications.service';
import { GoogleInterviewSyncService } from '../calendar/google-interview-sync.service';
import {
  InterviewEmailEvent,
  InterviewEmailViewModel,
  interviewPlainText,
  interviewTemplateContext,
} from './interview-email.viewmodel';
import {
  CreateInterviewDto,
  FilterInterviewsDto,
  SelfScheduleInterviewDto,
  SendInterviewTestEmailDto,
  SubmitFeedbackDto,
  UpdateInterviewDto,
} from './dto';
import {
  buildSelfScheduleSlots,
  isListedSelfScheduleSlot,
  readInterviewBufferMinutes,
  resolveTimeZone,
  SelfScheduleBusyInterval,
  SelfScheduleParticipantHours,
} from './self-schedule-availability';

const INTERVIEW_MANAGER_ROLES = new Set(['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER']);
// A self-schedule link is single-use AND time-boxed: even before the candidate
// consumes it, the token stops working after this window so a leaked/forwarded
// link cannot be replayed indefinitely.
const SELF_SCHEDULE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const INTERVIEW_FEEDBACK_ROLES = new Set([
  'SUPER_ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
]);

type LoadedInterview = Awaited<ReturnType<InterviewsService['loadInterviewById']>>;
type InterviewPanelSource = {
  panelMembers: Prisma.JsonValue | null;
};

type InterviewEmailNotificationResult = {
  template: string;
  sent: boolean;
  failed: boolean;
  /** Number of messages accepted by the mail provider (0 if none). */
  emailSent: number;
  /** Distinct email addresses targeted for this dispatch. */
  recipientCount: number;
  /** First SMTP/provider line (safe for UI and curl inspection). */
  lastError: string | null;
  errors: string[];
};

@Injectable()
export class InterviewsService {
  private readonly logger = new Logger(InterviewsService.name);
  private readonly maxInterviewPageSize = 100;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly googleSync?: GoogleInterviewSyncService
  ) {}

  private resolveIntegrationProvider(value?: string) {
    if (!value) {
      return undefined;
    }
    return Object.values(IntegrationProvider).find(
      provider => provider === value.trim().toUpperCase()
    );
  }

  async create(dto: CreateInterviewDto, actor: AuthenticatedUser) {
    const application = await this.prisma.jobApplication.findUnique({
      where: { id: dto.applicationId },
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
        requisition: { select: { id: true, title: true, companyId: true } },
      },
    });

    if (!application) {
      throw new NotFoundException('Application not found');
    }

    this.assertActorCanManageCompanyScope(actor, application.requisition.companyId);
    this.assertValidScheduleWindow(dto.scheduledAt, dto.durationMinutes || 60);
    await this.validateOptionalUrl(dto.meetingLink, 'meetingLink');

    await this.assertEmployeeBelongsToCompany(
      dto.interviewerId,
      application.requisition.companyId,
      'Primary interviewer'
    );
    await this.ensureNoConflict(dto.interviewerId, dto.scheduledAt, dto.durationMinutes || 60);

    if (dto.panelInterviewerIds?.length) {
      for (const interviewerId of dto.panelInterviewerIds) {
        await this.assertEmployeeBelongsToCompany(
          interviewerId,
          application.requisition.companyId,
          'Panel interviewer'
        );
        await this.ensureNoConflict(interviewerId, dto.scheduledAt, dto.durationMinutes || 60);
      }
    }

    const googleMeet = this.isGoogleMeet(dto.videoProvider) && Boolean(this.googleSync);
    const deferGoogleEvent = googleMeet && Boolean(dto.selfScheduleEnabled);
    const meetingLink = googleMeet
      ? undefined
      : dto.meetingLink ||
        (await this.resolveMeetingLink(dto.videoProvider, application.requisition.companyId));
    const calendarEventId = googleMeet
      ? undefined
      : await this.syncCalendarEvent(application.requisition.companyId, {
          applicationId: dto.applicationId,
          interviewerId: dto.interviewerId,
          round: dto.round,
          scheduledAt: dto.scheduledAt,
          durationMinutes: dto.durationMinutes || 60,
          meetingLink,
          location: dto.location,
        });
    const timeZone = googleMeet
      ? await this.resolveCompanyTimeZone(application.requisition.companyId)
      : undefined;

    const panelMembers = this.buildPanelMembers(dto.interviewerId, dto.panelInterviewerIds);

    const interview = await this.prisma.interview.create({
      data: {
        applicationId: dto.applicationId,
        round: dto.round,
        scheduledAt: new Date(dto.scheduledAt),
        durationMinutes: dto.durationMinutes || 60,
        location: dto.location,
        meetingLink,
        videoProvider: dto.videoProvider,
        calendarEventId,
        calendarSyncStatus: googleMeet && !deferGoogleEvent ? 'PENDING' : undefined,
        timeZone,
        interviewerId: dto.interviewerId,
        status: InterviewStatus.SCHEDULED,
        panelMembers: this.toJsonValue(panelMembers),
        rubric: this.toJsonValue(dto.rubric),
        roomBooking: dto.roomName
          ? this.toJsonValue({
              roomName: dto.roomName,
              bookedAt: new Date().toISOString(),
              scheduledAt: dto.scheduledAt,
            })
          : undefined,
        selfScheduleEnabled: dto.selfScheduleEnabled ?? false,
        selfScheduleToken: dto.selfScheduleEnabled ? this.generateSelfScheduleToken() : undefined,
        selfScheduleTokenExpiresAt: dto.selfScheduleEnabled
          ? this.selfScheduleTokenExpiry()
          : undefined,
      },
      include: {
        application: {
          include: {
            candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
            requisition: { select: { id: true, title: true } },
          },
        },
        interviewer: { select: { id: true, firstName: true, lastName: true, workEmail: true } },
      },
    });

    if (googleMeet && !deferGoogleEvent) {
      const synced = await this.finishGoogleSync(interview.id, 'CREATE', 'interview-scheduled');
      return { ...interview, ...synced.patch, emailNotification: synced.emailNotification };
    }

    const emailNotification = await this.sendScheduleNotification(interview.id);

    return { ...interview, emailNotification };
  }

  async findAll(filters: FilterInterviewsDto, actor: AuthenticatedUser) {
    const { page = 1, limit = 20 } = filters;
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(this.maxInterviewPageSize, Math.max(1, Number(limit) || 20));
    const skip = (safePage - 1) * safeLimit;
    const where = await this.buildInterviewSearchWhere(filters, actor);

    const [data, total] = await Promise.all([
      this.prisma.interview.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { scheduledAt: 'asc' },
        include: {
          application: {
            include: {
              candidate: { select: { id: true, firstName: true, lastName: true } },
              requisition: {
                select: { id: true, title: true, requisitionCode: true, companyId: true },
              },
            },
          },
          interviewer: { select: { id: true, firstName: true, lastName: true } },
        },
      }),
      this.prisma.interview.count({ where }),
    ]);

    return {
      data,
      meta: { total, page: safePage, limit: safeLimit, totalPages: Math.ceil(total / safeLimit) },
    };
  }

  async findOne(id: string, actor?: AuthenticatedUser) {
    const interview = await this.loadInterviewById(id);
    if (actor) {
      this.assertActorCanAccessInterview(actor, interview);
    }
    return interview;
  }

  async update(id: string, dto: UpdateInterviewDto, actor: AuthenticatedUser) {
    const interview = await this.loadInterviewById(id);
    this.assertActorCanManageInterview(actor, interview);

    if (
      interview.status !== InterviewStatus.SCHEDULED &&
      interview.status !== InterviewStatus.RESCHEDULED
    ) {
      throw new BadRequestException('Can only update scheduled or rescheduled interviews');
    }

    const durationMinutes = dto.durationMinutes || interview.durationMinutes;
    const effectiveInterviewerId = dto.interviewerId || interview.interviewerId;
    const effectivePanelInterviewerIds =
      dto.panelInterviewerIds || this.extractPanelInterviewerIds(interview);

    await this.assertEmployeeBelongsToCompany(
      effectiveInterviewerId,
      interview.application.requisition.companyId,
      'Primary interviewer'
    );
    for (const panelInterviewerId of effectivePanelInterviewerIds) {
      await this.assertEmployeeBelongsToCompany(
        panelInterviewerId,
        interview.application.requisition.companyId,
        'Panel interviewer'
      );
    }

    const conflictRelevantChange =
      dto.scheduledAt !== undefined ||
      dto.durationMinutes !== undefined ||
      dto.interviewerId !== undefined ||
      dto.panelInterviewerIds !== undefined;
    if (conflictRelevantChange) {
      const effectiveScheduledAt = dto.scheduledAt || interview.scheduledAt.toISOString();
      this.assertValidScheduleWindow(effectiveScheduledAt, durationMinutes);
      await this.ensureNoConflict(effectiveInterviewerId, effectiveScheduledAt, durationMinutes, id);
      for (const panelInterviewerId of effectivePanelInterviewerIds) {
        if (panelInterviewerId !== effectiveInterviewerId) {
          await this.ensureNoConflict(panelInterviewerId, effectiveScheduledAt, durationMinutes, id);
        }
      }
    }

    await this.validateOptionalUrl(dto.meetingLink, 'meetingLink');
    await this.validateOptionalUrl(dto.recordingUrl, 'recordingUrl');

    const effectiveProvider = dto.videoProvider ?? interview.videoProvider;
    const googleMeet = this.isGoogleMeet(effectiveProvider) && Boolean(this.googleSync);
    const calendarRelevantChange =
      dto.scheduledAt !== undefined ||
      dto.durationMinutes !== undefined ||
      dto.location !== undefined ||
      dto.meetingLink !== undefined ||
      dto.interviewerId !== undefined ||
      dto.panelInterviewerIds !== undefined ||
      dto.videoProvider !== undefined;
    const calendarEventId = googleMeet
      ? interview.calendarEventId
      : calendarRelevantChange
        ? await this.syncCalendarEvent(interview.application.requisition.companyId, {
            interviewId: interview.id,
            applicationId: interview.applicationId,
            interviewerId: effectiveInterviewerId,
            round: interview.round,
            scheduledAt: dto.scheduledAt || interview.scheduledAt.toISOString(),
            durationMinutes,
            meetingLink: dto.meetingLink || interview.meetingLink || undefined,
            location: dto.location || interview.location || undefined,
          })
        : undefined;

    const updated = await this.prisma.interview.update({
      where: { id },
      data: {
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
        durationMinutes,
        location: dto.location,
        meetingLink: googleMeet ? undefined : dto.meetingLink,
        interviewerId: dto.interviewerId,
        videoProvider: dto.videoProvider,
        calendarEventId,
        status: dto.scheduledAt ? InterviewStatus.RESCHEDULED : undefined,
        reminderSentAt: dto.scheduledAt ? null : undefined,
        panelMembers: dto.panelInterviewerIds
          ? this.toJsonValue(
              this.buildPanelMembers(effectiveInterviewerId, dto.panelInterviewerIds)
            )
          : undefined,
        rubric: this.toJsonValue(dto.rubric),
        roomBooking: dto.roomName
          ? this.toJsonValue({
              roomName: dto.roomName,
              updatedAt: new Date().toISOString(),
              scheduledAt: dto.scheduledAt || interview.scheduledAt.toISOString(),
            })
          : undefined,
        recordingUrl: dto.recordingUrl,
        selfScheduleEnabled: dto.selfScheduleEnabled,
        selfScheduleToken:
          dto.selfScheduleEnabled === true
            ? interview.selfScheduleToken || this.generateSelfScheduleToken()
            : dto.selfScheduleEnabled === false
              ? null
              : interview.selfScheduleToken,
        // Keep the expiry in lock-step with the token: refresh the window whenever
        // self-scheduling is (re)enabled, and clear it when disabled.
        selfScheduleTokenExpiresAt:
          dto.selfScheduleEnabled === true
            ? interview.selfScheduleTokenExpiresAt || this.selfScheduleTokenExpiry()
            : dto.selfScheduleEnabled === false
              ? null
              : interview.selfScheduleTokenExpiresAt,
      },
    });

    if (googleMeet && calendarRelevantChange) {
      const operation =
        this.isGoogleMeet(interview.videoProvider) && interview.calendarEventId ? 'UPDATE' : 'CREATE';
      const template = dto.scheduledAt ? 'interview-rescheduled' : null;
      const synced = await this.finishGoogleSync(id, operation, template);
      return { ...updated, ...synced.patch, emailNotification: synced.emailNotification };
    }

    return updated;
  }

  async submitFeedback(id: string, dto: SubmitFeedbackDto, actor: AuthenticatedUser) {
    const interview = await this.loadInterviewById(id);
    this.assertActorCanSubmitFeedback(actor, interview);

    return this.prisma.interview.update({
      where: { id },
      data: {
        status: InterviewStatus.COMPLETED,
        rating: dto.rating,
        recommendation: dto.recommendation,
        feedback: dto.feedback,
        strengths: dto.strengths || [],
        weaknesses: dto.weaknesses || [],
        scorecard: this.toJsonValue(dto.scorecard),
        competencyRatings: this.toJsonValue(dto.competencyRatings),
        completedAt: new Date(),
      },
    });
  }

  async cancel(id: string, actor: AuthenticatedUser) {
    const interview = await this.loadInterviewById(id);
    this.assertActorCanManageInterview(actor, interview);

    if (interview.status === InterviewStatus.CANCELLED) {
      return interview;
    }

    const updated = await this.prisma.interview.update({
      where: { id },
      data: { status: InterviewStatus.CANCELLED },
    });
    if (this.isGoogleMeet(interview.videoProvider) && this.googleSync) {
      const synced = await this.finishGoogleSync(id, 'CANCEL', 'interview-cancelled');
      return { ...updated, ...synced.patch, emailNotification: synced.emailNotification };
    }
    const emailNotification = await this.sendScheduleNotification(id, 'Interview cancelled');
    return { ...updated, emailNotification };
  }

  async markNoShow(id: string, actor: AuthenticatedUser) {
    const interview = await this.loadInterviewById(id);
    this.assertActorCanSubmitFeedback(actor, interview);

    return this.prisma.interview.update({
      where: { id },
      data: { status: InterviewStatus.NO_SHOW },
    });
  }

  async reschedule(
    id: string,
    newScheduledAt: string,
    remarks: string | undefined,
    actor: AuthenticatedUser
  ) {
    const interview = await this.loadInterviewById(id);
    this.assertActorCanManageInterview(actor, interview);
    this.assertValidScheduleWindow(newScheduledAt, interview.durationMinutes);

    await this.ensureNoConflict(
      interview.interviewerId,
      newScheduledAt,
      interview.durationMinutes,
      id
    );
    for (const panelInterviewerId of this.extractPanelInterviewerIds(interview)) {
      if (panelInterviewerId !== interview.interviewerId) {
        await this.ensureNoConflict(
          panelInterviewerId,
          newScheduledAt,
          interview.durationMinutes,
          id
        );
      }
    }

    const googleMeet = this.isGoogleMeet(interview.videoProvider) && Boolean(this.googleSync);
    const calendarEventId = googleMeet
      ? interview.calendarEventId
      : await this.syncCalendarEvent(interview.application.requisition.companyId, {
          interviewId: interview.id,
          applicationId: interview.applicationId,
          interviewerId: interview.interviewerId,
          round: interview.round,
          scheduledAt: newScheduledAt,
          durationMinutes: interview.durationMinutes,
          meetingLink: interview.meetingLink || undefined,
          location: interview.location || undefined,
        });

    const result = await this.prisma.interview.update({
      where: { id },
      data: {
        scheduledAt: new Date(newScheduledAt),
        status: InterviewStatus.RESCHEDULED,
        reminderSentAt: null,
        calendarEventId,
        feedback: remarks
          ? `${interview.feedback || ''}\nReschedule note: ${remarks}`.trim()
          : interview.feedback,
      },
    });

    if (googleMeet) {
      const synced = await this.finishGoogleSync(id, 'UPDATE', 'interview-rescheduled');
      return { ...result, ...synced.patch, emailNotification: synced.emailNotification };
    }

    const emailNotification = await this.sendScheduleNotification(id, 'Interview rescheduled');
    return { ...result, emailNotification };
  }

  async getPublicSelfSchedule(token: string) {
    const interview = await this.loadSelfScheduleInterview(token);
    const status = this.classifySelfScheduleLink(interview);
    if (status !== 'valid' || !interview) {
      return { status };
    }
    return this.toPublicSelfScheduleSummary(interview);
  }

  async getPublicSelfScheduleAvailability(token: string) {
    const interview = await this.loadSelfScheduleInterview(token);
    const status = this.classifySelfScheduleLink(interview);
    if (status !== 'valid' || !interview) {
      return { status, slots: [] as Array<{ start: string; end: string }> };
    }
    const slots = await this.buildSlotsForInterview(interview);
    return {
      ...this.toPublicSelfScheduleSummary(interview),
      slots,
    };
  }

  async selfSchedule(dto: SelfScheduleInterviewDto) {
    const token = dto.token?.trim();
    const interview = await this.loadSelfScheduleInterview(token);
    const status = this.classifySelfScheduleLink(interview);
    if (status === 'expired') {
      throw new BadRequestException('This scheduling link has expired');
    }
    if (status !== 'valid' || !interview) {
      throw new NotFoundException('This scheduling link is not available');
    }
    if (dto.durationMinutes && dto.durationMinutes !== interview.durationMinutes) {
      throw new BadRequestException('Interview duration does not match this scheduling link');
    }
    await this.validateOptionalUrl(dto.meetingLink, 'meetingLink');

    const slots = await this.buildSlotsForInterview(interview);
    if (!isListedSelfScheduleSlot(slots, dto.scheduledAt)) {
      throw new BadRequestException('Selected time is not an open interview slot');
    }

    const durationMinutes = interview.durationMinutes;
    const booked = await this.prisma.$transaction(async tx => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT id
          FROM interviews
          WHERE "selfScheduleToken" = ${token}
            AND "selfScheduleEnabled" = true
          FOR UPDATE
        `
      );
      if (locked.length !== 1) {
        throw new ConflictException('This scheduling link is no longer available');
      }

      const current = await this.loadSelfScheduleInterview(token, tx);
      if (!current || this.classifySelfScheduleLink(current) !== 'valid' || current.id !== locked[0].id) {
        throw new ConflictException('This scheduling link is no longer available');
      }
      const openSlots = await this.buildSlotsForInterview(current, tx);
      if (!isListedSelfScheduleSlot(openSlots, dto.scheduledAt)) {
        throw new BadRequestException('Selected time is not an open interview slot');
      }

      const calendarEventId = this.isGoogleMeet(current.videoProvider)
        ? current.calendarEventId
        : await this.syncCalendarEvent(current.companyId, {
            interviewId: current.id,
            applicationId: current.applicationId,
            interviewerId: current.interviewerId,
            round: current.round,
            scheduledAt: dto.scheduledAt,
            durationMinutes,
            meetingLink: dto.meetingLink || current.meetingLink || undefined,
            location: dto.location || current.location || undefined,
          });

      const consumed = await tx.interview.updateMany({
        where: {
          id: current.id,
          selfScheduleToken: token,
          selfScheduleEnabled: true,
          status: { in: [InterviewStatus.SCHEDULED, InterviewStatus.RESCHEDULED] },
        },
        data: {
          scheduledAt: new Date(dto.scheduledAt),
          durationMinutes,
          location: dto.location || current.location,
          meetingLink: dto.meetingLink || current.meetingLink,
          calendarEventId,
          candidateSelfScheduledAt: new Date(),
          selfScheduleToken: null,
          selfScheduleTokenExpiresAt: null,
          selfScheduleEnabled: false,
        },
      });
      if (consumed.count !== 1) {
        throw new ConflictException('This scheduling link is no longer available');
      }

      return {
        status: 'booked' as const,
        scheduledAt: new Date(dto.scheduledAt).toISOString(),
        durationMinutes,
        timeZone: resolveTimeZone(current.timeZone),
        round: current.round,
        jobTitle: current.jobTitle,
        interviewId: current.id,
      };
    });

    if (this.isGoogleMeet(interview.videoProvider) && this.googleSync) {
      const synced = await this.finishGoogleSync(booked.interviewId, 'CREATE', 'interview-rescheduled');
      return {
        status: booked.status,
        scheduledAt: booked.scheduledAt,
        durationMinutes: booked.durationMinutes,
        timeZone: booked.timeZone,
        round: booked.round,
        jobTitle: booked.jobTitle,
        calendarSyncStatus: synced.outcome.status,
      };
    }

    await this.sendScheduleNotification(booked.interviewId, 'Interview self-scheduled by candidate');
    return {
      status: booked.status,
      scheduledAt: booked.scheduledAt,
      durationMinutes: booked.durationMinutes,
      timeZone: booked.timeZone,
      round: booked.round,
      jobTitle: booked.jobTitle,
    };
  }

  async sendReminder(id: string, actor: AuthenticatedUser) {
    const interview = await this.loadInterviewById(id);
    this.assertActorCanManageInterview(actor, interview);

    const emailNotification = await this.sendScheduleNotification(id, 'Interview reminder');

    const updated = await this.prisma.interview.update({
      where: { id },
      data: {
        reminderSentAt: new Date(),
      },
    });
    return { ...updated, emailNotification };
  }

  async dispatchDueCalendarJobs() {
    if (!this.googleSync) {
      return { considered: 0, synced: 0, failed: 0, superseded: 0 };
    }
    const jobs = await this.googleSync.claimDue(10);
    let synced = 0;
    let failed = 0;
    let superseded = 0;
    for (const job of jobs) {
      const operation = job.operation as 'CREATE' | 'UPDATE' | 'CANCEL';
      const template =
        operation === 'CANCEL'
          ? 'interview-cancelled'
          : operation === 'UPDATE'
            ? 'interview-rescheduled'
            : 'interview-scheduled';
      try {
        const expectedStateKey = this.calendarJobStateKey(job.payload);
        const currentInterview = await this.loadInterviewById(job.interviewId);
        if (
          !expectedStateKey ||
          expectedStateKey !== this.calendarStateKey(currentInterview, operation)
        ) {
          await this.googleSync.completeJob(job.id);
          superseded += 1;
          continue;
        }
        const result = await this.finishGoogleSync(job.interviewId, operation, template, false);
        if (result.outcome.status === 'FAILED' || result.outcome.status === 'PENDING') {
          await this.googleSync.failJob(
            job.id,
            result.outcome.lastError || 'Google sync is not complete.',
            job.attempts,
            job.maxAttempts
          );
          failed += 1;
        } else {
          await this.googleSync.completeJob(job.id);
          synced += 1;
        }
      } catch (error) {
        await this.googleSync.failJob(
          job.id,
          error instanceof Error ? error.message : 'Google sync failed.',
          job.attempts,
          job.maxAttempts
        );
        failed += 1;
      }
    }
    return { considered: jobs.length, synced, failed, superseded };
  }

  /**
   * A retry skips the branded interview email when EmailOutboxJob already has a SENT
   * trace for this interview and template. sendEmail writes that trace before it
   * returns success. A crash after SMTP accepts the message and before that trace
   * is stored can still send one duplicate. This check does not close that window.
   */
  private async sendBrandedInterviewEmail(
    interviewId: string,
    template: InterviewEmailEvent
  ) {
    const prefix =
      template === 'interview-cancelled'
        ? 'Interview cancelled'
        : template === 'interview-rescheduled'
          ? 'Interview rescheduled'
          : undefined;
    return this.sendScheduleNotification(interviewId, prefix);
  }

  private async interviewAudienceEmailAlreadySent(
    interviewId: string,
    event: InterviewEmailEvent,
    audience: 'candidate' | 'internal'
  ) {
    if (!this.prisma.emailOutboxJob?.count) {
      return false;
    }
    const existing = await this.prisma.emailOutboxJob.count({
      where: {
        status: 'SENT',
        AND: [
          { payload: { path: ['event'], equals: `${event}:${audience}` } },
          { payload: { path: ['entityId'], equals: interviewId } },
        ],
      },
    });
    return existing > 0;
  }

  private async finishGoogleSync(
    interviewId: string,
    operation: 'CREATE' | 'UPDATE' | 'CANCEL',
    template: 'interview-scheduled' | 'interview-rescheduled' | 'interview-cancelled' | null,
    queueRetry = true
  ) {
    const interview = await this.loadInterviewById(interviewId);
    const timeZone =
      interview.timeZone ||
      (await this.resolveCompanyTimeZone(interview.application.requisition.companyId));
    const stateKey = this.calendarStateKey(interview, operation);
    const outcome = await this.googleSync!.synchronize({
      interviewId,
      companyId: interview.application.requisition.companyId,
      operation,
      scheduledAt: interview.scheduledAt,
      durationMinutes: interview.durationMinutes,
      timeZone,
      summary: `${interview.round}: ${interview.application.candidate.firstName} ${interview.application.candidate.lastName}`.trim(),
      description: interview.application.requisition.title || interview.round,
      location: interview.location,
      attendees: await this.googleAttendees(interview),
    });
    const clearCalendarLinks = outcome.status === 'CANCELLED';
    const patch = await this.prisma.interview.update({
      where: { id: interviewId },
      data: {
        meetingLink: clearCalendarLinks ? null : outcome.meetingLink || undefined,
        calendarEventId: clearCalendarLinks ? null : outcome.calendarEventId || undefined,
        calendarHtmlLink: clearCalendarLinks ? null : outcome.htmlLink || undefined,
        calendarSyncStatus: outcome.status,
        timeZone,
      },
    });
    const complete = outcome.status === 'SYNCED' || outcome.status === 'CANCELLED';
    if (!complete && queueRetry) {
      await this.googleSync!.enqueue(
        interviewId,
        interview.application.requisition.companyId,
        operation,
        stateKey
      );
    }
    const emailNotification =
      template && (operation === 'CANCEL' || (outcome.status === 'SYNCED' && outcome.meetingLink))
        ? await this.sendBrandedInterviewEmail(interviewId, template)
        : null;
    return { patch, emailNotification, outcome };
  }

  private async googleAttendees(interview: LoadedInterview) {
    const panelIds = this.extractPanelInterviewerIds(interview).filter(id => id !== interview.interviewerId);
    const panel = panelIds.length
      ? await this.prisma.employee.findMany({
          where: { id: { in: panelIds } },
          select: { firstName: true, lastName: true, workEmail: true },
        })
      : [];
    const people = [
      {
        email: interview.application.candidate.email,
        displayName: `${interview.application.candidate.firstName} ${interview.application.candidate.lastName}`.trim(),
      },
      {
        email: interview.interviewer.workEmail,
        displayName: `${interview.interviewer.firstName} ${interview.interviewer.lastName}`.trim(),
      },
      ...panel.map(person => ({
        email: person.workEmail,
        displayName: `${person.firstName} ${person.lastName}`.trim(),
      })),
    ];
    const seen = new Set<string>();
    return people.flatMap(person => {
      const email = person.email?.trim();
      const key = email?.toLowerCase();
      if (!email || !key || seen.has(key)) {
        return [];
      }
      seen.add(key);
      return [{ email, displayName: person.displayName }];
    });
  }

  private calendarStateKey(interview: LoadedInterview, operation: 'CREATE' | 'UPDATE' | 'CANCEL') {
    return createHash('sha256')
      .update(
        JSON.stringify({
          operation,
          status: interview.status,
          scheduledAt: interview.scheduledAt.toISOString(),
          durationMinutes: interview.durationMinutes,
          location: interview.location || '',
          videoProvider: interview.videoProvider || '',
          interviewerId: interview.interviewerId,
          panelInterviewerIds: this.extractPanelInterviewerIds(interview).sort(),
        })
      )
      .digest('hex');
  }

  private calendarJobStateKey(payload: Prisma.JsonValue | null) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }
    const stateKey = (payload as Prisma.JsonObject).stateKey;
    return typeof stateKey === 'string' && stateKey ? stateKey : null;
  }

  private isGoogleMeet(provider?: string | null) {
    return (provider || '').trim().toUpperCase() === 'GOOGLE_MEET';
  }

  async sendTestInterviewEmail(dto: SendInterviewTestEmailDto, actor: AuthenticatedUser) {
    const recipient = dto.recipientEmail.trim().toLowerCase();
    const template = dto.emailTemplate || 'interview-scheduled';
    const dummyScheduledAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

    if (dto.interviewId) {
      const interview = await this.loadInterviewById(dto.interviewId);
      this.assertActorCanManageInterview(actor, interview);

      const emailNotification = await this.dispatchInterviewTemplateEmail({
        interviewId: interview.id,
        template,
        prefix: 'Interview email test',
        recipients: [recipient],
        companyId: interview.application.requisition.companyId,
        scheduledAt: interview.scheduledAt,
        durationMinutes: interview.durationMinutes,
        round: interview.round,
        meetingLink: interview.meetingLink,
        location: interview.location,
        selfScheduleToken: interview.selfScheduleToken,
        selfScheduleEnabled: interview.selfScheduleEnabled,
        jobTitle: interview.application.requisition.title,
        companyTimeZone: await this.resolveCompanyTimeZone(interview.application.requisition.companyId),
        candidateFirstName: interview.application.candidate.firstName,
        candidateLastName: interview.application.candidate.lastName,
        interviewerFirstName: interview.interviewer.firstName,
        interviewerLastName: interview.interviewer.lastName,
      });

      return { recipient, dummy: false, interviewId: dto.interviewId, emailNotification };
    }

    const companyId = actor.companyId || actor.employee?.companyId || undefined;
    if (!companyId) {
      throw new BadRequestException('Company context is required to send a dummy interview email');
    }

    const companyTimeZone = await this.resolveCompanyTimeZone(companyId);

    const emailNotification = await this.dispatchInterviewTemplateEmail({
      interviewId: 'dummy-interview',
      template,
      prefix: 'Interview email test (dummy)',
      recipients: [recipient],
      companyId,
      scheduledAt: dummyScheduledAt,
      durationMinutes: 45,
      round: 'HR Round',
      meetingLink: 'https://meet.example.com/hrms-demo',
      location: 'Virtual',
      selfScheduleToken: null,
      selfScheduleEnabled: false,
      jobTitle: 'Software Engineer (Demo)',
      companyTimeZone,
      candidateFirstName: 'Alex',
      candidateLastName: 'Candidate',
      interviewerFirstName: 'Jamie',
      interviewerLastName: 'Recruiter',
    });

    return { recipient, dummy: true, emailNotification };
  }

  async getInterviewerAvailability(
    interviewerId: string,
    fromDate: string | undefined,
    toDate: string | undefined,
    actor: AuthenticatedUser
  ) {
    const actorEmployeeId = this.getActorEmployeeId(actor);
    const canView = this.isInterviewManager(actor) || actorEmployeeId === interviewerId;
    if (!canView) {
      throw new ForbiddenException('You can only view your own interviewer availability');
    }

    const interviewer = await this.prisma.employee.findUnique({
      where: { id: interviewerId },
      select: { id: true, companyId: true },
    });

    if (!interviewer) {
      throw new NotFoundException('Interviewer not found');
    }

    this.assertActorCanManageCompanyScope(actor, interviewer.companyId);

    const from = fromDate ? new Date(fromDate) : new Date();
    const to = toDate ? new Date(toDate) : new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new BadRequestException('Invalid availability date range');
    }

    const busySlots = await this.prisma.interview.findMany({
      where: {
        interviewerId,
        status: {
          in: [InterviewStatus.SCHEDULED, InterviewStatus.RESCHEDULED],
        },
        scheduledAt: { gte: from, lte: to },
      },
      select: {
        id: true,
        scheduledAt: true,
        durationMinutes: true,
        round: true,
      },
      orderBy: { scheduledAt: 'asc' },
    });

    return {
      interviewerId,
      fromDate: from,
      toDate: to,
      busySlots,
    };
  }

  async getPanelStatistics(companyId: string | undefined, actor: AuthenticatedUser) {
    const scopedCompanyId = this.resolveRequestedCompanyScope(actor, companyId);
    const where: Prisma.InterviewWhereInput = scopedCompanyId
      ? {
          application: {
            requisition: {
              companyId: scopedCompanyId,
            },
          },
        }
      : {};

    const [statusCounts, ratingAverages] = await Promise.all([
      this.prisma.interview.groupBy({
        by: ['interviewerId', 'status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.interview.groupBy({
        by: ['interviewerId'],
        where: {
          ...where,
          rating: { not: null },
        },
        _avg: { rating: true },
      }),
    ]);

    const interviewerIds = Array.from(new Set(statusCounts.map(item => item.interviewerId)));
    const interviewers = interviewerIds.length
      ? await this.prisma.employee.findMany({
          where: { id: { in: interviewerIds } },
          select: { id: true, firstName: true, lastName: true },
        })
      : [];

    const interviewerMap = new Map(interviewers.map(item => [item.id, item]));
    const ratingMap = new Map(
      ratingAverages.map(item => [
        item.interviewerId,
        item._avg.rating ? Number(item._avg.rating) : null,
      ])
    );
    const statsMap = new Map<string, { total: number; completed: number; noShow: number }>();

    for (const row of statusCounts) {
      const current = statsMap.get(row.interviewerId) || { total: 0, completed: 0, noShow: 0 };
      current.total += row._count._all;
      if (row.status === InterviewStatus.COMPLETED) {
        current.completed += row._count._all;
      }
      if (row.status === InterviewStatus.NO_SHOW) {
        current.noShow += row._count._all;
      }
      statsMap.set(row.interviewerId, current);
    }

    const panelStats = Array.from(statsMap.entries())
      .map(([interviewerId, stat]) => ({
        interviewer: interviewerMap.get(interviewerId) || {
          id: interviewerId,
          firstName: 'Unknown',
          lastName: 'Interviewer',
        },
        totalInterviews: stat.total,
        completedInterviews: stat.completed,
        noShowCount: stat.noShow,
        averageRating: ratingMap.get(interviewerId) ?? null,
        workloadScore: stat.total,
      }))
      .sort((left, right) => right.workloadScore - left.workloadScore);

    return {
      companyId: scopedCompanyId || null,
      totalInterviews: panelStats.reduce((sum, item) => sum + item.totalInterviews, 0),
      panelStats,
    };
  }

  async setInterviewerTrainingVerified(id: string, verified: boolean, actor: AuthenticatedUser) {
    const interview = await this.loadInterviewById(id);
    this.assertActorCanManageInterview(actor, interview);

    return this.prisma.interview.update({
      where: { id },
      data: {
        interviewerTrainingVerified: verified,
      },
    });
  }

  private async buildInterviewSearchWhere(filters: FilterInterviewsDto, actor: AuthenticatedUser) {
    const where: Prisma.InterviewWhereInput = {};
    const { applicationId, interviewerId, status, fromDate, toDate } = filters;

    if (applicationId) {
      where.applicationId = applicationId;
    }

    if (status) {
      where.status = status;
    }

    if (fromDate || toDate) {
      where.scheduledAt = {
        ...(fromDate ? { gte: new Date(fromDate) } : {}),
        ...(toDate ? { lte: new Date(toDate) } : {}),
      };
    }

    if (this.isInterviewManager(actor)) {
      if (interviewerId) {
        where.interviewerId = interviewerId;
      }
      return where;
    }

    const actorEmployeeId = this.getActorEmployeeId(actor);
    if (!actorEmployeeId) {
      throw new ForbiddenException('Employee context is required to access interview records');
    }

    if (interviewerId && interviewerId !== actorEmployeeId) {
      throw new ForbiddenException('You can only view interviews assigned to you');
    }

    where.interviewerId = actorEmployeeId;
    return where;
  }

  private async loadInterviewById(id: string) {
    const interview = await this.prisma.interview.findUnique({
      where: { id },
      include: {
        application: {
          include: {
            candidate: true,
            requisition: true,
          },
        },
        interviewer: {
          select: { id: true, firstName: true, lastName: true, workEmail: true, companyId: true },
        },
      },
    });

    if (!interview) {
      throw new NotFoundException('Interview not found');
    }

    return interview;
  }

  private isActorAssignedToInterview(actorEmployeeId: string, interview: LoadedInterview) {
    return (
      actorEmployeeId === interview.interviewerId ||
      this.extractPanelInterviewerIds(interview).includes(actorEmployeeId)
    );
  }

  private extractPanelInterviewerIds(interview: InterviewPanelSource) {
    const panelMembers = Array.isArray(interview.panelMembers) ? interview.panelMembers : [];
    const ids = panelMembers
      .map(entry => {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          const interviewerId = (entry as Record<string, unknown>).interviewerId;
          return typeof interviewerId === 'string' && interviewerId.trim()
            ? interviewerId.trim()
            : null;
        }
        return null;
      })
      .filter((entry): entry is string => Boolean(entry));

    return Array.from(new Set(ids));
  }

  private async assertEmployeeBelongsToCompany(
    employeeId: string,
    companyId: string,
    label: 'Primary interviewer' | 'Panel interviewer'
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true, isActive: true },
    });

    if (!employee || !employee.isActive) {
      throw new BadRequestException(`${label} must reference an active employee`);
    }

    if (employee.companyId !== companyId) {
      throw new ForbiddenException(`${label} must belong to the same company as the requisition`);
    }
  }

  private assertActorCanAccessInterview(actor: AuthenticatedUser, interview: LoadedInterview) {
    if (this.isInterviewManager(actor)) {
      this.assertActorCanManageCompanyScope(actor, interview.application.requisition.companyId);
      return;
    }

    const actorEmployeeId = this.getActorEmployeeId(actor);
    if (!actorEmployeeId || !this.isActorAssignedToInterview(actorEmployeeId, interview)) {
      throw new ForbiddenException('You do not have access to this interview');
    }
  }

  private assertActorCanManageInterview(actor: AuthenticatedUser, interview: LoadedInterview) {
    if (!this.isInterviewManager(actor)) {
      throw new ForbiddenException('Interview management requires elevated privileges');
    }

    this.assertActorCanManageCompanyScope(actor, interview.application.requisition.companyId);
  }

  private assertActorCanSubmitFeedback(actor: AuthenticatedUser, interview: LoadedInterview) {
    const roleCode = this.getRoleCode(actor);
    if (!INTERVIEW_FEEDBACK_ROLES.has(roleCode)) {
      throw new ForbiddenException('Interview feedback is not permitted for this role');
    }

    if (this.isInterviewManager(actor)) {
      this.assertActorCanManageCompanyScope(actor, interview.application.requisition.companyId);
      return;
    }

    const actorEmployeeId = this.getActorEmployeeId(actor);
    if (!actorEmployeeId || !this.isActorAssignedToInterview(actorEmployeeId, interview)) {
      throw new ForbiddenException(
        'Only the assigned interviewer or panel members can submit interview feedback'
      );
    }
  }

  private assertActorCanManageCompanyScope(actor: AuthenticatedUser, companyId: string) {
    if (actor?.isSuperAdmin) {
      return;
    }

    const actorCompanyId = this.getActorCompanyId(actor);
    if (!actorCompanyId || actorCompanyId !== companyId) {
      throw new ForbiddenException('Cross-company interview access is not allowed');
    }
  }

  private resolveRequestedCompanyScope(actor: AuthenticatedUser, requestedCompanyId?: string) {
    const normalizedRequestedCompanyId = this.normalizeString(requestedCompanyId);
    if (actor?.isSuperAdmin) {
      return normalizedRequestedCompanyId;
    }

    const actorCompanyId = this.getActorCompanyId(actor);
    if (!actorCompanyId) {
      throw new ForbiddenException('Company context is required for interview analytics');
    }

    if (normalizedRequestedCompanyId && normalizedRequestedCompanyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company interview analytics are not allowed');
    }

    return actorCompanyId;
  }

  private isInterviewManager(actor: AuthenticatedUser) {
    return INTERVIEW_MANAGER_ROLES.has(this.getRoleCode(actor));
  }

  private getRoleCode(actor?: AuthenticatedUser) {
    return String(actor?.role?.code || actor?.role?.name || '')
      .trim()
      .toUpperCase();
  }

  private getActorCompanyId(actor?: AuthenticatedUser) {
    return this.normalizeString(actor?.employee?.companyId || actor?.companyId);
  }

  private getActorEmployeeId(actor?: AuthenticatedUser) {
    return this.normalizeString(actor?.employee?.id);
  }

  private normalizeString(value: unknown) {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
  }

  private assertValidScheduleWindow(scheduledAt: string, durationMinutes: number) {
    const start = new Date(scheduledAt);
    if (Number.isNaN(start.getTime())) {
      throw new BadRequestException('scheduledAt must be a valid ISO timestamp');
    }
    if (start.getTime() < Date.now() - 60 * 1000) {
      throw new BadRequestException('Interviews cannot be scheduled in the past');
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes < 15 || durationMinutes > 480) {
      throw new BadRequestException('durationMinutes must be between 15 and 480 minutes');
    }
  }

  private async validateOptionalUrl(
    url: string | undefined,
    fieldName: 'meetingLink' | 'recordingUrl'
  ) {
    if (!url) {
      return;
    }

    try {
      await assertSafeOutboundUrl(url);
    } catch (error) {
      throw new BadRequestException(`${fieldName} must be a safe HTTPS URL`);
    }
  }

  async dispatchDueReminders() {
    const hours = Number(process.env.INTERVIEW_REMINDER_HOURS || 24);
    const windowHours = Number.isFinite(hours) && hours > 0 ? hours : 24;
    const maxAttempts = Number(process.env.EMAIL_MAX_RETRY_ATTEMPTS || 3);
    const attemptLimit = Number.isFinite(maxAttempts) && maxAttempts > 0 ? maxAttempts : 3;
    const now = new Date();
    const until = new Date(now.getTime() + windowHours * 60 * 60 * 1000);
    const due = await this.prisma.interview.findMany({
      where: {
        status: { in: [InterviewStatus.SCHEDULED, InterviewStatus.RESCHEDULED] },
        reminderSentAt: null,
        scheduledAt: { gt: now, lte: until },
      },
      select: { id: true },
      take: 50,
    });
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    for (const row of due) {
      const outcome = await this.prisma.$transaction(async tx => {
        const [locked] = await tx.$queryRaw<Array<{ status: string; reminderSentAt: Date | null }>>(
          Prisma.sql`SELECT "status"::text AS status, "reminderSentAt" FROM "interviews" WHERE "id" = ${row.id} FOR UPDATE`
        );
        if (
          !locked ||
          locked.reminderSentAt ||
          (locked.status !== InterviewStatus.SCHEDULED && locked.status !== InterviewStatus.RESCHEDULED)
        ) {
          return 'skipped' as const;
        }
        const previousFailures = await tx.emailOutboxJob.count({
          where: {
            status: 'FAILED',
            AND: [
              { payload: { path: ['event'], equals: 'interview-reminder' } },
              { payload: { path: ['entityId'], equals: row.id } },
            ],
          },
        });
        if (previousFailures >= attemptLimit) {
          return 'skipped' as const;
        }
        const email = await this.sendScheduleNotification(
          row.id,
          'Interview reminder',
          previousFailures > 0 ? ['EMAIL'] : undefined
        );
        if (email?.sent) {
          await tx.interview.update({
            where: { id: row.id },
            data: { reminderSentAt: new Date() },
          });
          return 'sent' as const;
        }
        return 'failed' as const;
      }, { timeout: 20_000 });
      if (outcome === 'sent') sent += 1;
      else if (outcome === 'failed') failed += 1;
      else skipped += 1;
    }
    return { considered: due.length, sent, failed, skipped };
  }

  private interviewTemplateKey(prefix?: string): InterviewEmailEvent {
    const label = (prefix || '').toLowerCase();
    if (label.includes('cancel')) return 'interview-cancelled';
    if (label.includes('reschedul') || label.includes('self-scheduled')) return 'interview-rescheduled';
    if (label.includes('reminder')) return 'interview-reminder';
    return 'interview-scheduled';
  }

  private async resolveCompanyTimeZone(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    });
    return company?.timezone || 'Asia/Kolkata';
  }

  private formatInterviewWhen(scheduledAt: Date, durationMinutes: number, timeZone: string) {
    const zone = timeZone || 'Asia/Kolkata';
    const end = new Date(scheduledAt.getTime() + durationMinutes * 60_000);
    try {
      const interviewDate = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }).format(scheduledAt);
      const timeFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h12',
      });
      const startTime = timeFormatter.format(scheduledAt);
      const endTime = timeFormatter.format(end);
      return {
        interviewDate,
        startTime,
        endTime,
        interviewTime: `${startTime}–${endTime} ${zone}`,
      };
    } catch {
      const startTime = `${scheduledAt.toISOString().slice(11, 16)} UTC`;
      const endTime = `${end.toISOString().slice(11, 16)} UTC`;
      return {
        interviewDate: scheduledAt.toISOString().slice(0, 10),
        startTime,
        endTime,
        interviewTime: `${startTime}–${endTime}`,
      };
    }
  }

  private logInterviewEmailOutcome(
    interviewId: string,
    template: string,
    outcome: InterviewEmailNotificationResult
  ) {
    if (outcome.sent && !outcome.failed) {
      this.logger.log(`Interview email sent interviewId=${interviewId} template=${template}`);
      return;
    }
    const errorText =
      outcome.lastError ||
      (outcome.errors.length > 0 ? outcome.errors.join('; ') : 'dispatch not successful');
    this.logger.warn(
      `Interview email issue interviewId=${interviewId} template=${template} sent=${outcome.sent} emailSent=${outcome.emailSent}/${outcome.recipientCount}: ${errorText}`
    );
  }

  private async dispatchInterviewTemplateEmail(input: {
    interviewId: string;
    template: string;
    prefix?: string;
    recipients: string[];
    companyId: string;
    scheduledAt: Date;
    durationMinutes: number;
    round: string;
    meetingLink?: string | null;
    location?: string | null;
    selfScheduleToken?: string | null;
    selfScheduleEnabled?: boolean;
    jobTitle: string;
    companyTimeZone?: string | null;
    candidateFirstName: string;
    candidateLastName: string;
    interviewerFirstName: string;
    interviewerLastName: string;
    channels?: Array<'EMAIL' | 'SMS'>;
  }): Promise<InterviewEmailNotificationResult> {
    const recipients = input.recipients.filter((value): value is string => Boolean(value?.trim()));
    if (recipients.length === 0) {
      const outcome: InterviewEmailNotificationResult = {
        template: input.template,
        sent: false,
        failed: true,
        emailSent: 0,
        recipientCount: 0,
        lastError: 'No candidate or interviewer email on file',
        errors: ['NO_RECIPIENTS'],
      };
      this.logInterviewEmailOutcome(input.interviewId, input.template, outcome);
      return outcome;
    }

    const candidateName = `${input.candidateFirstName} ${input.candidateLastName}`.trim();
    const interviewerName = `${input.interviewerFirstName} ${input.interviewerLastName}`.trim();
    const timeZone = input.companyTimeZone || 'Asia/Kolkata';
    const when = this.formatInterviewWhen(input.scheduledAt, input.durationMinutes, timeZone);
    const subject = `${input.prefix ? `${input.prefix}: ` : ''}${input.jobTitle} interview (${input.round})`;
    const selfScheduleUrl = this.buildSelfScheduleUrl(
      input.selfScheduleToken,
      Boolean(input.selfScheduleEnabled)
    );
    const message = [
      `Candidate: ${candidateName}`,
      `Interviewer: ${interviewerName}`,
      `Scheduled at: ${when.interviewDate} ${when.interviewTime}`,
      `Duration: ${input.durationMinutes} minutes`,
      input.meetingLink ? `Meeting link: ${input.meetingLink}` : '',
      input.location ? `Location: ${input.location}` : '',
      selfScheduleUrl ? `Choose a time: ${selfScheduleUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const result = await this.notificationsService.sendSystemNotification({
      subject,
      message,
      ...(input.channels ? { channels: input.channels } : {}),
      emailRecipients: recipients,
      emailTemplate: input.template,
      companyId: input.companyId,
      templateVariables: {
        candidateName,
        jobTitle: input.jobTitle,
        interviewDate: when.interviewDate,
        interviewTime: when.interviewTime,
        interviewerName,
        meetingLink: input.meetingLink || '',
        location: input.location || '',
        selfScheduleUrl,
      },
      trace: {
        event: input.template,
        entityType: 'interview',
        entityId: input.interviewId,
        companyId: input.companyId,
      },
    });

    const outcome = this.toInterviewEmailOutcome(input.template, result, recipients.length);
    this.logInterviewEmailOutcome(input.interviewId, input.template, outcome);
    return outcome;
  }

  private summarizeProviderError(raw?: string): string | null {
    if (!raw) {
      return null;
    }
    const text = String(raw).replace(/^EMAIL:\s*/i, '').trim();
    if (!text) {
      return null;
    }
    return text.split('\n')[0].slice(0, 280);
  }

  private toInterviewEmailOutcome(
    template: string,
    result?: {
      emailSent?: number;
      errors?: string[];
    },
    recipientCount = 0
  ): InterviewEmailNotificationResult {
    const errors = [...(result?.errors || [])];
    const emailErrors = errors.filter(entry => String(entry).startsWith('EMAIL'));
    const emailSent = Number(result?.emailSent || 0);
    const sent = emailSent > 0;
    const failed = emailErrors.length > 0 || !sent;
    if (failed && errors.length === 0) {
      errors.push('EMAIL_NOT_SENT');
    }
    const lastError = this.summarizeProviderError(emailErrors[0] || errors[0]);
    return {
      template,
      sent,
      failed,
      emailSent,
      recipientCount,
      lastError,
      errors,
    };
  }

  private async sendScheduleNotification(
    interviewId: string,
    prefix?: string,
    _channels?: Array<'EMAIL' | 'SMS'>
  ) {
    const interview = await this.prisma.interview.findUnique({
      where: { id: interviewId },
      include: {
        application: {
          include: {
            candidate: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
              },
            },
            requisition: {
              select: {
                title: true,
                companyId: true,
                recruiterId: true,
                requester: {
                  select: {
                    firstName: true,
                    lastName: true,
                    workEmail: true,
                    mobileWork: true,
                  },
                },
                company: {
                  select: {
                    name: true,
                    email: true,
                    phone: true,
                    timezone: true,
                    settings: true,
                  },
                },
              },
            },
          },
        },
        interviewer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            workEmail: true,
            designation: { select: { name: true } },
          },
        },
      },
    });

    if (!interview) {
      const outcome: InterviewEmailNotificationResult = {
        template: 'interview-scheduled',
        sent: false,
        failed: true,
        emailSent: 0,
        recipientCount: 0,
        lastError: 'Interview record not found for notification',
        errors: ['INTERVIEW_NOT_FOUND'],
      };
      this.logInterviewEmailOutcome(interviewId, outcome.template, outcome);
      return outcome;
    }

    const event = this.interviewTemplateKey(prefix);
    const panelIds = this.extractPanelInterviewerIds(interview).filter(
      id => id !== interview.interviewerId
    );
    const panel = panelIds.length
      ? await this.prisma.employee.findMany({
          where: { id: { in: panelIds }, companyId: interview.application.requisition.companyId },
          select: {
            firstName: true,
            lastName: true,
            workEmail: true,
            designation: { select: { name: true } },
          },
        })
      : [];
    const recruiter = interview.application.requisition.recruiterId
      ? await this.prisma.employee.findFirst({
          where: {
            id: interview.application.requisition.recruiterId,
            companyId: interview.application.requisition.companyId,
            isActive: true,
          },
          select: {
            firstName: true,
            lastName: true,
            workEmail: true,
            mobileWork: true,
          },
        })
      : null;
    const recruitmentContact = recruiter || interview.application.requisition.requester;
    const company = interview.application.requisition.company;
    const timeZone = interview.timeZone || company?.timezone || 'Asia/Kolkata';
    const when = this.formatInterviewWhen(
      interview.scheduledAt,
      interview.durationMinutes,
      timeZone
    );
    const candidateName = `${interview.application.candidate.firstName} ${interview.application.candidate.lastName}`.trim();
    const interviewerName = `${interview.interviewer.firstName} ${interview.interviewer.lastName}`.trim();
    const recruiterName = recruitmentContact
      ? `${recruitmentContact.firstName} ${recruitmentContact.lastName}`.trim()
      : '';
    const recruiterEmail = recruitmentContact?.workEmail || company?.email || '';
    const recruiterPhone = recruitmentContact?.mobileWork || company?.phone || '';
    const model: InterviewEmailViewModel = {
      event,
      candidateName,
      jobTitle: interview.application.requisition.title,
      interviewRound: interview.round,
      interviewDate: when.interviewDate,
      startTime: when.startTime,
      endTime: when.endTime,
      timeZone,
      durationMinutes: interview.durationMinutes,
      interviewMode: this.interviewMode(
        interview.videoProvider,
        interview.meetingLink,
        interview.location
      ),
      interviewerName,
      interviewerDesignation: interview.interviewer.designation?.name || '',
      panelMembers: panel.map(person => {
        const name = `${person.firstName} ${person.lastName}`.trim();
        return person.designation?.name ? `${name}, ${person.designation.name}` : name;
      }),
      meetingLink: interview.meetingLink || '',
      calendarEventUrl: interview.calendarHtmlLink || '',
      location: interview.location || '',
      instructions: this.companyInterviewInstructions(company?.settings),
      companyName: company?.name || 'HRMS',
      recruiterName,
      recruiterEmail,
      recruiterPhone,
      replyTo: recruiterEmail,
      selfScheduleUrl: this.buildSelfScheduleUrl(
        interview.selfScheduleToken,
        interview.selfScheduleEnabled
      ),
      // The approved Phase 3 request workflow is intentionally not implemented here.
      rescheduleRequestUrl: '',
      rescheduleInstructions:
        recruiterEmail || recruiterPhone
          ? 'If you need another time, contact the recruitment team using the details below.'
          : '',
    };
    const candidateRecipients = [interview.application.candidate.email].filter(
      (value): value is string => Boolean(value?.trim())
    );
    const internalRecipients = [
      interview.interviewer.workEmail,
      ...panel.map(person => person.workEmail),
    ].filter((value): value is string => Boolean(value?.trim()));
    const [candidateResult, internalResult] = await Promise.all([
      this.dispatchInterviewAudienceEmail(
        interview.id,
        interview.application.requisition.companyId,
        model,
        'candidate',
        candidateRecipients
      ),
      this.dispatchInterviewAudienceEmail(
        interview.id,
        interview.application.requisition.companyId,
        model,
        'internal',
        internalRecipients
      ),
    ]);
    const errors = [...candidateResult.errors, ...internalResult.errors];
    const outcome: InterviewEmailNotificationResult = {
      template: event,
      sent: candidateResult.sent && internalResult.sent,
      failed: candidateResult.failed || internalResult.failed,
      emailSent: candidateResult.emailSent + internalResult.emailSent,
      recipientCount: candidateResult.recipientCount + internalResult.recipientCount,
      lastError: candidateResult.lastError || internalResult.lastError,
      errors,
    };
    this.logInterviewEmailOutcome(interview.id, event, outcome);
    return outcome;
  }

  private async dispatchInterviewAudienceEmail(
    interviewId: string,
    companyId: string,
    model: InterviewEmailViewModel,
    audience: 'candidate' | 'internal',
    recipients: string[]
  ): Promise<InterviewEmailNotificationResult> {
    const traceEvent = `${model.event}:${audience}`;
    if (await this.interviewAudienceEmailAlreadySent(interviewId, model.event, audience)) {
      return {
        template: model.event,
        sent: true,
        failed: false,
        emailSent: 0,
        recipientCount: recipients.length,
        lastError: null,
        errors: [],
      };
    }
    if (recipients.length === 0) {
      return {
        template: model.event,
        sent: false,
        failed: true,
        emailSent: 0,
        recipientCount: 0,
        lastError: `No ${audience} email recipient on file`,
        errors: ['NO_RECIPIENTS'],
      };
    }
    const context = interviewTemplateContext(model, audience);
    const heading = String(context.emailHeading || 'Interview update');
    const subject =
      audience === 'candidate'
        ? `${heading}: ${model.jobTitle} (${model.interviewRound})`
        : `${heading}: ${model.candidateName} · ${model.jobTitle} (${model.interviewRound})`;
    const result = await this.notificationsService.sendSystemNotification({
      subject,
      message: interviewPlainText(model, audience),
      channels: ['EMAIL'],
      recipientPolicy: 'PAYLOAD_ONLY',
      emailRecipients: recipients,
      replyTo: model.replyTo || undefined,
      emailTemplate: audience === 'candidate' ? 'interview-candidate' : 'interview-panel',
      companyId,
      templateVariables: context,
      trace: {
        event: traceEvent,
        entityType: 'interview',
        entityId: interviewId,
        companyId,
      },
    });
    return this.toInterviewEmailOutcome(model.event, result, recipients.length);
  }

  private interviewMode(
    videoProvider: string | null | undefined,
    meetingLink: string | null | undefined,
    location: string | null | undefined
  ) {
    if (this.isGoogleMeet(videoProvider)) return 'Online – Google Meet';
    if (meetingLink && location) return 'Hybrid';
    if (meetingLink) return 'Online';
    if (location) return 'In person';
    return 'To be confirmed';
  }

  private companyInterviewInstructions(settings: Prisma.JsonValue | null | undefined) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return '';
    const root = settings as Prisma.JsonObject;
    const recruitment = root.recruitment;
    if (recruitment && typeof recruitment === 'object' && !Array.isArray(recruitment)) {
      const value = (recruitment as Prisma.JsonObject).interviewInstructions;
      if (typeof value === 'string') return value.trim();
    }
    const value = root.interviewInstructions;
    return typeof value === 'string' ? value.trim() : '';
  }

  private buildPanelMembers(primaryInterviewerId: string, panelInterviewerIds?: string[]) {
    const unique = Array.from(new Set([primaryInterviewerId, ...(panelInterviewerIds || [])]));

    return unique.map((interviewerId, index) => ({
      interviewerId,
      role: index === 0 ? 'PRIMARY' : 'PANEL',
    }));
  }

  private async resolveMeetingLink(videoProvider: string | undefined, companyId: string) {
    if (!videoProvider) {
      return undefined;
    }

    const normalizedProvider = videoProvider.trim().toUpperCase();
    const provider = this.resolveIntegrationProvider(normalizedProvider);
    const integration = await this.prisma.integrationConfig.findFirst({
      where: {
        companyId,
        isActive: true,
        OR: [
          ...(provider ? [{ provider }] : []),
          { name: { contains: normalizedProvider, mode: 'insensitive' } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (
      !integration ||
      !integration.config ||
      typeof integration.config !== 'object' ||
      Array.isArray(integration.config)
    ) {
      return undefined;
    }

    const config = integration.config as Record<string, unknown>;
    const base = [config.meetingBaseUrl, config.baseUrl, config.webhookUrl].find(
      value => typeof value === 'string' && value.trim()
    ) as string | undefined;

    if (!base) {
      return undefined;
    }

    const token = randomBytes(6).toString('base64url');
    return `${base.replace(/\/$/, '')}/interview/${token}`;
  }

  private async ensureNoConflict(
    interviewerId: string,
    scheduledAt: string,
    durationMinutes: number,
    excludeInterviewId?: string
  ) {
    const start = new Date(scheduledAt);
    const end = new Date(start.getTime() + durationMinutes * 60 * 1000);

    const interviews = await this.prisma.interview.findMany({
      where: {
        interviewerId,
        id: excludeInterviewId ? { not: excludeInterviewId } : undefined,
        status: {
          in: [InterviewStatus.SCHEDULED, InterviewStatus.RESCHEDULED],
        },
      },
      select: {
        id: true,
        scheduledAt: true,
        durationMinutes: true,
      },
    });

    const hasOverlap = interviews.some(interview => {
      const interviewStart = new Date(interview.scheduledAt);
      const interviewEnd = new Date(
        interviewStart.getTime() + interview.durationMinutes * 60 * 1000
      );
      return start < interviewEnd && end > interviewStart;
    });

    if (hasOverlap) {
      throw new BadRequestException('Interviewer is not available in the selected time slot');
    }
  }

  private buildSelfScheduleUrl(token: string | null | undefined, enabled: boolean | null | undefined) {
    if (!enabled || !token) {
      return '';
    }
    const webBaseUrl = String(process.env.WEB_URL || process.env.APP_BASE_URL || '')
      .trim()
      .replace(/\/$/, '');
    if (!webBaseUrl) {
      return '';
    }
    return `${webBaseUrl}/interviews/self-schedule?token=${encodeURIComponent(token)}`;
  }

  private async loadSelfScheduleInterview(token: string | undefined, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const normalized = (token || '').trim();
    if (!normalized || normalized.length > 128) {
      return null;
    }
    const interview = await db.interview.findFirst({
      where: { selfScheduleToken: normalized },
      select: {
        id: true,
        applicationId: true,
        round: true,
        durationMinutes: true,
        location: true,
        meetingLink: true,
        videoProvider: true,
        calendarEventId: true,
        interviewerId: true,
        status: true,
        panelMembers: true,
        selfScheduleEnabled: true,
        selfScheduleTokenExpiresAt: true,
        interviewer: {
          select: {
            firstName: true,
            location: { select: { timezone: true, workingHours: true } },
          },
        },
        application: {
          select: {
            requisition: {
              select: {
                title: true,
                companyId: true,
                company: {
                  select: { timezone: true, workingDays: true, settings: true },
                },
              },
            },
          },
        },
      },
    });
    if (!interview) {
      return null;
    }
    return {
      id: interview.id,
      applicationId: interview.applicationId,
      round: interview.round,
      durationMinutes: interview.durationMinutes,
      location: interview.location,
      meetingLink: interview.meetingLink,
      videoProvider: interview.videoProvider,
      calendarEventId: interview.calendarEventId,
      interviewerId: interview.interviewerId,
      status: interview.status,
      panelMembers: interview.panelMembers,
      selfScheduleEnabled: interview.selfScheduleEnabled,
      selfScheduleTokenExpiresAt: interview.selfScheduleTokenExpiresAt,
      interviewerFirstName: interview.interviewer.firstName,
      interviewerLocation: interview.interviewer.location,
      jobTitle: interview.application.requisition.title,
      companyId: interview.application.requisition.companyId,
      timeZone: interview.application.requisition.company?.timezone,
      workingDays: interview.application.requisition.company?.workingDays,
      settings: interview.application.requisition.company?.settings,
    };
  }

  private classifySelfScheduleLink(
    interview: Awaited<ReturnType<InterviewsService['loadSelfScheduleInterview']>>
  ): 'valid' | 'expired' | 'unavailable' {
    if (!interview || !interview.selfScheduleEnabled) {
      return 'unavailable';
    }
    if (
      interview.status !== InterviewStatus.SCHEDULED &&
      interview.status !== InterviewStatus.RESCHEDULED
    ) {
      return 'unavailable';
    }
    if (
      interview.selfScheduleTokenExpiresAt &&
      interview.selfScheduleTokenExpiresAt.getTime() <= Date.now()
    ) {
      return 'expired';
    }
    return 'valid';
  }

  private toPublicSelfScheduleSummary(
    interview: NonNullable<Awaited<ReturnType<InterviewsService['loadSelfScheduleInterview']>>>
  ) {
    return {
      status: 'valid' as const,
      timeZone: resolveTimeZone(interview.timeZone),
      durationMinutes: interview.durationMinutes,
      round: interview.round,
      jobTitle: interview.jobTitle,
      interviewerFirstName: interview.interviewerFirstName,
    };
  }

  private async buildSlotsForInterview(
    interview: NonNullable<Awaited<ReturnType<InterviewsService['loadSelfScheduleInterview']>>>,
    db: Prisma.TransactionClient | PrismaService = this.prisma
  ) {
    const participantIds = Array.from(
      new Set([interview.interviewerId, ...this.extractPanelInterviewerIds(interview)])
    );
    const panelEmployees = await db.employee.findMany({
      where: { id: { in: participantIds } },
      select: {
        id: true,
        location: { select: { timezone: true, workingHours: true } },
      },
    });
    const participants: SelfScheduleParticipantHours[] = participantIds.map(id => {
      if (id === interview.interviewerId && interview.interviewerLocation) {
        return {
          timeZone: interview.interviewerLocation.timezone,
          workingHours: interview.interviewerLocation.workingHours,
        };
      }
      const employee = panelEmployees.find(entry => entry.id === id);
      return {
        timeZone: employee?.location?.timezone || interview.timeZone,
        workingHours: employee?.location?.workingHours,
      };
    });
    const rangeEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const busyRows = await db.interview.findMany({
      where: {
        id: { not: interview.id },
        status: { in: [InterviewStatus.SCHEDULED, InterviewStatus.RESCHEDULED] },
        scheduledAt: { lte: rangeEnd },
        OR: [
          { interviewerId: { in: participantIds } },
          ...participantIds.map(id => ({
            panelMembers: { string_contains: id },
          })),
        ],
      },
      select: { scheduledAt: true, durationMinutes: true },
    });
    const busy: SelfScheduleBusyInterval[] = busyRows.map(row => ({
      start: row.scheduledAt,
      durationMinutes: row.durationMinutes,
    }));
    return buildSelfScheduleSlots({
      now: new Date(),
      durationMinutes: interview.durationMinutes,
      timeZone: resolveTimeZone(interview.timeZone),
      workingDays: interview.workingDays,
      bufferMinutes: readInterviewBufferMinutes(interview.settings),
      participants,
      busy,
    });
  }

  private generateSelfScheduleToken() {
    // >=16 bytes (128 bits) of cryptographic randomness so the token cannot be
    // guessed/brute-forced; base64url keeps it URL-safe for the self-schedule link.
    return randomBytes(16).toString('base64url');
  }

  private selfScheduleTokenExpiry() {
    return new Date(Date.now() + SELF_SCHEDULE_TOKEN_TTL_MS);
  }

  private async syncCalendarEvent(
    companyId: string,
    payload: {
      interviewId?: string;
      applicationId: string;
      interviewerId: string;
      round: string;
      scheduledAt: string;
      durationMinutes: number;
      meetingLink?: string;
      location?: string;
    }
  ) {
    const integration = await this.prisma.integrationConfig.findFirst({
      where: {
        companyId,
        isActive: true,
        syncEnabled: true,
        OR: [
          { name: { contains: 'calendar', mode: 'insensitive' } },
          { provider: IntegrationProvider.GOOGLE_WORKSPACE },
          { provider: IntegrationProvider.MS_TEAMS },
          { provider: 'CUSTOM' },
        ],
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (
      !integration ||
      !integration.config ||
      typeof integration.config !== 'object' ||
      Array.isArray(integration.config)
    ) {
      return undefined;
    }

    const config = integration.config as Record<string, unknown>;
    const endpoint = [
      config.calendarEndpoint,
      config.syncEndpoint,
      config.webhookUrl,
      config.endpoint,
    ].find(value => typeof value === 'string' && value.trim()) as string | undefined;

    if (!endpoint) {
      return undefined;
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (typeof config.accessToken === 'string' && config.accessToken.trim()) {
      headers.Authorization = `Bearer ${config.accessToken.trim()}`;
    } else if (typeof config.apiKey === 'string' && config.apiKey.trim()) {
      headers['x-api-key'] = config.apiKey.trim();
    }

    try {
      const safeEndpoint = await assertSafeOutboundUrl(endpoint);
      const response = await fetch(safeEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        return undefined;
      }

      const text = await response.text();
      if (!text) {
        return undefined;
      }

      const parsed = JSON.parse(text) as Record<string, unknown>;
      const eventIdCandidate = [parsed.eventId, parsed.calendarEventId, parsed.id].find(
        value => typeof value === 'string' && value.trim()
      ) as string | undefined;

      return eventIdCandidate;
    } catch {
      return undefined;
    }
  }

  private toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }
}
