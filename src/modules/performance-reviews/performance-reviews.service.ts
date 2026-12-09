import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { ReviewEvidenceStage, ReviewStatus, Prisma } from '@prisma/client';
import {
  AddReviewEvidenceAttachmentDto,
  CreateReviewFormTemplateDto,
  CreateReviewCycleDto,
  SubmitSelfAssessmentDto,
  SubmitManagerAssessmentDto,
  FinalizeReviewDto,
  CalibrateReviewDto,
  ReviewAssessmentDto,
} from './dto';

@Injectable()
export class PerformanceReviewsService {
  constructor(private prisma: PrismaService) {}

  private requireEmployeeActor(actorEmployeeId?: string | null) {
    const normalized = String(actorEmployeeId || '').trim();
    if (!normalized) {
      throw new ForbiddenException('Employee context is required for review access');
    }
    return normalized;
  }

  private assertEmployeeOwnsReview(
    review: { employeeId?: string | null },
    actorEmployeeId?: string | null
  ) {
    const employeeId = this.requireEmployeeActor(actorEmployeeId);
    if (review.employeeId !== employeeId) {
      throw new ForbiddenException('You can only access your own performance reviews');
    }
  }

  private assertManagerOwnsReview(
    review: { managerId?: string | null },
    actorEmployeeId?: string | null
  ) {
    const employeeId = this.requireEmployeeActor(actorEmployeeId);
    if (review.managerId !== employeeId) {
      throw new ForbiddenException('You are not the assigned manager for this performance review');
    }
  }

  /**
   * Finalization / calibration may only be performed by the assigned manager of the
   * review or by an HR admin. The class-level role guard alone is insufficient because
   * any MANAGER could otherwise finalize a review they do not own.
   */
  private assertManagerOrHrCanManage(
    review: { managerId?: string | null },
    actorEmployeeId?: string | null,
    actorIsHrAdmin?: boolean
  ) {
    if (actorIsHrAdmin) {
      return;
    }
    const employeeId = this.requireEmployeeActor(actorEmployeeId);
    if (review.managerId !== employeeId) {
      throw new ForbiddenException(
        'Only the assigned manager or an HR admin can perform this action'
      );
    }
  }

  /**
   * A peer rating must come from a real colleague of the reviewee in the same tenant.
   * There is no nominated-peer table, so eligibility is enforced as: the actor is a
   * known employee, is not the reviewee, is not the assigned manager (managers use the
   * manager assessment), and belongs to the same company as the reviewee.
   */
  private async assertPeerReviewerEligible(
    review: { employeeId?: string | null; managerId?: string | null },
    actorEmployeeId?: string | null
  ) {
    const employeeId = this.requireEmployeeActor(actorEmployeeId);
    if (review.employeeId === employeeId) {
      throw new ForbiddenException('You cannot submit a peer review of yourself');
    }
    if (review.managerId === employeeId) {
      throw new ForbiddenException('Managers must use the manager assessment, not a peer review');
    }
    const [actor, reviewee] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { companyId: true },
      }),
      review.employeeId
        ? this.prisma.employee.findUnique({
            where: { id: review.employeeId },
            select: { companyId: true },
          })
        : Promise.resolve(null),
    ]);
    if (!actor || !reviewee || actor.companyId !== reviewee.companyId) {
      throw new ForbiddenException('You are not an eligible peer reviewer for this review');
    }
  }

  private async assertSkipLevelOwnsReview(
    review: { employeeId?: string | null },
    actorEmployeeId?: string | null
  ) {
    const employeeId = this.requireEmployeeActor(actorEmployeeId);
    if (!review.employeeId) {
      throw new ForbiddenException(
        'You are not the skip-level manager for this performance review'
      );
    }
    const reviewee = await this.prisma.employee.findUnique({
      where: { id: review.employeeId },
      select: { skipLevelManagerId: true },
    });
    if (!reviewee || reviewee.skipLevelManagerId !== employeeId) {
      throw new ForbiddenException(
        'You are not the skip-level manager for this performance review'
      );
    }
  }

  private normalizeCycleCompetencies(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as Array<{
        competencyName: string;
        competencyCode?: string;
        description?: string;
      }>;
    }

    const normalized = value
      .map(entry => {
        if (typeof entry === 'string') {
          const competencyName = entry.trim();
          return competencyName ? { competencyName } : null;
        }

        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return null;
        }

        const record = entry as Record<string, unknown>;
        const competencyName = String(
          record.competencyName || record.name || record.title || ''
        ).trim();
        const competencyCode = String(record.competencyCode || record.code || '').trim();
        const description = String(record.description || '').trim();

        if (!competencyName) {
          return null;
        }

        return {
          competencyName,
          competencyCode: competencyCode || undefined,
          description: description || undefined,
        };
      })
      .filter(Boolean);

    return normalized as Array<{
      competencyName: string;
      competencyCode?: string;
      description?: string;
    }>;
  }

  private normalizeAssessmentCompetencies(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as Array<{
        competencyName: string;
        competencyCode?: string;
        description?: string;
        rating?: number;
        comments?: string;
      }>;
    }

    const normalized = value
      .map(entry => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return null;
        }

        const record = entry as Record<string, unknown>;
        const competencyName = String(
          record.competencyName || record.name || record.title || ''
        ).trim();
        const competencyCode = String(record.competencyCode || record.code || '').trim();
        const description = String(record.description || '').trim();
        const ratingValue = Number(record.rating ?? record.score ?? record.value);
        const comments = String(record.comments || record.comment || '').trim();

        if (!competencyName) {
          return null;
        }

        return {
          competencyName,
          competencyCode: competencyCode || undefined,
          description: description || undefined,
          rating: Number.isFinite(ratingValue) ? ratingValue : undefined,
          comments: comments || undefined,
        };
      })
      .filter(Boolean);

    return normalized as Array<{
      competencyName: string;
      competencyCode?: string;
      description?: string;
      rating?: number;
      comments?: string;
    }>;
  }

  private async ensureReviewCompetencies(
    reviewId: string,
    competencies: Array<{
      competencyName: string;
      competencyCode?: string;
      description?: string;
    }>
  ) {
    if (competencies.length === 0) {
      return;
    }

    const existingCount = await this.prisma.reviewCompetency.count({
      where: { reviewId },
    });
    if (existingCount > 0) {
      return;
    }

    await this.prisma.reviewCompetency.createMany({
      data: competencies.map(competency => ({
        reviewId,
        competencyName: competency.competencyName,
        competencyCode: competency.competencyCode,
        description: competency.description,
      })),
    });
  }

  private async syncReviewCompetencies(
    reviewId: string,
    competencies: unknown,
    stage: 'SELF' | 'MANAGER'
  ) {
    const normalizedCompetencies = this.normalizeAssessmentCompetencies(competencies);
    if (normalizedCompetencies.length === 0) {
      return;
    }

    for (const competency of normalizedCompetencies) {
      const existing = await this.prisma.reviewCompetency.findFirst({
        where: {
          reviewId,
          OR: [
            ...(competency.competencyCode ? [{ competencyCode: competency.competencyCode }] : []),
            { competencyName: competency.competencyName },
          ],
        },
      });

      const data =
        stage === 'SELF'
          ? {
              selfRating: competency.rating,
              selfComments: competency.comments,
            }
          : {
              managerRating: competency.rating,
              managerComments: competency.comments,
            };

      if (existing) {
        await this.prisma.reviewCompetency.update({
          where: { id: existing.id },
          data,
        });
        continue;
      }

      await this.prisma.reviewCompetency.create({
        data: {
          reviewId,
          competencyName: competency.competencyName,
          competencyCode: competency.competencyCode,
          description: competency.description,
          ...data,
        },
      });
    }
  }

  private buildRatingScaleConfig(dto: CreateReviewCycleDto): Prisma.InputJsonValue {
    const baseScale =
      dto.ratingScale && Object.keys(dto.ratingScale).length > 0
        ? dto.ratingScale
        : { min: 1, max: 5 };

    return JSON.parse(
      JSON.stringify({
        ...baseScale,
        weightageConfiguration: dto.weightageConfiguration || {},
        forcedDistribution: dto.forcedDistribution || {},
        reviewFormTemplate: dto.reviewFormTemplate || {},
      })
    ) as Prisma.InputJsonValue;
  }

  private normalizeGoalsReviewed(value: unknown) {
    return Array.isArray(value) ? value : [];
  }

  private async ensureThreeSixtyCycleForReviewCycle(dto: CreateReviewCycleDto) {
    if (!dto.include360Feedback && !dto.threeSixtyCycleId) {
      return;
    }

    if (dto.include360Feedback && !dto.threeSixtyCycleId) {
      throw new BadRequestException(
        'threeSixtyCycleId is required when include360Feedback is true'
      );
    }

    if (!dto.threeSixtyCycleId) {
      return;
    }

    const cycle = await this.prisma.threeSixtyFeedbackCycle.findUnique({
      where: { id: dto.threeSixtyCycleId },
      select: { id: true },
    });
    if (!cycle) {
      throw new NotFoundException('360 feedback cycle not found');
    }
  }

  private async resolveReviewFormTemplate(dto: CreateReviewCycleDto) {
    if (dto.reviewFormTemplateId) {
      const template = await this.prisma.reviewFormTemplate.findUnique({
        where: { id: dto.reviewFormTemplateId },
      });
      if (!template || !template.isActive) {
        throw new NotFoundException('Review form template not found');
      }
      return template;
    }

    if (dto.reviewFormTemplate && Object.keys(dto.reviewFormTemplate).length > 0) {
      return this.prisma.reviewFormTemplate.create({
        data: {
          name: String(dto.reviewFormTemplate.name || `${dto.name} review form`),
          description:
            typeof dto.reviewFormTemplate.description === 'string'
              ? dto.reviewFormTemplate.description
              : undefined,
          sections: (dto.reviewFormTemplate.sections as Prisma.InputJsonValue | undefined) || [],
          ratingScale: JSON.parse(JSON.stringify(dto.ratingScale || {})) as Prisma.InputJsonValue,
          competencies: JSON.parse(JSON.stringify(dto.competencies || [])) as Prisma.InputJsonValue,
          isActive: true,
        },
      });
    }

    return null;
  }

  private normalizeEvidenceAttachment(
    attachment: Record<string, unknown>,
    uploadedById: string | undefined
  ) {
    const fileName = String(attachment.fileName || attachment.name || '').trim();
    const fileUrl = String(attachment.fileUrl || attachment.url || '').trim();
    if (!fileName || !fileUrl) {
      throw new BadRequestException('Evidence attachments require fileName and fileUrl');
    }

    const fileSizeValue = Number(attachment.fileSize);
    return {
      fileName,
      fileUrl,
      fileType: String(attachment.fileType || attachment.mimeType || '').trim() || undefined,
      fileSize: Number.isFinite(fileSizeValue) ? fileSizeValue : undefined,
      uploadedById: uploadedById || String(attachment.uploadedById || '').trim(),
      notes: String(attachment.notes || '').trim() || undefined,
    };
  }

  private async persistEvidenceAttachments(params: {
    reviewId: string;
    stage: ReviewEvidenceStage;
    attachments?: Array<Record<string, unknown>>;
    uploadedById?: string;
  }) {
    if (!params.attachments?.length) {
      return;
    }

    const data = params.attachments.map(attachment => {
      const normalized = this.normalizeEvidenceAttachment(attachment, params.uploadedById);
      if (!normalized.uploadedById) {
        throw new BadRequestException('uploadedById is required for review evidence attachments');
      }
      return {
        reviewId: params.reviewId,
        stage: params.stage,
        ...normalized,
      };
    });

    await this.prisma.reviewEvidenceAttachment.createMany({ data });
  }

  // Review Cycle Management
  async createCycle(dto: CreateReviewCycleDto, companyId?: string | null) {
    await this.ensureThreeSixtyCycleForReviewCycle(dto);
    const reviewFormTemplate = await this.resolveReviewFormTemplate(dto);

    return this.prisma.reviewCycle.create({
      data: {
        // Tenant ownership when a company is resolvable (nullable for super-admin
        // / unscoped callers; backfilled for legacy rows).
        companyId: companyId ?? undefined,
        name: dto.name,
        description: dto.description,
        type: dto.type,
        year: dto.year,
        periodStart: new Date(dto.periodStart),
        periodEnd: new Date(dto.periodEnd),
        selfAssessmentStart: dto.selfAssessmentStart
          ? new Date(dto.selfAssessmentStart)
          : undefined,
        selfAssessmentEnd: dto.selfAssessmentEnd ? new Date(dto.selfAssessmentEnd) : undefined,
        managerAssessmentStart: dto.managerAssessmentStart
          ? new Date(dto.managerAssessmentStart)
          : undefined,
        managerAssessmentEnd: dto.managerAssessmentEnd
          ? new Date(dto.managerAssessmentEnd)
          : undefined,
        calibrationStart: dto.calibrationStart ? new Date(dto.calibrationStart) : undefined,
        calibrationEnd: dto.calibrationEnd ? new Date(dto.calibrationEnd) : undefined,
        includeSelfAssessment: dto.includeSelfAssessment ?? true,
        includeManagerAssessment: dto.includeManagerAssessment ?? true,
        includePeerReview: dto.includePeerReview ?? false,
        include360Feedback: dto.include360Feedback ?? false,
        competencies: dto.competencies || [],
        ratingScale: this.buildRatingScaleConfig(dto),
        reviewFormTemplateId: reviewFormTemplate?.id || dto.reviewFormTemplateId,
        threeSixtyCycleId: dto.threeSixtyCycleId,
      },
    });
  }

  /**
   * ReviewCycle has no companyId column. Build a tenant filter via the cycle's reviews
   * (each PerformanceReview is relation-scoped through its reviewee employee). Include
   * cycles with no reviews yet (freshly created, not yet bound to any tenant's data).
   * Returns undefined for super-admins / unscoped callers (no filter).
   */
  private cycleCompanyScope(
    companyId?: string | null
  ): Prisma.ReviewCycleWhereInput['OR'] | undefined {
    if (!companyId) {
      return undefined;
    }
    return [{ reviews: { some: { employee: { companyId } } } }, { reviews: { none: {} } }];
  }

  /**
   * Assert that a by-id review cycle is reachable by the actor's tenant — i.e. it has no
   * reviews from another company. Throws NotFound (no existence leak) otherwise. Super-admins
   * (companyId null) pass.
   */
  private async assertCycleInCompany(cycleId: string, companyId?: string | null) {
    if (!companyId) {
      return;
    }
    const foreignReview = await this.prisma.performanceReview.findFirst({
      where: { reviewCycleId: cycleId, employee: { companyId: { not: companyId } } },
      select: { id: true },
    });
    if (foreignReview) {
      throw new NotFoundException('Review cycle not found');
    }
  }

  async findAllCycles(year?: number, companyId?: string | null) {
    const where: Prisma.ReviewCycleWhereInput = {};
    if (year) where.year = year;
    const companyScope = this.cycleCompanyScope(companyId);
    if (companyScope) where.OR = companyScope;

    return this.prisma.reviewCycle.findMany({
      where,
      include: {
        _count: { select: { reviews: true } },
        reviewFormTemplate: true,
        threeSixtyCycle: {
          select: { id: true, name: true, year: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findCycle(id: string, companyId?: string | null) {
    const cycle = await this.prisma.reviewCycle.findUnique({
      where: { id },
      include: {
        reviews: {
          // SEC-022: only surface the actor company's reviews on a relation-scoped cycle.
          where: companyId ? { employee: { companyId } } : undefined,
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true, employeeCode: true },
            },
          },
        },
        reviewFormTemplate: true,
        threeSixtyCycle: {
          select: { id: true, name: true, year: true, minResponses: true },
        },
      },
    });

    if (!cycle) throw new NotFoundException('Review cycle not found');
    // SEC-022: hide cycles owned by another tenant (those carrying foreign reviews).
    await this.assertCycleInCompany(id, companyId);
    return cycle;
  }

  /** Close a review cycle: deactivate it and mark it completed so dashboards/active counts reflect reality. */
  async closeCycle(id: string, companyId?: string | null) {
    await this.findCycle(id, companyId);
    return this.prisma.reviewCycle.update({
      where: { id },
      data: { isActive: false, isCompleted: true },
    });
  }

  /** Reopen a previously closed review cycle. */
  async reopenCycle(id: string, companyId?: string | null) {
    await this.findCycle(id, companyId);
    return this.prisma.reviewCycle.update({
      where: { id },
      data: { isActive: true, isCompleted: false },
    });
  }

  // Initialize reviews for a cycle
  async initiateReviews(cycleId: string, employeeIds: string[], companyId?: string | null) {
    const cycle = await this.findCycle(cycleId, companyId);
    const cycleCompetencies = this.normalizeCycleCompetencies(cycle.competencies);

    // SEC-022: only enroll employees that belong to the actor's company so a caller
    // cannot create cross-tenant reviews by supplying arbitrary employee ids.
    const employees = await this.prisma.employee.findMany({
      where: { id: { in: employeeIds }, ...(companyId ? { companyId } : {}) },
      select: { id: true, reportingManagerId: true, companyId: true },
    });
    // Restrict all subsequent review reads/writes to the company-resolved ids only.
    const scopedEmployeeIds = employees.map(emp => emp.id);

    const existingReviews = await this.prisma.performanceReview.findMany({
      where: {
        reviewCycleId: cycleId,
        employeeId: { in: scopedEmployeeIds },
      },
      select: {
        id: true,
        employeeId: true,
        competencyRatings: {
          select: { id: true },
          take: 1,
        },
      },
    });
    const existingReviewEmployeeIds = new Set(existingReviews.map(review => review.employeeId));

    // Employees with no reporting manager must NOT become their own manager: that
    // would silently let them submit their own manager assessment and finalize.
    // Skip them here and surface a `skipped` count so a manager can be assigned
    // explicitly before their review is initiated.
    const candidates = employees.filter(emp => !existingReviewEmployeeIds.has(emp.id));
    const skippedEmployeeIds = candidates
      .filter(emp => !emp.reportingManagerId)
      .map(emp => emp.id);

    const reviewsToCreate = candidates
      .filter(emp => emp.reportingManagerId)
      .map(emp => ({
        reviewCycleId: cycleId,
        employeeId: emp.id,
        managerId: emp.reportingManagerId as string,
        // Tenant ownership: bind the review to the reviewee employee's company
        // (the resolved scope when present, else the employee's own company).
        companyId: companyId ?? emp.companyId ?? undefined,
        status: ReviewStatus.NOT_STARTED,
      }));

    if (reviewsToCreate.length > 0) {
      await this.prisma.performanceReview.createMany({
        data: reviewsToCreate,
        skipDuplicates: true,
      });
    }

    const allReviews =
      reviewsToCreate.length > 0 || cycleCompetencies.length > 0
        ? await this.prisma.performanceReview.findMany({
            where: {
              reviewCycleId: cycleId,
              employeeId: { in: scopedEmployeeIds },
            },
            select: {
              id: true,
              employeeId: true,
              competencyRatings: {
                select: { id: true },
                take: 1,
              },
            },
          })
        : existingReviews;

    for (const review of allReviews) {
      if ((review.competencyRatings || []).length === 0) {
        await this.ensureReviewCompetencies(review.id, cycleCompetencies);
      }
    }

    return {
      created: reviewsToCreate.length,
      skipped: skippedEmployeeIds.length,
      skippedEmployeeIds,
    };
  }

  // Review Management
  async findAllReviews(params: {
    skip?: number;
    take?: number;
    cycleId?: string;
    employeeId?: string;
    managerId?: string;
    status?: ReviewStatus;
    companyId?: string | null;
  }) {
    const { skip, take, cycleId, employeeId, managerId, status, companyId } = params;

    const where: Prisma.PerformanceReviewWhereInput = {};
    if (cycleId) where.reviewCycleId = cycleId;
    if (employeeId) where.employeeId = employeeId;
    if (managerId) where.managerId = managerId;
    if (status) where.status = status;
    // PerformanceReview has no companyId column; scope via the reviewee employee.
    if (companyId) where.employee = { companyId };

    const [data, total] = await Promise.all([
      this.prisma.performanceReview.findMany({
        where,
        skip,
        take,
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          reviewCycle: {
            select: { id: true, name: true, type: true, year: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.performanceReview.count({ where }),
    ]);

    return { data, total, skip, take };
  }

  async findReview(id: string, companyId?: string | null) {
    const review = await this.prisma.performanceReview.findUnique({
      where: { id },
      include: {
        employee: true,
        reviewCycle: true,
        competencyRatings: true,
        evidenceAttachments: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    // PerformanceReview has no companyId column; enforce tenant scope via the
    // reviewee employee and do not leak existence of cross-tenant records.
    if (!review || (companyId && review.employee?.companyId !== companyId)) {
      throw new NotFoundException('Review not found');
    }
    return { ...review, computedWeightedScore: this.computeWeightedScore(review) };
  }

  /**
   * Applies the cycle's weightage configuration to derive a suggested weighted score.
   * Supports per-competency weights ({ competencies: { CODE: weight } }) and/or component
   * weights ({ components: { self, manager, peer, goals } }). Returns null when no usable
   * configuration or rating data is available, so callers can fall back to manual rating.
   */
  private computeWeightedScore(review: {
    selfRating?: number | null;
    managerRating?: number | null;
    goalAchievementScore?: number | null;
    goalsReviewed?: unknown;
    competencyRatings?: Array<{
      competencyCode?: string | null;
      competencyName?: string | null;
      selfRating?: number | null;
      managerRating?: number | null;
      peerRating?: number | null;
      finalRating?: number | null;
    }>;
    reviewCycle?: { ratingScale?: unknown } | null;
  }): {
    weightedScore: number;
    method: 'COMPETENCY' | 'COMPONENT';
    breakdown: Array<{ key: string; weight: number; rating: number }>;
  } | null {
    const ratingScale =
      review.reviewCycle?.ratingScale && typeof review.reviewCycle.ratingScale === 'object'
        ? (review.reviewCycle.ratingScale as Record<string, unknown>)
        : {};
    const config =
      ratingScale.weightageConfiguration && typeof ratingScale.weightageConfiguration === 'object'
        ? (ratingScale.weightageConfiguration as Record<string, unknown>)
        : {};

    const toWeight = (value: unknown): number => {
      const num = Number(value);
      return Number.isFinite(num) && num > 0 ? num : 0;
    };
    const ratingOf = (value: unknown): number | null => {
      const num = Number(value);
      return Number.isFinite(num) && num > 0 ? num : null;
    };

    // 1) Per-competency weights.
    const competencyWeights =
      config.competencies && typeof config.competencies === 'object'
        ? (config.competencies as Record<string, unknown>)
        : null;
    if (competencyWeights && Array.isArray(review.competencyRatings)) {
      const breakdown: Array<{ key: string; weight: number; rating: number }> = [];
      let weightedSum = 0;
      let totalWeight = 0;
      for (const competency of review.competencyRatings) {
        const key = competency.competencyCode || competency.competencyName;
        if (!key) continue;
        const weight = toWeight(
          competencyWeights[key] ??
            (competency.competencyName ? competencyWeights[competency.competencyName] : undefined)
        );
        const rating =
          ratingOf(competency.finalRating) ??
          ratingOf(competency.managerRating) ??
          ratingOf(competency.selfRating);
        if (weight <= 0 || rating === null) continue;
        weightedSum += weight * rating;
        totalWeight += weight;
        breakdown.push({ key, weight, rating });
      }
      if (totalWeight > 0) {
        return {
          weightedScore: Math.round((weightedSum / totalWeight) * 100) / 100,
          method: 'COMPETENCY',
          breakdown,
        };
      }
    }

    // 2) Component weights (self / manager / peer / goals).
    const componentWeights =
      config.components && typeof config.components === 'object'
        ? (config.components as Record<string, unknown>)
        : null;
    if (componentWeights) {
      const peerRatings = (Array.isArray(review.goalsReviewed) ? review.goalsReviewed : [])
        .map(entry =>
          entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null
        )
        .filter(
          entry =>
            entry &&
            (entry.stage === 'PEER_REVIEW' || entry.stage === 'SKIP_LEVEL_REVIEW') &&
            ratingOf(entry.rating) !== null
        )
        .map(entry => Number((entry as Record<string, unknown>).rating));
      const peerAverage =
        peerRatings.length > 0
          ? peerRatings.reduce((sum, value) => sum + value, 0) / peerRatings.length
          : null;

      const components: Record<string, number | null> = {
        self: ratingOf(review.selfRating),
        manager: ratingOf(review.managerRating),
        peer: peerAverage,
        goals: ratingOf(review.goalAchievementScore),
      };

      const breakdown: Array<{ key: string; weight: number; rating: number }> = [];
      let weightedSum = 0;
      let totalWeight = 0;
      for (const [key, rating] of Object.entries(components)) {
        const weight = toWeight(componentWeights[key]);
        if (weight <= 0 || rating === null) continue;
        weightedSum += weight * rating;
        totalWeight += weight;
        breakdown.push({ key, weight, rating });
      }
      if (totalWeight > 0) {
        return {
          weightedScore: Math.round((weightedSum / totalWeight) * 100) / 100,
          method: 'COMPONENT',
          breakdown,
        };
      }
    }

    return null;
  }

  async submitSelfAssessment(
    id: string,
    dto: SubmitSelfAssessmentDto,
    actorEmployeeId?: string | null
  ) {
    const review = await this.findReview(id);
    this.assertEmployeeOwnsReview(review, actorEmployeeId);
    const goalsReviewed = this.normalizeGoalsReviewed(review.goalsReviewed);

    const updatedReview = await this.prisma.performanceReview.update({
      where: { id },
      data: {
        selfAssessment: dto.selfAssessment,
        selfRating: dto.selfRating,
        selfCompetencyRatings: dto.selfCompetencyRatings || [],
        goalsReviewed:
          dto.evidenceAttachments && dto.evidenceAttachments.length > 0
            ? [
                ...goalsReviewed,
                {
                  stage: 'SELF_ASSESSMENT',
                  evidenceAttachments: dto.evidenceAttachments,
                  submittedAt: new Date().toISOString(),
                },
              ]
            : undefined,
        selfSubmittedAt: new Date(),
        status: ReviewStatus.SELF_ASSESSMENT,
      },
    });

    await this.syncReviewCompetencies(id, dto.selfCompetencyRatings, 'SELF');
    await this.persistEvidenceAttachments({
      reviewId: id,
      stage: ReviewEvidenceStage.SELF_ASSESSMENT,
      attachments: dto.evidenceAttachments,
      uploadedById: actorEmployeeId || undefined,
    });
    return updatedReview;
  }

  async submitManagerAssessment(
    id: string,
    dto: SubmitManagerAssessmentDto,
    actorEmployeeId?: string | null
  ) {
    const review = await this.findReview(id);
    this.assertManagerOwnsReview(review, actorEmployeeId);
    const goalsReviewed = this.normalizeGoalsReviewed(review.goalsReviewed);

    const reviewInputs = [];
    if (dto.goalsReviewed?.length) {
      reviewInputs.push(...dto.goalsReviewed);
    }
    if (dto.peerReviewFeedback?.length) {
      reviewInputs.push({
        stage: 'PEER_REVIEW',
        submittedAt: new Date().toISOString(),
        responses: dto.peerReviewFeedback,
      });
    }
    if (dto.skipLevelFeedback?.length) {
      reviewInputs.push({
        stage: 'SKIP_LEVEL_REVIEW',
        submittedAt: new Date().toISOString(),
        responses: dto.skipLevelFeedback,
      });
    }
    if (dto.evidenceAttachments?.length) {
      reviewInputs.push({
        stage: 'MANAGER_EVIDENCE',
        submittedAt: new Date().toISOString(),
        evidenceAttachments: dto.evidenceAttachments,
      });
    }

    const updatedReview = await this.prisma.performanceReview.update({
      where: { id },
      data: {
        managerAssessment: dto.managerAssessment,
        managerRating: dto.managerRating,
        managerCompetencyRatings: dto.managerCompetencyRatings || [],
        developmentAreas: dto.developmentAreas || [],
        strengths: dto.strengths || [],
        promotionRecommendation: dto.promotionRecommendation || false,
        salaryIncreaseRecommendation: dto.salaryIncreaseRecommendation,
        pipRecommendation: dto.pipRecommendation || false,
        goalsReviewed: reviewInputs.length > 0 ? [...goalsReviewed, ...reviewInputs] : undefined,
        managerSubmittedAt: new Date(),
        status: ReviewStatus.MANAGER_ASSESSMENT,
      },
    });

    await this.syncReviewCompetencies(id, dto.managerCompetencyRatings, 'MANAGER');
    await this.persistEvidenceAttachments({
      reviewId: id,
      stage: ReviewEvidenceStage.MANAGER_ASSESSMENT,
      attachments: dto.evidenceAttachments,
      uploadedById: actorEmployeeId || undefined,
    });
    return updatedReview;
  }

  async finalizeReview(
    id: string,
    dto: FinalizeReviewDto,
    actor?: { employeeId?: string | null; isHrAdmin?: boolean; companyId?: string | null }
  ) {
    const review = await this.findReview(id, actor?.companyId);
    this.assertManagerOrHrCanManage(review, actor?.employeeId, actor?.isHrAdmin);
    const ratingScale = (review.reviewCycle?.ratingScale as Record<string, unknown> | null) || {};
    const minRating = Number(ratingScale.min ?? 1);
    const maxRating = Number(ratingScale.max ?? 5);

    if (dto.finalRating < minRating || dto.finalRating > maxRating) {
      throw new BadRequestException(`finalRating must be between ${minRating} and ${maxRating}`);
    }

    return this.prisma.performanceReview.update({
      where: { id },
      data: {
        finalRating: dto.finalRating,
        overallComments: [dto.overallComments, dto.careerDiscussion, dto.signOffComment]
          .filter(Boolean)
          .join('\n\n'),
        salaryIncreaseRecommendation: dto.compensationRecommendation,
        promotionRecommendation: dto.promotionRecommendation ?? review.promotionRecommendation,
        status: ReviewStatus.COMPLETED,
        managerFinalizedAt: new Date(),
      },
    });
  }

  async acknowledgeReview(id: string, actorEmployeeId?: string | null) {
    const review = await this.findReview(id);
    this.assertEmployeeOwnsReview(review, actorEmployeeId);

    return this.prisma.performanceReview.update({
      where: { id },
      data: {
        employeeAcknowledgedAt: new Date(),
        status: ReviewStatus.ACKNOWLEDGED,
      },
    });
  }

  async submitPeerReview(
    id: string,
    dto: ReviewAssessmentDto,
    actor?: { employeeId?: string | null; companyId?: string | null }
  ) {
    const review = await this.findReview(id, actor?.companyId);
    await this.assertPeerReviewerEligible(review, actor?.employeeId);
    const goalsReviewed = this.normalizeGoalsReviewed(review.goalsReviewed);

    return this.prisma.performanceReview.update({
      where: { id },
      data: {
        goalsReviewed: [
          ...goalsReviewed,
          {
            stage: 'PEER_REVIEW',
            submittedAt: new Date().toISOString(),
            competencyRatings: dto.competencyRatings || [],
            comments: dto.comments,
            rating: dto.rating,
          },
        ],
        status: ReviewStatus.PEER_REVIEW,
      },
    });
  }

  async submitSkipLevelReview(id: string, dto: ReviewAssessmentDto, actorEmployeeId?: string) {
    const review = await this.findReview(id);
    await this.assertSkipLevelOwnsReview(review, actorEmployeeId);
    const goalsReviewed = this.normalizeGoalsReviewed(review.goalsReviewed);

    return this.prisma.performanceReview.update({
      where: { id },
      data: {
        goalsReviewed: [
          ...goalsReviewed,
          {
            stage: 'SKIP_LEVEL_REVIEW',
            submittedAt: new Date().toISOString(),
            competencyRatings: dto.competencyRatings || [],
            comments: dto.comments,
            rating: dto.rating,
          },
        ],
        // Skip-level is part of the multi-rater collection phase; advance status so
        // the workflow reflects that an additional rater stage has been recorded.
        status: ReviewStatus.PEER_REVIEW,
      },
    });
  }

  async calibrateReview(
    id: string,
    dto: CalibrateReviewDto,
    actor?: { employeeId?: string | null; isHrAdmin?: boolean; companyId?: string | null }
  ) {
    const review = await this.findReview(id, actor?.companyId);
    this.assertManagerOrHrCanManage(review, actor?.employeeId, actor?.isHrAdmin);
    const goalsReviewed = this.normalizeGoalsReviewed(review.goalsReviewed);

    return this.prisma.performanceReview.update({
      where: { id },
      data: {
        finalRating: dto.calibratedRating ?? review.finalRating,
        overallComments: [review.overallComments, dto.calibrationNotes]
          .filter(Boolean)
          .join('\n\n'),
        goalsReviewed: [
          ...goalsReviewed,
          {
            stage: 'CALIBRATION',
            calibratedAt: new Date().toISOString(),
            calibratedRating: dto.calibratedRating ?? review.finalRating,
            calibrationNotes: dto.calibrationNotes,
          },
        ],
        status: ReviewStatus.CALIBRATION,
      },
    });
  }

  async getForcedDistribution(cycleId: string, companyId?: string | null) {
    // SEC-022: ensure the cycle belongs to the actor's tenant before disclosing its
    // rating distribution, and only aggregate the actor company's reviews.
    await this.assertCycleInCompany(cycleId, companyId);
    const [cycle, reviews] = await Promise.all([
      this.prisma.reviewCycle.findUnique({
        where: { id: cycleId },
        select: { ratingScale: true },
      }),
      this.prisma.performanceReview.findMany({
        where: {
          reviewCycleId: cycleId,
          finalRating: { not: null },
          ...(companyId ? { employee: { companyId } } : {}),
        },
        select: { finalRating: true },
      }),
    ]);

    const buckets = {
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
    };

    for (const review of reviews) {
      const normalized = Math.max(1, Math.min(5, Math.round(Number(review.finalRating))));
      buckets[String(normalized) as keyof typeof buckets] += 1;
    }

    const total = reviews.length;
    const percentages = Object.entries(buckets).reduce(
      (acc, [bucket, count]) => ({
        ...acc,
        [bucket]: total > 0 ? Math.round((count / total) * 100) : 0,
      }),
      {} as Record<string, number>
    );

    // Compare actuals against the cycle's configured target distribution (forced distribution
    // enforcement). Config shape: ratingScale.forcedDistribution = { targets: { '1'..'5': % }, tolerance: % }.
    const ratingScale =
      cycle?.ratingScale && typeof cycle.ratingScale === 'object'
        ? (cycle.ratingScale as Record<string, unknown>)
        : {};
    const distributionConfig =
      ratingScale.forcedDistribution && typeof ratingScale.forcedDistribution === 'object'
        ? (ratingScale.forcedDistribution as Record<string, unknown>)
        : {};
    const rawTargets =
      distributionConfig.targets && typeof distributionConfig.targets === 'object'
        ? (distributionConfig.targets as Record<string, unknown>)
        : distributionConfig; // allow targets to be specified directly as { '1'..'5': % }

    const target: Record<string, number> = {};
    let hasTarget = false;
    for (const bucket of ['1', '2', '3', '4', '5']) {
      const value = Number(rawTargets[bucket]);
      if (Number.isFinite(value)) {
        target[bucket] = value;
        hasTarget = true;
      } else {
        target[bucket] = 0;
      }
    }

    const tolerance = Number.isFinite(Number(distributionConfig.tolerance))
      ? Number(distributionConfig.tolerance)
      : 5;

    const deviation: Record<string, number> = {};
    const overAllocatedBuckets: string[] = [];
    const underAllocatedBuckets: string[] = [];
    for (const bucket of ['1', '2', '3', '4', '5']) {
      const diff = percentages[bucket] - target[bucket];
      deviation[bucket] = diff;
      if (hasTarget) {
        if (diff > tolerance) overAllocatedBuckets.push(bucket);
        else if (diff < -tolerance) underAllocatedBuckets.push(bucket);
      }
    }

    const withinTolerance = hasTarget
      ? overAllocatedBuckets.length === 0 && underAllocatedBuckets.length === 0
      : null;

    return {
      cycleId,
      totalReviewed: total,
      buckets,
      percentages,
      hasTarget,
      target,
      tolerance,
      deviation,
      overAllocatedBuckets,
      underAllocatedBuckets,
      withinTolerance,
    };
  }

  async createReviewFormTemplate(
    createdById: string | undefined,
    dto: CreateReviewFormTemplateDto
  ) {
    if (!Array.isArray(dto.sections) || dto.sections.length === 0) {
      throw new BadRequestException('At least one review form template section is required');
    }

    return this.prisma.reviewFormTemplate.create({
      data: {
        name: dto.name,
        description: dto.description,
        sections: dto.sections as Prisma.InputJsonValue,
        ratingScale: JSON.parse(JSON.stringify(dto.ratingScale || {})) as Prisma.InputJsonValue,
        competencies: (dto.competencies || []) as Prisma.InputJsonValue,
        isActive: dto.isActive ?? true,
        createdById,
      },
    });
  }

  async getReviewFormTemplates(activeOnly = true) {
    return this.prisma.reviewFormTemplate.findMany({
      where: activeOnly ? { isActive: true } : {},
      orderBy: { name: 'asc' },
    });
  }

  async addEvidenceAttachment(
    reviewId: string,
    uploadedById: string,
    dto: AddReviewEvidenceAttachmentDto,
    companyId?: string | null
  ) {
    await this.findReview(reviewId, companyId);
    const [attachment] = [
      this.normalizeEvidenceAttachment(
        {
          fileName: dto.fileName,
          fileUrl: dto.fileUrl,
          fileType: dto.fileType,
          fileSize: dto.fileSize,
          notes: dto.notes,
        },
        uploadedById
      ),
    ];

    return this.prisma.reviewEvidenceAttachment.create({
      data: {
        reviewId,
        stage: dto.stage,
        ...attachment,
        uploadedById,
      },
    });
  }

  async getEvidenceAttachments(reviewId: string, companyId?: string | null) {
    await this.findReview(reviewId, companyId);
    return this.prisma.reviewEvidenceAttachment.findMany({
      where: { reviewId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getMyReviews(employeeId: string, actorEmployeeId?: string | null) {
    const normalizedActorEmployeeId = this.requireEmployeeActor(actorEmployeeId);
    if (employeeId !== normalizedActorEmployeeId) {
      throw new ForbiddenException('You can only access your own performance reviews');
    }

    return this.prisma.performanceReview.findMany({
      where: { employeeId },
      include: {
        reviewCycle: {
          select: { id: true, name: true, type: true, year: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getDashboardStats(cycleId?: string, companyId?: string | null) {
    const where: Prisma.PerformanceReviewWhereInput = {};
    if (cycleId) where.reviewCycleId = cycleId;
    // SEC-022: scope review aggregates via the reviewee employee (no companyId column).
    if (companyId) where.employee = { companyId };

    const cycleCompanyScope = this.cycleCompanyScope(companyId);
    const activeCycleWhere: Prisma.ReviewCycleWhereInput = {
      ...(cycleId ? { id: cycleId } : {}),
      isActive: true,
      ...(cycleCompanyScope ? { OR: cycleCompanyScope } : {}),
    };

    const [total, byStatus, avgRating, activeCycles] = await Promise.all([
      this.prisma.performanceReview.count({ where }),
      this.prisma.performanceReview.groupBy({
        by: ['status'],
        where,
        _count: true,
      }),
      this.prisma.performanceReview.aggregate({
        where: { ...where, finalRating: { not: null } },
        _avg: { finalRating: true },
      }),
      this.prisma.reviewCycle.count({
        where: activeCycleWhere,
      }),
    ]);

    const byStatusMap = byStatus.reduce(
      (acc, item) => ({ ...acc, [item.status]: item._count }),
      {} as Record<string, number>
    );
    const averageRating = avgRating._avg.finalRating;

    return {
      total,
      byStatus: byStatusMap,
      averageRating,
      activeCycles,
      completedReviews: byStatusMap[ReviewStatus.COMPLETED] || 0,
      avgRating: averageRating,
    };
  }
}
