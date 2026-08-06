import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { FeedbackType, Prisma } from '@prisma/client';
import {
  CreateFeedbackAttachmentDto,
  CreateFeedbackDto,
  CreateFeedbackTagDto,
  FeedbackSuggestionDto,
  RequestFeedbackDto,
  UpdateFeedbackTagDto,
} from './dto';
import { AiAssistantsService } from '../ai-assistants/ai-assistants.service';

interface FeedbackActor {
  employeeId?: string | null;
  isHrAdmin?: boolean;
}

@Injectable()
export class FeedbackService {
  constructor(
    private prisma: PrismaService,
    @Optional() private aiAssistantsService?: AiAssistantsService
  ) {}

  private formatFeedbackTypeLabel(type?: FeedbackType) {
    return String(type || FeedbackType.DEVELOPMENT)
      .toLowerCase()
      .split('_')
      .map(segment => segment.charAt(0).toUpperCase() + segment.slice(1))
      .join(' ');
  }

  private async ensureEmployeeExists(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
  }

  /**
   * Server-side anonymization: strip the sender identity from anonymous feedback
   * before returning it to a non-privileged caller. Anonymity must NOT depend on
   * the UI hiding the name — any direct API consumer would otherwise de-anonymize
   * the author. HR admins keep full visibility for governance/moderation.
   */
  private redactAnonymousSender<
    T extends { isAnonymous?: boolean | null; fromEmployeeId?: string | null },
  >(record: T, viewerIsHrAdmin: boolean): T {
    if (!record || !record.isAnonymous || viewerIsHrAdmin) {
      return record;
    }
    return { ...record, fromEmployeeId: null, requestedById: null } as T;
  }

  private redactAnonymousSenders<
    T extends { isAnonymous?: boolean | null; fromEmployeeId?: string | null },
  >(records: T[], viewerIsHrAdmin: boolean): T[] {
    return records.map(record => this.redactAnonymousSender(record, viewerIsHrAdmin));
  }

  /**
   * Feedback has no companyId column and no Prisma relation to Employee, so tenant
   * scope is enforced by resolving the company's employee ids and filtering by the
   * recipient (toEmployeeId). Returns null for super-admins / unscoped callers.
   */
  private async resolveCompanyEmployeeIds(companyId?: string | null): Promise<string[] | null> {
    if (!companyId) {
      return null;
    }
    const employees = await this.prisma.employee.findMany({
      where: { companyId },
      select: { id: true },
    });
    return employees.map(employee => employee.id);
  }

  /**
   * SEC-023: per-employee feedback reads operate on a model with no companyId column /
   * Employee relation. Before returning a target employee's feedback history, verify the
   * target belongs to the actor's company. Throws NotFound (no existence leak) on a
   * cross-tenant target. Super-admins / unscoped callers (companyId null) pass.
   */
  private async assertEmployeeInCompany(employeeId: string, companyId?: string | null) {
    if (!companyId) {
      return;
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { companyId: true },
    });
    if (!employee || employee.companyId !== companyId) {
      throw new NotFoundException('Employee not found');
    }
  }

  /**
   * The by-id feedback wall is gated only by the MANAGER+ role guard and tenant
   * scope, which lets any manager read any employee's wall in the tenant (CWE-639 /
   * OWASP A01). Restrict a non-HR actor to their own wall or that of a direct/
   * indirect report. HR admins (and internal callers with no actor) keep tenant-wide
   * access.
   */
  private async assertActorCanReadFeedbackWall(targetEmployeeId: string, actor?: FeedbackActor) {
    if (!actor || actor.isHrAdmin) {
      return;
    }

    const actorEmployeeId = String(actor.employeeId || '').trim();
    if (!actorEmployeeId) {
      throw new ForbiddenException('You can only view your own feedback wall');
    }

    if (actorEmployeeId === targetEmployeeId) {
      return;
    }

    // Walk up the reporting line from the target; allow when the actor is a
    // (skip-level) manager of that employee. Stop on a cycle or the top of the chain.
    const visited = new Set<string>();
    let currentEmployeeId: string | null = targetEmployeeId;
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
      'You can only view the feedback wall for yourself or your direct/indirect reports'
    );
  }

  private normalizeTagName(name: string) {
    const normalized = name.trim().toLowerCase();
    if (!normalized) {
      throw new BadRequestException('Feedback tag name is required');
    }
    return normalized;
  }

  private async syncManagedTags(tags: string[] | undefined, createdById?: string) {
    const tagDelegate = (
      this.prisma as unknown as {
        feedbackTag?: {
          upsert: (args: {
            where: { name: string };
            update: { isActive: boolean };
            create: { name: string; createdById?: string };
          }) => Promise<unknown>;
        };
      }
    ).feedbackTag;
    if (!tagDelegate || !tags?.length) {
      return;
    }

    const uniqueTags = [...new Set(tags.map(tag => this.normalizeTagName(tag)))];
    await Promise.all(
      uniqueTags.map(name =>
        tagDelegate.upsert({
          where: { name },
          update: { isActive: true },
          create: { name, createdById },
        })
      )
    );
  }

  private async buildAiSuggestionPayload(params: {
    selectedType: FeedbackType;
    context: string;
    contextualTags: string[];
    fallbackSuggestions: string[];
  }) {
    if (!this.aiAssistantsService) {
      return null;
    }

    try {
      return await this.aiAssistantsService.writingAssistance({
        type: 'LETTER',
        tone: params.selectedType === FeedbackType.CONSTRUCTIVE ? 'constructive' : 'professional',
        context: [
          'Create concise HR continuous-feedback writing suggestions.',
          `Feedback type: ${params.selectedType}`,
          params.context ? `Context: ${params.context}` : '',
          params.contextualTags.length ? `Focus tags: ${params.contextualTags.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        keyPoints: params.fallbackSuggestions,
        language: 'en',
        useAi: true,
      });
    } catch {
      return null;
    }
  }

  async create(fromEmployeeId: string, dto: CreateFeedbackDto, companyId?: string | null) {
    if (fromEmployeeId === dto.toEmployeeId) {
      throw new BadRequestException('fromEmployeeId and toEmployeeId must be different');
    }

    // Feedback has no companyId column / relation; enforce tenant scope via both the
    // author and recipient so an actor cannot create feedback targeting (or as) an
    // employee in another tenant. assertEmployeeInCompany also covers existence when a
    // companyId is supplied; ensureEmployeeExists keeps the existence guard for
    // super-admins / unscoped callers (companyId null).
    await Promise.all([
      this.ensureEmployeeExists(fromEmployeeId),
      this.ensureEmployeeExists(dto.toEmployeeId),
      this.assertEmployeeInCompany(fromEmployeeId, companyId),
      this.assertEmployeeInCompany(dto.toEmployeeId, companyId),
    ]);

    await this.syncManagedTags(dto.tags, fromEmployeeId);

    // NOTE: requestedById is intentionally NOT taken from the public create DTO — it is
    // only set server-side by the requestFeedback flow. Accepting it here would let a
    // caller forge a feedback record as if it were a response to a request it never made.
    return this.prisma.feedback.create({
      data: {
        fromEmployeeId,
        toEmployeeId: dto.toEmployeeId,
        type: dto.type,
        title: dto.title,
        content: dto.content,
        isAnonymous: dto.isAnonymous || false,
        tags: dto.tags?.map(tag => this.normalizeTagName(tag)) || [],
        isPrivate: dto.isPrivate || false,
      },
    });
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    type?: FeedbackType;
    toEmployeeId?: string;
    fromEmployeeId?: string;
    companyId?: string | null;
    viewerIsHrAdmin?: boolean;
  }) {
    const { skip, take, type, toEmployeeId, fromEmployeeId, companyId, viewerIsHrAdmin } = params;

    const where: Prisma.FeedbackWhereInput = {};
    if (type) where.type = type;
    if (toEmployeeId) where.toEmployeeId = toEmployeeId;
    if (fromEmployeeId) where.fromEmployeeId = fromEmployeeId;
    // Feedback has no companyId column / relation; scope by the recipient being one
    // of the caller's company employees.
    const companyEmployeeIds = await this.resolveCompanyEmployeeIds(companyId);
    if (companyEmployeeIds) {
      if (toEmployeeId) {
        // A requested recipient outside the caller's company must match nothing.
        where.toEmployeeId = companyEmployeeIds.includes(toEmployeeId) ? toEmployeeId : { in: [] };
      } else {
        where.toEmployeeId = { in: companyEmployeeIds };
      }
    }

    const [data, total] = await Promise.all([
      this.prisma.feedback.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.feedback.count({ where }),
    ]);

    return {
      data: this.redactAnonymousSenders(data, Boolean(viewerIsHrAdmin)),
      total,
      skip,
      take,
    };
  }

  async findOne(id: string, options?: { companyId?: string | null; viewerIsHrAdmin?: boolean }) {
    const feedback = await this.prisma.feedback.findUnique({
      where: { id },
      include: {
        attachments: true,
      },
    });
    if (!feedback) {
      throw new NotFoundException('Feedback not found');
    }
    // Feedback has no companyId column / relation; enforce tenant scope via the
    // recipient employee. Do not leak existence of cross-tenant records.
    if (options?.companyId) {
      const recipient = await this.prisma.employee.findUnique({
        where: { id: feedback.toEmployeeId },
        select: { companyId: true },
      });
      if (!recipient || recipient.companyId !== options.companyId) {
        throw new NotFoundException('Feedback not found');
      }
    }
    return this.redactAnonymousSender(feedback, Boolean(options?.viewerIsHrAdmin));
  }

  async getReceived(employeeId: string, viewerIsHrAdmin = false, companyId?: string | null) {
    await this.assertEmployeeInCompany(employeeId, companyId);
    const data = await this.prisma.feedback.findMany({
      where: { toEmployeeId: employeeId },
      orderBy: { createdAt: 'desc' },
    });
    return this.redactAnonymousSenders(data, viewerIsHrAdmin);
  }

  async getGiven(employeeId: string, viewerIsHrAdmin = false, companyId?: string | null) {
    await this.assertEmployeeInCompany(employeeId, companyId);
    const data = await this.prisma.feedback.findMany({
      where: { fromEmployeeId: employeeId },
      orderBy: { createdAt: 'desc' },
    });
    return this.redactAnonymousSenders(data, viewerIsHrAdmin);
  }

  async getFeedbackStats(employeeId: string, companyId?: string | null) {
    await this.assertEmployeeInCompany(employeeId, companyId);
    const [received, given, requested, byType] = await Promise.all([
      this.prisma.feedback.count({ where: { toEmployeeId: employeeId } }),
      this.prisma.feedback.count({ where: { fromEmployeeId: employeeId } }),
      this.prisma.feedback.count({ where: { requestedById: employeeId } }),
      this.prisma.feedback.groupBy({
        by: ['type'],
        where: { toEmployeeId: employeeId },
        _count: true,
      }),
    ]);

    return {
      received,
      given,
      requested,
      byType: byType.reduce((acc, item) => ({ ...acc, [item.type]: item._count }), {}),
    };
  }

  async requestFeedback(requestedById: string, dto: RequestFeedbackDto) {
    if (requestedById === dto.fromEmployeeId) {
      throw new BadRequestException('Cannot request feedback from yourself');
    }

    await Promise.all([
      this.ensureEmployeeExists(requestedById),
      this.ensureEmployeeExists(dto.fromEmployeeId),
    ]);

    const feedbackTypeLabel = this.formatFeedbackTypeLabel(dto.type);
    const resolvedTitle = dto.title?.trim() || `${feedbackTypeLabel} feedback request`;
    const resolvedContent =
      dto.message?.trim() ||
      `Please share ${feedbackTypeLabel.toLowerCase()} feedback for this request.`;

    await this.syncManagedTags(dto.tags, requestedById);

    return this.prisma.feedback.create({
      data: {
        fromEmployeeId: dto.fromEmployeeId,
        toEmployeeId: requestedById,
        type: dto.type || FeedbackType.DEVELOPMENT,
        title: resolvedTitle,
        content: resolvedContent,
        tags: dto.tags?.map(tag => this.normalizeTagName(tag)) || [],
        isPrivate: true,
        requestedById,
        requestedAt: new Date(),
      },
    });
  }

  async getFeedbackWall(employeeId: string, companyId?: string | null, actor?: FeedbackActor) {
    await this.assertEmployeeInCompany(employeeId, companyId);
    await this.assertActorCanReadFeedbackWall(employeeId, actor);
    return this.prisma.feedback.findMany({
      where: {
        toEmployeeId: employeeId,
        isPrivate: false,
        requestedById: null,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async getAiSuggestions(employeeId: string, dto: FeedbackSuggestionDto) {
    const [recentGiven, peerFeedback] = await Promise.all([
      this.prisma.feedback.findMany({
        where: {
          fromEmployeeId: employeeId,
          requestedById: null,
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      dto.toEmployeeId
        ? this.prisma.feedback.findMany({
            where: {
              toEmployeeId: dto.toEmployeeId,
              requestedById: null,
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
          })
        : Promise.resolve([]),
    ]);

    const tagScore = new Map<string, number>();
    for (const item of [...recentGiven, ...peerFeedback]) {
      const tags = Array.isArray(item.tags) ? (item.tags as string[]) : [];
      for (const rawTag of tags) {
        const tag = String(rawTag).trim().toLowerCase();
        if (!tag) continue;
        tagScore.set(tag, (tagScore.get(tag) || 0) + 1);
      }
    }

    const suggestedTags = [...tagScore.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([tag]) => tag);

    const selectedType = dto.type || FeedbackType.DEVELOPMENT;
    const context = dto.context?.trim() || '';
    const contextualTags = dto.focusTags?.filter(Boolean) || suggestedTags.slice(0, 3);
    const tagHint = contextualTags.length > 0 ? ` Focus on ${contextualTags.join(', ')}.` : '';

    const baseByType: Record<FeedbackType, string[]> = {
      [FeedbackType.APPRECIATION]: [
        'Highlight a specific behavior and the positive impact it created.',
        'Mention what the person should continue doing in future projects.',
      ],
      [FeedbackType.CONSTRUCTIVE]: [
        'Describe one observable gap and the expected behavior change.',
        'Keep the recommendation actionable with a clear next step.',
      ],
      [FeedbackType.DEVELOPMENT]: [
        'Focus on growth opportunities linked to business outcomes.',
        'Recommend one concrete practice routine for improvement.',
      ],
      [FeedbackType.PROJECT]: [
        'Tie feedback to project milestones, collaboration, and delivery quality.',
        'Call out one lesson learned for upcoming projects.',
      ],
      [FeedbackType.SKILL_BASED]: [
        'Center feedback on demonstrated skill levels and improvement targets.',
        'Suggest practical exercises that can improve capability.',
      ],
    };

    const promptContext = context ? ` Context: ${context}.` : '';
    const suggestions = baseByType[selectedType].map(line => `${line}${promptContext}${tagHint}`);
    const aiPayload = await this.buildAiSuggestionPayload({
      selectedType,
      context,
      contextualTags,
      fallbackSuggestions: suggestions,
    });

    return {
      type: selectedType,
      suggestions:
        aiPayload?.content && typeof aiPayload.content === 'string'
          ? [
              aiPayload.content,
              ...(Array.isArray(aiPayload.highlights) ? aiPayload.highlights : []),
            ]
          : suggestions,
      suggestedTags,
      derivedFromFeedbackCount: recentGiven.length + peerFeedback.length,
      aiProvider: aiPayload?.aiProvider || 'NONE',
      suggestionSource: aiPayload ? 'LLM' : 'RULE_ENGINE',
    };
  }

  async listTags(activeOnly = false) {
    return this.prisma.feedbackTag.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: { name: 'asc' },
    });
  }

  async createTag(createdById: string | undefined, dto: CreateFeedbackTagDto) {
    const name = this.normalizeTagName(dto.name);
    return this.prisma.feedbackTag.upsert({
      where: { name },
      update: {
        description: dto.description,
        isActive: true,
      },
      create: {
        name,
        description: dto.description,
        createdById,
      },
    });
  }

  async updateTag(id: string, dto: UpdateFeedbackTagDto) {
    const existing = await this.prisma.feedbackTag.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Feedback tag not found');
    }

    return this.prisma.feedbackTag.update({
      where: { id },
      data: {
        name: dto.name ? this.normalizeTagName(dto.name) : undefined,
        description: dto.description,
        isActive: dto.isActive,
      },
    });
  }

  async addAttachment(
    feedbackId: string,
    uploadedById: string,
    dto: CreateFeedbackAttachmentDto,
    options?: { companyId?: string | null; viewerIsHrAdmin?: boolean }
  ) {
    // Enforce tenant scope on the parent feedback via findOne before mutating.
    await this.findOne(feedbackId, options);
    return this.prisma.feedbackAttachment.create({
      data: {
        feedbackId,
        uploadedById,
        fileName: dto.fileName,
        fileUrl: dto.fileUrl,
        fileType: dto.fileType,
        fileSize: dto.fileSize,
        notes: dto.notes,
      },
    });
  }

  async getAttachments(
    feedbackId: string,
    options?: { companyId?: string | null; viewerIsHrAdmin?: boolean }
  ) {
    // Enforce tenant scope on the parent feedback via findOne before disclosing.
    await this.findOne(feedbackId, options);
    return this.prisma.feedbackAttachment.findMany({
      where: { feedbackId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
