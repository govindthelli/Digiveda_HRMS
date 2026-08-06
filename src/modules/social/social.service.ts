import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { assertRecordInTenant } from '../../common/utils/tenant-scope.util';
import {
  CreateSocialCommentDto,
  CreateSocialGroupDto,
  CreateSocialPostDto,
  JoinGroupDto,
  SOCIAL_GROUP_CATEGORIES,
  UpdateSocialGroupDto,
  UpdateSocialPostDto,
  ToggleLikeDto,
  VotePollDto,
} from './dto';

@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService
  ) {}

  // ===== Posts =====

  async createPost(dto: CreateSocialPostDto, companyId?: string | null) {
    await this.requireEmployee(dto.authorId, companyId);

    const postType = dto.postType ?? 'UPDATE';
    const mediaUrls = this.normalizeStringArray(dto.mediaUrls);
    const hashtags = this.normalizeHashtags(dto.hashtags, dto.content);
    const mentions = this.normalizeStringArray(dto.mentions);

    if ((postType === 'PHOTO' || postType === 'VIDEO') && (!mediaUrls || mediaUrls.length === 0)) {
      throw new BadRequestException(`${postType} posts require at least one media URL`);
    }

    if (postType === 'POLL') {
      if (!dto.pollOptions || dto.pollOptions.length < 2) {
        throw new BadRequestException('POLL posts require at least two poll options');
      }
      if (!dto.pollEndsAt) {
        throw new BadRequestException('POLL posts require pollEndsAt');
      }
      const pollEndDate = new Date(dto.pollEndsAt);
      if (pollEndDate <= new Date()) {
        throw new BadRequestException('pollEndsAt must be a future date');
      }
    }

    if (postType === 'EVENT') {
      if (!dto.eventDate || !dto.eventLocation?.trim()) {
        throw new BadRequestException('EVENT posts require eventDate and eventLocation');
      }
    }

    if (dto.groupId) {
      const group = await this.prisma.socialGroup.findUnique({
        where: { id: dto.groupId },
        select: { id: true, isPublic: true },
      });
      if (!group) {
        throw new NotFoundException(`Social group ${dto.groupId} not found`);
      }
      if (!group.isPublic) {
        const membership = await this.prisma.socialGroupMember.findUnique({
          where: { groupId_employeeId: { groupId: dto.groupId, employeeId: dto.authorId } },
          select: { id: true },
        });
        if (!membership) {
          throw new BadRequestException('You must join a private group before posting');
        }
      }
    }

    let mentionedEmployees: Array<{
      id: string;
      workEmail: string | null;
      personalEmail: string | null;
      companyId: string;
    }> = [];
    if (mentions && mentions.length > 0) {
      mentionedEmployees = await this.prisma.employee.findMany({
        where: {
          id: { in: mentions },
          isActive: true,
          // Tenant-bound callers may only mention employees in their own company;
          // a null scope (super-admin) applies no filter.
          ...(companyId ? { companyId } : {}),
        },
        select: { id: true, workEmail: true, personalEmail: true, companyId: true },
      });
      if (mentionedEmployees.length !== mentions.length) {
        throw new BadRequestException('One or more mentioned employees are invalid');
      }
    }

    const pollOptions = dto.pollOptions
      ? dto.pollOptions.map(option => ({ text: option.trim(), votes: 0 }))
      : undefined;

    const post = await this.prisma.socialPost.create({
      data: {
        authorId: dto.authorId,
        content: this.sanitizeContent(dto.content),
        postType,
        mediaUrls: mediaUrls ?? undefined,
        hashtags: hashtags ?? undefined,
        mentions: mentions ?? undefined,
        pollOptions: pollOptions as Prisma.InputJsonValue | undefined,
        pollEndsAt: dto.pollEndsAt ? new Date(dto.pollEndsAt) : undefined,
        eventDate: dto.eventDate ? new Date(dto.eventDate) : undefined,
        eventLocation: dto.eventLocation?.trim(),
        groupId: dto.groupId,
      },
      include: {
        author: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    await this.notifyMentionedEmployees(post, mentionedEmployees);

    return post;
  }

  private async notifyMentionedEmployees(
    post: {
      authorId: string;
      author?: { firstName: string | null; lastName: string | null } | null;
    },
    mentionedEmployees: Array<{
      id: string;
      workEmail: string | null;
      personalEmail: string | null;
      companyId: string;
    }>
  ): Promise<void> {
    const recipients = mentionedEmployees.filter(employee => employee.id !== post.authorId);
    if (recipients.length === 0) {
      return;
    }

    const authorName =
      `${post.author?.firstName ?? ''} ${post.author?.lastName ?? ''}`.trim() || 'a colleague';

    for (const employee of recipients) {
      try {
        await this.notificationsService.sendSystemNotification({
          subject: 'You were mentioned in a post',
          message: `You were mentioned in a post by ${authorName}.`,
          emailRecipients: [employee.workEmail || '', employee.personalEmail || ''].filter(
            (email): email is string => Boolean(email)
          ),
          channels: ['EMAIL'],
          companyId: employee.companyId,
          context: { postAuthorId: post.authorId, mentionedEmployeeId: employee.id },
        });
      } catch (error) {
        const err = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to notify mentioned employee ${employee.id}: ${err}`);
      }
    }
  }

  async getActivityFeed(
    params: { skip?: number; take?: number; groupId?: string },
    companyId?: string | null
  ) {
    const { skip = 0, take = 20, groupId } = params;

    const where: Prisma.SocialPostWhereInput = {
      ...(groupId ? { groupId } : {}),
      ...(companyId ? { author: { companyId } } : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.socialPost.findMany({
        where,
        skip: Math.max(Number(skip), 0),
        take: Math.min(Math.max(Number(take), 1), 100),
        orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
        include: {
          author: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { comments: true, likes: true } },
          likes: { take: 10, select: { employeeId: true, emoji: true } },
          pollVotes: { select: { employeeId: true, optionIndex: true } },
          group: { select: { id: true, name: true, category: true } },
        },
      }),
      this.prisma.socialPost.count({ where }),
    ]);
    return { data, total };
  }

  async findOnePost(id: string, companyId?: string | null) {
    const post = await this.prisma.socialPost.findUnique({
      where: { id },
      include: {
        author: { select: { id: true, firstName: true, lastName: true, companyId: true } },
        comments: {
          include: { author: { select: { id: true, firstName: true, lastName: true } } },
          orderBy: { createdAt: 'asc' },
        },
        likes: true,
        pollVotes: true,
        group: { select: { id: true, name: true, category: true } },
        _count: { select: { comments: true, likes: true } },
      },
    });
    if (!post) {
      throw new NotFoundException(`Social post ${id} not found`);
    }
    // SocialPost has no companyId column; scope by the author's tenant. Do not
    // leak existence of a cross-tenant record.
    if (companyId && post.author?.companyId !== companyId) {
      throw new NotFoundException(`Social post ${id} not found`);
    }
    return post;
  }

  async updatePost(id: string, dto: UpdateSocialPostDto, companyId?: string | null) {
    await this.requirePostInTenant(id, companyId);

    return this.prisma.socialPost.update({
      where: { id },
      data: {
        content: dto.content !== undefined ? this.sanitizeContent(dto.content) : undefined,
        isPinned: dto.isPinned,
      },
    });
  }

  async deletePost(id: string, companyId?: string | null) {
    await this.requirePostInTenant(id, companyId);
    return this.prisma.socialPost.delete({ where: { id } });
  }

  // ===== Comments =====

  async addComment(dto: CreateSocialCommentDto, companyId?: string | null) {
    await Promise.all([
      this.requireEmployee(dto.authorId, companyId),
      this.requirePostInTenant(dto.postId, companyId),
    ]);

    if (dto.parentId) {
      const parentComment = await this.prisma.socialComment.findUnique({
        where: { id: dto.parentId },
        select: { id: true, postId: true },
      });
      if (!parentComment || parentComment.postId !== dto.postId) {
        throw new BadRequestException('parentId must reference a comment in the same post');
      }
    }

    return this.prisma.socialComment.create({
      data: {
        postId: dto.postId,
        authorId: dto.authorId,
        content: this.sanitizeContent(dto.content),
        parentId: dto.parentId,
      },
      include: {
        author: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  async deleteComment(id: string, companyId?: string | null) {
    // SocialComment has no companyId column; scope through the post's author.
    const comment = await this.prisma.socialComment.findUnique({
      where: { id },
      select: { id: true, post: { select: { author: { select: { companyId: true } } } } },
    });
    if (!comment) {
      throw new NotFoundException(`Comment ${id} not found`);
    }
    assertRecordInTenant(companyId ?? null, comment.post?.author?.companyId ?? null);
    return this.prisma.socialComment.delete({ where: { id } });
  }

  // ===== Likes =====

  async toggleLike(dto: ToggleLikeDto, companyId?: string | null) {
    await Promise.all([
      this.requireEmployee(dto.employeeId, companyId),
      this.requirePostInTenant(dto.postId, companyId),
    ]);

    const existing = await this.prisma.socialLike.findUnique({
      where: { postId_employeeId: { postId: dto.postId, employeeId: dto.employeeId } },
    });

    if (existing) {
      await this.prisma.socialLike.delete({ where: { id: existing.id } });
      return { liked: false };
    }

    await this.prisma.socialLike.create({
      data: {
        postId: dto.postId,
        employeeId: dto.employeeId,
        emoji: dto.emoji?.trim() || '👍',
      },
    });
    return { liked: true };
  }

  // ===== Poll Voting =====

  async votePoll(dto: VotePollDto, companyId?: string | null) {
    await this.requireEmployee(dto.employeeId, companyId);

    return this.prisma.$transaction(
      async tx => {
        const post = await tx.socialPost.findUnique({
          where: { id: dto.postId },
          select: {
            id: true,
            postType: true,
            pollOptions: true,
            pollEndsAt: true,
            author: { select: { companyId: true } },
          },
        });
        if (!post) {
          throw new NotFoundException(`Social post ${dto.postId} not found`);
        }
        // SocialPost has no companyId column; scope by the author's tenant.
        assertRecordInTenant(companyId ?? null, post.author?.companyId ?? null);
        if (post.postType !== 'POLL') {
          throw new BadRequestException('Only POLL posts can receive poll votes');
        }
        if (post.pollEndsAt && post.pollEndsAt <= new Date()) {
          throw new BadRequestException('Poll voting has ended');
        }

        const options = this.parsePollOptions(post.pollOptions);
        if (dto.optionIndex < 0 || dto.optionIndex >= options.length) {
          throw new BadRequestException('Invalid poll option');
        }

        const existingVote = await tx.socialPollVote.findUnique({
          where: { postId_employeeId: { postId: dto.postId, employeeId: dto.employeeId } },
          select: { id: true, optionIndex: true },
        });

        const vote = existingVote
          ? await tx.socialPollVote.update({
              where: { id: existingVote.id },
              data: { optionIndex: dto.optionIndex },
            })
          : await tx.socialPollVote.create({
              data: {
                postId: dto.postId,
                employeeId: dto.employeeId,
                optionIndex: dto.optionIndex,
              },
            });

        const voteCounts = await tx.socialPollVote.groupBy({
          by: ['optionIndex'],
          where: { postId: dto.postId },
          _count: { optionIndex: true },
        });
        const countMap = new Map(
          voteCounts.map(entry => [entry.optionIndex, entry._count.optionIndex])
        );
        const pollOptions = options.map((option, index) => ({
          text: option.text,
          votes: countMap.get(index) ?? 0,
        }));

        await tx.socialPost.update({
          where: { id: dto.postId },
          data: { pollOptions: pollOptions as Prisma.InputJsonValue },
        });

        return {
          postId: dto.postId,
          employeeId: dto.employeeId,
          optionIndex: vote.optionIndex,
          pollOptions,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  }

  // ===== Groups =====

  async createGroup(dto: CreateSocialGroupDto, companyId?: string | null) {
    await this.requireEmployee(dto.createdById, companyId);

    const existing = await this.prisma.socialGroup.findFirst({
      where: {
        name: { equals: dto.name.trim(), mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('A group with this name already exists');
    }

    const group = await this.prisma.socialGroup.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim(),
        category: dto.category,
        imageUrl: dto.imageUrl,
        isPublic: dto.isPublic ?? true,
        createdById: dto.createdById,
      },
    });

    await this.prisma.socialGroupMember.create({
      data: { groupId: group.id, employeeId: dto.createdById, role: 'ADMIN' },
    });

    return group;
  }

  async findAllGroups(params: { category?: string; search?: string }, companyId?: string | null) {
    const category = this.parseGroupCategory(params.category);
    const search = params.search?.trim();

    const where: Prisma.SocialGroupWhereInput = {
      ...(category ? { category } : {}),
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
      ...this.groupCompanyScopeFilter(companyId),
    };

    return this.prisma.socialGroup.findMany({
      where,
      include: { _count: { select: { members: true, posts: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOneGroup(id: string, companyId?: string | null) {
    const group = await this.prisma.socialGroup.findUnique({
      where: { id },
      include: {
        createdBy: { select: { id: true, companyId: true } },
        members: {
          include: {
            employee: { select: { id: true, firstName: true, lastName: true, companyId: true } },
          },
        },
        _count: { select: { members: true, posts: true } },
      },
    });
    if (!group) {
      throw new NotFoundException(`Social group ${id} not found`);
    }
    // SocialGroup has no companyId column; scope by the creator/membership tenant.
    // Do not leak existence of a cross-tenant group.
    if (companyId) {
      const belongsToCompany =
        group.createdBy?.companyId === companyId ||
        group.members.some(member => member.employee?.companyId === companyId);
      if (!belongsToCompany) {
        throw new NotFoundException(`Social group ${id} not found`);
      }
    }
    return group;
  }

  async updateGroup(id: string, dto: UpdateSocialGroupDto, companyId?: string | null) {
    // findOneGroup enforces the cross-tenant guard (NotFound on mismatch).
    await this.findOneGroup(id, companyId);

    if (dto.name) {
      const conflict = await this.prisma.socialGroup.findFirst({
        where: {
          id: { not: id },
          name: { equals: dto.name.trim(), mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (conflict) {
        throw new ConflictException('A group with this name already exists');
      }
    }

    return this.prisma.socialGroup.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        isPublic: dto.isPublic,
      },
    });
  }

  async joinGroup(dto: JoinGroupDto, companyId?: string | null) {
    await this.requireEmployee(dto.employeeId, companyId);

    const group = await this.prisma.socialGroup.findUnique({
      where: { id: dto.groupId },
      select: { id: true, isPublic: true },
    });
    if (!group) {
      throw new NotFoundException(`Social group ${dto.groupId} not found`);
    }

    const existingMembership = await this.prisma.socialGroupMember.findUnique({
      where: { groupId_employeeId: { groupId: dto.groupId, employeeId: dto.employeeId } },
      select: { id: true },
    });
    if (existingMembership) {
      throw new ConflictException('Employee is already a member of this group');
    }

    if (!group.isPublic && dto.role !== 'ADMIN') {
      throw new BadRequestException('Private groups require admin invitation');
    }

    return this.prisma.socialGroupMember.create({
      data: {
        groupId: dto.groupId,
        employeeId: dto.employeeId,
        role: dto.role ?? 'MEMBER',
      },
    });
  }

  async leaveGroup(groupId: string, employeeId: string, companyId?: string | null) {
    const membership = await this.prisma.socialGroupMember.findUnique({
      where: { groupId_employeeId: { groupId, employeeId } },
      select: { id: true, role: true, employee: { select: { companyId: true } } },
    });
    if (!membership) {
      throw new NotFoundException('Group membership not found');
    }
    // SocialGroupMember has no companyId column; scope by the member's tenant.
    assertRecordInTenant(companyId ?? null, membership.employee?.companyId ?? null);

    if (membership.role === 'ADMIN') {
      const adminCount = await this.prisma.socialGroupMember.count({
        where: { groupId, role: 'ADMIN' },
      });
      if (adminCount <= 1) {
        throw new BadRequestException('At least one admin must remain in the group');
      }
    }

    return this.prisma.socialGroupMember.delete({
      where: { groupId_employeeId: { groupId, employeeId } },
    });
  }

  async getMyGroups(employeeId: string, companyId?: string | null) {
    await this.requireEmployee(employeeId, companyId);

    const memberships = await this.prisma.socialGroupMember.findMany({
      where: { employeeId },
      include: {
        group: { include: { _count: { select: { members: true, posts: true } } } },
      },
    });
    return memberships.map(membership => ({ ...membership.group, myRole: membership.role }));
  }

  // ===== Dashboard =====

  async getDashboardStats(companyId?: string | null) {
    const postWhere: Prisma.SocialPostWhereInput = companyId ? { author: { companyId } } : {};
    const groupWhere: Prisma.SocialGroupWhereInput = this.groupCompanyScopeFilter(companyId);
    const commentWhere: Prisma.SocialCommentWhereInput = companyId ? { author: { companyId } } : {};
    const likeWhere: Prisma.SocialLikeWhereInput = companyId ? { employee: { companyId } } : {};

    const [totalPosts, totalGroups, totalComments, totalLikes] = await Promise.all([
      this.prisma.socialPost.count({ where: postWhere }),
      this.prisma.socialGroup.count({ where: groupWhere }),
      this.prisma.socialComment.count({ where: commentWhere }),
      this.prisma.socialLike.count({ where: likeWhere }),
    ]);
    return { totalPosts, totalGroups, totalComments, totalLikes };
  }

  /**
   * SocialGroup has no own companyId column; scope it to a tenant by either its
   * creator or any member belonging to the company. A null/undefined companyId
   * (super-admin) applies no filter.
   */
  private groupCompanyScopeFilter(companyId?: string | null): Prisma.SocialGroupWhereInput {
    if (!companyId) return {};
    return {
      OR: [{ createdBy: { companyId } }, { members: { some: { employee: { companyId } } } }],
    };
  }

  private parseGroupCategory(category?: string): string | undefined {
    if (!category) return undefined;
    if (SOCIAL_GROUP_CATEGORIES.includes(category as (typeof SOCIAL_GROUP_CATEGORIES)[number])) {
      return category;
    }
    throw new BadRequestException(`Invalid group category "${category}"`);
  }

  private normalizeStringArray(input?: string[]): string[] | undefined {
    if (!input || input.length === 0) return undefined;
    const normalized = Array.from(
      new Set(input.map(value => value.trim()).filter(value => value.length > 0))
    );
    return normalized.length > 0 ? normalized : undefined;
  }

  private normalizeHashtags(input: string[] | undefined, content: string): string[] | undefined {
    const extracted = content.match(/#([a-zA-Z0-9_]+)/g)?.map(tag => tag.slice(1)) ?? [];
    const merged = [...(input ?? []), ...extracted];
    return this.normalizeStringArray(merged);
  }

  private parsePollOptions(
    input?: Prisma.JsonValue | null
  ): Array<{ text: string; votes: number }> {
    if (!Array.isArray(input)) {
      throw new BadRequestException('Poll options are not configured');
    }

    const options = input.map(option => {
      if (typeof option === 'string') {
        return { text: option.trim(), votes: 0 };
      }
      if (option && typeof option === 'object' && !Array.isArray(option)) {
        const value = option as Record<string, unknown>;
        const text = typeof value.text === 'string' ? value.text.trim() : '';
        const votes =
          typeof value.votes === 'number' && Number.isFinite(value.votes) ? value.votes : 0;
        return { text, votes };
      }
      return { text: '', votes: 0 };
    });

    const validOptions = options.filter(option => option.text.length > 0);
    if (validOptions.length < 2) {
      throw new BadRequestException('Polls require at least two configured options');
    }
    return validOptions;
  }

  /**
   * Neutralize stored XSS in free-text content (SocialPost.content,
   * SocialComment.content). The project has no HTML-sanitizer dependency, so we
   * strip tags and HTML-escape the residual angle brackets / entities so the
   * value can never be rendered as live markup by any consumer (in-app feed,
   * notifications, exports). Plain text is preserved verbatim apart from the
   * encoding of HTML-significant characters.
   */
  private sanitizeContent(input: string): string {
    return String(input ?? '')
      // Drop script/style blocks (and their contents) entirely.
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
      // Strip any remaining tags.
      .replace(/<\/?[^>]+(>|$)/g, '')
      // Escape HTML-significant characters that survive tag stripping.
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;')
      .trim();
  }

  /**
   * Resolve the owning tenant of a post via its author relation and assert it
   * matches the caller's scope. SocialPost has no companyId column, so by-id
   * writes must be scoped through the author. Throws NotFound on a missing post
   * or cross-tenant mismatch, mirroring the guard already applied by findOnePost.
   */
  private async requirePostInTenant(
    postId: string,
    companyId?: string | null
  ): Promise<void> {
    const post = await this.prisma.socialPost.findUnique({
      where: { id: postId },
      select: { id: true, author: { select: { companyId: true } } },
    });
    if (!post) {
      throw new NotFoundException(`Social post ${postId} not found`);
    }
    assertRecordInTenant(companyId ?? null, post.author?.companyId ?? null);
  }

  /**
   * Validate that an employee exists and is active, and (for tenant-bound
   * callers) belongs to the caller's company. A null/undefined companyId
   * (super-admin / unbound) performs no tenant check. Prevents privileged roles
   * from targeting employees in other tenants via a supplied employeeId.
   */
  private async requireEmployee(employeeId: string, companyId?: string | null): Promise<void> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, isActive: true, companyId: true },
    });
    if (!employee || !employee.isActive) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
    assertRecordInTenant(companyId ?? null, employee.companyId ?? null);
  }
}
