import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IntegrationProvider, InterviewStatus, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CreateInterviewDto,
  FilterInterviewsDto,
  SelfScheduleInterviewDto,
  SubmitFeedbackDto,
  UpdateInterviewDto,
} from './dto';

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

@Injectable()
export class InterviewsService {
  private readonly maxInterviewPageSize = 100;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService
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

    const meetingLink =
      dto.meetingLink ||
      (await this.resolveMeetingLink(dto.videoProvider, application.requisition.companyId));
    const calendarEventId = await this.syncCalendarEvent(application.requisition.companyId, {
      applicationId: dto.applicationId,
      interviewerId: dto.interviewerId,
      round: dto.round,
      scheduledAt: dto.scheduledAt,
      durationMinutes: dto.durationMinutes || 60,
      meetingLink,
      location: dto.location,
    });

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

    await this.sendScheduleNotification(interview.id);

    return interview;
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

    if (dto.scheduledAt) {
      this.assertValidScheduleWindow(dto.scheduledAt, durationMinutes);
      await this.ensureNoConflict(effectiveInterviewerId, dto.scheduledAt, durationMinutes, id);
      for (const panelInterviewerId of effectivePanelInterviewerIds) {
        if (panelInterviewerId !== effectiveInterviewerId) {
          await this.ensureNoConflict(panelInterviewerId, dto.scheduledAt, durationMinutes, id);
        }
      }
    }

    await this.validateOptionalUrl(dto.meetingLink, 'meetingLink');
    await this.validateOptionalUrl(dto.recordingUrl, 'recordingUrl');

    const calendarEventId =
      dto.scheduledAt || dto.meetingLink || dto.location || dto.interviewerId
        ? await this.syncCalendarEvent(interview.application.requisition.companyId, {
            interviewId: interview.id,
            applicationId: interview.applicationId,
            interviewerId: dto.interviewerId || interview.interviewerId,
            round: interview.round,
            scheduledAt: dto.scheduledAt || interview.scheduledAt.toISOString(),
            durationMinutes,
            meetingLink: dto.meetingLink || interview.meetingLink || undefined,
            location: dto.location || interview.location || undefined,
          })
        : undefined;

    return this.prisma.interview.update({
      where: { id },
      data: {
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
        durationMinutes,
        location: dto.location,
        meetingLink: dto.meetingLink,
        interviewerId: dto.interviewerId,
        videoProvider: dto.videoProvider,
        calendarEventId,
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

    return this.prisma.interview.update({
      where: { id },
      data: { status: InterviewStatus.CANCELLED },
    });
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

    const calendarEventId = await this.syncCalendarEvent(
      interview.application.requisition.companyId,
      {
        interviewId: interview.id,
        applicationId: interview.applicationId,
        interviewerId: interview.interviewerId,
        round: interview.round,
        scheduledAt: newScheduledAt,
        durationMinutes: interview.durationMinutes,
        meetingLink: interview.meetingLink || undefined,
        location: interview.location || undefined,
      }
    );

    const result = await this.prisma.interview.update({
      where: { id },
      data: {
        scheduledAt: new Date(newScheduledAt),
        status: InterviewStatus.RESCHEDULED,
        calendarEventId,
        feedback: remarks
          ? `${interview.feedback || ''}\nReschedule note: ${remarks}`.trim()
          : interview.feedback,
      },
    });

    await this.sendScheduleNotification(id, 'Interview rescheduled');
    return result;
  }

  async selfSchedule(dto: SelfScheduleInterviewDto) {
    const interview = await this.prisma.interview.findFirst({
      where: {
        selfScheduleEnabled: true,
        selfScheduleToken: dto.token,
        status: {
          in: [InterviewStatus.SCHEDULED, InterviewStatus.RESCHEDULED],
        },
      },
      include: {
        application: {
          include: {
            requisition: { select: { companyId: true } },
          },
        },
      },
    });

    if (!interview) {
      throw new NotFoundException('Invalid or expired self-schedule token');
    }

    // Reject a token past its expiry window even though the row still carries it.
    // A null expiry (legacy rows issued before this column existed) is treated as
    // non-expiring to preserve existing links.
    if (
      interview.selfScheduleTokenExpiresAt &&
      interview.selfScheduleTokenExpiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException('Self-schedule link has expired');
    }

    this.assertValidScheduleWindow(
      dto.scheduledAt,
      dto.durationMinutes || interview.durationMinutes
    );
    await this.validateOptionalUrl(dto.meetingLink, 'meetingLink');

    await this.ensureNoConflict(
      interview.interviewerId,
      dto.scheduledAt,
      dto.durationMinutes || interview.durationMinutes,
      interview.id
    );
    for (const panelInterviewerId of this.extractPanelInterviewerIds(interview)) {
      if (panelInterviewerId !== interview.interviewerId) {
        await this.ensureNoConflict(
          panelInterviewerId,
          dto.scheduledAt,
          dto.durationMinutes || interview.durationMinutes,
          interview.id
        );
      }
    }

    const updated = await this.prisma.interview.update({
      where: { id: interview.id },
      data: {
        scheduledAt: new Date(dto.scheduledAt),
        durationMinutes: dto.durationMinutes || interview.durationMinutes,
        location: dto.location || interview.location,
        meetingLink: dto.meetingLink || interview.meetingLink,
        calendarEventId: await this.syncCalendarEvent(interview.application.requisition.companyId, {
          interviewId: interview.id,
          applicationId: interview.applicationId,
          interviewerId: interview.interviewerId,
          round: interview.round,
          scheduledAt: dto.scheduledAt,
          durationMinutes: dto.durationMinutes || interview.durationMinutes,
          meetingLink: dto.meetingLink || interview.meetingLink || undefined,
          location: dto.location || interview.location || undefined,
        }),
        candidateSelfScheduledAt: new Date(),
        // Consume the single-use self-schedule token once the candidate has
        // booked: clearing the token (and disabling self-scheduling) prevents the
        // same link from being replayed to repeatedly reschedule the interview
        // while it remains in SCHEDULED/RESCHEDULED status.
        selfScheduleToken: null,
        selfScheduleTokenExpiresAt: null,
        selfScheduleEnabled: false,
      },
    });

    await this.sendScheduleNotification(updated.id, 'Interview self-scheduled by candidate');
    return updated;
  }

  async sendReminder(id: string, actor: AuthenticatedUser) {
    const interview = await this.loadInterviewById(id);
    this.assertActorCanManageInterview(actor, interview);

    await this.sendScheduleNotification(id, 'Interview reminder');

    return this.prisma.interview.update({
      where: { id },
      data: {
        reminderSentAt: new Date(),
      },
    });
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

  private async sendScheduleNotification(interviewId: string, prefix?: string) {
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
              select: { title: true },
            },
          },
        },
        interviewer: {
          select: {
            firstName: true,
            lastName: true,
            workEmail: true,
          },
        },
      },
    });

    if (!interview) {
      return;
    }

    const recipients = [
      interview.application.candidate.email,
      interview.interviewer.workEmail,
    ].filter((value): value is string => Boolean(value));

    if (recipients.length === 0) {
      return;
    }

    const subject = `${prefix ? `${prefix}: ` : ''}${interview.application.requisition.title} interview (${interview.round})`;
    const message = [
      `Candidate: ${interview.application.candidate.firstName} ${interview.application.candidate.lastName}`,
      `Interviewer: ${interview.interviewer.firstName} ${interview.interviewer.lastName}`,
      `Scheduled at: ${interview.scheduledAt.toISOString()}`,
      `Duration: ${interview.durationMinutes} minutes`,
      interview.meetingLink ? `Meeting link: ${interview.meetingLink}` : '',
      interview.location ? `Location: ${interview.location}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await this.notificationsService.sendSystemNotification({
      subject,
      message,
      emailRecipients: recipients,
    });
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
