import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, TicketCategory, TicketPriority, TicketStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { shouldRunBackgroundJob } from '../../common/utils/background-jobs.util';
import {
  AssignTicketDto,
  CloseTicketDto,
  CreateKBArticleDto,
  CreateTicketCommentDto,
  CreateTicketDto,
  CreateTicketRoutingRuleDto,
  EscalateTicketDto,
  KBHelpfulDto,
  LogSearchClickDto,
  ReopenTicketDto,
  ResolveTicketDto,
  UpdateKBArticleDto,
  UpdateTicketDto,
  UpdateTicketRoutingRuleDto,
  UpdateTicketStatusDto,
} from './dto';

const ACTIVE_TICKET_STATUSES: TicketStatus[] = [
  TicketStatus.OPEN,
  TicketStatus.ASSIGNED,
  TicketStatus.IN_PROGRESS,
  TicketStatus.WAITING_ON_REQUESTER,
  TicketStatus.WAITING_ON_THIRD_PARTY,
  TicketStatus.REOPENED,
];

type Module18ActorContext = {
  employeeId?: string | null;
  companyId?: string | null;
  roleCode?: string | null;
};

type TicketAccessRecord = {
  companyId?: string | null;
  requesterId?: string | null;
  assigneeId?: string | null;
  escalatedToId?: string | null;
  status?: TicketStatus | null;
};

type KBArticleAccessRecord = {
  id: string;
  companyId: string;
  isPublished: boolean;
  viewCount: number;
  helpfulCount: number;
  notHelpfulCount: number;
};

@Injectable()
export class HelpdeskService {
  private readonly logger = new Logger(HelpdeskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly distributedJobLockService: DistributedJobLockService
  ) {}

  async createTicket(dto: CreateTicketDto, requesterId: string, actor?: Module18ActorContext) {
    const companyId = this.requireCompanyId(actor, 'Company context is required to create tickets');
    const now = new Date();
    const ticketNumber = this.generateTicketNumber();
    const priority = dto.priority ?? TicketPriority.MEDIUM;
    const routingRule = await this.findBestRoutingRule(companyId, dto.category, priority);
    const explicitSlaDeadline = this.isModule18AdminRole(actor?.roleCode)
      ? this.parseDateString(dto.slaDeadline, 'slaDeadline')
      : undefined;
    const routedSlaDeadline =
      !explicitSlaDeadline && routingRule?.slaHours
        ? new Date(now.getTime() + routingRule.slaHours * 60 * 60 * 1000)
        : undefined;
    const assigneeId = routingRule?.autoAssign ? (routingRule.assigneeId ?? undefined) : undefined;

    return this.prisma.ticket.create({
      data: {
        companyId,
        requesterId,
        ticketNumber,
        subject: this.requireText(dto.subject, 'subject'),
        description: this.requireText(dto.description, 'description'),
        category: dto.category,
        priority,
        status: assigneeId ? TicketStatus.ASSIGNED : TicketStatus.OPEN,
        assigneeId,
        assignedAt: assigneeId ? now : undefined,
        routingRuleId: routingRule?.id,
        slaDeadline: explicitSlaDeadline ?? routedSlaDeadline,
        slaBreached: false,
        isEscalated: false,
        attachments: (dto.attachments ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
        tags: dto.tags ?? undefined,
      },
      include: {
        requester: true,
        assignee: true,
        routingRule: true,
      },
    });
  }

  async findAllTickets(
    params: {
      status?: string;
      category?: string;
      priority?: string;
      assigneeId?: string;
      requesterId?: string;
      search?: string;
      skip?: number;
      take?: number;
    },
    actor?: Module18ActorContext
  ) {
    const {
      status,
      category,
      priority,
      assigneeId,
      requesterId,
      search,
      skip = 0,
      take = 20,
    } = params;
    const pagination = this.normalizePagination(skip, take);

    const where: Prisma.TicketWhereInput = actor?.companyId ? { companyId: actor.companyId } : {};
    if (status) where.status = status as TicketStatus;
    if (category) where.category = category as TicketCategory;
    if (priority) where.priority = priority as TicketPriority;
    if (assigneeId) where.assigneeId = assigneeId;
    if (requesterId) where.requesterId = requesterId;
    if (search) {
      where.OR = [
        { subject: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { ticketNumber: { contains: search, mode: 'insensitive' } },
      ];
    }

    const scopedWhere = this.scopeTicketWhere(where, actor);
    const [data, total] = await Promise.all([
      this.prisma.ticket.findMany({
        where: scopedWhere,
        skip: pagination.skip,
        take: pagination.take,
        orderBy: { createdAt: 'desc' },
        include: {
          requester: true,
          assignee: true,
          escalatedTo: true,
          routingRule: true,
          _count: { select: { comments: true } },
        },
      }),
      this.prisma.ticket.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async getMyTickets(employeeId: string, actor?: Module18ActorContext) {
    return this.prisma.ticket.findMany({
      where: this.scopeTicketWhere(
        {
          ...(actor?.companyId ? { companyId: actor.companyId } : {}),
          requesterId: employeeId,
        },
        actor
      ),
      orderBy: { createdAt: 'desc' },
      include: {
        assignee: true,
        escalatedTo: true,
        routingRule: true,
        _count: { select: { comments: true } },
      },
    });
  }

  async getAssignedTickets(employeeId: string, actor?: Module18ActorContext) {
    return this.prisma.ticket.findMany({
      where: this.scopeTicketWhere(
        {
          ...(actor?.companyId ? { companyId: actor.companyId } : {}),
          assigneeId: employeeId,
        },
        actor
      ),
      orderBy: { createdAt: 'desc' },
      include: {
        requester: true,
        escalatedTo: true,
        routingRule: true,
        _count: { select: { comments: true } },
      },
    });
  }

  async findOneTicket(id: string, actor?: Module18ActorContext) {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id },
      include: {
        requester: true,
        assignee: true,
        escalatedTo: true,
        routingRule: true,
      },
    });
    if (!ticket) {
      throw new NotFoundException('Ticket not found');
    }

    this.assertTicketViewAccess(ticket, actor);
    const comments = await this.prisma.ticketComment.findMany({
      where: {
        ticketId: id,
        ...(this.canViewInternalTicketComments(ticket, actor) ? {} : { isInternal: false }),
      },
      orderBy: { createdAt: 'asc' },
      include: { author: true },
    });

    return {
      ...ticket,
      comments,
    };
  }

  async updateTicket(id: string, dto: UpdateTicketDto, actor?: Module18ActorContext) {
    const existing = await this.prisma.ticket.findUnique({
      where: { id },
      include: { routingRule: true },
    });
    if (!existing) {
      throw new NotFoundException('Ticket not found');
    }

    this.assertTicketEditAccess(existing, actor);
    const isAdmin = this.isModule18AdminRole(actor?.roleCode);
    const nextCategory = isAdmin ? (dto.category ?? existing.category) : existing.category;
    const nextPriority = isAdmin ? (dto.priority ?? existing.priority) : existing.priority;
    const routingChanged =
      isAdmin && (nextCategory !== existing.category || nextPriority !== existing.priority);
    const nextRoutingRule = routingChanged
      ? await this.findBestRoutingRule(existing.companyId, nextCategory, nextPriority)
      : existing.routingRule;
    const parsedSlaDeadline =
      isAdmin && dto.slaDeadline !== undefined
        ? this.parseDateString(dto.slaDeadline, 'slaDeadline')
        : existing.slaDeadline;
    const derivedSlaDeadline =
      isAdmin &&
      dto.slaDeadline === undefined &&
      routingChanged &&
      !existing.slaDeadline &&
      nextRoutingRule?.slaHours
        ? new Date(Date.now() + nextRoutingRule.slaHours * 60 * 60 * 1000)
        : undefined;
    const autoAssignedAssigneeId =
      isAdmin && !existing.assigneeId && nextRoutingRule?.autoAssign
        ? (nextRoutingRule.assigneeId ?? undefined)
        : undefined;

    return this.prisma.ticket.update({
      where: { id },
      data: {
        subject: dto.subject !== undefined ? this.requireText(dto.subject, 'subject') : undefined,
        description:
          dto.description !== undefined
            ? this.requireText(dto.description, 'description')
            : undefined,
        category: isAdmin ? dto.category : undefined,
        priority: isAdmin ? dto.priority : undefined,
        routingRuleId: routingChanged ? (nextRoutingRule?.id ?? null) : undefined,
        assigneeId: autoAssignedAssigneeId,
        assignedAt: autoAssignedAssigneeId ? new Date() : undefined,
        status:
          autoAssignedAssigneeId && existing.status === TicketStatus.OPEN
            ? TicketStatus.ASSIGNED
            : undefined,
        slaDeadline:
          isAdmin && dto.slaDeadline !== undefined
            ? (parsedSlaDeadline ?? null)
            : derivedSlaDeadline,
        attachments: (dto.attachments ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
        tags: dto.tags ?? undefined,
      },
      include: {
        requester: true,
        assignee: true,
        escalatedTo: true,
        routingRule: true,
      },
    });
  }

  async assignTicket(id: string, dto: AssignTicketDto, actor?: Module18ActorContext) {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id },
      include: { routingRule: true },
    });
    if (!ticket) {
      throw new NotFoundException('Ticket not found');
    }

    this.assertTicketManagementAccess(ticket, actor, 'assign');
    await this.ensureEmployeeBelongsToCompany(dto.assigneeId, ticket.companyId, 'assigneeId');
    const now = new Date();
    const computedSlaDeadline =
      ticket.slaDeadline ??
      (ticket.routingRule?.slaHours
        ? new Date(now.getTime() + ticket.routingRule.slaHours * 60 * 60 * 1000)
        : null);

    return this.prisma.ticket.update({
      where: { id },
      data: {
        assigneeId: dto.assigneeId,
        assignedAt: now,
        status: TicketStatus.ASSIGNED,
        slaDeadline: computedSlaDeadline ?? undefined,
      },
      include: {
        requester: true,
        assignee: true,
        escalatedTo: true,
        routingRule: true,
      },
    });
  }

  async updateTicketStatus(id: string, dto: UpdateTicketStatusDto, actor?: Module18ActorContext) {
    const ticket = await this.ensureTicketExists(id);
    this.assertTicketManagementAccess(ticket, actor, 'update');
    const now = new Date();
    const isResolved = dto.status === TicketStatus.RESOLVED;
    const isClosed = dto.status === TicketStatus.CLOSED;
    const data: Prisma.TicketUpdateInput = {
      status: dto.status,
      resolvedAt: isResolved ? now : undefined,
      closedAt: isClosed ? now : undefined,
    };

    if (!isResolved && dto.status !== TicketStatus.CLOSED && ticket.resolvedAt) {
      data.resolvedAt = null;
    }
    if (!isClosed && ticket.closedAt) {
      data.closedAt = null;
    }

    return this.prisma.ticket.update({
      where: { id },
      data,
      include: {
        requester: true,
        assignee: true,
        escalatedTo: true,
        routingRule: true,
      },
    });
  }

  async escalateTicket(id: string, dto: EscalateTicketDto, actor?: Module18ActorContext) {
    const ticket = await this.ensureTicketExists(id);
    this.assertTicketManagementAccess(ticket, actor, 'escalate');
    await this.ensureEmployeeBelongsToCompany(dto.escalatedToId, ticket.companyId, 'escalatedToId');
    return this.prisma.ticket.update({
      where: { id },
      data: {
        isEscalated: true,
        escalatedToId: dto.escalatedToId,
        escalatedAt: new Date(),
        escalationReason: this.requireText(dto.escalationReason, 'escalationReason'),
      },
      include: {
        requester: true,
        assignee: true,
        escalatedTo: true,
        routingRule: true,
      },
    });
  }

  async resolveTicket(id: string, dto: ResolveTicketDto, actor?: Module18ActorContext) {
    const ticket = await this.ensureTicketExists(id);
    this.assertTicketManagementAccess(ticket, actor, 'resolve');
    return this.prisma.ticket.update({
      where: { id },
      data: {
        status: TicketStatus.RESOLVED,
        resolutionNote: this.requireText(dto.resolutionNote, 'resolutionNote'),
        resolvedAt: new Date(),
      },
      include: {
        requester: true,
        assignee: true,
        escalatedTo: true,
        routingRule: true,
      },
    });
  }

  async closeTicket(id: string, dto: CloseTicketDto, actor?: Module18ActorContext) {
    const ticket = await this.ensureTicketExists(id);
    if (ticket.status !== TicketStatus.RESOLVED && ticket.status !== TicketStatus.CLOSED) {
      throw new BadRequestException(
        'Only resolved tickets can be closed with satisfaction feedback'
      );
    }
    this.assertTicketRequesterAccess(ticket, actor, 'close');

    return this.prisma.ticket.update({
      where: { id },
      data: {
        status: TicketStatus.CLOSED,
        closedAt: new Date(),
        satisfactionRating: dto.satisfactionRating,
        satisfactionComment: dto.satisfactionComment?.trim() || undefined,
      },
      include: {
        requester: true,
        assignee: true,
        escalatedTo: true,
        routingRule: true,
      },
    });
  }

  async reopenTicket(id: string, _dto: ReopenTicketDto, actor?: Module18ActorContext) {
    const ticket = await this.ensureTicketExists(id);
    if (ticket.status !== TicketStatus.RESOLVED && ticket.status !== TicketStatus.CLOSED) {
      throw new BadRequestException('Only resolved or closed tickets can be reopened');
    }
    this.assertTicketRequesterAccess(ticket, actor, 'reopen');

    return this.prisma.ticket.update({
      where: { id },
      data: {
        status: TicketStatus.REOPENED,
        resolvedAt: null,
        closedAt: null,
        satisfactionRating: null,
        satisfactionComment: null,
      },
      include: {
        requester: true,
        assignee: true,
        escalatedTo: true,
        routingRule: true,
      },
    });
  }

  async runTicketAutomation(actor?: Module18ActorContext) {
    const now = new Date();
    const companyScope = actor?.companyId ? { companyId: actor.companyId } : {};

    const slaUpdates = await this.prisma.ticket.updateMany({
      where: {
        ...companyScope,
        slaBreached: false,
        slaDeadline: { lt: now },
        status: { in: ACTIVE_TICKET_STATUSES },
      },
      data: {
        slaBreached: true,
      },
    });

    const escalationCandidates = await this.prisma.ticket.findMany({
      where: {
        ...companyScope,
        status: { in: ACTIVE_TICKET_STATUSES },
        isEscalated: false,
        routingRule: {
          is: {
            isActive: true,
            escalationHours: { not: null },
            escalationAssigneeId: { not: null },
          },
        },
      },
      include: {
        routingRule: true,
      },
    });

    let escalatedCount = 0;
    for (const ticket of escalationCandidates) {
      const rule = ticket.routingRule;
      if (!rule?.escalationHours || !rule.escalationAssigneeId) {
        continue;
      }
      const startAt = ticket.assignedAt ?? ticket.createdAt;
      const elapsedHours = (now.getTime() - startAt.getTime()) / (1000 * 60 * 60);
      if (elapsedHours < rule.escalationHours) {
        continue;
      }

      await this.prisma.ticket.update({
        where: { id: ticket.id },
        data: {
          isEscalated: true,
          escalatedToId: rule.escalationAssigneeId,
          escalatedAt: now,
          escalationReason:
            ticket.escalationReason ||
            `Auto-escalated by routing rule "${rule.name}" after ${rule.escalationHours} hour(s)`,
        },
      });
      escalatedCount += 1;
    }

    return {
      slaBreachedUpdated: slaUpdates.count,
      escalatedCount,
    };
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async processTicketAutomation() {
    if (!shouldRunBackgroundJob(this.logger, 'processTicketAutomation')) {
      return;
    }
    await this.distributedJobLockService.runExclusive(
      'processTicketAutomation',
      async () => {
        try {
          await this.runTicketAutomation();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.error(`Ticket automation failed: ${message}`);
        }
      },
      15 * 60 * 1000
    );
  }

  async createTicketRoutingRule(
    dto: CreateTicketRoutingRuleDto,
    createdById: string,
    actor?: Module18ActorContext
  ) {
    const companyId = this.requireCompanyId(
      actor,
      'Company context is required to create ticket routing rules'
    );
    if (dto.assigneeId) {
      await this.ensureEmployeeBelongsToCompany(dto.assigneeId, companyId, 'assigneeId');
    }
    if (dto.escalationAssigneeId) {
      await this.ensureEmployeeBelongsToCompany(
        dto.escalationAssigneeId,
        companyId,
        'escalationAssigneeId'
      );
    }

    return this.prisma.ticketRoutingRule.create({
      data: {
        companyId,
        name: this.requireText(dto.name, 'name'),
        category: dto.category,
        priority: dto.priority,
        assigneeId: dto.assigneeId,
        escalationAssigneeId: dto.escalationAssigneeId,
        slaHours: dto.slaHours,
        escalationHours: dto.escalationHours,
        autoAssign: dto.autoAssign ?? true,
        isActive: dto.isActive ?? true,
        createdById,
      },
      include: {
        assignee: true,
        escalationAssignee: true,
        createdBy: true,
      },
    });
  }

  async findTicketRoutingRules(
    params?: {
      category?: TicketCategory;
      priority?: TicketPriority;
      isActive?: boolean;
    },
    actor?: Module18ActorContext
  ) {
    return this.prisma.ticketRoutingRule.findMany({
      where: {
        ...(actor?.companyId ? { companyId: actor.companyId } : {}),
        ...(params?.category ? { category: params.category } : {}),
        ...(params?.priority ? { priority: params.priority } : {}),
        ...(params?.isActive !== undefined ? { isActive: params.isActive } : {}),
      },
      include: {
        assignee: true,
        escalationAssignee: true,
        createdBy: true,
      },
      orderBy: [{ category: 'asc' }, { priority: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async updateTicketRoutingRule(
    id: string,
    dto: UpdateTicketRoutingRuleDto,
    actor?: Module18ActorContext
  ) {
    const existing = await this.prisma.ticketRoutingRule.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Ticket routing rule not found');
    }
    if (actor?.companyId && actor.companyId !== existing.companyId) {
      throw new NotFoundException('Ticket routing rule not found');
    }

    if (dto.assigneeId) {
      await this.ensureEmployeeBelongsToCompany(dto.assigneeId, existing.companyId, 'assigneeId');
    }
    if (dto.escalationAssigneeId) {
      await this.ensureEmployeeBelongsToCompany(
        dto.escalationAssigneeId,
        existing.companyId,
        'escalationAssigneeId'
      );
    }

    return this.prisma.ticketRoutingRule.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        category: dto.category,
        priority: dto.priority,
        assigneeId: dto.assigneeId,
        escalationAssigneeId: dto.escalationAssigneeId,
        slaHours: dto.slaHours,
        escalationHours: dto.escalationHours,
        autoAssign: dto.autoAssign,
        isActive: dto.isActive,
      },
      include: {
        assignee: true,
        escalationAssignee: true,
        createdBy: true,
      },
    });
  }

  async addComment(
    ticketId: string,
    dto: CreateTicketCommentDto,
    authorId: string,
    actor?: Module18ActorContext
  ) {
    const ticket = await this.ensureTicketExists(ticketId);
    this.assertTicketViewAccess(ticket, actor);

    const isInternal = Boolean(dto.isInternal);
    if (isInternal && !this.canViewInternalTicketComments(ticket, actor)) {
      throw new ForbiddenException('You do not have permission to add internal ticket notes');
    }

    const updateData: Prisma.TicketUpdateInput = {};
    if (!ticket.firstResponseAt && ticket.assigneeId && authorId === ticket.assigneeId) {
      updateData.firstResponseAt = new Date();
    }

    const [comment] = await this.prisma.$transaction([
      this.prisma.ticketComment.create({
        data: {
          companyId: ticket.companyId,
          ticketId,
          authorId,
          content: this.requireText(dto.content, 'content'),
          isInternal,
          attachments: (dto.attachments ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
        },
        include: { author: true },
      }),
      ...(Object.keys(updateData).length > 0
        ? [this.prisma.ticket.update({ where: { id: ticketId }, data: updateData })]
        : []),
    ]);

    return comment;
  }

  async getComments(ticketId: string, includeInternal: boolean, actor?: Module18ActorContext) {
    const ticket = await this.ensureTicketExists(ticketId);
    this.assertTicketViewAccess(ticket, actor);
    const effectiveIncludeInternal =
      includeInternal && this.canViewInternalTicketComments(ticket, actor);

    return this.prisma.ticketComment.findMany({
      where: {
        ticketId,
        ...(effectiveIncludeInternal ? {} : { isInternal: false }),
      },
      orderBy: { createdAt: 'asc' },
      include: { author: true },
    });
  }

  async createKBArticle(dto: CreateKBArticleDto, authorId: string, actor?: Module18ActorContext) {
    const companyId = this.requireCompanyId(
      actor,
      'Company context is required to create knowledge base articles'
    );
    return this.prisma.knowledgeBaseArticle.create({
      data: {
        companyId,
        title: this.requireText(dto.title, 'title'),
        slug: this.generateSlug(dto.title),
        content: this.requireText(dto.content, 'content'),
        excerpt: dto.excerpt?.trim(),
        category: this.requireText(dto.category, 'category'),
        subcategory: dto.subcategory?.trim(),
        tags: dto.tags ?? undefined,
        isPublished: dto.isPublished ?? false,
        publishedAt: dto.isPublished ? new Date() : undefined,
        isFaq: dto.isFaq ?? false,
        faqOrder: dto.faqOrder,
        authorId,
        viewCount: 0,
        helpfulCount: 0,
        notHelpfulCount: 0,
        metaTitle: dto.metaTitle?.trim(),
        metaDescription: dto.metaDescription?.trim(),
        relatedArticles: dto.relatedArticles ?? undefined,
      },
      include: { author: true },
    });
  }

  async findAllKBArticles(
    params: {
      search?: string;
      category?: string;
      faqOnly?: boolean;
      includeDraft?: boolean;
      skip?: number;
      take?: number;
    },
    actor?: Module18ActorContext
  ) {
    const { search, category, faqOnly, includeDraft, skip = 0, take = 20 } = params;
    const pagination = this.normalizePagination(skip, take);
    const canSeeDrafts = this.isModule18AdminRole(actor?.roleCode) && includeDraft;
    const where: Prisma.KnowledgeBaseArticleWhereInput = {
      ...(actor?.companyId ? { companyId: actor.companyId } : {}),
      ...(canSeeDrafts ? {} : { isPublished: true }),
      ...(category ? { category } : {}),
      ...(faqOnly ? { isFaq: true } : {}),
    };
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { content: { contains: search, mode: 'insensitive' } },
        { excerpt: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.knowledgeBaseArticle.findMany({
        where,
        skip: pagination.skip,
        take: pagination.take,
        orderBy: faqOnly
          ? [{ faqOrder: 'asc' }, { helpfulCount: 'desc' }, { viewCount: 'desc' }]
          : [{ isFaq: 'desc' }, { publishedAt: 'desc' }, { createdAt: 'desc' }],
        include: { author: true },
      }),
      this.prisma.knowledgeBaseArticle.count({ where }),
    ]);

    // Log search query (fire-and-forget)
    if (search && actor?.companyId) {
      this.logKBSearch(
        search,
        total,
        data.map(a => a.id),
        'kb_search',
        actor
      ).catch(err => this.logger.warn(`Failed to log KB search: ${err.message}`));
    }

    return { data, total };
  }

  async findOneKBArticle(id: string, actor?: Module18ActorContext) {
    const article = await this.prisma.knowledgeBaseArticle.findUnique({
      where: { id },
      include: { author: true },
    });
    if (!article) {
      throw new NotFoundException('Knowledge base article not found');
    }
    this.assertKBReadAccess(article, actor);

    const updatedViewCount = await this.recordKBArticleView(article, actor);
    return { ...article, viewCount: updatedViewCount };
  }

  async updateKBArticle(id: string, dto: UpdateKBArticleDto, actor?: Module18ActorContext) {
    const existing = await this.prisma.knowledgeBaseArticle.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Knowledge base article not found');
    }
    if (actor?.companyId && actor.companyId !== existing.companyId) {
      throw new NotFoundException('Knowledge base article not found');
    }

    const data: Prisma.KnowledgeBaseArticleUpdateInput = {
      title: dto.title?.trim(),
      content: dto.content?.trim(),
      excerpt: dto.excerpt?.trim(),
      category: dto.category?.trim(),
      subcategory: dto.subcategory?.trim(),
      isPublished: dto.isPublished,
      isFaq: dto.isFaq,
      faqOrder: dto.faqOrder,
      metaTitle: dto.metaTitle?.trim(),
      metaDescription: dto.metaDescription?.trim(),
    };

    if (dto.title && dto.title !== existing.title) {
      data.slug = this.generateSlug(dto.title);
    }
    if (dto.isPublished && !existing.isPublished) {
      data.publishedAt = new Date();
    }
    if (dto.isPublished === false && existing.isPublished) {
      data.publishedAt = null;
    }
    if (dto.tags !== undefined) {
      data.tags = dto.tags;
    }
    if (dto.relatedArticles !== undefined) {
      data.relatedArticles = dto.relatedArticles;
    }

    return this.prisma.knowledgeBaseArticle.update({
      where: { id },
      data,
      include: { author: true },
    });
  }

  async deleteKBArticle(id: string, actor?: Module18ActorContext) {
    const existing = await this.prisma.knowledgeBaseArticle.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Knowledge base article not found');
    }
    if (actor?.companyId && actor.companyId !== existing.companyId) {
      throw new NotFoundException('Knowledge base article not found');
    }
    return this.prisma.knowledgeBaseArticle.delete({ where: { id } });
  }

  async markKBArticleHelpful(id: string, dto: KBHelpfulDto, actor?: Module18ActorContext) {
    const article = await this.prisma.knowledgeBaseArticle.findUnique({
      where: { id },
      include: { author: true },
    });
    if (!article) {
      throw new NotFoundException('Knowledge base article not found');
    }
    this.assertKBReadAccess(article, actor);

    const employeeId = this.requireEmployeeId(
      actor,
      'Knowledge base feedback requires an employee profile'
    );
    const feedbackWhere = {
      companyId_articleId_employeeId: {
        companyId: article.companyId,
        articleId: article.id,
        employeeId,
      },
    };
    const existingFeedback = await this.prisma.knowledgeBaseArticleFeedback.findUnique({
      where: feedbackWhere,
    });

    if (!existingFeedback) {
      const [, updatedArticle] = await this.prisma.$transaction([
        this.prisma.knowledgeBaseArticleFeedback.create({
          data: {
            companyId: article.companyId,
            articleId: article.id,
            employeeId,
            helpful: dto.helpful,
          },
        }),
        this.prisma.knowledgeBaseArticle.update({
          where: { id: article.id },
          data: dto.helpful
            ? { helpfulCount: { increment: 1 } }
            : { notHelpfulCount: { increment: 1 } },
          include: { author: true },
        }),
      ]);
      return updatedArticle;
    }

    if (existingFeedback.helpful === dto.helpful) {
      return article;
    }

    const [, updatedArticle] = await this.prisma.$transaction([
      this.prisma.knowledgeBaseArticleFeedback.update({
        where: feedbackWhere,
        data: { helpful: dto.helpful },
      }),
      this.prisma.knowledgeBaseArticle.update({
        where: { id: article.id },
        data: dto.helpful
          ? {
              helpfulCount: { increment: 1 },
              notHelpfulCount: { decrement: 1 },
            }
          : {
              helpfulCount: { decrement: 1 },
              notHelpfulCount: { increment: 1 },
            },
        include: { author: true },
      }),
    ]);

    return updatedArticle;
  }

  async getKBCategories(actor?: Module18ActorContext) {
    const articles = await this.prisma.knowledgeBaseArticle.groupBy({
      by: ['category'],
      where: {
        ...(actor?.companyId ? { companyId: actor.companyId } : {}),
        isPublished: true,
      },
      _count: { id: true },
      orderBy: { category: 'asc' },
    });

    return articles.map(item => ({
      category: item.category,
      count: item._count.id,
    }));
  }

  async getFAQArticles(search?: string, take = 20, actor?: Module18ActorContext) {
    return this.findAllKBArticles(
      {
        search,
        faqOnly: true,
        includeDraft: false,
        take,
        skip: 0,
      },
      actor
    );
  }

  async getSelfServiceAnswers(query: string, take = 5, actor?: Module18ActorContext) {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) {
      return {
        searchLogId: null,
        results: [],
      };
    }

    const candidates = await this.prisma.knowledgeBaseArticle.findMany({
      where: {
        ...(actor?.companyId ? { companyId: actor.companyId } : {}),
        isPublished: true,
        OR: [
          { title: { contains: normalizedQuery, mode: 'insensitive' } },
          { content: { contains: normalizedQuery, mode: 'insensitive' } },
          { excerpt: { contains: normalizedQuery, mode: 'insensitive' } },
          { category: { contains: normalizedQuery, mode: 'insensitive' } },
        ],
      },
      take: 100,
      include: { author: true },
    });

    const results = candidates
      .map(article => {
        const title = article.title.toLowerCase();
        const excerpt = (article.excerpt || '').toLowerCase();
        const content = article.content.toLowerCase();
        const category = article.category.toLowerCase();
        const q = normalizedQuery.toLowerCase();
        const helpfulTotal = article.helpfulCount + article.notHelpfulCount;
        const helpfulRatio = helpfulTotal > 0 ? article.helpfulCount / helpfulTotal : 0;

        let score = 0;
        if (title.includes(q)) score += 5;
        if (excerpt.includes(q)) score += 3;
        if (category.includes(q)) score += 2;
        if (content.includes(q)) score += 1;
        score += helpfulRatio * 2;
        score += Math.min(article.viewCount, 500) / 500;
        score += article.isFaq ? 1.5 : 0;

        return { article, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, take)
      .map(entry => entry.article);

    let searchLogId: string | null = null;
    if (actor?.companyId) {
      try {
        const log = await this.logKBSearch(
          query,
          results.length,
          results.map(a => a.id),
          'self_service',
          actor
        );
        searchLogId = log?.id ?? null;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown KB search log failure';
        this.logger.warn(`Failed to log self-service search: ${message}`);
      }
    }

    return {
      searchLogId,
      results,
    };
  }

  async getKBAnalytics(actor?: Module18ActorContext) {
    const baseWhere = actor?.companyId ? { companyId: actor.companyId } : {};
    const publishedWhere = { ...baseWhere, isPublished: true };
    const [
      totalArticles,
      publishedArticles,
      faqArticles,
      totals,
      topViewed,
      topHelpful,
      byCategory,
    ] = await Promise.all([
      this.prisma.knowledgeBaseArticle.count({ where: baseWhere }),
      this.prisma.knowledgeBaseArticle.count({ where: publishedWhere }),
      this.prisma.knowledgeBaseArticle.count({
        where: { ...publishedWhere, isFaq: true },
      }),
      this.prisma.knowledgeBaseArticle.aggregate({
        where: baseWhere,
        _sum: {
          viewCount: true,
          helpfulCount: true,
          notHelpfulCount: true,
        },
      }),
      this.prisma.knowledgeBaseArticle.findMany({
        where: publishedWhere,
        orderBy: [{ viewCount: 'desc' }, { helpfulCount: 'desc' }],
        take: 10,
        select: {
          id: true,
          title: true,
          category: true,
          viewCount: true,
          helpfulCount: true,
          notHelpfulCount: true,
        },
      }),
      this.prisma.knowledgeBaseArticle.findMany({
        where: publishedWhere,
        orderBy: [{ helpfulCount: 'desc' }, { viewCount: 'desc' }],
        take: 10,
        select: {
          id: true,
          title: true,
          category: true,
          viewCount: true,
          helpfulCount: true,
          notHelpfulCount: true,
        },
      }),
      this.prisma.knowledgeBaseArticle.groupBy({
        by: ['category'],
        where: publishedWhere,
        _count: { id: true },
        _sum: { viewCount: true, helpfulCount: true, notHelpfulCount: true },
        orderBy: { category: 'asc' },
      }),
    ]);

    const totalHelpful = totals._sum.helpfulCount || 0;
    const totalNotHelpful = totals._sum.notHelpfulCount || 0;
    const totalRatings = totalHelpful + totalNotHelpful;

    return {
      totalArticles,
      publishedArticles,
      draftArticles: Math.max(0, totalArticles - publishedArticles),
      faqArticles,
      totalViews: totals._sum.viewCount || 0,
      totalHelpful,
      totalNotHelpful,
      helpfulnessRate: totalRatings > 0 ? Math.round((totalHelpful / totalRatings) * 1000) / 10 : 0,
      topViewed,
      topHelpful,
      byCategory: byCategory.map(entry => ({
        category: entry.category,
        articleCount: entry._count.id,
        totalViews: entry._sum.viewCount || 0,
        totalHelpful: entry._sum.helpfulCount || 0,
        totalNotHelpful: entry._sum.notHelpfulCount || 0,
      })),
    };
  }

  async getDashboardStats(actor?: Module18ActorContext) {
    const now = new Date();
    const scoped = actor?.companyId ? { companyId: actor.companyId } : {};
    // Reusable raw-SQL company filter for the DB-side average aggregations below.
    const companyScope = actor?.companyId
      ? Prisma.sql`AND "companyId" = ${actor.companyId}`
      : Prisma.empty;

    const [
      openTickets,
      assignedTickets,
      inProgressTickets,
      resolvedTickets,
      totalTickets,
      overdueTickets,
      escalatedTickets,
      byCategory,
      byPriority,
      avgResolutionData,
      slaBreachedCount,
      ticketsWithSla,
    ] = await Promise.all([
      this.prisma.ticket.count({ where: { ...scoped, status: TicketStatus.OPEN } }),
      this.prisma.ticket.count({ where: { ...scoped, status: TicketStatus.ASSIGNED } }),
      this.prisma.ticket.count({ where: { ...scoped, status: TicketStatus.IN_PROGRESS } }),
      this.prisma.ticket.count({ where: { ...scoped, status: TicketStatus.RESOLVED } }),
      this.prisma.ticket.count({ where: scoped }),
      this.prisma.ticket.count({
        where: {
          ...scoped,
          slaDeadline: { lt: now },
          status: { in: ACTIVE_TICKET_STATUSES },
        },
      }),
      this.prisma.ticket.count({
        where: {
          ...scoped,
          isEscalated: true,
          status: { in: ACTIVE_TICKET_STATUSES },
        },
      }),
      this.prisma.ticket.groupBy({
        by: ['category'],
        where: scoped,
        _count: { id: true },
        orderBy: { category: 'asc' },
      }),
      this.prisma.ticket.groupBy({
        by: ['priority'],
        where: scoped,
        _count: { id: true },
        orderBy: { priority: 'asc' },
      }),
      // Average resolution time aggregated DB-side so it scales (no full-table row pull).
      this.prisma.$queryRaw<Array<{ avg_hours: number | null }>>(Prisma.sql`
        SELECT AVG(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")) / 3600) AS avg_hours
        FROM "tickets"
        WHERE "resolvedAt" IS NOT NULL
        ${companyScope}
      `),
      this.prisma.ticket.count({ where: { ...scoped, slaBreached: true } }),
      this.prisma.ticket.count({ where: { ...scoped, slaDeadline: { not: null } } }),
    ]);

    // Average first-response time and count aggregated DB-side (no full-table row pull).
    const firstResponseAgg = await this.prisma.$queryRaw<
      Array<{ avg_hours: number | null; total: bigint }>
    >(Prisma.sql`
      SELECT
        AVG(EXTRACT(EPOCH FROM ("firstResponseAt" - "createdAt")) / 3600) AS avg_hours,
        COUNT(*) AS total
      FROM "tickets"
      WHERE "firstResponseAt" IS NOT NULL
      ${companyScope}
    `);

    const avgResolutionTimeHours =
      avgResolutionData[0]?.avg_hours != null
        ? Math.round(Number(avgResolutionData[0].avg_hours) * 10) / 10
        : 0;

    const slaCompliance =
      ticketsWithSla > 0
        ? Math.round(((ticketsWithSla - slaBreachedCount) / ticketsWithSla) * 100 * 10) / 10
        : 100;

    const firstResponseCount = Number(firstResponseAgg[0]?.total ?? 0);
    const avgFirstResponseTimeHours =
      firstResponseAgg[0]?.avg_hours != null
        ? Math.round(Number(firstResponseAgg[0].avg_hours) * 10) / 10
        : 0;
    // First-response coverage: share of non-open tickets that received a first response.
    const respondableTickets = totalTickets - openTickets;
    const firstResponseRate =
      respondableTickets > 0
        ? Math.round((firstResponseCount / respondableTickets) * 100 * 10) / 10
        : 100;

    return {
      openTickets,
      assignedTickets,
      inProgressTickets,
      resolvedTickets,
      totalTickets,
      overdueTickets,
      escalatedTickets,
      avgResolutionTimeHours,
      avgFirstResponseTimeHours,
      firstResponseRate,
      slaCompliance,
      byCategory: byCategory.map(item => ({
        category: item.category,
        count: item._count.id,
      })),
      byPriority: byPriority.map(item => ({
        priority: item.priority,
        count: item._count.id,
      })),
    };
  }

  private scopeTicketWhere(where: Prisma.TicketWhereInput, actor?: Module18ActorContext) {
    if (!actor) {
      return where;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (this.isModule18AdminRole(actor.roleCode)) {
      return where;
    }
    if (!employeeId) {
      return {
        AND: [where, { id: '__forbidden__' }],
      } satisfies Prisma.TicketWhereInput;
    }

    return {
      AND: [
        where,
        {
          OR: [
            { requesterId: employeeId },
            { assigneeId: employeeId },
            { escalatedToId: employeeId },
          ],
        },
      ],
    } satisfies Prisma.TicketWhereInput;
  }

  /**
   * Cross-tenant guard for ticket by-id access. Ticket has its own companyId but
   * is fetched via findUnique({ id }) (the tenant middleware does not auto-scope
   * here), so an actor from another company — including an admin, who otherwise
   * short-circuits the role checks below — could read/manage a foreign ticket by
   * id. Reject on company mismatch as NotFound to avoid existence leakage.
   */
  private assertTicketInTenant(ticket: TicketAccessRecord, actor?: Module18ActorContext) {
    const actorCompanyId = String(actor?.companyId || '').trim();
    if (actorCompanyId && ticket.companyId && ticket.companyId !== actorCompanyId) {
      throw new NotFoundException('Ticket not found');
    }
  }

  private assertTicketViewAccess(ticket: TicketAccessRecord, actor?: Module18ActorContext) {
    if (!actor) {
      return;
    }

    this.assertTicketInTenant(ticket, actor);
    const employeeId = String(actor.employeeId || '').trim();
    if (this.isModule18AdminRole(actor.roleCode)) {
      return;
    }
    if (
      employeeId &&
      (ticket.requesterId === employeeId ||
        ticket.assigneeId === employeeId ||
        ticket.escalatedToId === employeeId)
    ) {
      return;
    }

    throw new ForbiddenException('You do not have permission to view this ticket');
  }

  private assertTicketEditAccess(ticket: TicketAccessRecord, actor?: Module18ActorContext) {
    if (!actor) {
      return;
    }
    this.assertTicketInTenant(ticket, actor);
    if (this.isModule18AdminRole(actor.roleCode)) {
      return;
    }
    if (String(actor.employeeId || '').trim() === ticket.requesterId) {
      return;
    }
    throw new ForbiddenException('You do not have permission to edit this ticket');
  }

  private assertTicketManagementAccess(
    ticket: TicketAccessRecord,
    actor: Module18ActorContext | undefined,
    action: 'assign' | 'update' | 'escalate' | 'resolve'
  ) {
    if (!actor) {
      return;
    }
    this.assertTicketInTenant(ticket, actor);
    const employeeId = String(actor.employeeId || '').trim();
    if (this.isModule18AdminRole(actor.roleCode)) {
      return;
    }
    if (employeeId && (ticket.assigneeId === employeeId || ticket.escalatedToId === employeeId)) {
      return;
    }
    throw new ForbiddenException(`You do not have permission to ${action} this ticket`);
  }

  private assertTicketRequesterAccess(
    ticket: TicketAccessRecord,
    actor: Module18ActorContext | undefined,
    action: 'close' | 'reopen'
  ) {
    if (!actor) {
      return;
    }
    this.assertTicketInTenant(ticket, actor);
    if (this.isModule18AdminRole(actor.roleCode)) {
      return;
    }
    if (String(actor.employeeId || '').trim() === ticket.requesterId) {
      return;
    }
    throw new ForbiddenException(`You do not have permission to ${action} this ticket`);
  }

  private canViewInternalTicketComments(ticket: TicketAccessRecord, actor?: Module18ActorContext) {
    if (this.isModule18AdminRole(actor?.roleCode)) {
      return true;
    }
    const employeeId = String(actor?.employeeId || '').trim();
    return Boolean(
      employeeId && (ticket.assigneeId === employeeId || ticket.escalatedToId === employeeId)
    );
  }

  private assertKBReadAccess(article: KBArticleAccessRecord, actor?: Module18ActorContext) {
    if (actor?.companyId && actor.companyId !== article.companyId) {
      throw new NotFoundException('Knowledge base article not found');
    }
    if (!article.isPublished && !this.isModule18AdminRole(actor?.roleCode)) {
      throw new NotFoundException('Knowledge base article not found');
    }
  }

  private async recordKBArticleView(article: KBArticleAccessRecord, actor?: Module18ActorContext) {
    const employeeId = String(actor?.employeeId || '').trim();
    if (!employeeId) {
      await this.prisma.knowledgeBaseArticle.update({
        where: { id: article.id },
        data: { viewCount: { increment: 1 } },
      });
      return article.viewCount + 1;
    }

    const viewDate = new Date();
    viewDate.setUTCHours(0, 0, 0, 0);
    const existingView = await this.prisma.knowledgeBaseArticleView.findUnique({
      where: {
        companyId_articleId_employeeId_viewDate: {
          companyId: article.companyId,
          articleId: article.id,
          employeeId,
          viewDate,
        },
      },
    });

    if (existingView) {
      await this.prisma.knowledgeBaseArticleView.update({
        where: { id: existingView.id },
        data: {
          lastViewedAt: new Date(),
          viewCount: { increment: 1 },
        },
      });
      return article.viewCount;
    }

    const [, updatedArticle] = await this.prisma.$transaction([
      this.prisma.knowledgeBaseArticleView.create({
        data: {
          companyId: article.companyId,
          articleId: article.id,
          employeeId,
          viewDate,
          firstViewedAt: new Date(),
          lastViewedAt: new Date(),
        },
      }),
      this.prisma.knowledgeBaseArticle.update({
        where: { id: article.id },
        data: { viewCount: { increment: 1 } },
      }),
    ]);

    return updatedArticle.viewCount;
  }

  private async ensureEmployeeBelongsToCompany(
    employeeId: string,
    companyId: string,
    fieldName: string
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        companyId,
      },
      select: { id: true },
    });

    if (!employee) {
      throw new BadRequestException(`${fieldName} must reference an employee in the same company`);
    }
  }

  private async ensureTicketExists(id: string) {
    const ticket = await this.prisma.ticket.findUnique({ where: { id } });
    if (!ticket) {
      throw new NotFoundException('Ticket not found');
    }
    return ticket;
  }

  private parseDateString(value: string | undefined, fieldName: string) {
    if (!value) {
      return undefined;
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${fieldName} must be a valid ISO date string`);
    }
    return parsed;
  }

  private async findBestRoutingRule(
    companyId: string,
    category: TicketCategory,
    priority: TicketPriority
  ) {
    const rules = await this.prisma.ticketRoutingRule.findMany({
      where: {
        companyId,
        category,
        isActive: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const exact = rules.find(rule => rule.priority === priority);
    if (exact) {
      return exact;
    }
    return rules.find(rule => rule.priority === null) ?? null;
  }

  private requireCompanyId(actor: Module18ActorContext | undefined, message: string) {
    const companyId = String(actor?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException(message);
    }
    return companyId;
  }

  private normalizePagination(skipRaw: number | undefined, takeRaw: number | undefined) {
    // Hard upper cap so a caller-supplied `take` cannot request an unbounded
    // result set (DoS / memory). Mirrors the platform pagination convention.
    const MAX_TAKE = 100;
    const skip = Number.isFinite(skipRaw) && Number(skipRaw) >= 0 ? Number(skipRaw) : 0;
    const requestedTake = Number.isFinite(takeRaw) && Number(takeRaw) > 0 ? Number(takeRaw) : 20;
    const take = Math.min(requestedTake, MAX_TAKE);
    return { skip, take };
  }

  private requireEmployeeId(actor: Module18ActorContext | undefined, message: string) {
    const employeeId = String(actor?.employeeId || '').trim();
    if (!employeeId) {
      throw new BadRequestException(message);
    }
    return employeeId;
  }

  private requireText(value: string, fieldName: string) {
    const trimmed = String(value || '').trim();
    if (!trimmed) {
      throw new BadRequestException(`${fieldName} is required`);
    }
    return trimmed;
  }

  private normalizeRoleCode(roleCode?: string | null) {
    return String(roleCode || '')
      .trim()
      .toUpperCase();
  }

  private isModule18AdminRole(roleCode?: string | null) {
    return ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(
      this.normalizeRoleCode(roleCode)
    );
  }

  // ============================================
  // KB SEARCH ANALYTICS
  // ============================================

  private async logKBSearch(
    query: string,
    resultsCount: number,
    resultArticleIds: string[],
    source: string,
    actor?: Module18ActorContext
  ) {
    if (!actor?.companyId) {
      return null;
    }

    return this.prisma.kBSearchLog.create({
      data: {
        companyId: actor.companyId,
        employeeId: actor.employeeId || undefined,
        query,
        normalizedQuery: query.trim().toLowerCase(),
        source,
        resultsCount,
        resultArticleIds: resultArticleIds.slice(0, 20),
      },
    });
  }

  async logSearchClick(dto: LogSearchClickDto, actor?: Module18ActorContext) {
    const log = await this.prisma.kBSearchLog.findUnique({
      where: { id: dto.searchLogId },
    });
    if (!log) {
      throw new NotFoundException('Search log entry not found');
    }
    if (actor?.companyId && log.companyId !== actor.companyId) {
      throw new NotFoundException('Search log entry not found');
    }

    const resultArticleIds = Array.isArray(log.resultArticleIds)
      ? log.resultArticleIds.filter((value): value is string => typeof value === 'string')
      : [];
    if (resultArticleIds.length > 0 && !resultArticleIds.includes(dto.articleId)) {
      throw new BadRequestException('Clicked article does not belong to the logged search results');
    }

    await this.prisma.kBSearchLog.update({
      where: { id: dto.searchLogId },
      data: { clickedArticleId: dto.articleId },
    });

    return { success: true };
  }

  async getSearchAnalytics(
    params: { days?: number; limit?: number },
    actor?: Module18ActorContext
  ) {
    this.assertModule18AdminAccess(actor);
    const companyId = actor?.companyId;
    if (!companyId) throw new BadRequestException('Company context required');

    const days = params.days ?? 30;
    const limit = params.limit ?? 20;
    const since = new Date();
    since.setDate(since.getDate() - days);

    const baseWhere: Prisma.KBSearchLogWhereInput = {
      companyId,
      searchedAt: { gte: since },
    };

    const [
      totalSearches,
      uniqueQueries,
      zeroResultSearches,
      searchesWithClicks,
      topQueries,
      topQueriesNoResults,
      searchVolumByDay,
      topClickedArticles,
      searchBySource,
    ] = await Promise.all([
      // Total search count
      this.prisma.kBSearchLog.count({ where: baseWhere }),

      // Unique query count
      this.prisma.kBSearchLog
        .groupBy({
          by: ['normalizedQuery'],
          where: baseWhere,
          _count: { id: true },
        })
        .then(groups => groups.length),

      // Zero-result searches
      this.prisma.kBSearchLog.count({
        where: { ...baseWhere, resultsCount: 0 },
      }),

      // Searches where user clicked a result
      this.prisma.kBSearchLog.count({
        where: { ...baseWhere, clickedArticleId: { not: null } },
      }),

      // Top searched queries (by frequency)
      this.prisma.kBSearchLog.groupBy({
        by: ['normalizedQuery'],
        where: baseWhere,
        _count: { id: true },
        _avg: { resultsCount: true },
        orderBy: { _count: { id: 'desc' } },
        take: limit,
      }),

      // Top zero-result queries (content gaps signal)
      this.prisma.kBSearchLog.groupBy({
        by: ['normalizedQuery'],
        where: { ...baseWhere, resultsCount: 0 },
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        take: limit,
      }),

      // Search volume by day — aggregated DB-side with DATE_TRUNC so it scales
      // (a groupBy on the raw timestamp column degenerates to one row per log entry).
      this.prisma
        .$queryRaw<Array<{ date: Date; count: bigint }>>(
          Prisma.sql`
          SELECT DATE_TRUNC('day', "searchedAt") AS date, COUNT(*) AS count
          FROM "kb_search_logs"
          WHERE "companyId" = ${companyId} AND "searchedAt" >= ${since}
          GROUP BY DATE_TRUNC('day', "searchedAt")
          ORDER BY DATE_TRUNC('day', "searchedAt") ASC
        `
        )
        .then(rows =>
          rows.map(row => ({
            date: new Date(row.date).toISOString().split('T')[0],
            count: Number(row.count),
          }))
        ),

      // Top clicked articles (most engaged results)
      this.prisma.kBSearchLog.groupBy({
        by: ['clickedArticleId'],
        where: { ...baseWhere, clickedArticleId: { not: null } },
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        take: 10,
      }),

      // Search volume by source
      this.prisma.kBSearchLog.groupBy({
        by: ['source'],
        where: baseWhere,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
    ]);

    // Resolve article titles for top clicked
    const clickedArticleIds = topClickedArticles
      .map(e => e.clickedArticleId)
      .filter((id): id is string => id != null);
    const clickedArticles =
      clickedArticleIds.length > 0
        ? await this.prisma.knowledgeBaseArticle.findMany({
            where: { id: { in: clickedArticleIds } },
            select: { id: true, title: true, category: true },
          })
        : [];
    const articleMap = new Map(clickedArticles.map(a => [a.id, a]));

    const clickThroughRate =
      totalSearches > 0 ? Math.round((searchesWithClicks / totalSearches) * 1000) / 10 : 0;

    return {
      period: { days, since: since.toISOString().split('T')[0] },
      summary: {
        totalSearches,
        uniqueQueries,
        zeroResultSearches,
        zeroResultRate:
          totalSearches > 0 ? Math.round((zeroResultSearches / totalSearches) * 1000) / 10 : 0,
        searchesWithClicks,
        clickThroughRate,
      },
      topQueries: topQueries.map(q => ({
        query: q.normalizedQuery,
        count: q._count.id,
        avgResults: Math.round((q._avg.resultsCount ?? 0) * 10) / 10,
      })),
      topZeroResultQueries: topQueriesNoResults.map(q => ({
        query: q.normalizedQuery,
        count: q._count.id,
      })),
      searchVolumeByDay: searchVolumByDay,
      topClickedArticles: topClickedArticles.map(e => ({
        articleId: e.clickedArticleId,
        title: articleMap.get(e.clickedArticleId!)?.title ?? null,
        category: articleMap.get(e.clickedArticleId!)?.category ?? null,
        clicks: e._count.id,
      })),
      searchBySource: searchBySource.map(s => ({
        source: s.source,
        count: s._count.id,
      })),
    };
  }

  async getContentGaps(
    params: { days?: number; minOccurrences?: number; limit?: number },
    actor?: Module18ActorContext
  ) {
    this.assertModule18AdminAccess(actor);
    const companyId = actor?.companyId;
    if (!companyId) throw new BadRequestException('Company context required');

    const days = params.days ?? 30;
    const minOccurrences = params.minOccurrences ?? 2;
    const limit = params.limit ?? 30;
    const since = new Date();
    since.setDate(since.getDate() - days);

    const baseWhere: Prisma.KBSearchLogWhereInput = {
      companyId,
      searchedAt: { gte: since },
    };

    // 1. Zero-result queries grouped and sorted by frequency
    const zeroResultQueries = await this.prisma.kBSearchLog.groupBy({
      by: ['normalizedQuery'],
      where: { ...baseWhere, resultsCount: 0 },
      _count: { id: true },
      having: { id: { _count: { gte: minOccurrences } } },
      orderBy: { _count: { id: 'desc' } },
      take: limit,
    });

    // 2. Low-result queries (1-2 results) — users may not find what they need
    const lowResultQueries = await this.prisma.kBSearchLog.groupBy({
      by: ['normalizedQuery'],
      where: {
        ...baseWhere,
        resultsCount: { gt: 0, lte: 2 },
        clickedArticleId: null, // No click = probably not helpful
      },
      _count: { id: true },
      having: { id: { _count: { gte: minOccurrences } } },
      orderBy: { _count: { id: 'desc' } },
      take: limit,
    });

    // 3. High-search but low-helpfulness categories
    //    Categories where articles get many views but low helpful ratio
    const categoryHealthRaw = await this.prisma.knowledgeBaseArticle.groupBy({
      by: ['category'],
      where: { companyId, isPublished: true },
      _count: { id: true },
      _sum: {
        viewCount: true,
        helpfulCount: true,
        notHelpfulCount: true,
      },
    });

    const underperformingCategories = categoryHealthRaw
      .map(c => {
        const totalRatings = (c._sum.helpfulCount ?? 0) + (c._sum.notHelpfulCount ?? 0);
        const helpfulRate = totalRatings > 0 ? (c._sum.helpfulCount ?? 0) / totalRatings : null;
        return {
          category: c.category,
          articleCount: c._count.id,
          totalViews: c._sum.viewCount ?? 0,
          helpfulCount: c._sum.helpfulCount ?? 0,
          notHelpfulCount: c._sum.notHelpfulCount ?? 0,
          helpfulRate,
        };
      })
      .filter(
        c =>
          c.helpfulRate !== null && c.helpfulRate < 0.5 && c.helpfulCount + c.notHelpfulCount >= 3
      )
      .sort((a, b) => (a.helpfulRate ?? 0) - (b.helpfulRate ?? 0));

    // 4. Most unhelpful articles (high not-helpful votes)
    const unhelpfulArticles = await this.prisma.knowledgeBaseArticle.findMany({
      where: {
        companyId,
        isPublished: true,
        notHelpfulCount: { gte: 2 },
      },
      orderBy: { notHelpfulCount: 'desc' },
      take: 10,
      select: {
        id: true,
        title: true,
        category: true,
        viewCount: true,
        helpfulCount: true,
        notHelpfulCount: true,
      },
    });

    // 5. Stale articles — published but never viewed or very old
    const staleArticles = await this.prisma.knowledgeBaseArticle.findMany({
      where: {
        companyId,
        isPublished: true,
        viewCount: { lte: 5 },
        publishedAt: { lte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) }, // 90+ days old
      },
      orderBy: { viewCount: 'asc' },
      take: 10,
      select: {
        id: true,
        title: true,
        category: true,
        viewCount: true,
        publishedAt: true,
      },
    });

    return {
      period: { days, since: since.toISOString().split('T')[0] },
      zeroResultQueries: zeroResultQueries.map(q => ({
        query: q.normalizedQuery,
        occurrences: q._count.id,
      })),
      lowResultNoClickQueries: lowResultQueries.map(q => ({
        query: q.normalizedQuery,
        occurrences: q._count.id,
      })),
      underperformingCategories,
      unhelpfulArticles: unhelpfulArticles.map(a => ({
        ...a,
        helpfulRate:
          a.helpfulCount + a.notHelpfulCount > 0
            ? Math.round((a.helpfulCount / (a.helpfulCount + a.notHelpfulCount)) * 1000) / 10
            : 0,
      })),
      staleArticles,
      recommendations: this.buildContentGapRecommendations(
        zeroResultQueries.length,
        lowResultQueries.length,
        underperformingCategories.length,
        unhelpfulArticles.length,
        staleArticles.length
      ),
    };
  }

  private buildContentGapRecommendations(
    zeroResultCount: number,
    lowResultCount: number,
    underperformingCategoryCount: number,
    unhelpfulArticleCount: number,
    staleArticleCount: number
  ): string[] {
    const recommendations: string[] = [];

    if (zeroResultCount > 0) {
      recommendations.push(
        `${zeroResultCount} search queries returned zero results. Create articles covering these topics to reduce knowledge gaps.`
      );
    }
    if (lowResultCount > 0) {
      recommendations.push(
        `${lowResultCount} queries returned few results with no clicks. Consider expanding coverage in these areas.`
      );
    }
    if (underperformingCategoryCount > 0) {
      recommendations.push(
        `${underperformingCategoryCount} categories have a helpfulness rate below 50%. Review and improve article quality in these categories.`
      );
    }
    if (unhelpfulArticleCount > 0) {
      recommendations.push(
        `${unhelpfulArticleCount} articles have high not-helpful votes. Consider revising their content or accuracy.`
      );
    }
    if (staleArticleCount > 0) {
      recommendations.push(
        `${staleArticleCount} published articles have very low views after 90+ days. Consider promoting, updating, or archiving them.`
      );
    }
    if (recommendations.length === 0) {
      recommendations.push('No significant content gaps detected. Keep up the good work!');
    }

    return recommendations;
  }

  private assertModule18AdminAccess(actor?: Module18ActorContext) {
    if (!this.isModule18AdminRole(actor?.roleCode)) {
      throw new ForbiddenException('Admin access required for analytics');
    }
  }

  private generateSlug(title: string) {
    return (
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') +
      '-' +
      randomUUID().slice(0, 8)
    );
  }

  private generateTicketNumber() {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomPart = randomUUID().slice(0, 8).toUpperCase();
    return `TKT-${datePart}-${randomPart}`;
  }
}
