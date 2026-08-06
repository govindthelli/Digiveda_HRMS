import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { MoodLevel, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import {
  CreateMoodCheckInDto,
  CreateWellnessProgramDto,
  EnrollWellnessDto,
  SyncHealthIntegrationDto,
  UpdateWellnessEnrollmentDto,
  UpdateWellnessProgramDto,
  WELLNESS_ENROLLMENT_STATUSES,
  WELLNESS_PROGRAM_CATEGORIES,
  WellnessEnrollmentStatus,
} from './dto';

const ENROLLMENT_TRANSITIONS: Record<
  WellnessEnrollmentStatus,
  readonly WellnessEnrollmentStatus[]
> = {
  ENROLLED: ['IN_PROGRESS', 'COMPLETED', 'DROPPED'],
  IN_PROGRESS: ['COMPLETED', 'DROPPED'],
  COMPLETED: [],
  DROPPED: [],
};

const MOOD_SCORE: Record<MoodLevel, number> = {
  VERY_HAPPY: 5,
  HAPPY: 4,
  NEUTRAL: 3,
  SAD: 2,
  VERY_SAD: 1,
};

type MoodActorContext = {
  userId?: string | null;
  employeeId?: string | null;
  roleCode?: string | null;
  companyId?: string | null;
};

@Injectable()
export class MoodWellnessService {
  private readonly logger = new Logger(MoodWellnessService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditLogs?: AuditLogsService
  ) {}

  // ===== Mood Check-Ins =====

  async checkIn(dto: CreateMoodCheckInDto, companyId?: string | null) {
    await this.requireEmployee(dto.employeeId, companyId);

    const today = this.startOfDay(new Date());

    return this.prisma.moodCheckIn.upsert({
      where: { employeeId_date: { employeeId: dto.employeeId, date: today } },
      create: {
        employeeId: dto.employeeId,
        mood: dto.mood,
        comment: dto.comment?.trim(),
        date: today,
      },
      update: {
        mood: dto.mood,
        comment: dto.comment?.trim(),
      },
    });
  }

  async getMyMoodHistory(
    employeeId: string,
    days: number = 30,
    companyId?: string | null,
    actor?: MoodActorContext
  ) {
    await this.requireEmployee(employeeId, companyId);

    if (days < 1 || days > 365) {
      throw new BadRequestException('days must be between 1 and 365');
    }

    const since = this.startOfDay(new Date());
    since.setDate(since.getDate() - days);

    const result = await this.prisma.moodCheckIn.findMany({
      where: { employeeId, date: { gte: since } },
      orderBy: { date: 'desc' },
    });

    // Sensitive (medical-adjacent) data: write a tamper-evident audit entry for
    // every per-employee mood read. The audit log is append-only.
    await this.recordSensitiveRead('MOOD_HISTORY', employeeId, companyId, actor, {
      days,
      records: result.length,
    });

    return result;
  }

  async getTeamMoodDashboard(
    managerId: string,
    caller?: { employeeId?: string | null; isPrivileged?: boolean },
    companyId?: string | null
  ) {
    // A non-privileged caller (plain MANAGER) may only view their OWN team dashboard.
    // HR/admins (isPrivileged) may view any manager's team. This prevents a manager
    // from reading another manager's team mood by passing a foreign managerId.
    if (caller && !caller.isPrivileged) {
      const callerEmployeeId = String(caller.employeeId || '').trim();
      if (!callerEmployeeId) {
        throw new ForbiddenException('Authenticated employee profile is required');
      }
      if (callerEmployeeId !== managerId) {
        throw new ForbiddenException('You can only view your own team mood dashboard');
      }
    }

    await this.requireEmployee(managerId, companyId);

    const today = this.startOfDay(new Date());
    const teamMembers = await this.prisma.employee.findMany({
      where: { reportingManagerId: managerId, isActive: true, ...(companyId ? { companyId } : {}) },
      select: { id: true, firstName: true, lastName: true },
    });

    if (teamMembers.length === 0) {
      return {
        teamSize: 0,
        todayCheckIns: 0,
        checkInRate: 0,
        todayMoods: [],
        weekSummary: [],
        weekTrend: [],
      };
    }

    const memberIds = teamMembers.map(member => member.id);

    const todayMoods = await this.prisma.moodCheckIn.findMany({
      where: { employeeId: { in: memberIds }, date: today },
      include: { employee: { select: { firstName: true, lastName: true } } },
    });

    const weekAgo = this.startOfDay(new Date());
    weekAgo.setDate(weekAgo.getDate() - 7);

    const [weekMoods, weekTrend] = await Promise.all([
      this.prisma.moodCheckIn.groupBy({
        by: ['mood'],
        where: { employeeId: { in: memberIds }, date: { gte: weekAgo } },
        _count: { mood: true },
      }),
      this.prisma.moodCheckIn.groupBy({
        by: ['date', 'mood'],
        where: { employeeId: { in: memberIds }, date: { gte: weekAgo } },
        _count: { mood: true },
        orderBy: [{ date: 'asc' }],
      }),
    ]);

    return {
      teamSize: teamMembers.length,
      todayCheckIns: todayMoods.length,
      checkInRate: Number(((todayMoods.length / teamMembers.length) * 100).toFixed(2)),
      todayMoods,
      weekSummary: weekMoods.map(entry => ({ mood: entry.mood, count: entry._count.mood })),
      weekTrend: weekTrend.map(entry => ({
        date: entry.date.toISOString().split('T')[0],
        mood: entry.mood,
        count: entry._count.mood,
      })),
    };
  }

  async getMoodAnalytics(companyId?: string | null) {
    const today = this.startOfDay(new Date());
    const weekAgo = this.startOfDay(new Date());
    weekAgo.setDate(weekAgo.getDate() - 7);
    const monthAgo = this.startOfDay(new Date());
    monthAgo.setDate(monthAgo.getDate() - 30);

    const employeeScope: Prisma.MoodCheckInWhereInput = companyId
      ? { employee: { companyId } }
      : {};

    const [todayCheckIns, weekMoods, totalCheckIns, totalActiveEmployees, monthTrend] =
      await Promise.all([
        this.prisma.moodCheckIn.count({ where: { ...employeeScope, date: { gte: today } } }),
        this.prisma.moodCheckIn.groupBy({
          by: ['mood'],
          where: { ...employeeScope, date: { gte: weekAgo } },
          _count: { mood: true },
        }),
        this.prisma.moodCheckIn.count({ where: { ...employeeScope } }),
        // Participation denominator must be scoped to the same tenant as the numerator;
        // a global active-employee count would understate participation for a single company.
        this.prisma.employee.count({
          where: { isActive: true, ...(companyId ? { companyId } : {}) },
        }),
        this.prisma.moodCheckIn.groupBy({
          by: ['date'],
          where: { ...employeeScope, date: { gte: monthAgo } },
          _count: { id: true },
          orderBy: { date: 'asc' },
        }),
      ]);

    return {
      todayCheckIns,
      totalCheckIns,
      participationRateToday:
        totalActiveEmployees > 0
          ? Number(((todayCheckIns / totalActiveEmployees) * 100).toFixed(2))
          : 0,
      weekDistribution: weekMoods.map(entry => ({ mood: entry.mood, count: entry._count.mood })),
      monthTrend: monthTrend.map(entry => ({
        date: entry.date.toISOString().split('T')[0],
        checkIns: entry._count.id,
      })),
    };
  }

  // ===== Wellness Programs =====

  async createProgram(dto: CreateWellnessProgramDto, companyId?: string | null) {
    const startDate = dto.startDate ? new Date(dto.startDate) : undefined;
    const endDate = dto.endDate ? new Date(dto.endDate) : undefined;
    this.assertValidDateRange(startDate, endDate);

    return this.prisma.wellnessProgram.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim(),
        category: dto.category,
        startDate,
        endDate,
        imageUrl: dto.imageUrl,
        targetValue: dto.targetValue,
        targetUnit: dto.targetUnit?.trim(),
        companyId: companyId ?? null,
      },
    });
  }

  async findAllPrograms(
    params: { category?: string; isActive?: boolean },
    companyId?: string | null
  ) {
    const parsedCategory = this.parseWellnessCategory(params.category);

    const where: Prisma.WellnessProgramWhereInput = {
      ...(parsedCategory ? { category: parsedCategory } : {}),
      ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      ...this.programScopeWhere(companyId),
    };

    return this.prisma.wellnessProgram.findMany({
      where,
      include: { _count: { select: { enrollments: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOneProgram(id: string, companyId?: string | null) {
    const program = await this.prisma.wellnessProgram.findFirst({
      where: { id, ...this.programScopeWhere(companyId) },
      include: {
        enrollments: {
          include: { employee: { select: { id: true, firstName: true, lastName: true } } },
        },
        _count: { select: { enrollments: true } },
      },
    });

    if (!program) {
      throw new NotFoundException(`Wellness program ${id} not found`);
    }
    return program;
  }

  async updateProgram(id: string, dto: UpdateWellnessProgramDto, companyId?: string | null) {
    const existing = await this.prisma.wellnessProgram.findUnique({
      where: { id },
      select: { id: true, startDate: true, endDate: true, companyId: true },
    });
    // A company actor must not learn that an out-of-scope program exists.
    if (
      !existing ||
      (companyId !== null &&
        companyId !== undefined &&
        existing.companyId !== null &&
        existing.companyId !== companyId)
    ) {
      throw new NotFoundException(`Wellness program ${id} not found`);
    }
    // A company actor may view a global program but not edit it; only
    // super-admins (companyId null) may edit global/legacy programs.
    if (companyId !== null && companyId !== undefined && existing.companyId === null) {
      throw new ForbiddenException(
        'Global wellness programs can only be edited by a super administrator'
      );
    }

    const startDate = dto.startDate ? new Date(dto.startDate) : existing.startDate;
    const endDate = dto.endDate ? new Date(dto.endDate) : existing.endDate;
    this.assertValidDateRange(startDate ?? undefined, endDate ?? undefined);

    return this.prisma.wellnessProgram.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        category: dto.category,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        endDate: dto.endDate ? new Date(dto.endDate) : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async enrollInProgram(dto: EnrollWellnessDto, companyId?: string | null) {
    await this.requireEmployee(dto.employeeId, companyId);

    const program = await this.prisma.wellnessProgram.findFirst({
      where: { id: dto.programId, ...this.programScopeWhere(companyId) },
      select: { id: true, isActive: true, startDate: true, endDate: true },
    });
    if (!program) {
      throw new NotFoundException('Wellness program not found');
    }
    if (!program.isActive) {
      throw new BadRequestException('Program is not active');
    }
    if (program.endDate && this.startOfDay(new Date()) > this.startOfDay(program.endDate)) {
      throw new BadRequestException('Program has already ended');
    }

    const existing = await this.prisma.wellnessEnrollment.findUnique({
      where: { programId_employeeId: { programId: dto.programId, employeeId: dto.employeeId } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Employee is already enrolled in this program');
    }

    return this.prisma.wellnessEnrollment.create({
      data: {
        programId: dto.programId,
        employeeId: dto.employeeId,
        status: 'ENROLLED',
      },
    });
  }

  async updateEnrollment(id: string, dto: UpdateWellnessEnrollmentDto, actor?: MoodActorContext) {
    const enrollment = await this.prisma.wellnessEnrollment.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        progress: true,
        employee: {
          select: {
            id: true,
            companyId: true,
            reportingManagerId: true,
            secondaryManagerId: true,
          },
        },
        program: {
          select: {
            companyId: true,
          },
        },
      },
    });
    if (!enrollment) {
      throw new NotFoundException(`Wellness enrollment ${id} not found`);
    }
    this.assertEnrollmentAccess(enrollment, actor);

    const nextStatus = (dto.status ?? enrollment.status) as WellnessEnrollmentStatus;
    const currentStatus = enrollment.status as WellnessEnrollmentStatus;

    if (!WELLNESS_ENROLLMENT_STATUSES.includes(nextStatus)) {
      throw new BadRequestException(`Invalid enrollment status "${nextStatus}"`);
    }
    if (
      currentStatus !== nextStatus &&
      !ENROLLMENT_TRANSITIONS[currentStatus].includes(nextStatus)
    ) {
      throw new BadRequestException(
        `Invalid enrollment transition from ${currentStatus} to ${nextStatus}`
      );
    }

    const nextProgress = dto.progress ?? enrollment.progress;
    const adjustedStatus = dto.progress === 100 && !dto.status ? 'COMPLETED' : nextStatus;

    return this.prisma.wellnessEnrollment.update({
      where: { id },
      data: {
        progress: adjustedStatus === 'COMPLETED' ? Math.max(nextProgress, 100) : nextProgress,
        status: adjustedStatus,
      },
    });
  }

  async getMyEnrollments(employeeId: string, companyId?: string | null) {
    await this.requireEmployee(employeeId, companyId);

    return this.prisma.wellnessEnrollment.findMany({
      where: { employeeId },
      include: { program: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getWellnessResources(companyId?: string | null) {
    const programs = await this.prisma.wellnessProgram.findMany({
      where: { isActive: true, ...this.programScopeWhere(companyId) },
      select: {
        id: true,
        name: true,
        description: true,
        category: true,
        targetValue: true,
        targetUnit: true,
      },
      orderBy: [{ category: 'asc' }, { createdAt: 'desc' }],
    });

    const resources = programs.reduce<Record<string, Array<Record<string, unknown>>>>(
      (acc, program) => {
        if (!acc[program.category]) {
          acc[program.category] = [];
        }
        acc[program.category].push({
          programId: program.id,
          title: program.name,
          description: program.description,
          target:
            program.targetValue && program.targetUnit
              ? `${program.targetValue} ${program.targetUnit}`
              : null,
        });
        return acc;
      },
      {}
    );

    return { generatedAt: new Date().toISOString(), resources };
  }

  async getWellnessTips(employeeId: string, companyId?: string | null) {
    await this.requireEmployee(employeeId, companyId);

    const twoWeeksAgo = this.startOfDay(new Date());
    twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);

    const [recentMoods, enrollments, activePrograms] = await Promise.all([
      this.prisma.moodCheckIn.findMany({
        where: { employeeId, date: { gte: twoWeeksAgo } },
        select: { mood: true, date: true },
        orderBy: { date: 'desc' },
      }),
      this.prisma.wellnessEnrollment.findMany({
        where: { employeeId },
        include: { program: { select: { id: true, name: true, category: true } } },
      }),
      this.prisma.wellnessProgram.findMany({
        where: { isActive: true, ...this.programScopeWhere(companyId) },
        select: { id: true, name: true, category: true },
        take: 5,
      }),
    ]);

    const tips: Array<{
      category: 'TRACKING' | 'RECOVERY' | 'ROUTINE' | 'PROGRAM' | 'MOMENTUM';
      recommendation: string;
      rationale: string;
    }> = [];

    if (recentMoods.length === 0) {
      tips.push({
        category: 'TRACKING',
        recommendation: 'Complete daily mood check-ins for the next 7 days.',
        rationale: 'Personalized wellness guidance depends on current check-in data.',
      });
    } else {
      const moodScores = recentMoods.map(entry => MOOD_SCORE[entry.mood]);
      const midpoint = Math.max(1, Math.floor(moodScores.length / 2));
      const earlierAverage = this.average(moodScores.slice(midpoint));
      const recentAverage = this.average(moodScores.slice(0, midpoint));
      const trendCategory = recentAverage < earlierAverage ? 'RECOVERY' : 'ROUTINE';

      tips.push({
        category: trendCategory,
        recommendation:
          recentAverage < earlierAverage
            ? 'Block recovery time and review workload, rest, and support needs this week.'
            : 'Keep the current wellness routine and maintain regular check-ins.',
        rationale: `Recent mood score moved from ${earlierAverage.toFixed(2)} to ${recentAverage.toFixed(2)} over the last two weeks.`,
      });
    }

    if (enrollments.length === 0) {
      const suggestedProgram = activePrograms[0];
      if (suggestedProgram) {
        tips.push({
          category: 'PROGRAM',
          recommendation: `Join ${suggestedProgram.name}.`,
          rationale: `It is an active ${suggestedProgram.category.toLowerCase()} program available to you right now.`,
        });
      }
    } else {
      const inProgress = enrollments.filter(enrollment => enrollment.status === 'IN_PROGRESS');
      if (inProgress.length > 0) {
        tips.push({
          category: 'MOMENTUM',
          recommendation: `Update progress in ${inProgress.length} active wellness program(s).`,
          rationale:
            'Frequent progress updates keep coaching prompts and completion tracking current.',
        });
      }
    }

    return {
      employeeId,
      generatedAt: new Date().toISOString(),
      tips,
    };
  }

  async syncHealthMetrics(dto: SyncHealthIntegrationDto, companyId?: string | null) {
    await this.requireEmployee(dto.employeeId, companyId);

    // Generate a batch reference so all metrics from this sync share a source.
    const syncedAt = new Date();
    const batchRef = `${dto.provider}:${syncedAt.getTime()}`;

    // 1) Persist every usable metric locally so synced data is queryable.
    const rows = dto.metrics
      .map(item => this.toHealthMetricRow(dto, item, batchRef))
      .filter((row): row is Prisma.WellnessHealthMetricCreateManyInput => row !== null);

    let stored = 0;
    if (rows.length > 0) {
      const created = await this.prisma.wellnessHealthMetric.createMany({ data: rows });
      stored = created.count;
    }

    // 2) Best-effort forward to the external provider. Local persistence must
    //    not fail if the integration is unconfigured or the call errors.
    let forwarded = false;
    let providerResponse: unknown = null;
    const endpoint = process.env.WELLNESS_HEALTH_INTEGRATION_URL;
    const token = process.env.WELLNESS_HEALTH_INTEGRATION_TOKEN;

    if (endpoint) {
      try {
        const safeEndpoint = await assertSafeOutboundUrl(endpoint);
        const response = await fetch(safeEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            ...dto,
            syncedAt: syncedAt.toISOString(),
          }),
        });

        if (response.ok) {
          forwarded = true;
          try {
            providerResponse = await response.json();
          } catch {
            providerResponse = null;
          }
        }
      } catch {
        forwarded = false;
      }
    }

    return {
      synced: true,
      employeeId: dto.employeeId,
      provider: dto.provider,
      metricCount: dto.metrics.length,
      stored,
      forwarded,
      providerResponse,
    };
  }

  async getHealthMetrics(
    employeeId: string,
    params: { metricType?: string; days?: number } = {},
    companyId?: string | null,
    actor?: MoodActorContext
  ) {
    await this.requireEmployee(employeeId, companyId);

    const { metricType } = params;
    const days = params.days;

    if (days !== undefined && (days < 1 || days > 365)) {
      throw new BadRequestException('days must be between 1 and 365');
    }

    const where: Prisma.WellnessHealthMetricWhereInput = { employeeId };
    if (metricType) {
      where.metricType = metricType;
    }
    if (days !== undefined) {
      const since = new Date();
      since.setDate(since.getDate() - days);
      where.recordedAt = { gte: since };
    }

    // Minimize sensitive health data: never expose the raw provider payload
    // (metadata) — it can carry undocumented PII (device ids, geolocation, raw
    // biometric samples). Return only the structured, intentionally collected
    // fields.
    const metrics = await this.prisma.wellnessHealthMetric.findMany({
      where,
      orderBy: { recordedAt: 'desc' },
      select: {
        id: true,
        employeeId: true,
        provider: true,
        metricType: true,
        value: true,
        unit: true,
        recordedAt: true,
        source: true,
        createdAt: true,
      },
    });

    // Per-metricType summary: latest value (metrics already sorted desc) + count.
    const summary = metrics.reduce<
      Record<
        string,
        {
          metricType: string;
          latestValue: number;
          unit: string | null;
          recordedAt: Date;
          count: number;
        }
      >
    >((acc, metric) => {
      const existing = acc[metric.metricType];
      if (!existing) {
        acc[metric.metricType] = {
          metricType: metric.metricType,
          latestValue: metric.value,
          unit: metric.unit ?? null,
          recordedAt: metric.recordedAt,
          count: 1,
        };
      } else {
        existing.count += 1;
      }
      return acc;
    }, {});

    // Sensitive (medical-adjacent) data: write a tamper-evident audit entry for
    // every per-employee health-metric read. The audit log is append-only.
    await this.recordSensitiveRead('HEALTH_METRICS', employeeId, companyId, actor, {
      total: metrics.length,
      metricType: metricType ?? null,
      days: days ?? null,
    });

    return {
      employeeId,
      total: metrics.length,
      summary: Object.values(summary),
      metrics,
    };
  }

  /**
   * Append a tamper-evident audit entry for a read of an employee's sensitive
   * mood/health data. The audit log is append-only; failures must never break the
   * read, so they are swallowed (best-effort). Wired via the global, optional
   * AuditLogsService — absent in isolated unit tests, where this is a no-op.
   */
  private async recordSensitiveRead(
    action: 'MOOD_HISTORY' | 'HEALTH_METRICS',
    targetEmployeeId: string,
    companyId?: string | null,
    actor?: MoodActorContext,
    context?: Record<string, unknown>
  ): Promise<void> {
    if (!this.auditLogs) return;
    try {
      await this.auditLogs.create({
        companyId: actor?.companyId ?? companyId ?? undefined,
        userId: actor?.userId ?? undefined,
        action: `READ_${action}`,
        module: 'mood-wellness',
        entityType: 'Employee',
        entityId: targetEmployeeId,
        newValue: {
          targetEmployeeId,
          actorEmployeeId: actor?.employeeId ?? null,
          actorRole: actor?.roleCode ?? null,
          ...(context ?? {}),
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to record ${action} read audit entry: ${message}`);
    }
  }

  private toHealthMetricRow(
    dto: SyncHealthIntegrationDto,
    item: Record<string, unknown>,
    batchRef: string
  ): Prisma.WellnessHealthMetricCreateManyInput | null {
    const metricType = item.metricType ?? item.type ?? item.name;
    if (metricType === undefined || metricType === null || String(metricType).trim() === '') {
      return null;
    }

    const rawValue = item.value ?? item.amount ?? 0;
    const value = Number(rawValue);
    if (!Number.isFinite(value)) {
      return null;
    }

    const recordedRaw = item.recordedAt ?? item.timestamp ?? item.date;
    let recordedAt = new Date();
    if (recordedRaw !== undefined && recordedRaw !== null) {
      const parsed = new Date(recordedRaw as string | number | Date);
      if (!Number.isNaN(parsed.getTime())) {
        recordedAt = parsed;
      }
    }

    const unit = item.unit !== undefined && item.unit !== null ? String(item.unit) : null;
    const source =
      item.source !== undefined && item.source !== null ? String(item.source) : batchRef;

    return {
      employeeId: dto.employeeId,
      provider: dto.provider,
      metricType: String(metricType),
      value,
      unit,
      recordedAt,
      source,
      metadata: item as Prisma.InputJsonValue,
    };
  }

  // ===== Dashboard =====

  async getDashboardStats(companyId?: string | null) {
    const today = this.startOfDay(new Date());
    const weekAgo = this.startOfDay(new Date());
    weekAgo.setDate(weekAgo.getDate() - 7);

    const moodScope: Prisma.MoodCheckInWhereInput = companyId ? { employee: { companyId } } : {};
    const enrollmentScope: Prisma.WellnessEnrollmentWhereInput = companyId
      ? { employee: { companyId } }
      : {};
    const programScope = this.programScopeWhere(companyId);

    const [
      totalPrograms,
      activePrograms,
      totalEnrollments,
      completedEnrollments,
      todayCheckIns,
      totalCheckIns,
      weekMoods,
    ] = await Promise.all([
      this.prisma.wellnessProgram.count({ where: { ...programScope } }),
      this.prisma.wellnessProgram.count({ where: { isActive: true, ...programScope } }),
      this.prisma.wellnessEnrollment.count({ where: { ...enrollmentScope } }),
      this.prisma.wellnessEnrollment.count({ where: { ...enrollmentScope, status: 'COMPLETED' } }),
      this.prisma.moodCheckIn.count({ where: { ...moodScope, date: { gte: today } } }),
      this.prisma.moodCheckIn.count({ where: { ...moodScope } }),
      this.prisma.moodCheckIn.groupBy({
        by: ['mood'],
        where: { ...moodScope, date: { gte: weekAgo } },
        _count: { mood: true },
      }),
    ]);

    const totalWeekMoodEntries = weekMoods.reduce((sum, entry) => sum + entry._count.mood, 0);
    const weightedWeekMood = weekMoods.reduce((sum, entry) => {
      return sum + MOOD_SCORE[entry.mood] * entry._count.mood;
    }, 0);

    return {
      totalPrograms,
      activePrograms,
      totalEnrollments,
      completedEnrollments,
      completionRate:
        totalEnrollments > 0
          ? Number(((completedEnrollments / totalEnrollments) * 100).toFixed(2))
          : 0,
      todayCheckIns,
      totalCheckIns,
      weekMoodScore:
        totalWeekMoodEntries > 0 ? Number((weightedWeekMood / totalWeekMoodEntries).toFixed(2)) : 0,
    };
  }

  /**
   * "Own-or-global" scope for WellnessProgram queries. A company actor
   * (companyId set) sees programs they own plus legacy/global programs
   * (companyId null). A super-admin / cross-tenant client (companyId null or
   * undefined) gets no filter and sees everything.
   */
  private programScopeWhere(companyId?: string | null): Prisma.WellnessProgramWhereInput {
    if (companyId === null || companyId === undefined) {
      return {};
    }
    return { OR: [{ companyId }, { companyId: null }] };
  }

  private parseWellnessCategory(category?: string): string | undefined {
    if (!category) return undefined;
    if (
      WELLNESS_PROGRAM_CATEGORIES.includes(category as (typeof WELLNESS_PROGRAM_CATEGORIES)[number])
    ) {
      return category;
    }
    throw new BadRequestException(`Invalid wellness category "${category}"`);
  }

  private assertValidDateRange(startDate?: Date, endDate?: Date): void {
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException('endDate cannot be before startDate');
    }
  }

  private startOfDay(date: Date): Date {
    const copy = new Date(date);
    copy.setHours(0, 0, 0, 0);
    return copy;
  }

  private average(values: number[]): number {
    if (values.length === 0) {
      return 0;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  private assertEnrollmentAccess(
    enrollment: {
      employee: {
        id: string;
        companyId?: string | null;
        reportingManagerId?: string | null;
        secondaryManagerId?: string | null;
      };
      program?: { companyId?: string | null } | null;
    },
    actor?: MoodActorContext
  ): void {
    if (!actor) {
      return;
    }

    const roleCode = String(actor.roleCode || '')
      .trim()
      .toUpperCase();
    const actorCompanyId = String(actor.companyId || '').trim();
    if (actorCompanyId && enrollment.employee.companyId !== actorCompanyId) {
      throw new NotFoundException('Wellness enrollment not found');
    }
    if (
      actorCompanyId &&
      enrollment.program?.companyId &&
      enrollment.program.companyId !== actorCompanyId
    ) {
      throw new NotFoundException('Wellness enrollment not found');
    }

    if (roleCode === 'SUPER_ADMIN' || roleCode === 'HR_ADMIN' || roleCode === 'HR_MANAGER') {
      return;
    }

    const actorEmployeeId = String(actor.employeeId || '').trim();
    if (
      roleCode === 'MANAGER' &&
      actorEmployeeId &&
      [enrollment.employee.reportingManagerId, enrollment.employee.secondaryManagerId].includes(
        actorEmployeeId
      )
    ) {
      return;
    }

    throw new ForbiddenException('You do not have access to this wellness enrollment');
  }

  private async requireEmployee(employeeId: string, companyId?: string | null): Promise<void> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, isActive: true, companyId: true },
    });
    if (!employee || !employee.isActive || (companyId && employee.companyId !== companyId)) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
  }
}
