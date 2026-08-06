import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { IdeaStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertRecordInTenant } from '../../common/utils/tenant-scope.util';
import { CreateIdeaDto, EvaluateIdeaDto, IdeaCommentDto, UpdateIdeaDto, VoteIdeaDto } from './dto';

const EVALUATION_TRANSITIONS: Record<IdeaStatus, readonly IdeaStatus[]> = {
  SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'ARCHIVED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'ARCHIVED'],
  APPROVED: ['IN_PROGRESS', 'ARCHIVED'],
  IN_PROGRESS: ['IMPLEMENTED', 'ARCHIVED'],
  IMPLEMENTED: ['ARCHIVED'],
  REJECTED: ['ARCHIVED'],
  ARCHIVED: [],
};

const EDITABLE_IDEA_STATUSES = new Set<IdeaStatus>(['SUBMITTED', 'UNDER_REVIEW']);

// Upper bound on the active-idea window scanned when ranking trending ideas by
// net votes in memory; keeps the read clamped instead of loading every idea.
const TRENDING_CANDIDATE_LIMIT = 500;

@Injectable()
export class IdeasService {
  constructor(private readonly prisma: PrismaService) {}

  // ===== Idea CRUD =====

  async create(dto: CreateIdeaDto) {
    await this.requireEmployee(dto.authorId);

    return this.prisma.idea.create({
      data: {
        authorId: dto.authorId,
        title: dto.title.trim(),
        description: dto.description.trim(),
        category: dto.category,
        tags: this.normalizeStringArray(dto.tags) ?? undefined,
      },
      include: {
        author: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  async findAll(
    params: {
      skip?: number;
      take?: number;
      category?: string;
      status?: string;
      search?: string;
    },
    companyId?: string | null
  ) {
    const { skip = 0, take = 20, category, status, search } = params;
    const parsedStatus = this.parseIdeaStatus(status);

    const where: Prisma.IdeaWhereInput = {
      ...(category ? { category } : {}),
      ...(parsedStatus ? { status: parsedStatus } : {}),
      ...(search ? { title: { contains: search.trim(), mode: 'insensitive' } } : {}),
      ...this.companyScopeFilter(companyId),
    };

    const [ideas, total] = await Promise.all([
      this.prisma.idea.findMany({
        where,
        skip: Math.max(Number(skip), 0),
        take: Math.min(Math.max(Number(take), 1), 100),
        orderBy: { createdAt: 'desc' },
        include: {
          author: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { votes: true, comments: true } },
        },
      }),
      this.prisma.idea.count({ where }),
    ]);

    const data = await this.attachNetVotes(ideas);
    return { data, total };
  }

  async findOne(id: string, companyId?: string | null) {
    const idea = await this.prisma.idea.findUnique({
      where: { id },
      include: {
        author: { select: { id: true, firstName: true, lastName: true, companyId: true } },
        comments: {
          include: { author: { select: { id: true, firstName: true, lastName: true } } },
          orderBy: { createdAt: 'asc' },
        },
        votes: true,
        _count: { select: { votes: true, comments: true } },
      },
    });

    if (!idea) {
      throw new NotFoundException(`Idea ${id} not found`);
    }

    // Idea has no companyId column; scope by the author's tenant. Do not leak
    // existence of a cross-tenant record.
    if (companyId && idea.author?.companyId !== companyId) {
      throw new NotFoundException(`Idea ${id} not found`);
    }

    const [ideaWithVotes] = await this.attachNetVotes([idea]);
    return ideaWithVotes;
  }

  async update(id: string, dto: UpdateIdeaDto, companyId?: string | null) {
    const existing = await this.prisma.idea.findUnique({
      where: { id },
      select: { id: true, status: true, author: { select: { companyId: true } } },
    });
    if (!existing) {
      throw new NotFoundException(`Idea ${id} not found`);
    }
    // Idea has no companyId column; scope by the author's tenant. Reject a
    // cross-tenant edit with NotFound (no existence leak).
    assertRecordInTenant(companyId ?? null, existing.author?.companyId ?? null);
    if (!EDITABLE_IDEA_STATUSES.has(existing.status)) {
      throw new BadRequestException('Only submitted or under-review ideas can be edited');
    }

    return this.prisma.idea.update({
      where: { id },
      data: {
        title: dto.title?.trim(),
        description: dto.description?.trim(),
        category: dto.category,
        tags: this.normalizeStringArray(dto.tags) ?? undefined,
      },
    });
  }

  // ===== Evaluation =====

  async evaluate(id: string, dto: EvaluateIdeaDto, companyId?: string | null) {
    const idea = await this.prisma.idea.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        authorId: true,
        pointsAwarded: true,
        implementationPlan: true,
        author: { select: { companyId: true } },
      },
    });
    if (!idea) {
      throw new NotFoundException(`Idea ${id} not found`);
    }
    // Idea has no companyId column; scope by the author's tenant so a foreign
    // evaluator cannot transition the idea or mint reward points to its author.
    assertRecordInTenant(companyId ?? null, idea.author?.companyId ?? null);

    if (!dto.evaluatorId) {
      throw new BadRequestException('evaluatorId is required for evaluation');
    }
    await this.requireEmployee(dto.evaluatorId);
    if (dto.evaluatorId === idea.authorId) {
      throw new BadRequestException('Idea authors cannot evaluate their own ideas');
    }

    this.assertValidStatusTransition(idea.status, dto.status);

    if (
      dto.status === 'IMPLEMENTED' &&
      !dto.implementationPlan?.trim() &&
      !idea.implementationPlan
    ) {
      throw new BadRequestException(
        'implementationPlan is required when marking an idea as IMPLEMENTED'
      );
    }

    const previousPoints = idea.pointsAwarded ?? 0;
    const nextPoints = dto.pointsAwarded ?? previousPoints;

    return this.prisma.$transaction(async tx => {
      const updated = await tx.idea.update({
        where: { id },
        data: {
          status: dto.status,
          evaluatorId: dto.evaluatorId,
          evaluationNotes: dto.evaluationNotes?.trim(),
          evaluatedAt: new Date(),
          implementationPlan: dto.implementationPlan?.trim(),
          impactDescription: dto.impactDescription?.trim(),
          pointsAwarded: dto.pointsAwarded,
          implementedAt: dto.status === 'IMPLEMENTED' ? new Date() : undefined,
        },
      });

      if (
        (dto.status === 'APPROVED' || dto.status === 'IMPLEMENTED') &&
        nextPoints !== previousPoints
      ) {
        const delta = nextPoints - previousPoints;
        if (delta !== 0) {
          await tx.rewardPoint.create({
            data: {
              employeeId: idea.authorId,
              points: delta,
              type: 'BONUS',
              description: `Idea reward (${dto.status}): ${updated.title}`,
              referenceId: updated.id,
            },
          });
        }
      }

      return updated;
    });
  }

  // ===== Voting =====

  async vote(dto: VoteIdeaDto, companyId?: string | null) {
    const idea = await this.prisma.idea.findUnique({
      where: { id: dto.ideaId },
      select: { id: true, status: true, author: { select: { companyId: true } } },
    });
    if (!idea) {
      throw new NotFoundException(`Idea ${dto.ideaId} not found`);
    }
    // Idea has no companyId column; scope by the author's tenant so a foreign
    // employee cannot vote on an idea outside their company.
    assertRecordInTenant(companyId ?? null, idea.author?.companyId ?? null);
    if (idea.status === 'ARCHIVED') {
      throw new BadRequestException('Archived ideas cannot be voted on');
    }

    await this.requireEmployee(dto.employeeId);

    const voteValue = dto.value ?? 1;
    if (voteValue !== 1 && voteValue !== -1) {
      throw new BadRequestException('Vote value must be either 1 or -1');
    }

    const existing = await this.prisma.ideaVote.findUnique({
      where: { ideaId_employeeId: { ideaId: dto.ideaId, employeeId: dto.employeeId } },
    });

    if (existing) {
      if (existing.value === voteValue) {
        await this.prisma.ideaVote.delete({ where: { id: existing.id } });
        return { action: 'removed' };
      }

      await this.prisma.ideaVote.update({
        where: { id: existing.id },
        data: { value: voteValue },
      });
      return { action: 'updated' };
    }

    await this.prisma.ideaVote.create({
      data: {
        ideaId: dto.ideaId,
        employeeId: dto.employeeId,
        value: voteValue,
      },
    });
    return { action: 'voted' };
  }

  // ===== Comments =====

  async addComment(dto: IdeaCommentDto, companyId?: string | null) {
    await Promise.all([
      this.requireEmployee(dto.authorId),
      this.requireIdeaInTenant(dto.ideaId, companyId),
    ]);

    return this.prisma.ideaComment.create({
      data: {
        ideaId: dto.ideaId,
        authorId: dto.authorId,
        content: dto.content.trim(),
      },
      include: {
        author: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  async deleteComment(id: string) {
    const comment = await this.prisma.ideaComment.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!comment) {
      throw new NotFoundException(`Idea comment ${id} not found`);
    }
    return this.prisma.ideaComment.delete({ where: { id } });
  }

  // ===== My Ideas =====

  async getMyIdeas(authorId: string) {
    await this.requireEmployee(authorId);

    const ideas = await this.prisma.idea.findMany({
      where: { authorId },
      orderBy: { createdAt: 'desc' },
      include: {
        author: { select: { id: true, firstName: true, lastName: true } },
        _count: { select: { votes: true, comments: true } },
      },
    });
    return this.attachNetVotes(ideas);
  }

  // ===== Trending / Top Voted =====

  async getTrending(limit: number = 10, companyId?: string | null) {
    const boundedLimit = Math.max(1, Math.min(limit, 50));

    // netVotes is a sum over IdeaVote.value that cannot be ordered in a single
    // Prisma query without a precomputed column, so we still rank in memory.
    // Bound the candidate read to a recent window (instead of every active idea
    // in the tenant) so this stays a clamped query like findAll.
    const ideas = await this.prisma.idea.findMany({
      where: {
        status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'IN_PROGRESS'] },
        ...this.companyScopeFilter(companyId),
      },
      include: {
        author: { select: { id: true, firstName: true, lastName: true } },
        _count: { select: { votes: true, comments: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: TRENDING_CANDIDATE_LIMIT,
    });

    const withVotes = await this.attachNetVotes(ideas);
    return withVotes
      .sort((a, b) => b.netVotes - a.netVotes || b._count.comments - a._count.comments)
      .slice(0, boundedLimit);
  }

  // ===== Dashboard =====

  async getDashboardStats(companyId?: string | null) {
    const ideaScope = this.companyScopeFilter(companyId);
    const voteScope: Prisma.IdeaVoteWhereInput = companyId
      ? { idea: { author: { companyId } } }
      : {};

    const [totalIdeas, implementedIdeas, activeIdeas, totalVotes, pendingReview] =
      await Promise.all([
        this.prisma.idea.count({ where: { ...ideaScope } }),
        this.prisma.idea.count({ where: { ...ideaScope, status: 'IMPLEMENTED' } }),
        this.prisma.idea.count({
          where: {
            ...ideaScope,
            status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'IN_PROGRESS'] },
          },
        }),
        this.prisma.ideaVote.count({ where: voteScope }),
        this.prisma.idea.count({ where: { ...ideaScope, status: 'UNDER_REVIEW' } }),
      ]);

    return { totalIdeas, implementedIdeas, activeIdeas, totalVotes, pendingReview };
  }

  private parseIdeaStatus(status?: string): IdeaStatus | undefined {
    if (!status) return undefined;
    if (Object.values(IdeaStatus).includes(status as IdeaStatus)) {
      return status as IdeaStatus;
    }
    throw new BadRequestException(`Invalid idea status "${status}"`);
  }

  private assertValidStatusTransition(from: IdeaStatus, to: IdeaStatus): void {
    if (from === to) return;
    const allowed = EVALUATION_TRANSITIONS[from];
    if (!allowed.includes(to)) {
      throw new BadRequestException(`Invalid status transition from ${from} to ${to}`);
    }
  }

  private normalizeStringArray(values?: string[]): string[] | undefined {
    if (!values || values.length === 0) return undefined;
    const normalized = Array.from(
      new Set(values.map(value => value.trim()).filter(value => value.length > 0))
    );
    return normalized.length > 0 ? normalized : undefined;
  }

  private async attachNetVotes<T extends { id: string }>(
    ideas: T[]
  ): Promise<Array<T & { netVotes: number }>> {
    if (ideas.length === 0) return [];

    const voteSums = await this.prisma.ideaVote.groupBy({
      by: ['ideaId'],
      where: { ideaId: { in: ideas.map(idea => idea.id) } },
      _sum: { value: true },
    });

    const votesByIdeaId = new Map(voteSums.map(entry => [entry.ideaId, entry._sum.value ?? 0]));

    return ideas.map(idea => ({
      ...idea,
      netVotes: votesByIdeaId.get(idea.id) ?? 0,
    }));
  }

  /**
   * Idea has no own companyId column; scope by the author employee's tenant. A
   * null/undefined companyId (super-admin) applies no filter.
   */
  private companyScopeFilter(companyId?: string | null): Prisma.IdeaWhereInput {
    return companyId ? { author: { companyId } } : {};
  }

  private async requireEmployee(employeeId: string): Promise<void> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, isActive: true },
    });
    if (!employee || !employee.isActive) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
  }

  /**
   * Idea has no companyId column; scope by the author's tenant. Reject a
   * cross-tenant reference with NotFound (no existence leak) so a foreign
   * employee cannot comment on an idea outside their company.
   */
  private async requireIdeaInTenant(ideaId: string, companyId?: string | null): Promise<void> {
    const idea = await this.prisma.idea.findUnique({
      where: { id: ideaId },
      select: { id: true, author: { select: { companyId: true } } },
    });
    if (!idea) {
      throw new NotFoundException(`Idea ${ideaId} not found`);
    }
    assertRecordInTenant(companyId ?? null, idea.author?.companyId ?? null);
  }
}
