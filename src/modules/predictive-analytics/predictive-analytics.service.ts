import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { PredictionFilterDto, AcknowledgePredictionDto } from './dto';
import { GoalStatus, MoodLevel, PredictionType, Prisma, RiskLevel } from '@prisma/client';

type AttritionFeatureVector = {
  tenureMonths: number | null;
  latestRating: number | null;
  ratingTrend: number | null;
  averageMood: number | null;
  recognitionCount90: number | null;
  goalCompletionRate: number | null;
  absenceRate90: number | null;
  lateRate90: number | null;
};

type AttritionProfile = {
  employeeId: string;
  label: 0 | 1;
  features: AttritionFeatureVector;
};

type PredictiveActorContext = {
  employeeId?: string;
  companyId?: string;
  roleCode?: string | null;
};

type AttritionFactor = {
  label: string;
  employeeValue: number;
  attritedPeerAverage: number;
  retainedPeerAverage: number;
  risk: string;
};

type AttritionPredictionDraft = {
  employeeId: string;
  companyId: string;
  predictionType: PredictionType;
  riskLevel: RiskLevel;
  riskScore: number;
  confidence: number;
  factors: Record<string, AttritionFactor>;
  recommendations: string[];
  validUntil: Date;
};

@Injectable()
export class PredictiveAnalyticsService {
  constructor(private prisma: PrismaService) {}

  private parseRiskLevel(value?: string): RiskLevel | undefined {
    if (!value) {
      return undefined;
    }

    const normalized = value.trim().toUpperCase();
    const riskLevel = Object.values(RiskLevel).find(candidate => candidate === normalized);
    if (!riskLevel) {
      throw new BadRequestException(`Invalid risk level: ${value}`);
    }
    return riskLevel;
  }

  private parsePredictionType(value?: string): PredictionType | undefined {
    if (!value) {
      return undefined;
    }

    const normalized = value.trim().toUpperCase();
    const predictionType = Object.values(PredictionType).find(
      candidate => candidate === normalized
    );
    if (!predictionType) {
      throw new BadRequestException(`Invalid prediction type: ${value}`);
    }
    return predictionType;
  }

  // ─── ATTRITION RISK PREDICTION ─────────────────────────────────────
  async runAttritionPrediction(companyId: string, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const historyStart = new Date();
    historyStart.setMonth(historyStart.getMonth() - 18);

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId: scopedCompanyId,
        OR: [
          { isActive: true },
          { resignation: { is: { status: 'ACCEPTED', submissionDate: { gte: historyStart } } } },
        ],
      },
      include: {
        resignation: {
          select: {
            submissionDate: true,
            approvedLWD: true,
            status: true,
            reasonCategory: true,
          },
        },
        performanceReviews: {
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { finalRating: true, managerRating: true, selfRating: true, createdAt: true },
        },
        moodCheckIns: {
          orderBy: { date: 'desc' },
          take: 20,
          select: { mood: true, date: true },
        },
        recognitionsReceived: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { createdAt: true },
        },
        goals: {
          where: {
            status: { in: [GoalStatus.ACTIVE, GoalStatus.IN_PROGRESS, GoalStatus.COMPLETED] },
          },
          select: {
            status: true,
            startDate: true,
            endDate: true,
            completedAt: true,
          },
        },
        attendances: {
          orderBy: { date: 'desc' },
          take: 120,
          select: {
            date: true,
            status: true,
            isLateArrival: true,
          },
        },
      },
    });

    const referenceProfiles = employees
      .map(employee => this.buildAttritionProfile(employee))
      .filter((profile): profile is NonNullable<typeof profile> => Boolean(profile));

    const comparisonProfiles = referenceProfiles.filter(profile => profile.label !== null);
    const validUntil = new Date();
    validUntil.setDate(validUntil.getDate() + 30);

    const predictions: AttritionPredictionDraft[] = referenceProfiles
      .filter(profile => profile.label === 0)
      .map(profile => {
        const neighbors = this.findAttritionNeighbors(profile, comparisonProfiles);
        const riskScore = this.computeAttritionRiskScore(neighbors);
        const confidence = this.computePredictionConfidence(profile, neighbors);
        const factors = this.buildAttritionFactors(profile, neighbors);

        return {
          employeeId: profile.employeeId,
          companyId: scopedCompanyId,
          predictionType: PredictionType.ATTRITION_RISK,
          riskLevel: RiskLevel.VERY_LOW,
          riskScore,
          confidence,
          factors,
          recommendations: this.generateRetentionRecommendations(factors, RiskLevel.VERY_LOW),
          validUntil,
        };
      })
      .sort((left, right) => right.riskScore - left.riskScore);

    predictions.forEach((prediction, index) => {
      const riskLevel = this.rankRiskLevel(index, predictions.length);
      prediction.riskLevel = riskLevel;
      prediction.recommendations = this.generateRetentionRecommendations(
        prediction.factors,
        riskLevel
      );
    });

    // Upsert predictions
    for (const pred of predictions) {
      const existing = await this.prisma.attritionPrediction.findFirst({
        where: {
          employeeId: pred.employeeId,
          predictionType: 'ATTRITION_RISK',
          validUntil: { gte: new Date() },
        },
      });

      if (existing) {
        await this.prisma.attritionPrediction.update({
          where: { id: existing.id },
          data: pred,
        });
      } else {
        await this.prisma.attritionPrediction.create({ data: pred });
      }
    }

    return {
      totalAnalyzed: employees.length,
      predictions: {
        veryHigh: predictions.filter(p => p.riskLevel === 'VERY_HIGH').length,
        high: predictions.filter(p => p.riskLevel === 'HIGH').length,
        medium: predictions.filter(p => p.riskLevel === 'MEDIUM').length,
        low: predictions.filter(p => p.riskLevel === 'LOW').length,
        veryLow: predictions.filter(p => p.riskLevel === 'VERY_LOW').length,
      },
    };
  }

  async getAttritionPredictions(filters: PredictionFilterDto, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const companyId = this.resolveActorCompanyId(actor, filters.companyId);
    const where: Prisma.AttritionPredictionWhereInput = {
      companyId,
      validUntil: { gte: new Date() },
    };
    const riskLevel = this.parseRiskLevel(filters.riskLevel);
    const predictionType = this.parsePredictionType(filters.predictionType);
    if (riskLevel) where.riskLevel = riskLevel;
    if (predictionType) where.predictionType = predictionType;
    if (filters.departmentId) {
      where.employee = { departmentId: filters.departmentId };
    }

    return this.prisma.attritionPrediction.findMany({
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
            dateOfJoining: true,
          },
        },
      },
      orderBy: { riskScore: 'desc' },
    });
  }

  async getAttritionSummary(companyId: string, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const predictions = await this.prisma.attritionPrediction.groupBy({
      by: ['riskLevel'],
      where: {
        companyId: scopedCompanyId,
        validUntil: { gte: new Date() },
        predictionType: 'ATTRITION_RISK',
      },
      _count: true,
    });

    return predictions.map(p => ({ riskLevel: p.riskLevel, count: p._count }));
  }

  async acknowledgePrediction(
    id: string,
    dto: AcknowledgePredictionDto,
    actor: PredictiveActorContext
  ) {
    this.assertAnalyticsAccess(actor);
    const acknowledgedById = this.requireEmployeeId(actor);
    const companyId = this.requireCompanyId(actor);
    const prediction = await this.prisma.attritionPrediction.findUnique({ where: { id } });
    if (!prediction) throw new NotFoundException('Prediction not found');
    if (prediction.companyId !== companyId) {
      throw new ForbiddenException('Cross-company prediction access is not allowed');
    }

    return this.prisma.attritionPrediction.update({
      where: { id },
      data: {
        isAcknowledged: true,
        acknowledgedById,
        acknowledgedAt: new Date(),
        actionTaken: dto.actionTaken,
      },
    });
  }

  // ─── WORKFORCE FORECASTING ─────────────────────────────────────────
  async runWorkforceForecast(companyId: string, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const [departments, recentHires, recentExits, openRequisitions] = await Promise.all([
      this.prisma.department.findMany({
        where: { companyId: scopedCompanyId, isActive: true },
        include: { _count: { select: { employees: true } } },
      }),
      this.prisma.employee.findMany({
        where: {
          companyId: scopedCompanyId,
          dateOfJoining: { gte: sixMonthsAgo },
        },
        select: { departmentId: true, dateOfJoining: true },
      }),
      this.prisma.resignation.findMany({
        where: {
          status: 'ACCEPTED',
          submissionDate: { gte: sixMonthsAgo },
          employee: { companyId: scopedCompanyId },
        },
        select: {
          submissionDate: true,
          approvedLWD: true,
          employee: { select: { departmentId: true } },
        },
      }),
      this.prisma.jobRequisition.findMany({
        where: {
          companyId: scopedCompanyId,
          status: 'OPEN',
        },
        select: {
          departmentId: true,
          positions: true,
        },
      }),
    ]);

    const forecastDate = new Date();
    forecastDate.setMonth(forecastDate.getMonth() + 3);

    const forecasts = departments.map(dept => {
      const currentHeadcount = dept._count.employees;
      const hires = recentHires.filter(row => row.departmentId === dept.id);
      const exits = recentExits.filter(row => row.employee.departmentId === dept.id);
      const openPositions = openRequisitions
        .filter(row => row.departmentId === dept.id)
        .reduce((sum, row) => sum + Number(row.positions || 0), 0);

      const averageMonthlyHires = hires.length / 6;
      const averageMonthlyExits = exits.length / 6;
      const projectedAttrition = Math.max(0, Math.round(averageMonthlyExits * 3));
      const projectedHiring = Math.max(0, Math.round(averageMonthlyHires * 3));
      const demandForecast = currentHeadcount + openPositions;
      const projectedHeadcount = currentHeadcount - projectedAttrition + projectedHiring;
      const supplyGap = demandForecast - projectedHeadcount;

      const hiringRecommendation = {
        immediateHiringNeed: Math.max(0, supplyGap),
        action: supplyGap > 0 ? 'INCREASE_PIPELINE' : 'MAINTAIN_PIPELINE',
      };

      return {
        companyId: scopedCompanyId,
        departmentId: dept.id,
        forecastDate,
        forecastPeriod: 'Q+1',
        currentHeadcount,
        projectedAttrition,
        projectedHiring,
        projectedHeadcount,
        demandForecast,
        supplyGap,
        // hiringRecommendation is not a column on WorkforceForecast; persist it
        // inside the `assumptions` Json field so the create matches the model.
        assumptions: { hiringRecommendation },
        factors: {
          lookbackMonths: 6,
          hiresObserved: hires.length,
          exitsObserved: exits.length,
          averageMonthlyHires: Math.round(averageMonthlyHires * 100) / 100,
          averageMonthlyExits: Math.round(averageMonthlyExits * 100) / 100,
          openPositions,
        },
        // Kept out of the persisted payload (see persisted mapping below);
        // surfaced only in the API response.
        hiringRecommendation,
      };
    });

    await this.prisma.workforceForecast.deleteMany({
      where: { companyId: scopedCompanyId, forecastPeriod: 'Q+1' },
    });

    for (const f of forecasts) {
      // Strip the response-only `hiringRecommendation` field; the model has no
      // such column (it lives inside `assumptions`).
      const { hiringRecommendation: _hiringRecommendation, ...data } = f;
      await this.prisma.workforceForecast.create({ data });
    }

    return {
      totalDepartments: departments.length,
      forecasts: forecasts.map(f => ({
        departmentId: f.departmentId,
        currentHeadcount: f.currentHeadcount,
        projectedHeadcount: f.projectedHeadcount,
        demandForecast: f.demandForecast,
        projectedAttrition: f.projectedAttrition,
        projectedHiring: f.projectedHiring,
        supplyGap: f.supplyGap,
        hiringRecommendation: f.hiringRecommendation,
      })),
    };
  }

  async getWorkforceForecasts(
    companyId: string,
    actor: PredictiveActorContext,
    departmentId?: string
  ) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    return this.prisma.workforceForecast.findMany({
      where: {
        companyId: scopedCompanyId,
        ...(departmentId ? { departmentId } : {}),
      },
      include: {
        department: { select: { id: true, name: true } },
      },
      orderBy: { forecastDate: 'desc' },
      take: 50,
    });
  }

  // ─── PERFORMANCE TRAJECTORY ────────────────────────────────────────
  async getPerformanceTrajectory(companyId: string, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const reviews = await this.prisma.performanceReview.findMany({
      where: {
        employee: { companyId: scopedCompanyId },
        OR: [
          { finalRating: { not: null } },
          { managerRating: { not: null } },
          { selfRating: { not: null } },
        ],
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, departmentId: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Group by employee
    const employeeReviews: Record<string, Array<{ rating: number; date: Date }>> = {};
    for (const r of reviews) {
      const rating = r.finalRating ?? r.managerRating ?? r.selfRating;
      if (rating == null) continue;
      if (!employeeReviews[r.employeeId]) employeeReviews[r.employeeId] = [];
      employeeReviews[r.employeeId].push({
        rating: Number(rating),
        date: r.createdAt,
      });
    }

    const trajectories = Object.entries(employeeReviews)
      .filter(([, revs]) => revs.length >= 2)
      .map(([employeeId, revs]) => {
        const sorted = revs.sort((a, b) => a.date.getTime() - b.date.getTime());
        const latest = sorted[sorted.length - 1].rating;
        const previous = sorted[sorted.length - 2].rating;
        const trend = latest > previous ? 'IMPROVING' : latest < previous ? 'DECLINING' : 'STABLE';

        return { employeeId, latestRating: latest, previousRating: previous, trend };
      });

    return {
      totalWithMultipleReviews: trajectories.length,
      improving: trajectories.filter(t => t.trend === 'IMPROVING').length,
      declining: trajectories.filter(t => t.trend === 'DECLINING').length,
      stable: trajectories.filter(t => t.trend === 'STABLE').length,
      details: trajectories,
    };
  }

  // ─── ABSENTEEISM PATTERNS ──────────────────────────────────────────
  async getAbsenteeismPatterns(companyId: string, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const threeMonthsAgo = new Date();
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

    const absences = await this.prisma.attendance.findMany({
      where: {
        employee: { companyId: scopedCompanyId },
        date: { gte: threeMonthsAgo },
        status: 'ABSENT',
      },
      select: { date: true, employeeId: true },
    });

    // Day of week pattern
    const dayPattern: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    for (const a of absences) {
      dayPattern[a.date.getDay()]++;
    }

    // Employee frequency
    const empAbsence: Record<string, number> = {};
    for (const a of absences) {
      empAbsence[a.employeeId] = (empAbsence[a.employeeId] || 0) + 1;
    }

    const frequentAbsentees = Object.entries(empAbsence)
      .filter(([, count]) => count >= 5)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    return {
      totalAbsences: absences.length,
      dayOfWeekPattern: Object.entries(dayPattern).map(([day, count]) => ({
        day: dayNames[Number(day)],
        count,
      })),
      frequentAbsenteesCount: frequentAbsentees.length,
      peakAbsenceDay:
        dayNames[Number(Object.entries(dayPattern).sort((a, b) => b[1] - a[1])[0]?.[0] || 0)],
    };
  }

  async getEarlyWarningAlerts(companyId: string, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const alerts = await this.prisma.attritionPrediction.findMany({
      where: {
        companyId: scopedCompanyId,
        predictionType: 'ATTRITION_RISK',
        riskLevel: { in: ['HIGH', 'VERY_HIGH'] },
        validUntil: { gte: new Date() },
        isAcknowledged: false,
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            department: { select: { id: true, name: true } },
            designation: { select: { id: true, name: true } },
            reportingManagerId: true,
          },
        },
      },
      orderBy: [{ riskLevel: 'desc' }, { riskScore: 'desc' }],
      take: 50,
    });

    return {
      totalAlerts: alerts.length,
      alerts: alerts.map(alert => ({
        predictionId: alert.id,
        employee: alert.employee,
        severity: alert.riskLevel,
        riskScore: Number(alert.riskScore),
        confidence: Number(alert.confidence),
        factors: alert.factors,
        recommendedActions: alert.recommendations,
        validUntil: alert.validUntil,
      })),
    };
  }

  async getPerformancePredictions(companyId: string, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const reviews = await this.prisma.performanceReview.findMany({
      where: {
        employee: { companyId: scopedCompanyId },
        OR: [
          { finalRating: { not: null } },
          { managerRating: { not: null } },
          { selfRating: { not: null } },
        ],
      },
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
      orderBy: { createdAt: 'desc' },
    });

    const grouped = new Map<
      string,
      {
        employee: (typeof reviews)[number]['employee'];
        ratings: Array<{ rating: number; createdAt: Date }>;
      }
    >();

    for (const review of reviews) {
      const rating = review.finalRating ?? review.managerRating ?? review.selfRating;
      if (rating == null) continue;
      const current = grouped.get(review.employeeId) || {
        employee: review.employee,
        ratings: [],
      };
      current.ratings.push({ rating: Number(rating), createdAt: review.createdAt });
      grouped.set(review.employeeId, current);
    }

    const highPerformers: Array<Record<string, unknown>> = [];
    const developmentNeeds: Array<Record<string, unknown>> = [];

    for (const [employeeId, data] of grouped.entries()) {
      const sorted = data.ratings.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const latest = sorted[0];
      const previous = sorted[1] || null;
      const trajectory = previous
        ? latest.rating > previous.rating
          ? 'IMPROVING'
          : latest.rating < previous.rating
            ? 'DECLINING'
            : 'STABLE'
        : 'INSUFFICIENT_HISTORY';

      if (latest.rating >= 4) {
        highPerformers.push({
          employeeId,
          employee: data.employee,
          latestRating: latest.rating,
          previousRating: previous?.rating ?? null,
          trajectory,
          recommendation:
            trajectory === 'DECLINING'
              ? 'Create targeted retention + coaching plan immediately'
              : 'Accelerate growth path and leadership opportunities',
        });
      }

      if (latest.rating < 3 || trajectory === 'DECLINING') {
        const needAreas = [];
        if (latest.rating < 3) needAreas.push('Core performance improvement');
        if (trajectory === 'DECLINING') needAreas.push('Performance trajectory stabilization');
        if (!needAreas.length) needAreas.push('Role-focused development plan');

        developmentNeeds.push({
          employeeId,
          employee: data.employee,
          latestRating: latest.rating,
          previousRating: previous?.rating ?? null,
          trajectory,
          developmentNeeds: needAreas,
          recommendation:
            'Assign mentor, define 30-60-90 development milestones, and track monthly progress',
        });
      }
    }

    return {
      totalAnalyzed: grouped.size,
      highPerformerIdentification: {
        total: highPerformers.length,
        employees: highPerformers,
      },
      developmentNeedsPrediction: {
        total: developmentNeeds.length,
        employees: developmentNeeds,
      },
    };
  }

  async getWorkforcePlanningInsights(companyId: string, actor: PredictiveActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const forecasts = await this.getWorkforceForecasts(scopedCompanyId, actor);

    const demandForecast = forecasts.reduce((sum, row) => sum + Number(row.demandForecast || 0), 0);
    const projectedSupply = forecasts.reduce(
      (sum, row) => sum + Number(row.projectedHeadcount || 0),
      0
    );
    const projectedAttrition = forecasts.reduce(
      (sum, row) => sum + Number(row.projectedAttrition || 0),
      0
    );
    const projectedHiring = forecasts.reduce(
      (sum, row) => sum + Number(row.projectedHiring || 0),
      0
    );
    const netGap = demandForecast - projectedSupply;

    const byDepartment = forecasts.map(row => {
      const recommendedHiring = Math.max(
        0,
        Number(row.demandForecast || 0) - Number(row.projectedHeadcount || 0)
      );
      return {
        departmentId: row.departmentId,
        departmentName: row.department?.name || 'Unassigned',
        currentHeadcount: Number(row.currentHeadcount || 0),
        demandForecast: Number(row.demandForecast || 0),
        projectedSupply: Number(row.projectedHeadcount || 0),
        projectedAttrition: Number(row.projectedAttrition || 0),
        projectedHiring: Number(row.projectedHiring || 0),
        gap: Number(row.demandForecast || 0) - Number(row.projectedHeadcount || 0),
        hiringRecommendation: {
          recommendedHiring,
          action:
            recommendedHiring > 0
              ? `Open ${recommendedHiring} net new position(s)`
              : 'No net hiring required for the forecast period',
        },
      };
    });

    return {
      period: 'Q+1',
      demandForecasting: {
        totalDemand: demandForecast,
        projectedSupply,
        projectedAttrition,
        projectedHiring,
        netGap,
      },
      supplyAnalysis: byDepartment.map(row => ({
        departmentId: row.departmentId,
        departmentName: row.departmentName,
        currentHeadcount: row.currentHeadcount,
        projectedSupply: row.projectedSupply,
      })),
      gapPrediction: byDepartment.map(row => ({
        departmentId: row.departmentId,
        departmentName: row.departmentName,
        gap: row.gap,
      })),
      hiringRecommendations: byDepartment.map(row => ({
        departmentId: row.departmentId,
        departmentName: row.departmentName,
        recommendedHiring: row.hiringRecommendation.recommendedHiring,
        action: row.hiringRecommendation.action,
      })),
    };
  }

  private buildAttritionProfile(employee: any): AttritionProfile | null {
    if (!employee?.id) {
      return null;
    }

    const anchorDate = employee.isActive
      ? new Date()
      : employee.resignation?.approvedLWD || employee.resignation?.submissionDate || new Date();

    const tenureMonths = employee.dateOfJoining
      ? Math.max(
          0,
          Math.round(
            (anchorDate.getTime() - employee.dateOfJoining.getTime()) /
              (30.4375 * 24 * 60 * 60 * 1000)
          )
        )
      : null;

    const reviews = (employee.performanceReviews || [])
      .filter((review: any) => review.createdAt <= anchorDate)
      .map((review: any) => {
        const rating = review.finalRating ?? review.managerRating ?? review.selfRating;
        return rating == null ? null : { rating: Number(rating), createdAt: review.createdAt };
      })
      .filter(Boolean) as Array<{ rating: number; createdAt: Date }>;

    const latestRating = reviews[0]?.rating ?? null;
    const ratingTrend =
      reviews.length >= 2 ? Math.round((reviews[0].rating - reviews[1].rating) * 100) / 100 : null;

    const moodRows = (employee.moodCheckIns || []).filter((row: any) => row.date <= anchorDate);
    const averageMood =
      moodRows.length > 0
        ? Math.round(
            (moodRows.reduce((sum: number, row: any) => sum + this.moodToScore(row.mood), 0) /
              moodRows.length) *
              10
          ) / 10
        : null;

    const recognitionWindowStart = new Date(anchorDate);
    recognitionWindowStart.setDate(recognitionWindowStart.getDate() - 90);
    const recognitionCount90 = (employee.recognitionsReceived || []).filter(
      (row: any) => row.createdAt >= recognitionWindowStart && row.createdAt <= anchorDate
    ).length;

    const goalRows = (employee.goals || []).filter((goal: any) => goal.startDate <= anchorDate);
    const completedGoals = goalRows.filter(
      (goal: any) =>
        goal.status === 'COMPLETED' || (goal.completedAt && goal.completedAt <= anchorDate)
    ).length;
    const goalCompletionRate =
      goalRows.length > 0 ? Math.round((completedGoals / goalRows.length) * 1000) / 10 : null;

    const attendanceWindowStart = new Date(anchorDate);
    attendanceWindowStart.setDate(attendanceWindowStart.getDate() - 90);
    const attendanceRows = (employee.attendances || []).filter(
      (row: any) => row.date >= attendanceWindowStart && row.date <= anchorDate
    );
    const absenceRate90 =
      attendanceRows.length > 0
        ? Math.round(
            (attendanceRows.filter((row: any) => row.status === 'ABSENT').length /
              attendanceRows.length) *
              1000
          ) / 10
        : null;
    const lateRate90 =
      attendanceRows.length > 0
        ? Math.round(
            (attendanceRows.filter((row: any) => row.isLateArrival).length /
              attendanceRows.length) *
              1000
          ) / 10
        : null;

    return {
      employeeId: employee.id,
      label: employee.isActive ? 0 : 1,
      features: {
        tenureMonths,
        latestRating,
        ratingTrend,
        averageMood,
        recognitionCount90,
        goalCompletionRate,
        absenceRate90,
        lateRate90,
      },
    };
  }

  private findAttritionNeighbors(target: AttritionProfile, profiles: AttritionProfile[]) {
    const candidates = profiles
      .filter(profile => profile.employeeId !== target.employeeId)
      .map(profile => {
        const distance = this.profileDistance(target.features, profile.features);
        return {
          profile,
          distance,
          similarity: 1 / (1 + distance),
        };
      })
      .sort((left, right) => left.distance - right.distance);

    return candidates.slice(0, Math.min(18, Math.max(6, candidates.length)));
  }

  private profileDistance(left: AttritionFeatureVector, right: AttritionFeatureVector) {
    const keys = Object.keys(left) as Array<keyof AttritionFeatureVector>;
    const components: number[] = [];

    for (const key of keys) {
      const leftValue = left[key];
      const rightValue = right[key];
      if (leftValue == null || rightValue == null) {
        continue;
      }

      const range =
        key === 'tenureMonths'
          ? 60
          : key === 'recognitionCount90'
            ? 5
            : key === 'latestRating' || key === 'averageMood'
              ? 5
              : key === 'ratingTrend'
                ? 3
                : 100;

      components.push(Math.abs(leftValue - rightValue) / range);
    }

    if (components.length === 0) {
      return 1;
    }

    return components.reduce((sum, value) => sum + value, 0) / components.length;
  }

  private computeAttritionRiskScore(
    neighbors: Array<{ profile: AttritionProfile; similarity: number }>
  ) {
    if (neighbors.length === 0) {
      return 0;
    }

    const weighted = neighbors.reduce(
      (sum, neighbor) => sum + neighbor.profile.label * neighbor.similarity,
      0
    );
    const totalSimilarity = neighbors.reduce((sum, neighbor) => sum + neighbor.similarity, 0);
    if (totalSimilarity <= 0) {
      return 0;
    }

    return Math.round((weighted / totalSimilarity) * 1000) / 10;
  }

  private computePredictionConfidence(
    profile: AttritionProfile,
    neighbors: Array<{ profile: AttritionProfile; similarity: number }>
  ) {
    const populatedFeatures = Object.values(profile.features).filter(value => value != null).length;
    const featureCoverage = populatedFeatures / Object.keys(profile.features).length;
    const neighborCoverage = neighbors.length / 18;

    return Math.round((40 + featureCoverage * 35 + Math.min(1, neighborCoverage) * 20) * 10) / 10;
  }

  private buildAttritionFactors(
    profile: AttritionProfile,
    neighbors: Array<{ profile: AttritionProfile; similarity: number }>
  ) {
    const attrited = neighbors.filter(neighbor => neighbor.profile.label === 1);
    const retained = neighbors.filter(neighbor => neighbor.profile.label === 0);
    const factors: Record<string, AttritionFactor> = {};

    const featureConfig: Array<{
      key: keyof AttritionFeatureVector;
      label: string;
      higherRiskWhen: 'higher' | 'lower';
    }> = [
      { key: 'tenureMonths', label: 'Tenure', higherRiskWhen: 'lower' },
      { key: 'latestRating', label: 'Performance rating', higherRiskWhen: 'lower' },
      { key: 'ratingTrend', label: 'Performance trend', higherRiskWhen: 'lower' },
      { key: 'averageMood', label: 'Mood trend', higherRiskWhen: 'lower' },
      { key: 'recognitionCount90', label: 'Recognition frequency', higherRiskWhen: 'lower' },
      { key: 'goalCompletionRate', label: 'Goal completion rate', higherRiskWhen: 'lower' },
      { key: 'absenceRate90', label: 'Absence rate', higherRiskWhen: 'higher' },
      { key: 'lateRate90', label: 'Late arrival rate', higherRiskWhen: 'higher' },
    ];

    for (const config of featureConfig) {
      const employeeValue = profile.features[config.key];
      if (employeeValue == null) continue;

      const attritedAverage = this.averageNeighborFeature(attrited, config.key);
      const retainedAverage = this.averageNeighborFeature(retained, config.key);
      if (attritedAverage == null || retainedAverage == null) continue;

      const isRiskAligned =
        config.higherRiskWhen === 'higher'
          ? employeeValue >= (attritedAverage + retainedAverage) / 2
          : employeeValue <= (attritedAverage + retainedAverage) / 2;

      if (!isRiskAligned) continue;

      factors[config.key] = {
        label: config.label,
        employeeValue,
        attritedPeerAverage: attritedAverage,
        retainedPeerAverage: retainedAverage,
        risk: `${config.label} is currently closer to employees who exited than to retained peers.`,
      };
    }

    return factors;
  }

  private averageNeighborFeature(
    neighbors: Array<{ profile: AttritionProfile; similarity: number }>,
    key: keyof AttritionFeatureVector
  ) {
    const rows = neighbors
      .map(neighbor => neighbor.profile.features[key])
      .filter((value): value is number => value != null);
    if (rows.length === 0) {
      return null;
    }
    return Math.round((rows.reduce((sum, value) => sum + value, 0) / rows.length) * 10) / 10;
  }

  private rankRiskLevel(index: number, total: number): RiskLevel {
    if (total <= 1) {
      return RiskLevel.MEDIUM;
    }

    const percentile = index / total;
    if (percentile < 0.1) return RiskLevel.VERY_HIGH;
    if (percentile < 0.25) return RiskLevel.HIGH;
    if (percentile < 0.5) return RiskLevel.MEDIUM;
    if (percentile < 0.75) return RiskLevel.LOW;
    return RiskLevel.VERY_LOW;
  }

  private generateRetentionRecommendations(
    factors: Record<string, AttritionFactor>,
    riskLevel: RiskLevel
  ): string[] {
    const recommendations: string[] = [];

    if (riskLevel === 'VERY_HIGH' || riskLevel === 'HIGH') {
      recommendations.push('Schedule an immediate 1-on-1 with the employee');
      recommendations.push('Review compensation against market benchmarks');
    }

    if (factors.averageMood) {
      recommendations.push('Check in on employee well-being and work-life balance');
      recommendations.push('Consider connecting with EAP (Employee Assistance Program)');
    }

    if (factors.recognitionCount90) {
      recommendations.push('Increase recognition and appreciation for contributions');
      recommendations.push('Nominate for relevant awards or public acknowledgment');
    }

    if (factors.latestRating || factors.ratingTrend) {
      recommendations.push(
        'Review the latest performance and development feedback with the manager'
      );
    }

    if (factors.goalCompletionRate) {
      recommendations.push('Review and realign goals with employee interests');
      recommendations.push('Provide additional resources or mentoring support');
    }

    if (factors.tenureMonths) {
      recommendations.push(
        'Conduct a stay interview focused on role fit, growth, and manager support'
      );
    }

    if (factors.absenceRate90 || factors.lateRate90) {
      recommendations.push(
        'Discuss attendance or workload barriers and document agreed support actions'
      );
    }

    return recommendations;
  }

  private moodToScore(mood: MoodLevel): number {
    switch (mood) {
      case MoodLevel.VERY_HAPPY:
        return 5;
      case MoodLevel.HAPPY:
        return 4;
      case MoodLevel.NEUTRAL:
        return 3;
      case MoodLevel.SAD:
        return 2;
      case MoodLevel.VERY_SAD:
        return 1;
      default:
        return 3;
    }
  }

  private requireEmployeeId(actor: PredictiveActorContext) {
    const employeeId = String(actor.employeeId || '').trim();
    if (!employeeId) {
      throw new BadRequestException(
        'Employee profile is required for predictive analytics operations'
      );
    }
    return employeeId;
  }

  private requireCompanyId(actor: PredictiveActorContext) {
    const companyId = String(actor.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException(
        'Company context is required for predictive analytics operations'
      );
    }
    return companyId;
  }

  private resolveActorCompanyId(actor: PredictiveActorContext, requestedCompanyId?: string) {
    const companyId = this.requireCompanyId(actor);
    const requested = String(requestedCompanyId || '').trim();
    if (requested && requested !== companyId) {
      throw new ForbiddenException('Cross-company predictive analytics access is not allowed');
    }
    return companyId;
  }

  private assertAnalyticsAccess(actor: PredictiveActorContext) {
    if (!this.isAnalyticsRole(actor.roleCode)) {
      throw new ForbiddenException('You do not have access to predictive analytics');
    }
  }

  private isAnalyticsRole(roleCode?: string | null) {
    const normalized = String(roleCode || '')
      .trim()
      .toUpperCase();
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN', 'MANAGER', 'FINANCE_ADMIN'].includes(
      normalized
    );
  }
}
