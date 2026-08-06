import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RecognitionType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertRecordInTenant } from '../../common/utils/tenant-scope.util';
import {
  CreateRecognitionDto,
  AddReactionDto,
  AddRecognitionCommentDto,
  CreateRewardCatalogItemDto,
  UpdateRewardCatalogItemDto,
  REDEMPTION_STATUSES,
  REWARD_CATALOG_CATEGORIES,
  RedemptionStatus,
  RedeemRewardDto,
  UpdateRedemptionDto,
} from './dto';

const LEADERBOARD_PERIODS = ['all', 'month', 'quarter', 'year'] as const;
type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];
const AUTOMATED_TENURE_RECOGNITION_POINTS = 0;

const REDEMPTION_TRANSITIONS: Record<RedemptionStatus, readonly RedemptionStatus[]> = {
  PENDING: ['APPROVED', 'CANCELLED'],
  APPROVED: ['FULFILLED', 'CANCELLED'],
  FULFILLED: [],
  CANCELLED: [],
};

@Injectable()
export class RecognitionService {
  constructor(private readonly prisma: PrismaService) {}

  // ===== Recognitions =====

  async createRecognition(
    dto: CreateRecognitionDto,
    options: { actorIsPrivileged?: boolean } = { actorIsPrivileged: true }
  ) {
    if (dto.giverId === dto.receiverId) {
      throw new BadRequestException('Self-recognition is not allowed');
    }

    await Promise.all([this.requireEmployee(dto.giverId), this.requireEmployee(dto.receiverId)]);

    // Only privileged roles (Manager/HR) may mint redeemable reward points. A plain
    // peer recognition cannot inflate a colleague's spendable balance, regardless of
    // the client-supplied pointsAwarded value.
    const pointsAwarded = options.actorIsPrivileged ? (dto.pointsAwarded ?? 0) : 0;

    return this.prisma.$transaction(async tx => {
      const recognition = await tx.recognition.create({
        data: {
          giverId: dto.giverId,
          receiverId: dto.receiverId,
          type: dto.type,
          title: this.sanitizeContent(dto.title),
          message: this.sanitizeContent(dto.message),
          badges: dto.badges ?? undefined,
          isPublic: dto.isPublic ?? true,
          pointsAwarded,
          hashtags: dto.hashtags ?? undefined,
        },
        include: { giver: true, receiver: true },
      });

      if (recognition.pointsAwarded > 0) {
        await tx.rewardPoint.create({
          data: {
            employeeId: dto.receiverId,
            points: recognition.pointsAwarded,
            type: 'EARNED',
            description: `Recognition: ${recognition.title}`,
            referenceId: recognition.id,
          },
        });
      }

      return recognition;
    });
  }

  async getRecognitionWall(
    params: { skip?: number; take?: number; type?: string },
    companyId?: string | null
  ) {
    const { skip = 0, take = 20, type } = params;
    const parsedType = this.parseRecognitionType(type);
    const where: Prisma.RecognitionWhereInput = {
      isPublic: true,
      ...(parsedType ? { type: parsedType } : {}),
      ...this.companyScopeFilter(companyId),
    };

    const [data, total] = await Promise.all([
      this.prisma.recognition.findMany({
        where,
        skip: Math.max(Number(skip), 0),
        take: Math.min(Math.max(Number(take), 1), 100),
        orderBy: { createdAt: 'desc' },
        include: {
          giver: true,
          receiver: true,
          reactions: true,
          comments: true,
          _count: { select: { reactions: true, comments: true } },
        },
      }),
      this.prisma.recognition.count({ where }),
    ]);
    return { data, total };
  }

  async findOneRecognition(id: string, companyId?: string | null) {
    const recognition = await this.prisma.recognition.findUnique({
      where: { id },
      include: {
        giver: true,
        receiver: true,
        reactions: true,
        comments: true,
      },
    });
    if (!recognition) {
      throw new NotFoundException(`Recognition ${id} not found`);
    }
    // Recognition has no companyId column; scope by the giver/receiver tenant.
    // Do not leak existence of a cross-tenant record.
    if (companyId) {
      const giverCompanyId = recognition.giver?.companyId ?? null;
      const receiverCompanyId = recognition.receiver?.companyId ?? null;
      if (giverCompanyId !== companyId && receiverCompanyId !== companyId) {
        throw new NotFoundException(`Recognition ${id} not found`);
      }
    }
    return recognition;
  }

  async getRecognitionsReceived(employeeId: string) {
    await this.requireEmployee(employeeId);

    return this.prisma.recognition.findMany({
      where: { receiverId: employeeId },
      orderBy: { createdAt: 'desc' },
      include: { giver: true, _count: { select: { reactions: true, comments: true } } },
    });
  }

  async getRecognitionsGiven(employeeId: string) {
    await this.requireEmployee(employeeId);

    return this.prisma.recognition.findMany({
      where: { giverId: employeeId },
      orderBy: { createdAt: 'desc' },
      include: { receiver: true, _count: { select: { reactions: true, comments: true } } },
    });
  }

  // ===== Automated Celebrations =====

  async createAutomatedCelebrationRecognitions(runDate = new Date()) {
    const eventDate = this.toDateOnly(runDate);
    const employees = await this.prisma.employee.findMany({
      where: {
        isActive: true,
        employmentStatus: 'ACTIVE',
        OR: [{ dateOfBirth: { not: null } }, { dateOfJoining: { not: null } }],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        dateOfBirth: true,
        dateOfJoining: true,
        showBirthdayInDirectory: true,
        showWorkAnniversaryInDirectory: true,
      },
    });

    const summary = {
      eventDate,
      birthdayRecognitions: 0,
      workAnniversaryRecognitions: 0,
      tenureMilestoneRecognitions: 0,
      skippedExisting: 0,
    };

    for (const employee of employees) {
      const displayName = `${employee.firstName} ${employee.lastName}`.trim();

      if (
        employee.showBirthdayInDirectory &&
        employee.dateOfBirth &&
        this.isSameMonthDay(employee.dateOfBirth, eventDate)
      ) {
        const created = await this.createAutomationRecognition({
          employeeId: employee.id,
          type: 'BIRTHDAY',
          eventKey: `BIRTHDAY:${eventDate.getFullYear()}`,
          eventDate,
          title: `Happy birthday, ${displayName}`,
          message: `Wishing ${displayName} a very happy birthday.`,
          hashtags: ['birthday'],
        });
        created ? (summary.birthdayRecognitions += 1) : (summary.skippedExisting += 1);
      }

      if (
        employee.showWorkAnniversaryInDirectory &&
        employee.dateOfJoining &&
        this.isSameMonthDay(employee.dateOfJoining, eventDate)
      ) {
        const yearsOfService = this.calculateYearsOfService(employee.dateOfJoining, eventDate);
        if (yearsOfService <= 0) continue;

        const anniversaryCreated = await this.createAutomationRecognition({
          employeeId: employee.id,
          type: 'WORK_ANNIVERSARY',
          eventKey: `WORK_ANNIVERSARY:${eventDate.getFullYear()}`,
          eventDate,
          yearsOfService,
          title: `${yearsOfService}-year work anniversary`,
          message: `${displayName} is celebrating ${yearsOfService} year${yearsOfService === 1 ? '' : 's'} with the company.`,
          hashtags: ['work-anniversary'],
        });
        anniversaryCreated
          ? (summary.workAnniversaryRecognitions += 1)
          : (summary.skippedExisting += 1);

        const milestoneCreated = await this.createAutomationRecognition({
          employeeId: employee.id,
          type: 'MILESTONE',
          eventKey: `TENURE:${yearsOfService}:${eventDate.getFullYear()}`,
          eventDate,
          yearsOfService,
          title: `${yearsOfService}-year tenure milestone`,
          message: `${displayName} reached a ${yearsOfService}-year tenure milestone.`,
          hashtags: ['tenure-milestone'],
        });
        milestoneCreated
          ? (summary.tenureMilestoneRecognitions += 1)
          : (summary.skippedExisting += 1);
      }
    }

    return summary;
  }

  // ===== Reactions & Comments =====

  async addReaction(dto: AddReactionDto, companyId?: string | null) {
    await Promise.all([
      this.requireEmployee(dto.employeeId),
      this.requireRecognitionInTenant(dto.recognitionId, companyId),
    ]);

    return this.prisma.recognitionReaction.upsert({
      where: {
        recognitionId_employeeId: { recognitionId: dto.recognitionId, employeeId: dto.employeeId },
      },
      create: { recognitionId: dto.recognitionId, employeeId: dto.employeeId, emoji: dto.emoji },
      update: { emoji: dto.emoji },
    });
  }

  async removeReaction(recognitionId: string, employeeId: string, companyId?: string | null) {
    await Promise.all([
      this.requireEmployee(employeeId),
      this.requireRecognitionInTenant(recognitionId, companyId),
    ]);

    const existing = await this.prisma.recognitionReaction.findUnique({
      where: { recognitionId_employeeId: { recognitionId, employeeId } },
    });
    if (!existing) {
      throw new NotFoundException('Reaction not found');
    }

    return this.prisma.recognitionReaction.delete({
      where: { id: existing.id },
    });
  }

  async addComment(dto: AddRecognitionCommentDto, companyId?: string | null) {
    await Promise.all([
      this.requireEmployee(dto.employeeId),
      this.requireRecognitionInTenant(dto.recognitionId, companyId),
    ]);

    return this.prisma.recognitionComment.create({
      data: {
        recognitionId: dto.recognitionId,
        employeeId: dto.employeeId,
        content: this.sanitizeContent(dto.content),
      },
    });
  }

  // ===== Leaderboard =====

  async getLeaderboard(period?: string, companyId?: string | null) {
    const parsedPeriod = this.parseLeaderboardPeriod(period);

    const dateFilter: Prisma.DateTimeFilter | undefined = (() => {
      const now = new Date();
      if (parsedPeriod === 'month') {
        return { gte: new Date(now.getFullYear(), now.getMonth(), 1) };
      }
      if (parsedPeriod === 'quarter') {
        const currentQuarter = Math.floor(now.getMonth() / 3);
        return { gte: new Date(now.getFullYear(), currentQuarter * 3, 1) };
      }
      if (parsedPeriod === 'year') {
        return { gte: new Date(now.getFullYear(), 0, 1) };
      }
      return undefined;
    })();

    const where: Prisma.RewardPointWhereInput = {
      type: 'EARNED',
      ...(dateFilter ? { createdAt: dateFilter } : {}),
      ...(companyId ? { employee: { companyId } } : {}),
    };

    const pointsData = await this.prisma.rewardPoint.groupBy({
      by: ['employeeId'],
      where,
      _sum: { points: true },
      orderBy: { _sum: { points: 'desc' } },
      take: 20,
    });

    if (pointsData.length === 0) {
      return [];
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        id: { in: pointsData.map(entry => entry.employeeId) },
        isActive: true,
      },
      select: { id: true, firstName: true, lastName: true, employeeCode: true },
    });

    const employeeMap = new Map(employees.map(employee => [employee.id, employee]));

    return pointsData
      .map(entry => ({
        employee: employeeMap.get(entry.employeeId),
        totalPoints: entry._sum.points ?? 0,
      }))
      .filter(
        (entry): entry is { employee: NonNullable<typeof entry.employee>; totalPoints: number } =>
          Boolean(entry.employee)
      );
  }

  // ===== Reward Catalog =====

  async createCatalogItem(dto: CreateRewardCatalogItemDto, companyId?: string | null) {
    return this.prisma.rewardCatalogItem.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim(),
        category: dto.category,
        pointsCost: dto.pointsCost,
        imageUrl: dto.imageUrl,
        vendor: dto.vendor?.trim(),
        quantity: dto.quantity ?? null,
        companyId: companyId ?? null,
      },
    });
  }

  async findAllCatalogItems(
    params: { category?: string; search?: string },
    companyId?: string | null
  ) {
    const parsedCategory = this.parseRewardCategory(params.category);
    const search = params.search?.trim();

    const where: Prisma.RewardCatalogItemWhereInput = {
      isActive: true,
      ...this.catalogScopeFilter(companyId),
      ...(parsedCategory ? { category: parsedCategory } : {}),
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
    };
    return this.prisma.rewardCatalogItem.findMany({ where, orderBy: { pointsCost: 'asc' } });
  }

  async updateCatalogItem(id: string, dto: UpdateRewardCatalogItemDto, companyId?: string | null) {
    const item = await this.prisma.rewardCatalogItem.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!item) {
      throw new NotFoundException(`Catalog item ${id} not found`);
    }

    if (companyId !== null && companyId !== undefined) {
      // A company-scoped actor may not see/edit another company's private item.
      if (item.companyId !== null && item.companyId !== companyId) {
        throw new NotFoundException(`Catalog item ${id} not found`);
      }
      // A company-scoped actor may not edit a global (legacy/shared) item.
      if (item.companyId === null) {
        throw new ForbiddenException(
          'Global reward catalog items can only be edited by an administrator'
        );
      }
    }

    return this.prisma.rewardCatalogItem.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        category: dto.category,
        pointsCost: dto.pointsCost,
        isActive: dto.isActive,
        quantity: dto.quantity,
      },
    });
  }

  // ===== Redemptions =====

  async redeemReward(dto: RedeemRewardDto, companyId?: string | null) {
    await this.requireEmployee(dto.employeeId);

    return this.prisma.$transaction(async tx => {
      const item = await tx.rewardCatalogItem.findUnique({ where: { id: dto.catalogItemId } });
      if (!item || !item.isActive) {
        throw new NotFoundException('Catalog item not found');
      }
      // A user may only redeem an item in their own scope (own company) or a
      // global (legacy/shared) item — never another company's private item.
      if (
        companyId !== null &&
        companyId !== undefined &&
        item.companyId !== null &&
        item.companyId !== companyId
      ) {
        throw new NotFoundException('Catalog item not found');
      }
      if (item.quantity !== null && item.quantity <= 0) {
        throw new ConflictException('Reward is out of stock');
      }

      // Lock this employee's reward-point ledger rows for the duration of the
      // transaction and compute the spendable balance from the LOCKED rows. Two
      // concurrent redemptions can no longer both read the same balance and blind-write
      // negative entries (lost update / overspend) — the second waits for the first to
      // commit, then sees the decremented balance. Mirrors the row-lock pattern used by
      // loan repayment / payroll loan recovery.
      const lockedRows = await tx.$queryRaw<Array<{ points: number | bigint }>>(Prisma.sql`
        SELECT "points"
        FROM "reward_points"
        WHERE "employeeId" = ${dto.employeeId}
        FOR UPDATE
      `);
      const availablePoints = lockedRows.reduce((sum, row) => sum + Number(row.points), 0);
      if (availablePoints < item.pointsCost) {
        throw new BadRequestException('Insufficient points');
      }

      const redemption = await tx.rewardRedemption.create({
        data: {
          employeeId: dto.employeeId,
          catalogItemId: dto.catalogItemId,
          pointsSpent: item.pointsCost,
          status: 'PENDING',
        },
      });

      await tx.rewardPoint.create({
        data: {
          employeeId: dto.employeeId,
          points: -item.pointsCost,
          type: 'REDEEMED',
          description: `Redeemed: ${item.name}`,
          referenceId: redemption.id,
        },
      });

      if (item.quantity !== null) {
        const stockUpdate = await tx.rewardCatalogItem.updateMany({
          where: { id: item.id, quantity: { gt: 0 } },
          data: { quantity: { decrement: 1 } },
        });
        if (stockUpdate.count === 0) {
          throw new ConflictException('Reward is out of stock');
        }
      }

      return redemption;
    });
  }

  async getPointBalance(employeeId: string) {
    await this.requireEmployee(employeeId);

    const result = await this.prisma.rewardPoint.aggregate({
      where: { employeeId },
      _sum: { points: true },
    });
    return result._sum.points ?? 0;
  }

  async getPointHistory(employeeId: string) {
    await this.requireEmployee(employeeId);

    return this.prisma.rewardPoint.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getMyRedemptions(employeeId: string) {
    await this.requireEmployee(employeeId);

    return this.prisma.rewardRedemption.findMany({
      where: { employeeId },
      include: { catalogItem: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateRedemption(id: string, dto: UpdateRedemptionDto, companyId?: string | null) {
    if (!dto.status && !dto.notes) {
      throw new BadRequestException('At least one field (status or notes) must be provided');
    }

    // reward_redemptions has no companyId column and is not RLS/middleware-scoped. Scope by the
    // owning employee's company BEFORE any required-relation include (catalogItem/employee): for a
    // cross-tenant actor RLS resolves those relations to null and Prisma raises a 500 ("Field ... is
    // required to return data"). A top-level findUnique instead returns null when RLS filters the row,
    // which we translate to a clean 404. A tenant-bound SUPER_ADMIN must not mutate another tenant's
    // redemption (cross-tenant write, CWE-639); a platform-global actor passes companyId=null.
    const ownership = await this.prisma.rewardRedemption.findUnique({
      where: { id },
      select: { id: true, employeeId: true },
    });
    if (!ownership) {
      throw new NotFoundException(`Redemption ${id} not found`);
    }
    if (companyId) {
      const owner = await this.prisma.employee.findUnique({
        where: { id: ownership.employeeId },
        select: { companyId: true },
      });
      // RLS hides a cross-tenant employee (owner === null); either way a tenant mismatch is a 404.
      if (!owner || owner.companyId !== companyId) {
        throw new NotFoundException(`Redemption ${id} not found`);
      }
    }

    const existing = await this.prisma.rewardRedemption.findUnique({
      where: { id },
      include: {
        catalogItem: { select: { name: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Redemption ${id} not found`);
    }

    if (dto.status) {
      this.assertValidRedemptionTransition(existing.status as RedemptionStatus, dto.status);
    }

    return this.prisma.$transaction(async tx => {
      const updateData: Prisma.RewardRedemptionUpdateInput = {
        notes: dto.notes,
        ...(dto.status ? { status: dto.status } : {}),
      };

      if (dto.status === 'FULFILLED') {
        updateData.fulfilledAt = existing.fulfilledAt ?? new Date();
      }

      const updated = await tx.rewardRedemption.update({
        where: { id },
        data: updateData,
      });

      if (dto.status === 'CANCELLED' && existing.status !== 'CANCELLED') {
        try {
          await tx.rewardPoint.create({
            data: {
              employeeId: existing.employeeId,
              points: existing.pointsSpent,
              // Dedicated 'REFUND' type backs the partial UNIQUE index
              // (reward_points_refund_referenceId_key) so a redemption can only ever
              // be refunded once — the second attempt hits P2002 and is swallowed
              // below, keeping the operation idempotent without double-crediting.
              type: 'REFUND',
              description: `Refund: ${existing.catalogItem?.name ?? 'Reward'} redemption cancelled`,
              referenceId: existing.id,
            },
          });
        } catch (err) {
          if (
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === 'P2002'
          ) {
            // A refund row for this redemption already exists; do not credit twice.
          } else {
            throw err;
          }
        }
      }

      return updated;
    });
  }

  // ===== Dashboard =====

  async getDashboardStats(companyId?: string | null) {
    const recognitionWhere: Prisma.RecognitionWhereInput = {
      ...this.companyScopeFilter(companyId),
    };
    const pointWhere: Prisma.RewardPointWhereInput = {
      type: 'EARNED',
      ...(companyId ? { employee: { companyId } } : {}),
    };
    const redemptionWhere: Prisma.RewardRedemptionWhereInput = companyId
      ? { employee: { companyId } }
      : {};

    const [totalRecognitions, totalPointsEarned, totalRedemptions, activeCatalogItems] =
      await Promise.all([
        this.prisma.recognition.count({ where: recognitionWhere }),
        this.prisma.rewardPoint.aggregate({ where: pointWhere, _sum: { points: true } }),
        this.prisma.rewardRedemption.count({ where: redemptionWhere }),
        this.prisma.rewardCatalogItem.count({
          where: { isActive: true, ...this.catalogScopeFilter(companyId) },
        }),
      ]);

    return {
      totalRecognitions,
      totalPointsEarned: totalPointsEarned._sum.points ?? 0,
      totalRedemptions,
      activeCatalogItems,
    };
  }

  private parseRecognitionType(type?: string): RecognitionType | undefined {
    if (!type) return undefined;
    if (Object.values(RecognitionType).includes(type as RecognitionType)) {
      return type as RecognitionType;
    }
    throw new BadRequestException(`Invalid recognition type "${type}"`);
  }

  private parseRewardCategory(category?: string): string | undefined {
    if (!category) return undefined;
    if (
      REWARD_CATALOG_CATEGORIES.includes(category as (typeof REWARD_CATALOG_CATEGORIES)[number])
    ) {
      return category;
    }
    throw new BadRequestException(`Invalid reward category "${category}"`);
  }

  private parseLeaderboardPeriod(period?: string): LeaderboardPeriod {
    const normalized = (period?.toLowerCase() ?? 'all') as LeaderboardPeriod;
    if (!LEADERBOARD_PERIODS.includes(normalized)) {
      throw new BadRequestException(`Invalid leaderboard period "${period}"`);
    }
    return normalized;
  }

  private assertValidRedemptionTransition(from: RedemptionStatus, to: RedemptionStatus): void {
    if (!REDEMPTION_STATUSES.includes(from) || !REDEMPTION_STATUSES.includes(to)) {
      throw new BadRequestException('Invalid redemption status');
    }
    if (from === to) return;

    const allowedTransitions = REDEMPTION_TRANSITIONS[from];
    if (!allowedTransitions.includes(to)) {
      throw new BadRequestException(`Invalid redemption transition from ${from} to ${to}`);
    }
  }

  /**
   * Recognition has no own companyId column; scope by the (always-present) receiver
   * employee's tenant. A null/undefined companyId (super-admin) applies no filter.
   */
  private companyScopeFilter(companyId?: string | null): Prisma.RecognitionWhereInput {
    return companyId ? { receiver: { companyId } } : {};
  }

  /**
   * Reward catalog items carry a nullable `companyId`: NULL = legacy/global item
   * visible to every tenant, a set value = privately owned by that company.
   * A company-scoped actor (companyId set) sees own + global; a super-admin /
   * cross-tenant client (companyId null/undefined) sees everything (no filter).
   */
  private catalogScopeFilter(companyId?: string | null): Prisma.RewardCatalogItemWhereInput {
    return companyId !== null && companyId !== undefined
      ? { OR: [{ companyId }, { companyId: null }] }
      : {};
  }

  /**
   * Neutralize stored XSS in free-text content (Recognition.title/message,
   * RecognitionComment.content). The project has no HTML-sanitizer dependency, so
   * we strip tags and HTML-escape residual angle brackets / entities so the value
   * can never be rendered as live markup by any consumer (recognition wall,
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
   * Recognition has no companyId column; scope by the giver/receiver tenant.
   * Reject a cross-tenant reference with NotFound (no existence leak) so a foreign
   * employee cannot react to or comment on a recognition outside their company.
   * Either party matching the actor's tenant is sufficient (automated
   * recognitions have a null giver, so the receiver carries the tenant).
   */
  private async requireRecognitionInTenant(
    recognitionId: string,
    companyId?: string | null
  ): Promise<void> {
    const recognition = await this.prisma.recognition.findUnique({
      where: { id: recognitionId },
      select: {
        id: true,
        giver: { select: { companyId: true } },
        receiver: { select: { companyId: true } },
      },
    });
    if (!recognition) {
      throw new NotFoundException(`Recognition ${recognitionId} not found`);
    }

    if (companyId !== null && companyId !== undefined) {
      const giverCompanyId = recognition.giver?.companyId ?? null;
      const receiverCompanyId = recognition.receiver?.companyId ?? null;
      if (giverCompanyId !== companyId && receiverCompanyId !== companyId) {
        throw new NotFoundException(`Recognition ${recognitionId} not found`);
      }
    }
  }

  private async createAutomationRecognition(input: {
    employeeId: string;
    type: RecognitionType;
    eventKey: string;
    eventDate: Date;
    yearsOfService?: number;
    title: string;
    message: string;
    hashtags: string[];
  }): Promise<boolean> {
    const existingEvent = await this.prisma.recognitionAutomationEvent.findUnique({
      where: {
        employeeId_type_eventKey: {
          employeeId: input.employeeId,
          type: input.type,
          eventKey: input.eventKey,
        },
      },
      select: { id: true },
    });
    if (existingEvent) return false;

    try {
      await this.prisma.$transaction(async tx => {
        const recognition = await tx.recognition.create({
          data: {
            giverId: null,
            receiverId: input.employeeId,
            type: input.type,
            title: input.title,
            message: input.message,
            isPublic: true,
            pointsAwarded: AUTOMATED_TENURE_RECOGNITION_POINTS,
            hashtags: input.hashtags,
          },
        });

        await tx.recognitionAutomationEvent.create({
          data: {
            employeeId: input.employeeId,
            recognitionId: recognition.id,
            type: input.type,
            eventKey: input.eventKey,
            eventDate: input.eventDate,
            yearsOfService: input.yearsOfService,
          },
        });
      });
      return true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return false;
      }
      throw error;
    }
  }

  private isSameMonthDay(date: Date, referenceDate: Date): boolean {
    return (
      date.getMonth() === referenceDate.getMonth() && date.getDate() === referenceDate.getDate()
    );
  }

  private calculateYearsOfService(joiningDate: Date, referenceDate: Date): number {
    let years = referenceDate.getFullYear() - joiningDate.getFullYear();
    const beforeAnniversary =
      referenceDate.getMonth() < joiningDate.getMonth() ||
      (referenceDate.getMonth() === joiningDate.getMonth() &&
        referenceDate.getDate() < joiningDate.getDate());
    if (beforeAnniversary) years -= 1;
    return years;
  }

  private toDateOnly(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }
}
