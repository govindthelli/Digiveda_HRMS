import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  TalentCalibrationStatus,
  TalentCategory,
  TalentExitPlanStatus,
  Prisma,
  ReviewStatus,
} from '@prisma/client';
import {
  AutoPopulateTalentMatrixDto,
  CreateCalibrationSessionDto,
  CreateExitPlanDto,
  CreateTalentMatrixEntryDto,
  LockCalibrationSessionDto,
  UpdateExitPlanDto,
  UpdateTalentMatrixEntryDto,
} from './dto';

@Injectable()
export class TalentMatrixService {
  constructor(private prisma: PrismaService) {}

  private readStringArray(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as string[];
    }

    return value
      .map(entry => {
        if (typeof entry === 'string') {
          return entry.trim();
        }

        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return '';
        }

        const record = entry as Record<string, unknown>;
        return String(record.title || record.name || record.action || '').trim();
      })
      .filter(Boolean);
  }

  private formatEnumLabel(value?: string | null) {
    return String(value || '')
      .split('_')
      .map(segment => (segment ? segment.charAt(0) + segment.slice(1).toLowerCase() : segment))
      .join(' ')
      .trim();
  }

  private validateScores(performanceScore: number, potentialScore: number) {
    if (performanceScore < 1 || performanceScore > 3 || potentialScore < 1 || potentialScore > 3) {
      throw new BadRequestException('performanceScore and potentialScore must be between 1 and 3');
    }
  }

  /**
   * Validate that the target employee exists and (for a tenant-bound caller) belongs
   * to the actor's company. TalentMatrixEntry has no companyId column, so tenant scope
   * is enforced via the assessed employee. Returns the resolved employee row.
   */
  private async assertEmployeeInCompany(employeeId: string, companyId?: string | null) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee || (companyId && employee.companyId !== companyId)) {
      throw new NotFoundException('Employee not found');
    }
    return employee;
  }

  private mapPerformanceToScore(rating?: number | null) {
    const value = Number(rating || 0);
    if (value >= 4) return 3;
    if (value >= 2.5) return 2;
    return 1;
  }

  private deriveCategory(performanceScore: number, potentialScore: number): TalentCategory {
    if (performanceScore === 3 && potentialScore === 3) return TalentCategory.HIGH_POTENTIAL;
    if (performanceScore === 3 && potentialScore === 2) return TalentCategory.KEY_PLAYER;
    if (performanceScore === 2 && potentialScore === 3) return TalentCategory.RISING_STAR;
    if (performanceScore === 2 && potentialScore === 2) return TalentCategory.SOLID_PERFORMER;
    if (performanceScore === 1 && potentialScore === 3) return TalentCategory.NEW_TO_ROLE;
    if (performanceScore === 1 && potentialScore === 2) return TalentCategory.UNDER_PERFORMER;
    return TalentCategory.AT_RISK;
  }

  private async findCalibrationSession(params: {
    assessmentYear: number;
    assessmentQuarter?: number | null;
    reviewCycleId?: string | null;
    statuses?: TalentCalibrationStatus[];
  }) {
    return this.prisma.talentCalibrationSession.findFirst({
      where: {
        assessmentYear: params.assessmentYear,
        assessmentQuarter: params.assessmentQuarter ?? null,
        reviewCycleId: params.reviewCycleId ?? null,
        ...(params.statuses?.length ? { status: { in: params.statuses } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async assertCalibrationUnlocked(params: {
    assessmentYear: number;
    assessmentQuarter?: number | null;
    reviewCycleId?: string | null;
  }) {
    const lockedSession = await this.findCalibrationSession({
      ...params,
      statuses: [TalentCalibrationStatus.LOCKED],
    });
    if (lockedSession) {
      throw new BadRequestException('Talent calibration session is locked for this period');
    }
  }

  private async getAssignableCalibrationSession(params: {
    assessmentYear: number;
    assessmentQuarter?: number | null;
    reviewCycleId?: string | null;
  }) {
    return this.findCalibrationSession({
      ...params,
      statuses: [TalentCalibrationStatus.DRAFT, TalentCalibrationStatus.UNLOCKED],
    });
  }

  async create(assessedById: string, dto: CreateTalentMatrixEntryDto, companyId?: string | null) {
    this.validateScores(dto.performanceScore, dto.potentialScore);
    // SEC-020: TalentMatrixEntry has no companyId column — validate the target employee
    // belongs to the actor's company (and exists) before writing a 9-box entry.
    await this.assertEmployeeInCompany(dto.employeeId, companyId);
    await this.assertCalibrationUnlocked({
      assessmentYear: dto.assessmentYear,
      assessmentQuarter: dto.assessmentQuarter,
      reviewCycleId: dto.reviewCycleId,
    });
    const calibrationSession = await this.getAssignableCalibrationSession({
      assessmentYear: dto.assessmentYear,
      assessmentQuarter: dto.assessmentQuarter,
      reviewCycleId: dto.reviewCycleId,
    });

    const category = dto.category || this.deriveCategory(dto.performanceScore, dto.potentialScore);
    const include = {
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeCode: true,
          departmentId: true,
        },
      },
    };
    const createData = {
      employeeId: dto.employeeId,
      assessmentYear: dto.assessmentYear,
      assessmentQuarter: dto.assessmentQuarter,
      performanceScore: dto.performanceScore,
      potentialScore: dto.potentialScore,
      category,
      performanceRating: dto.performanceRating,
      reviewCycleId: dto.reviewCycleId,
      calibrationSessionId: calibrationSession?.id,
      assessedById,
      justification: dto.justification,
      developmentPlan: dto.developmentPlan || [],
      retentionRisk: dto.retentionRisk,
      readinessLevel: dto.readinessLevel,
      careerAspirations: dto.careerAspirations,
      mobilityWillingness: dto.mobilityWillingness,
    };

    // SEC-M28: a (employeeId, year, quarter) pair is unique. When a quarter is supplied,
    // upsert instead of throwing a hard duplicate error when re-assessing the same period.
    // The composite unique key requires a non-null quarter, so fall back to create when
    // none is provided (no deterministic key to upsert against).
    if (dto.assessmentQuarter === undefined || dto.assessmentQuarter === null) {
      return this.prisma.talentMatrixEntry.create({ data: createData, include });
    }

    const updateData = {
      performanceScore: dto.performanceScore,
      potentialScore: dto.potentialScore,
      category,
      performanceRating: dto.performanceRating,
      reviewCycleId: dto.reviewCycleId,
      calibrationSessionId: calibrationSession?.id,
      assessedById,
      justification: dto.justification,
      developmentPlan: dto.developmentPlan || [],
      retentionRisk: dto.retentionRisk,
      readinessLevel: dto.readinessLevel,
      careerAspirations: dto.careerAspirations,
      mobilityWillingness: dto.mobilityWillingness,
    };

    return this.prisma.talentMatrixEntry.upsert({
      where: {
        employeeId_assessmentYear_assessmentQuarter: {
          employeeId: dto.employeeId,
          assessmentYear: dto.assessmentYear,
          assessmentQuarter: dto.assessmentQuarter,
        },
      },
      create: createData,
      update: updateData,
      include,
    });
  }

  async findAll(params: {
    year?: number;
    quarter?: number;
    category?: TalentCategory;
    departmentId?: string;
    companyId?: string | null;
  }) {
    const { year, quarter, category, departmentId, companyId } = params;

    const where: Prisma.TalentMatrixEntryWhereInput = {};
    if (year) where.assessmentYear = year;
    if (quarter) where.assessmentQuarter = quarter;
    if (category) where.category = category;
    // TalentMatrixEntry has no companyId column; scope through the employee relation.
    if (departmentId || companyId) {
      where.employee = {
        ...(departmentId ? { departmentId } : {}),
        ...(companyId ? { companyId } : {}),
      };
    }

    return this.prisma.talentMatrixEntry.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            department: { select: { id: true, name: true } },
            designation: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ performanceScore: 'desc' }, { potentialScore: 'desc' }],
    });
  }

  async findOne(id: string, companyId?: string | null) {
    const entry = await this.prisma.talentMatrixEntry.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            companyId: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
      },
    });

    // TalentMatrixEntry has no companyId column; enforce tenant scope via the
    // assessed employee and do not leak existence of cross-tenant records.
    if (!entry || (companyId && entry.employee?.companyId !== companyId)) {
      throw new NotFoundException('Talent matrix entry not found');
    }
    return entry;
  }

  async update(id: string, dto: UpdateTalentMatrixEntryDto, companyId?: string | null) {
    const entry = await this.findOne(id, companyId);
    await this.assertCalibrationUnlocked({
      assessmentYear: entry.assessmentYear,
      assessmentQuarter: entry.assessmentQuarter,
      reviewCycleId: entry.reviewCycleId,
    });

    const performanceScore = dto.performanceScore ?? entry.performanceScore;
    const potentialScore = dto.potentialScore ?? entry.potentialScore;
    this.validateScores(performanceScore, potentialScore);

    return this.prisma.talentMatrixEntry.update({
      where: { id },
      data: {
        performanceScore: dto.performanceScore,
        potentialScore: dto.potentialScore,
        category: dto.category || this.deriveCategory(performanceScore, potentialScore),
        justification: dto.justification,
        developmentPlan: dto.developmentPlan,
        retentionRisk: dto.retentionRisk,
        readinessLevel: dto.readinessLevel,
        careerAspirations: dto.careerAspirations,
        mobilityWillingness: dto.mobilityWillingness,
        successorFor: dto.successorFor,
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });
  }

  async getGridData(year: number, quarter?: number, companyId?: string | null) {
    const where: Prisma.TalentMatrixEntryWhereInput = {
      assessmentYear: year,
    };
    if (quarter) where.assessmentQuarter = quarter;
    // SEC-020: scope the 9-box grid via the employee relation (no companyId column).
    if (companyId) where.employee = { companyId };

    const entries = await this.prisma.talentMatrixEntry.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
      },
    });

    // Build 9-box grid
    const grid: Record<string, any[]> = {};
    for (let p = 1; p <= 3; p++) {
      for (let perf = 1; perf <= 3; perf++) {
        const key = `${perf}-${p}`; // performance-potential
        grid[key] = entries.filter(e => e.performanceScore === perf && e.potentialScore === p);
      }
    }

    return {
      grid,
      totalEntries: entries.length,
      byCategory: entries.reduce(
        (acc, entry) => {
          acc[entry.category] = (acc[entry.category] || 0) + 1;
          return acc;
        },
        {} as Record<string, number>
      ),
      calibrationView: entries
        .filter(
          entry =>
            entry.category !== this.deriveCategory(entry.performanceScore, entry.potentialScore)
        )
        .map(entry => ({
          entryId: entry.id,
          employeeId: entry.employeeId,
          manualCategory: entry.category,
          calculatedCategory: this.deriveCategory(entry.performanceScore, entry.potentialScore),
        })),
    };
  }

  async getAnalytics(year: number, companyId?: string | null) {
    const entries = await this.prisma.talentMatrixEntry.findMany({
      // SEC-020: scope analytics via the employee relation (no companyId column).
      where: { assessmentYear: year, ...(companyId ? { employee: { companyId } } : {}) },
      include: {
        employee: {
          select: {
            department: { select: { id: true, name: true } },
          },
        },
      },
    });

    const byCategory = entries.reduce(
      (acc, e) => {
        acc[e.category] = (acc[e.category] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    const byRetentionRisk = entries.reduce(
      (acc, e) => {
        if (e.retentionRisk) {
          acc[e.retentionRisk] = (acc[e.retentionRisk] || 0) + 1;
        }
        return acc;
      },
      {} as Record<string, number>
    );

    return {
      total: entries.length,
      byCategory,
      byRetentionRisk,
      highPotentialCount: entries.filter(e => e.category === TalentCategory.HIGH_POTENTIAL).length,
      atRiskCount: entries.filter(e => e.category === TalentCategory.AT_RISK).length,
    };
  }

  async autoPopulate(
    assessedById: string,
    dto: AutoPopulateTalentMatrixDto,
    companyId?: string | null
  ) {
    if (dto.assessmentQuarter === undefined || dto.assessmentQuarter === null) {
      throw new BadRequestException('assessmentQuarter is required for auto-population');
    }
    await this.assertCalibrationUnlocked({
      assessmentYear: dto.assessmentYear,
      assessmentQuarter: dto.assessmentQuarter,
      reviewCycleId: dto.reviewCycleId,
    });
    const calibrationSession = await this.getAssignableCalibrationSession({
      assessmentYear: dto.assessmentYear,
      assessmentQuarter: dto.assessmentQuarter,
      reviewCycleId: dto.reviewCycleId,
    });

    const reviews = await this.prisma.performanceReview.findMany({
      where: {
        reviewCycle: {
          year: dto.assessmentYear,
          ...(dto.reviewCycleId ? { id: dto.reviewCycleId } : {}),
        },
        status: {
          in: [ReviewStatus.COMPLETED, ReviewStatus.ACKNOWLEDGED],
        },
        // SEC-020: only auto-populate from reviews of the actor's own company's
        // employees (PerformanceReview is relation-scoped via the reviewee).
        ...(companyId ? { employee: { companyId } } : {}),
      },
      select: {
        employeeId: true,
        reviewCycleId: true,
        finalRating: true,
        managerRating: true,
        selfRating: true,
      },
    });

    for (const review of reviews) {
      const performanceSource =
        review.finalRating ?? review.managerRating ?? review.selfRating ?? 0;
      const potentialSource = review.managerRating ?? review.finalRating ?? 0;

      const performanceScore = this.mapPerformanceToScore(performanceSource);
      const potentialScore = this.mapPerformanceToScore(potentialSource);
      const category = this.deriveCategory(performanceScore, potentialScore);

      await this.prisma.talentMatrixEntry.upsert({
        where: {
          employeeId_assessmentYear_assessmentQuarter: {
            employeeId: review.employeeId,
            assessmentYear: dto.assessmentYear,
            assessmentQuarter: dto.assessmentQuarter,
          },
        },
        update: {
          performanceScore,
          potentialScore,
          category,
          performanceRating: review.finalRating ?? review.managerRating ?? null,
          reviewCycleId: review.reviewCycleId,
          calibrationSessionId: calibrationSession?.id,
          assessedById,
        },
        create: {
          employeeId: review.employeeId,
          assessmentYear: dto.assessmentYear,
          assessmentQuarter: dto.assessmentQuarter,
          performanceScore,
          potentialScore,
          category,
          performanceRating: review.finalRating ?? review.managerRating ?? null,
          reviewCycleId: review.reviewCycleId,
          calibrationSessionId: calibrationSession?.id,
          assessedById,
        },
      });
    }

    return {
      assessmentYear: dto.assessmentYear,
      assessmentQuarter: dto.assessmentQuarter ?? null,
      processedReviews: reviews.length,
    };
  }

  async getActionRecommendations(id: string, companyId?: string | null) {
    const entry = await this.findOne(id, companyId);
    const categoryLabel = this.formatEnumLabel(entry.category);
    const readinessLabel = this.formatEnumLabel(entry.readinessLevel);
    const retentionRiskLabel = this.formatEnumLabel(entry.retentionRisk);
    const developmentPlan = this.readStringArray(entry.developmentPlan);
    const successionTargets = this.readStringArray(entry.successorFor);
    const recommendations: string[] = [...developmentPlan];

    if (entry.category === TalentCategory.HIGH_POTENTIAL) {
      recommendations.push(
        `Expand strategic exposure for ${categoryLabel.toLowerCase()} talent through stretch assignments.`
      );
    }

    if (
      entry.category === TalentCategory.RISING_STAR ||
      entry.category === TalentCategory.KEY_PLAYER
    ) {
      recommendations.push(
        `Review progression milestones and role-scope growth for this ${categoryLabel.toLowerCase()} profile.`
      );
    }

    if (
      entry.category === TalentCategory.UNDER_PERFORMER ||
      entry.category === TalentCategory.AT_RISK
    ) {
      recommendations.push(
        `Define a focused performance support plan with measurable checkpoints for the ${categoryLabel.toLowerCase()} placement.`
      );
    }

    if (entry.category === TalentCategory.NEW_TO_ROLE) {
      recommendations.push(
        'Reassess role stabilization progress after the next review checkpoint.'
      );
    }

    if (readinessLabel) {
      recommendations.push(
        `Align succession and development planning to readiness level: ${readinessLabel}.`
      );
    }

    if (retentionRiskLabel) {
      recommendations.push(
        `Run a retention check-in plan for ${retentionRiskLabel.toLowerCase()} retention risk.`
      );
    }

    if (successionTargets.length > 0) {
      recommendations.push(
        `Map succession readiness against ${successionTargets.length} target role(s).`
      );
    }

    if (entry.careerAspirations) {
      recommendations.push(
        `Connect development actions to stated career aspiration: ${entry.careerAspirations}.`
      );
    }

    return {
      entryId: id,
      employeeId: entry.employeeId,
      category: entry.category,
      recommendations: [...new Set(recommendations.filter(Boolean))].slice(0, 6),
    };
  }

  async createCalibrationSession(
    createdById: string | undefined,
    dto: CreateCalibrationSessionDto
  ) {
    const existing = await this.findCalibrationSession({
      assessmentYear: dto.assessmentYear,
      assessmentQuarter: dto.assessmentQuarter,
      reviewCycleId: dto.reviewCycleId,
    });
    if (existing && existing.status === TalentCalibrationStatus.LOCKED) {
      throw new BadRequestException('A locked calibration session already exists for this period');
    }

    return this.prisma.talentCalibrationSession.create({
      data: {
        assessmentYear: dto.assessmentYear,
        assessmentQuarter: dto.assessmentQuarter,
        reviewCycleId: dto.reviewCycleId,
        notes: [dto.notes, createdById ? `Created by ${createdById}` : undefined]
          .filter(Boolean)
          .join('\n'),
      },
    });
  }

  async listCalibrationSessions(year?: number, companyId?: string | null) {
    const where: Prisma.TalentCalibrationSessionWhereInput = year ? { assessmentYear: year } : {};
    // SEC-020: TalentCalibrationSession has no companyId column. Scope to sessions that
    // either contain an entry for one of the actor company's employees, or have no
    // entries yet (freshly created, not yet bound to any tenant's data).
    if (companyId) {
      where.OR = [{ entries: { some: { employee: { companyId } } } }, { entries: { none: {} } }];
    }
    return this.prisma.talentCalibrationSession.findMany({
      where,
      include: {
        _count: { select: { entries: true } },
      },
      orderBy: [{ assessmentYear: 'desc' }, { assessmentQuarter: 'desc' }],
    });
  }

  async lockCalibrationSession(
    id: string,
    lockedById: string,
    dto: LockCalibrationSessionDto,
    companyId?: string | null
  ) {
    const session = await this.prisma.talentCalibrationSession.findUnique({
      where: { id },
      include: companyId
        ? { entries: { select: { employee: { select: { companyId: true } } } } }
        : undefined,
    });
    if (!session) {
      throw new NotFoundException('Talent calibration session not found');
    }
    // SEC-020: do not let a tenant lock a session whose entries belong to another
    // company (and do not leak its existence).
    if (
      companyId &&
      (session as { entries?: Array<{ employee?: { companyId?: string } | null }> }).entries?.some(
        entry => entry.employee?.companyId && entry.employee.companyId !== companyId
      )
    ) {
      throw new NotFoundException('Talent calibration session not found');
    }

    await this.prisma.talentMatrixEntry.updateMany({
      where: {
        assessmentYear: session.assessmentYear,
        assessmentQuarter: session.assessmentQuarter,
        reviewCycleId: session.reviewCycleId,
        // SEC-020: only pin the actor company's entries to this session, so the lock
        // does not capture entries from other tenants sharing the same period.
        ...(companyId ? { employee: { companyId } } : {}),
      },
      data: { calibrationSessionId: id },
    });

    return this.prisma.talentCalibrationSession.update({
      where: { id },
      data: {
        status: TalentCalibrationStatus.LOCKED,
        lockedById,
        lockedAt: new Date(),
        notes: dto.notes ?? session.notes,
      },
    });
  }

  async unlockCalibrationSession(id: string, companyId?: string | null, notes?: string) {
    const session = await this.prisma.talentCalibrationSession.findUnique({
      where: { id },
      include: companyId
        ? { entries: { select: { employee: { select: { companyId: true } } } } }
        : undefined,
    });
    if (!session) {
      throw new NotFoundException('Talent calibration session not found');
    }
    // SEC-020: do not let a tenant unlock a session whose entries belong to another
    // company (and do not leak its existence). Mirrors lockCalibrationSession.
    if (
      companyId &&
      (session as { entries?: Array<{ employee?: { companyId?: string } | null }> }).entries?.some(
        entry => entry.employee?.companyId && entry.employee.companyId !== companyId
      )
    ) {
      throw new NotFoundException('Talent calibration session not found');
    }

    return this.prisma.talentCalibrationSession.update({
      where: { id },
      data: {
        status: TalentCalibrationStatus.UNLOCKED,
        lockedById: null,
        lockedAt: null,
        notes: notes ?? session.notes,
      },
    });
  }

  async createExitPlan(
    entryId: string,
    initiatedById: string,
    dto: CreateExitPlanDto,
    companyId?: string | null
  ) {
    const entry = await this.findOne(entryId, companyId);

    return this.prisma.talentExitPlan.create({
      data: {
        talentMatrixEntryId: entryId,
        employeeId: entry.employeeId,
        initiatedById,
        reason: dto.reason,
        actions: dto.actions as Prisma.InputJsonValue,
        targetExitDate: dto.targetExitDate ? new Date(dto.targetExitDate) : undefined,
        retentionAttempted: dto.retentionAttempted ?? false,
        notes: dto.notes,
        status: TalentExitPlanStatus.DRAFT,
      },
    });
  }

  async getExitPlans(entryId: string, companyId?: string | null) {
    await this.findOne(entryId, companyId);
    return this.prisma.talentExitPlan.findMany({
      where: { talentMatrixEntryId: entryId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateExitPlan(planId: string, dto: UpdateExitPlanDto, companyId?: string | null) {
    const plan = await this.prisma.talentExitPlan.findUnique({
      where: { id: planId },
      include: {
        talentMatrixEntry: { include: { employee: { select: { companyId: true } } } },
      },
    });
    // TalentExitPlan has no companyId column; enforce tenant scope via the owning
    // talent matrix entry's employee and do not leak existence of cross-tenant records.
    if (!plan || (companyId && plan.talentMatrixEntry?.employee?.companyId !== companyId)) {
      throw new NotFoundException('Talent exit plan not found');
    }

    return this.prisma.talentExitPlan.update({
      where: { id: planId },
      data: {
        status: dto.status,
        reason: dto.reason,
        actions: dto.actions as Prisma.InputJsonValue | undefined,
        targetExitDate: dto.targetExitDate ? new Date(dto.targetExitDate) : undefined,
        retentionAttempted: dto.retentionAttempted,
        approvedById: dto.approvedById,
        approvedAt:
          dto.status === TalentExitPlanStatus.APPROVED && !plan.approvedAt ? new Date() : undefined,
        completedAt: dto.status === TalentExitPlanStatus.COMPLETED ? new Date() : undefined,
        notes: dto.notes,
      },
    });
  }
}
