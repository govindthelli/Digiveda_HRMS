import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DomainEventsService } from '../notifications/domain-events.service';
import { PrismaService } from '../../common/prisma';
import { OneOnOneTalkingPointSource, Prisma } from '@prisma/client';
import { assertRecordInTenant } from '../../common/utils/tenant-scope.util';
import {
  AddTalkingPointDto,
  CreateActionItemDto,
  CreateAgendaTemplateDto,
  CreateMeetingDto,
  LinkFeedbackDiscussionDto,
  UpdateMeetingDto,
  UpdateTalkingPointDto,
} from './dto';

interface OneOnOneActor {
  employeeId?: string | null;
  isHrAdmin?: boolean;
  companyId?: string | null;
}

@Injectable()
export class OneOnOnesService {
  constructor(
    private prisma: PrismaService,
    @Optional() private readonly domainEvents?: DomainEventsService
  ) {}

  /**
   * A one-on-one meeting carries the manager's confidential `privateNotes`. The
   * class-level role guard (MANAGER+) and tenant scope alone are insufficient:
   * any manager in the tenant could otherwise read/overwrite another manager's
   * private 1:1 record (CWE-639 / OWASP A01). Beyond tenant isolation, restrict a
   * non-HR actor to meetings they actually participate in.
   *
   *  - HR admins (and super-admins): allowed within their tenant (no participant
   *    restriction) — preserves existing HR oversight behaviour.
   *  - Plain managers / employees: must be the meeting's `managerId` or
   *    `employeeId`.
   *
   * Returns whether the actor is the meeting's manager (used to decide whether the
   * manager-private notes may be exposed).
   */
  private assertMeetingParticipantAccess(
    meeting: { managerId?: string | null; employeeId?: string | null },
    actor: OneOnOneActor | undefined,
    action: 'view' | 'manage'
  ): { isManager: boolean } {
    // Internal callers (no actor) keep prior behaviour; tenant scope is still
    // enforced separately by findOne via the company filter.
    if (!actor) {
      return { isManager: true };
    }

    const employeeId = String(actor.employeeId || '').trim();

    if (actor.isHrAdmin) {
      return { isManager: true };
    }

    const isManager = !!employeeId && meeting.managerId === employeeId;
    const isEmployee = !!employeeId && meeting.employeeId === employeeId;

    if (!isManager && !isEmployee) {
      // Mirror findOne: do not leak existence of meetings the actor cannot access.
      throw new NotFoundException('Meeting not found');
    }

    // Only the meeting's manager (or HR) may mutate the record; the employee
    // participant must not overwrite the manager's private notes/agenda.
    if (action === 'manage' && !isManager) {
      throw new ForbiddenException(
        'Only the meeting manager or an HR admin can update this meeting'
      );
    }

    return { isManager };
  }

  /**
   * By-id manager reads (upcoming meetings, follow-up items) are gated only by the
   * MANAGER+ role guard and tenant scope, which lets any manager target an arbitrary
   * managerId in the tenant (CWE-639 / OWASP A01). Restrict a non-HR actor to either
   * their own id or a manager who reports (directly/indirectly) to them. HR admins
   * (and internal callers with no actor) keep tenant-wide oversight.
   */
  private async assertActorCanReadManagerScope(targetManagerId: string, actor?: OneOnOneActor) {
    if (!actor || actor.isHrAdmin) {
      return;
    }

    const actorEmployeeId = String(actor.employeeId || '').trim();
    if (!actorEmployeeId) {
      throw new ForbiddenException('You can only view your own team meetings');
    }

    if (actorEmployeeId === targetManagerId) {
      return;
    }

    // Walk up the reporting line from the target manager; allow when the actor is a
    // (skip-level) manager of that manager. Stop on a cycle or the top of the chain.
    const visited = new Set<string>();
    let currentEmployeeId: string | null = targetManagerId;
    while (currentEmployeeId && !visited.has(currentEmployeeId)) {
      visited.add(currentEmployeeId);
      const lookupId: string = currentEmployeeId;
      const node: { reportingManagerId: string | null } | null =
        await this.prisma.employee.findUnique({
          where: { id: lookupId },
          select: { reportingManagerId: true },
        });
      const managerId: string | null = node?.reportingManagerId || null;
      if (managerId && managerId === actorEmployeeId) {
        return;
      }
      currentEmployeeId = managerId;
    }

    throw new ForbiddenException(
      'You can only view meetings for yourself or your direct/indirect reports'
    );
  }

  private normalizeTemplateList(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as string[];
    }

    return value
      .map(item => {
        if (typeof item === 'string') return item.trim();
        if (!item || typeof item !== 'object' || Array.isArray(item)) return '';
        const record = item as Record<string, unknown>;
        return String(record.title || record.name || record.prompt || '').trim();
      })
      .filter(Boolean);
  }

  private buildAgenda(
    dto: CreateMeetingDto,
    template?: { name: string; sections: unknown; talkingPoints?: unknown } | null
  ) {
    if (dto.agenda && dto.agenda.trim().length > 0) {
      return dto.agenda;
    }

    const sections: string[] = [];
    if (template) {
      sections.push(`Template: ${template.name}`);
      const templateSections = this.normalizeTemplateList(template.sections);
      if (templateSections.length) {
        sections.push(`Sections: ${templateSections.join('; ')}`);
      }
    }
    if (dto.agendaTemplate?.trim()) {
      sections.push(`Template: ${dto.agendaTemplate.trim()}`);
    }
    if (dto.talkingPoints?.length) {
      sections.push(`Talking Points: ${dto.talkingPoints.join('; ')}`);
    }
    if (dto.feedbackTopics?.length) {
      sections.push(`Feedback Discussion: ${dto.feedbackTopics.join('; ')}`);
    }

    return sections.length > 0 ? sections.join('\n') : undefined;
  }

  private async loadAgendaTemplate(templateId?: string) {
    if (!templateId) return null;
    const template = await this.prisma.oneOnOneAgendaTemplate.findUnique({
      where: { id: templateId },
    });
    if (!template || !template.isActive) {
      throw new NotFoundException('Agenda template not found');
    }
    return template;
  }

  private async ensureFeedbackExists(feedbackId: string) {
    const feedback = await this.prisma.feedback.findUnique({
      where: { id: feedbackId },
      select: { id: true },
    });
    if (!feedback) {
      throw new NotFoundException('Feedback not found');
    }
  }

  private async createStructuredTalkingPoints(
    meetingId: string,
    dto: CreateMeetingDto,
    template?: { talkingPoints?: unknown } | null
  ) {
    const templatePoints = this.normalizeTemplateList(template?.talkingPoints).map(title => ({
      meetingId,
      sourceType: OneOnOneTalkingPointSource.TEMPLATE,
      title,
    }));
    const manualPoints = (dto.talkingPoints || []).map(title => ({
      meetingId,
      sourceType: OneOnOneTalkingPointSource.MANUAL,
      title,
    }));
    const feedbackPoints = (dto.feedbackTopics || []).map(title => ({
      meetingId,
      sourceType: OneOnOneTalkingPointSource.FEEDBACK,
      title,
    }));

    const data = [...templatePoints, ...manualPoints, ...feedbackPoints];
    if (data.length > 0) {
      await this.prisma.oneOnOneTalkingPoint.createMany({ data });
    }

    if (dto.feedbackIds?.length) {
      await Promise.all(
        [...new Set(dto.feedbackIds)].map(async feedbackId => {
          await this.ensureFeedbackExists(feedbackId);
          return this.prisma.oneOnOneFeedbackDiscussion.upsert({
            where: {
              meetingId_feedbackId: {
                meetingId,
                feedbackId,
              },
            },
            update: {},
            create: {
              meetingId,
              feedbackId,
            },
          });
        })
      );
    }
  }

  private getNextRecurringDate(currentDate: Date, recurringPattern?: string | null) {
    const pattern = (recurringPattern || 'WEEKLY').toUpperCase();
    const nextDate = new Date(currentDate);
    const increments: Record<string, number> = {
      WEEKLY: 7,
      BIWEEKLY: 14,
      MONTHLY: 30,
      QUARTERLY: 90,
    };
    nextDate.setDate(nextDate.getDate() + (increments[pattern] || 7));
    return nextDate;
  }

  async create(managerId: string, dto: CreateMeetingDto) {
    const scheduledAt = new Date(dto.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException('Invalid scheduledAt date');
    }

    const agendaTemplate = await this.loadAgendaTemplate(dto.agendaTemplateId);
    const meeting = await this.prisma.oneOnOneMeeting.create({
      data: {
        managerId,
        employeeId: dto.employeeId,
        title: dto.title,
        scheduledAt,
        duration: dto.duration || 30,
        location: dto.location,
        meetingLink: dto.meetingLink,
        isRecurring: dto.isRecurring || false,
        recurringPattern: dto.recurringPattern,
        agenda: this.buildAgenda(dto, agendaTemplate),
        agendaTemplateId: dto.agendaTemplateId,
        goalsDiscussed: dto.goalsDiscussed || [],
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        actionItems: true,
      },
    });

    await this.createStructuredTalkingPoints(meeting.id, dto, agendaTemplate);
    if (this.domainEvents) {
      const companyId = (
        await this.prisma.employee.findUnique({
          where: { id: dto.employeeId },
          select: { companyId: true },
        })
      )?.companyId;
      if (companyId) {
        await this.domainEvents.enqueue(this.prisma, {
          companyId,
          eventKey: 'one_on_one.scheduled',
          idempotencyKey: `one_on_one.scheduled:${meeting.id}`,
          payload: {
            recipientEmployeeIds: [dto.employeeId],
            actorEmployeeId: managerId,
            entityType: 'one_on_one',
            entityId: meeting.id,
            link: '/performance/one-on-ones',
            variables: { title: meeting.title || 'One-on-one meeting' },
          },
        });
        this.domainEvents.kick();
      }
    }
    return meeting;
  }

  async findAll(
    params: {
      skip?: number;
      take?: number;
      managerId?: string;
      employeeId?: string;
      upcoming?: boolean;
      companyId?: string | null;
    },
    actor?: OneOnOneActor
  ) {
    const { skip, take, managerId, employeeId, upcoming, companyId } = params;

    const where: Prisma.OneOnOneMeetingWhereInput = {};
    if (managerId) where.managerId = managerId;
    if (employeeId) where.employeeId = employeeId;
    // OneOnOneMeeting has no companyId column; scope through the employee relation.
    if (companyId) where.employee = { companyId };
    if (upcoming) {
      where.scheduledAt = { gte: new Date() };
      where.isCompleted = false;
      where.isCancelled = false;
    }

    // A non-HR actor may only list meetings they participate in (as manager or as
    // the employee), so a manager cannot enumerate other managers' private 1:1s.
    const actorEmployeeId = String(actor?.employeeId || '').trim();
    const restrictToParticipant = !!actor && !actor.isHrAdmin;
    if (restrictToParticipant) {
      if (!actorEmployeeId) {
        return { data: [], total: 0, skip, take };
      }
      where.OR = [{ managerId: actorEmployeeId }, { employeeId: actorEmployeeId }];
    }

    const [data, total] = await Promise.all([
      this.prisma.oneOnOneMeeting.findMany({
        where,
        skip,
        take,
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          actionItems: true,
        },
        orderBy: { scheduledAt: upcoming ? 'asc' : 'desc' },
      }),
      this.prisma.oneOnOneMeeting.count({ where }),
    ]);

    // Strip the manager-private notes from rows where the actor is the employee
    // participant (not the meeting's manager and not an HR admin).
    const scrubbed = restrictToParticipant
      ? data.map(meeting =>
          meeting.managerId === actorEmployeeId ? meeting : { ...meeting, privateNotes: null }
        )
      : data;

    return { data: scrubbed, total, skip, take };
  }

  async findOne(id: string, companyId?: string | null, actor?: OneOnOneActor) {
    const meeting = await this.prisma.oneOnOneMeeting.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            companyId: true,
          },
        },
        actionItems: {
          orderBy: { createdAt: 'desc' },
        },
        talkingPoints: {
          orderBy: { createdAt: 'asc' },
        },
        feedbackDiscussions: {
          include: { feedback: true },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    // OneOnOneMeeting has no companyId column; enforce tenant scope via the employee
    // and do not leak existence of cross-tenant records (private notes are sensitive).
    if (!meeting) {
      throw new NotFoundException('Meeting not found');
    }
    assertRecordInTenant(companyId ?? null, meeting.employee?.companyId ?? null);

    // Beyond tenant isolation, a non-HR actor may only access meetings they
    // participate in (as manager or as the employee).
    const { isManager } = this.assertMeetingParticipantAccess(meeting, actor, 'view');

    // The employee participant must never receive the manager's private notes.
    if (actor && !actor.isHrAdmin && !isManager) {
      return { ...meeting, privateNotes: null };
    }
    return meeting;
  }

  async update(
    id: string,
    dto: UpdateMeetingDto,
    companyId?: string | null,
    actor?: OneOnOneActor
  ) {
    const existingMeeting = await this.findOne(id, companyId, actor);
    // Only the meeting's manager (or an HR admin) may mutate the record; the
    // employee participant must not overwrite the manager's private notes/agenda.
    this.assertMeetingParticipantAccess(existingMeeting, actor, 'manage');
    if (dto.isCancelled && !dto.cancelReason) {
      throw new BadRequestException('cancelReason is required when cancelling a meeting');
    }

    const shouldCreateRecurringFollowUp =
      dto.isCompleted === true &&
      existingMeeting.isCompleted === false &&
      existingMeeting.isRecurring === true;

    const updatedMeeting = await this.prisma.oneOnOneMeeting.update({
      where: { id },
      data: {
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
        duration: dto.duration,
        location: dto.location,
        meetingLink: dto.meetingLink,
        agenda: dto.agenda,
        privateNotes: dto.privateNotes,
        sharedNotes: dto.sharedNotes,
        isCompleted: dto.isCompleted,
        completedAt: dto.isCompleted ? new Date() : undefined,
        isCancelled: dto.isCancelled,
        cancelReason: dto.cancelReason,
        goalsDiscussed: dto.goalsDiscussed,
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
      },
    });

    if (shouldCreateRecurringFollowUp) {
      await this.prisma.oneOnOneMeeting.create({
        data: {
          managerId: existingMeeting.managerId,
          employeeId: existingMeeting.employeeId,
          title: existingMeeting.title,
          scheduledAt: this.getNextRecurringDate(
            existingMeeting.scheduledAt,
            existingMeeting.recurringPattern
          ),
          duration: existingMeeting.duration,
          location: existingMeeting.location,
          meetingLink: existingMeeting.meetingLink,
          isRecurring: true,
          recurringPattern: existingMeeting.recurringPattern,
          agenda: existingMeeting.agenda,
          goalsDiscussed: existingMeeting.goalsDiscussed || [],
        },
      });
    }

    return updatedMeeting;
  }

  async addActionItem(meetingId: string, dto: CreateActionItemDto, companyId?: string | null) {
    await this.findOne(meetingId, companyId);

    return this.prisma.oneOnOneActionItem.create({
      data: {
        meetingId,
        title: dto.title,
        description: dto.description,
        assignedTo: dto.assignedTo,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
      },
    });
  }

  async createAgendaTemplate(createdById: string | undefined, dto: CreateAgendaTemplateDto) {
    if (!Array.isArray(dto.sections) || dto.sections.length === 0) {
      throw new BadRequestException('At least one agenda template section is required');
    }

    return this.prisma.oneOnOneAgendaTemplate.create({
      data: {
        name: dto.name,
        description: dto.description,
        sections: dto.sections as Prisma.InputJsonValue,
        talkingPoints: (dto.talkingPoints || []) as Prisma.InputJsonValue,
        isActive: dto.isActive ?? true,
        createdById,
      },
    });
  }

  async getAgendaTemplates(activeOnly = true) {
    return this.prisma.oneOnOneAgendaTemplate.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: { name: 'asc' },
    });
  }

  async addTalkingPoint(meetingId: string, dto: AddTalkingPointDto, companyId?: string | null) {
    await this.findOne(meetingId, companyId);
    if (dto.feedbackId) {
      await this.ensureFeedbackExists(dto.feedbackId);
    }
    if (dto.goalId) {
      const goal = await this.prisma.goal.findUnique({
        where: { id: dto.goalId },
        select: { id: true },
      });
      if (!goal) {
        throw new NotFoundException('Goal not found');
      }
    }

    return this.prisma.oneOnOneTalkingPoint.create({
      data: {
        meetingId,
        sourceType: dto.sourceType || OneOnOneTalkingPointSource.MANUAL,
        title: dto.title,
        details: dto.details,
        feedbackId: dto.feedbackId,
        goalId: dto.goalId,
      },
    });
  }

  async updateTalkingPoint(pointId: string, dto: UpdateTalkingPointDto, companyId?: string | null) {
    const existing = await this.prisma.oneOnOneTalkingPoint.findUnique({
      where: { id: pointId },
      include: { meeting: { include: { employee: { select: { companyId: true } } } } },
    });
    // OneOnOneTalkingPoint has no companyId column; enforce tenant scope via the
    // owning meeting's employee and do not leak existence of cross-tenant records.
    if (!existing || (companyId && existing.meeting?.employee?.companyId !== companyId)) {
      throw new NotFoundException('Talking point not found');
    }

    return this.prisma.oneOnOneTalkingPoint.update({
      where: { id: pointId },
      data: {
        title: dto.title,
        details: dto.details,
        isDiscussed: dto.isDiscussed,
        discussedAt: dto.isDiscussed ? new Date() : dto.isDiscussed === false ? null : undefined,
      },
    });
  }

  async getTalkingPoints(meetingId: string, companyId?: string | null, actor?: OneOnOneActor) {
    await this.findOne(meetingId, companyId, actor);
    return this.prisma.oneOnOneTalkingPoint.findMany({
      where: { meetingId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async linkFeedbackDiscussion(
    meetingId: string,
    discussedBy: string | undefined,
    dto: LinkFeedbackDiscussionDto,
    companyId?: string | null
  ) {
    await this.findOne(meetingId, companyId);
    await this.ensureFeedbackExists(dto.feedbackId);

    return this.prisma.oneOnOneFeedbackDiscussion.upsert({
      where: {
        meetingId_feedbackId: {
          meetingId,
          feedbackId: dto.feedbackId,
        },
      },
      update: {
        notes: dto.notes,
        discussedBy,
      },
      create: {
        meetingId,
        feedbackId: dto.feedbackId,
        notes: dto.notes,
        discussedBy,
      },
    });
  }

  async getFeedbackDiscussions(
    meetingId: string,
    companyId?: string | null,
    actor?: OneOnOneActor
  ) {
    await this.findOne(meetingId, companyId, actor);
    return this.prisma.oneOnOneFeedbackDiscussion.findMany({
      where: { meetingId },
      include: { feedback: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateActionItem(itemId: string, isCompleted: boolean, companyId?: string | null) {
    const existing = await this.prisma.oneOnOneActionItem.findUnique({
      where: { id: itemId },
      include: { meeting: { include: { employee: { select: { companyId: true } } } } },
    });
    // OneOnOneActionItem has no companyId column; enforce tenant scope via the
    // owning meeting's employee and do not leak existence of cross-tenant records.
    if (!existing || (companyId && existing.meeting?.employee?.companyId !== companyId)) {
      throw new NotFoundException('Action item not found');
    }

    return this.prisma.oneOnOneActionItem.update({
      where: { id: itemId },
      data: {
        isCompleted,
        completedAt: isCompleted ? new Date() : null,
      },
    });
  }

  async getUpcoming(managerId: string, companyId?: string | null, actor?: OneOnOneActor) {
    await this.assertActorCanReadManagerScope(managerId, actor);
    return this.prisma.oneOnOneMeeting.findMany({
      where: {
        managerId,
        scheduledAt: { gte: new Date() },
        isCompleted: false,
        isCancelled: false,
        // SEC-M26: OneOnOneMeeting has no companyId column; scope via the employee
        // relation so a managerId from another tenant cannot expose its meetings.
        ...(companyId ? { employee: { companyId } } : {}),
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: { scheduledAt: 'asc' },
      take: 10,
    });
  }

  async getFollowUpItems(managerId: string, companyId?: string | null, actor?: OneOnOneActor) {
    await this.assertActorCanReadManagerScope(managerId, actor);
    return this.prisma.oneOnOneActionItem.findMany({
      where: {
        isCompleted: false,
        meeting: {
          managerId,
          isCancelled: false,
          // SEC-M26: scope action items via the owning meeting's employee relation.
          ...(companyId ? { employee: { companyId } } : {}),
        },
      },
      include: {
        meeting: {
          select: {
            id: true,
            title: true,
            scheduledAt: true,
            employeeId: true,
          },
        },
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async getCalendarEvent(id: string, companyId?: string | null, actor?: OneOnOneActor) {
    const meeting = await this.findOne(id, companyId, actor);

    const startDate = new Date(meeting.scheduledAt);
    const endDate = new Date(startDate);
    endDate.setMinutes(endDate.getMinutes() + (meeting.duration || 30));

    const toCalendarFormat = (date: Date) =>
      date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

    const googleCalendarUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
      meeting.title || '1-on-1 Meeting'
    )}&dates=${toCalendarFormat(startDate)}/${toCalendarFormat(endDate)}&details=${encodeURIComponent(
      meeting.agenda || '1-on-1 discussion'
    )}&location=${encodeURIComponent(meeting.location || meeting.meetingLink || '')}`;

    return {
      meetingId: meeting.id,
      title: meeting.title || '1-on-1 Meeting',
      startsAt: startDate.toISOString(),
      endsAt: endDate.toISOString(),
      location: meeting.location || null,
      meetingLink: meeting.meetingLink || null,
      googleCalendarUrl,
    };
  }
}
