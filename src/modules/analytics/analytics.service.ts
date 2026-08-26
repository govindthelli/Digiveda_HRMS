import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma';
import { normalizeOptionalCurrencyCode } from '../../common/utils/locale.util';
import { AnalyticsFilterDto } from './dto';
import { MoodLevel, Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  DEFAULT_ATTENDANCE_TIME_ZONE,
  calendarDateInZone,
} from '../../common/utils/calendar-date.util';
import {
  assertRecordInTenant,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger(AnalyticsService.name);

  constructor(private prisma: PrismaService) {}

  // ─── EXECUTIVE DASHBOARD ──────────────────────────────────────────
  async getExecutiveDashboard(filters: AnalyticsFilterDto) {
    const where = this.buildEmployeeWhere(filters);
    const [headcount, hiring, attrition, diversity, costMetrics] = await Promise.all([
      this.getHeadcountSummary(where),
      this.getHiringTrends(filters),
      this.getAttritionTrends(filters),
      this.getDiversityMetrics(where),
      this.getCostMetrics(where),
    ]);

    return { headcount, hiring, attrition, diversity, costMetrics };
  }

  // ─── HEADCOUNT SUMMARY ────────────────────────────────────────────
  async getHeadcountSummary(where: Prisma.EmployeeWhereInput) {
    const [total, active, probation, noticePeriod, onLeave, suspended] = await Promise.all([
      this.prisma.employee.count({ where }),
      this.prisma.employee.count({
        where: { ...where, employmentStatus: 'ACTIVE', isActive: true },
      }),
      this.prisma.employee.count({ where: { ...where, employmentStatus: 'PROBATION' } }),
      this.prisma.employee.count({ where: { ...where, employmentStatus: 'NOTICE_PERIOD' } }),
      this.prisma.employee.count({ where: { ...where, employmentStatus: 'ON_LEAVE' } }),
      this.prisma.employee.count({ where: { ...where, employmentStatus: 'SUSPENDED' } }),
    ]);

    const byType = await this.prisma.employee.groupBy({
      by: ['employmentType'],
      where: { ...where, isActive: true },
      _count: true,
    });

    return { total, active, probation, noticePeriod, onLeave, suspended, byType };
  }

  // ─── HIRING TRENDS ────────────────────────────────────────────────
  async getHiringTrends(filters: AnalyticsFilterDto) {
    const startDate = filters.startDate
      ? new Date(filters.startDate)
      : new Date(new Date().getFullYear(), 0, 1);
    const endDate = filters.endDate ? new Date(filters.endDate) : new Date();

    const hires = await this.prisma.employee.findMany({
      where: {
        ...(filters.companyId ? { companyId: filters.companyId } : {}),
        dateOfJoining: { gte: startDate, lte: endDate },
      },
      select: { dateOfJoining: true, departmentId: true },
    });

    const monthly: Record<string, number> = {};
    for (const hire of hires) {
      if (hire.dateOfJoining) {
        const key = `${hire.dateOfJoining.getFullYear()}-${String(hire.dateOfJoining.getMonth() + 1).padStart(2, '0')}`;
        monthly[key] = (monthly[key] || 0) + 1;
      }
    }

    const openPositions = await this.prisma.jobRequisition.count({
      where: {
        ...(filters.companyId ? { companyId: filters.companyId } : {}),
        status: 'OPEN',
      },
    });

    return {
      totalHires: hires.length,
      monthlyTrend: Object.entries(monthly).map(([month, count]) => ({ month, count })),
      openPositions,
    };
  }

  // ─── ATTRITION TRENDS ─────────────────────────────────────────────
  async getAttritionTrends(filters: AnalyticsFilterDto) {
    const startDate = filters.startDate
      ? new Date(filters.startDate)
      : new Date(new Date().getFullYear(), 0, 1);
    const endDate = filters.endDate ? new Date(filters.endDate) : new Date();

    const resignations = await this.prisma.resignation.findMany({
      where: {
        ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
        submissionDate: { gte: startDate, lte: endDate },
      },
      select: { submissionDate: true, reason: true },
    });

    const totalActive = await this.prisma.employee.count({
      where: {
        ...(filters.companyId ? { companyId: filters.companyId } : {}),
        isActive: true,
      },
    });

    // Raw exits/headcount ratio for the selected window (NOT scaled to a full year).
    const periodAttritionRate =
      totalActive > 0 ? Math.round((resignations.length / totalActive) * 100 * 10) / 10 : 0;

    // Annualize by scaling the period rate to a 365-day basis so partial-year windows are
    // not understated. Guard against absurdly small windows so the factor stays meaningful.
    const windowDays = Math.max(
      1,
      (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)
    );
    const annualizationFactor = 365 / windowDays;
    const annualizedAttritionRate =
      totalActive > 0
        ? Math.round((resignations.length / totalActive) * 100 * annualizationFactor * 10) / 10
        : 0;

    const byReason: Record<string, number> = {};
    for (const r of resignations) {
      const reason = r.reason || 'Unspecified';
      byReason[reason] = (byReason[reason] || 0) + 1;
    }

    return {
      totalExits: resignations.length,
      // `attritionRate` is the period (window) rate; `annualizedAttritionRate` scales it to a
      // 365-day basis. `windowDays` documents the basis for both figures.
      attritionRate: periodAttritionRate,
      annualizedAttritionRate,
      windowDays: Math.round(windowDays * 10) / 10,
      byReason: Object.entries(byReason).map(([reason, count]) => ({ reason, count })),
    };
  }

  // ─── DIVERSITY METRICS ─────────────────────────────────────────────
  async getDiversityMetrics(where: Prisma.EmployeeWhereInput) {
    const activeWhere = { ...where, isActive: true };

    const [byGender, byEmploymentType, totalActive] = await Promise.all([
      this.prisma.employee.groupBy({
        by: ['gender'],
        where: activeWhere,
        _count: true,
      }),
      this.prisma.employee.groupBy({
        by: ['employmentType'],
        where: activeWhere,
        _count: true,
      }),
      this.prisma.employee.count({ where: activeWhere }),
    ]);

    return {
      totalActive,
      genderDistribution: byGender.map(g => ({
        gender: g.gender || 'Not Specified',
        count: g._count,
        percentage: totalActive > 0 ? Math.round((g._count / totalActive) * 100 * 10) / 10 : 0,
      })),
      employmentTypeDistribution: byEmploymentType.map(t => ({
        type: t.employmentType,
        count: t._count,
        percentage: totalActive > 0 ? Math.round((t._count / totalActive) * 100 * 10) / 10 : 0,
      })),
    };
  }

  // ─── COST METRICS ──────────────────────────────────────────────────
  async getCostMetrics(where: Prisma.EmployeeWhereInput) {
    const salaries = await this.prisma.employeeSalary.findMany({
      where: {
        isCurrent: true,
        employee: where,
      },
      select: { annualCTC: true, monthlyGross: true },
    });

    const totalAnnualCost = salaries.reduce((sum, s) => sum + Number(s.annualCTC || 0), 0);
    const totalMonthlyGross = salaries.reduce((sum, s) => sum + Number(s.monthlyGross || 0), 0);

    return {
      totalAnnualPayrollCost: totalAnnualCost,
      totalMonthlyPayrollCost: totalMonthlyGross,
      averageSalary: salaries.length > 0 ? Math.round(totalAnnualCost / salaries.length) : 0,
      headcount: salaries.length,
    };
  }

  // ─── HR OPERATIONS DASHBOARD ───────────────────────────────────────
  async getHrOperationsDashboard(filters: AnalyticsFilterDto) {
    const companyFilter = filters.companyId ? { companyId: filters.companyId } : {};
    const empFilter = filters.companyId ? { employee: { companyId: filters.companyId } } : {};
    const ticketFilter = filters.companyId ? { requester: { companyId: filters.companyId } } : {};

    const [
      pendingLeaves,
      pendingRegularizations,
      pendingWfh,
      pendingLateRequests,
      openTickets,
      pendingOnboardings,
      activeRequisitions,
      pendingExpenses,
      pendingStatutoryRequirements,
      overdueStatutoryRequirements,
      openDataSubjectRequests,
      activeInternalAudits,
      openBreachIncidents,
      highRiskPrivacyAssessments,
    ] = await Promise.all([
      this.prisma.leaveRequest.count({ where: { ...empFilter, status: 'PENDING' } }),
      this.prisma.attendanceRegularization.count({ where: { ...empFilter, status: 'PENDING' } }),
      this.prisma.wfhRequest.count({ where: { ...empFilter, status: 'PENDING' } }),
      this.prisma.lateArrivalRequest.count({ where: { ...empFilter, status: 'PENDING' } }),
      this.prisma.ticket.count({
        where: { ...ticketFilter, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      }),
      this.prisma.onboarding.count({ where: { ...empFilter, status: 'IN_PROGRESS' } }),
      this.prisma.jobRequisition.count({ where: { ...companyFilter, status: 'OPEN' } }),
      this.prisma.expenseClaim.count({ where: { ...empFilter, status: 'SUBMITTED' } }),
      this.prisma.statutoryComplianceRequirement.count({
        where: { ...companyFilter, status: { in: ['PENDING', 'IN_PROGRESS'] } },
      }),
      this.prisma.statutoryComplianceRequirement.count({
        where: { ...companyFilter, status: 'OVERDUE' },
      }),
      this.prisma.dataSubjectRequest.count({
        where: {
          ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
          status: { in: ['OPEN', 'IN_REVIEW'] },
        },
      }),
      this.prisma.internalComplianceAudit.count({
        where: { ...companyFilter, status: { in: ['PLANNED', 'IN_PROGRESS'] } },
      }),
      this.prisma.dataBreachIncident.count({
        where: { ...companyFilter, status: { in: ['OPEN', 'INVESTIGATING', 'CONTAINED'] } },
      }),
      this.prisma.privacyImpactAssessment.count({
        where: {
          ...companyFilter,
          riskLevel: { in: ['HIGH', 'CRITICAL'] },
          status: { in: ['DRAFT', 'IN_REVIEW', 'APPROVED'] },
        },
      }),
    ]);

    return {
      pendingApprovals: {
        leaves: pendingLeaves,
        regularizations: pendingRegularizations,
        wfhRequests: pendingWfh,
        lateRequests: pendingLateRequests,
        expenses: pendingExpenses,
        total:
          pendingLeaves +
          pendingRegularizations +
          pendingWfh +
          pendingLateRequests +
          pendingExpenses,
      },
      operations: {
        openTickets,
        pendingOnboardings,
        activeRequisitions,
      },
      complianceStatus: {
        pendingStatutoryRequirements,
        overdueStatutoryRequirements,
        openDataSubjectRequests,
        activeInternalAudits,
        openBreachIncidents,
        highRiskPrivacyAssessments,
        totalOpenItems:
          pendingStatutoryRequirements +
          overdueStatutoryRequirements +
          openDataSubjectRequests +
          activeInternalAudits +
          openBreachIncidents +
          highRiskPrivacyAssessments,
      },
    };
  }

  // ─── MANAGER DASHBOARD ─────────────────────────────────────────────
  async getManagerDashboard(managerId: string, user?: AuthenticatedUser) {
    // Verify the target manager exists and belongs to the caller's tenant before
    // returning any of the team's PII (names/codes/gender/leave calendar). Without
    // this check, the relation-scoped Employee/Leave/Goal records leak across
    // managers (and tenants) since `managerId` is attacker-controlled.
    const manager = await this.prisma.employee.findUnique({
      where: { id: managerId },
      select: { id: true, companyId: true },
    });
    if (!manager) {
      throw new NotFoundException('Manager not found');
    }
    assertRecordInTenant(resolveTenantScopeCompanyId(user), manager.companyId);

    const directReports = await this.prisma.employee.findMany({
      where: { reportingManagerId: managerId, isActive: true },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        departmentId: true,
        gender: true,
      },
    });

    const employeeIds = directReports.map(e => e.id);
    const teamSize = directReports.length;

    // `attendance.date` is a @db.Date holding UTC midnight of the working day, so the
    // comparison value must be derived the same way. setHours(0,0,0,0) gave the
    // SERVER's midnight, which never matched the stored key in a UTC+ deployment and
    // left "present today" reading zero.
    const today = calendarDateInZone(new Date(), DEFAULT_ATTENDANCE_TIME_ZONE);
    const nextThirtyDays = new Date(today);
    nextThirtyDays.setDate(nextThirtyDays.getDate() + 30);

    const [
      presentToday,
      onLeaveToday,
      pendingLeaves,
      pendingReviews,
      teamGoals,
      completedGoals,
      upcomingLeaves,
    ] = await Promise.all([
      this.prisma.attendance.count({
        where: { employeeId: { in: employeeIds }, date: today, status: 'PRESENT' },
      }),
      this.prisma.leaveRequest.count({
        where: {
          employeeId: { in: employeeIds },
          status: 'APPROVED',
          fromDate: { lte: today },
          toDate: { gte: today },
        },
      }),
      this.prisma.leaveRequest.count({
        where: { employeeId: { in: employeeIds }, status: 'PENDING' },
      }),
      this.prisma.performanceReview.count({
        where: {
          employeeId: { in: employeeIds },
          status: { in: ['SELF_ASSESSMENT', 'MANAGER_ASSESSMENT'] },
        },
      }),
      this.prisma.goal.count({
        where: { employeeId: { in: employeeIds }, status: { in: ['ACTIVE', 'IN_PROGRESS'] } },
      }),
      this.prisma.goal.count({
        where: { employeeId: { in: employeeIds }, status: 'COMPLETED' },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId: { in: employeeIds },
          status: 'APPROVED',
          fromDate: { gte: today, lte: nextThirtyDays },
        },
        select: {
          id: true,
          fromDate: true,
          toDate: true,
          employee: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { fromDate: 'asc' },
        take: 10,
      }),
    ]);

    const genderCounts = directReports.reduce<Record<string, number>>((acc, report) => {
      const key = report.gender || 'NOT_SPECIFIED';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});

    const diversity = Object.entries(genderCounts).map(([gender, count]) => ({
      gender,
      count,
      percentage: teamSize > 0 ? Math.round((count / teamSize) * 1000) / 10 : 0,
    }));

    return {
      teamSize,
      attendance: {
        presentToday,
        onLeaveToday,
        absent: Math.max(0, teamSize - presentToday - onLeaveToday),
      },
      pendingActions: {
        leaveApprovals: pendingLeaves,
        performanceReviews: pendingReviews,
      },
      performanceSummary: {
        activeGoals: teamGoals,
        completedGoals,
        completionRate:
          teamGoals + completedGoals > 0
            ? Math.round((completedGoals / (teamGoals + completedGoals)) * 100)
            : 0,
      },
      leaveCalendar: upcomingLeaves,
      teamDiversity: diversity,
    };
  }

  // ─── PEOPLE ANALYTICS ──────────────────────────────────────────────
  async getPeopleAnalytics(filters: AnalyticsFilterDto) {
    const where = this.buildEmployeeWhere(filters);
    const activeWhere = { ...where, isActive: true };

    const [
      workforceHeadcount,
      tenureDistribution,
      departmentDistribution,
      locationDistribution,
      gradeDistribution,
      ageDistribution,
      spanOfControl,
      diversityMetrics,
      orgHealthIndex,
      timeToProductivity,
      highPerformerRetention,
      internalMobility,
      successionReadiness,
      attendanceHeatMap,
      geoWorkforceDistribution,
    ] = await Promise.all([
      this.getHeadcountSummary(activeWhere),
      this.getTenureDistribution(activeWhere),
      this.getDepartmentDistribution(activeWhere),
      this.getLocationDistribution(activeWhere),
      this.getGradeDistribution(activeWhere),
      this.getAgeDistribution(activeWhere),
      this.getSpanOfControl(activeWhere),
      this.getDiversityMetrics(where),
      this.getOrgHealthIndex(filters),
      this.getTimeToProductivityMetric(filters),
      this.getHighPerformerRetentionMetric(filters),
      this.getInternalMobilityMetric(filters),
      this.getSuccessionReadinessMetric(filters),
      this.getAttendanceHeatMap(filters),
      this.getGeoWorkforceDistribution(activeWhere),
    ]);

    const financialMetrics = await this.getPeopleFinancialMetrics(
      filters,
      workforceHeadcount.active
    );

    return {
      tenureDistribution,
      departmentDistribution,
      locationDistribution,
      gradeDistribution,
      ageDistribution,
      spanOfControl,
      workforceMetrics: {
        headcountAnalytics: workforceHeadcount,
        demographics: {
          ageDistribution,
          tenureDistribution,
          departmentDistribution,
          locationDistribution,
          gradeDistribution,
        },
        diversityInclusion: diversityMetrics,
        spanOfControl,
        orgHealthIndex,
      },
      talentMetrics: {
        timeToProductivity,
        highPerformerRetention,
        internalMobility,
        successionReadiness,
      },
      financialMetrics,
      visualizations: {
        chartsAndGraphs: {
          ageDistribution,
          tenureDistribution,
          diversity: diversityMetrics.genderDistribution || [],
        },
        comparisonCharts: {
          departmentDistribution,
          gradeDistribution,
          locationDistribution,
        },
        trendLines: {
          orgHealthScore: orgHealthIndex?.score ?? null,
        },
        heatMap: attendanceHeatMap,
        geo: geoWorkforceDistribution,
      },
    };
  }

  // ─── ATTENDANCE ANALYTICS ──────────────────────────────────────────
  async getAttendanceAnalytics(filters: AnalyticsFilterDto) {
    const startDate = filters.startDate
      ? new Date(filters.startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const endDate = filters.endDate ? new Date(filters.endDate) : new Date();

    const attendanceWhere: Record<string, unknown> = {
      date: { gte: startDate, lte: endDate },
      ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
    };

    const [byStatus, lateCount, wfhCount, totalRecords] = await Promise.all([
      this.prisma.attendance.groupBy({
        by: ['status'],
        where: attendanceWhere,
        _count: true,
      }),
      this.prisma.attendance.count({ where: { ...attendanceWhere, isLateArrival: true } }),
      this.prisma.attendance.count({ where: { ...attendanceWhere, status: 'WFH' } }),
      this.prisma.attendance.count({ where: attendanceWhere }),
    ]);

    const avgHours = await this.prisma.attendance.aggregate({
      where: { ...attendanceWhere, totalWorkingMinutes: { not: null } },
      _avg: { totalWorkingMinutes: true },
    });

    const avgMinutes = avgHours._avg.totalWorkingMinutes
      ? Number(avgHours._avg.totalWorkingMinutes)
      : 0;

    return {
      totalRecords,
      statusBreakdown: byStatus.map(s => ({ status: s.status, count: s._count })),
      lateArrivals: lateCount,
      wfhDays: wfhCount,
      averageWorkingHours: avgMinutes > 0 ? Math.round((avgMinutes / 60) * 10) / 10 : 0,
    };
  }

  // ─── LEAVE ANALYTICS ───────────────────────────────────────────────
  async getLeaveAnalytics(filters: AnalyticsFilterDto) {
    const empFilter = filters.companyId ? { employee: { companyId: filters.companyId } } : {};
    const startDate = filters.startDate
      ? new Date(filters.startDate)
      : new Date(new Date().getFullYear(), 0, 1);
    const endDate = filters.endDate ? new Date(filters.endDate) : new Date();

    // Overlap predicate: include any leave whose span intersects the window, i.e. it starts on
    // or before the window end AND ends on or after the window start. Using strict containment
    // (fromDate >= start AND toDate <= end) would drop boundary-spanning leaves and undercount.
    const leaveWhere = {
      ...empFilter,
      fromDate: { lte: endDate },
      toDate: { gte: startDate },
    };

    const [totalRequests, byStatus, byType, avgDuration] = await Promise.all([
      this.prisma.leaveRequest.count({ where: leaveWhere }),
      this.prisma.leaveRequest.groupBy({
        by: ['status'],
        where: leaveWhere,
        _count: true,
      }),
      this.prisma.leaveRequest.groupBy({
        by: ['leaveTypeId'],
        where: { ...leaveWhere, status: 'APPROVED' },
        _count: true,
        _sum: { totalDays: true },
      }),
      this.prisma.leaveRequest.aggregate({
        where: { ...leaveWhere, status: 'APPROVED' },
        _avg: { totalDays: true },
      }),
    ]);

    return {
      totalRequests,
      statusBreakdown: byStatus.map(s => ({ status: s.status, count: s._count })),
      byLeaveType: byType.map(t => ({
        leaveTypeId: t.leaveTypeId,
        count: t._count,
        totalDays: Number(t._sum.totalDays || 0),
      })),
      averageLeaveDuration: avgDuration._avg.totalDays
        ? Math.round(Number(avgDuration._avg.totalDays) * 10) / 10
        : 0,
    };
  }

  // ─── PAYROLL ANALYTICS ─────────────────────────────────────────────
  async getPayrollAnalytics(filters: AnalyticsFilterDto) {
    const companyFilter = filters.companyId ? { companyId: filters.companyId } : {};

    const payrollRuns = await this.prisma.payrollRun.findMany({
      where: {
        ...companyFilter,
        status: { in: ['PROCESSED', 'APPROVED', 'PAID'] },
      },
      select: {
        month: true,
        year: true,
        totalGross: true,
        totalNet: true,
        totalDeductions: true,
        totalEmployees: true,
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      take: 12,
    });

    const totalPayroll = payrollRuns.reduce((sum, r) => sum + Number(r.totalNet || 0), 0);

    return {
      recentPayrollRuns: payrollRuns.reverse(),
      totalPayrollCost: totalPayroll,
      averageMonthlyPayroll:
        payrollRuns.length > 0 ? Math.round(totalPayroll / payrollRuns.length) : 0,
    };
  }

  // ─── RECRUITMENT ANALYTICS ──────────────────────────────────────────
  async getRecruitmentAnalytics(filters: AnalyticsFilterDto) {
    const requisitionWhere = filters.companyId ? { companyId: filters.companyId } : undefined;
    const applicationWhere = filters.companyId
      ? { requisition: { companyId: filters.companyId } }
      : undefined;
    const offerWhere = filters.companyId
      ? { application: { requisition: { companyId: filters.companyId } } }
      : undefined;

    const [requisitions, applications, offers, interviews] = await Promise.all([
      this.prisma.jobRequisition.findMany({
        where: requisitionWhere,
        select: {
          id: true,
          requesterId: true,
          status: true,
          createdAt: true,
          closedAt: true,
        },
      }),
      this.prisma.jobApplication.findMany({
        where: applicationWhere,
        select: {
          id: true,
          stage: true,
          status: true,
          createdAt: true,
          hiredAt: true,
          candidate: { select: { source: true, gender: true } },
          requisition: { select: { requesterId: true } },
        },
      }),
      this.prisma.offer.findMany({
        where: offerWhere,
        select: {
          id: true,
          status: true,
          ctc: true,
          candidateExperienceScore: true,
          createdAt: true,
          respondedAt: true,
          application: {
            select: {
              candidate: { select: { source: true, gender: true } },
              requisition: { select: { requesterId: true } },
            },
          },
        },
      }),
      this.prisma.interview.findMany({
        where: filters.companyId
          ? { application: { requisition: { companyId: filters.companyId } } }
          : undefined,
        select: {
          id: true,
          status: true,
          applicationId: true,
        },
      }),
    ]);

    const openRequisitions = requisitions.filter(r => r.status === 'OPEN').length;
    const totalApplications = applications.length;

    const closedRequisitions = requisitions.filter(r => Boolean(r.closedAt));
    const totalTimeToFillDays = closedRequisitions.reduce((sum, requisition) => {
      if (!requisition.closedAt) return sum;
      return (
        sum +
        (requisition.closedAt.getTime() - requisition.createdAt.getTime()) / (1000 * 60 * 60 * 24)
      );
    }, 0);
    const timeToFill =
      closedRequisitions.length > 0
        ? Math.round((totalTimeToFillDays / closedRequisitions.length) * 10) / 10
        : 0;

    const hiredApplications = applications.filter(application => application.hiredAt);
    const totalTimeToHireDays = hiredApplications.reduce((sum, application) => {
      if (!application.hiredAt) return sum;
      return (
        sum +
        (application.hiredAt.getTime() - application.createdAt.getTime()) / (1000 * 60 * 60 * 24)
      );
    }, 0);
    const timeToHire =
      hiredApplications.length > 0
        ? Math.round((totalTimeToHireDays / hiredApplications.length) * 10) / 10
        : 0;

    const offersExtended = offers.filter(offer =>
      ['SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'].includes(offer.status)
    ).length;
    const offersAccepted = offers.filter(offer => offer.status === 'ACCEPTED').length;

    const acceptedOffers = offers.filter(offer => offer.status === 'ACCEPTED');
    const totalAcceptedCompensation = acceptedOffers.reduce(
      (sum, offer) => sum + Number(offer.ctc || 0),
      0
    );
    const costPerHire =
      acceptedOffers.length > 0 ? Math.round(totalAcceptedCompensation / acceptedOffers.length) : 0;

    const stageCounts = applications.reduce<Record<string, number>>((acc, application) => {
      acc[application.stage] = (acc[application.stage] || 0) + 1;
      return acc;
    }, {});

    const sourceStats = new Map<
      string,
      { applications: number; hires: number; acceptedOffers: number; totalCost: number }
    >();
    for (const application of applications) {
      const source = application.candidate.source || 'UNKNOWN';
      const row = sourceStats.get(source) || {
        applications: 0,
        hires: 0,
        acceptedOffers: 0,
        totalCost: 0,
      };
      row.applications += 1;
      if (application.status === 'HIRED') row.hires += 1;
      sourceStats.set(source, row);
    }
    for (const offer of acceptedOffers) {
      const source = offer.application.candidate.source || 'UNKNOWN';
      const row = sourceStats.get(source) || {
        applications: 0,
        hires: 0,
        acceptedOffers: 0,
        totalCost: 0,
      };
      row.acceptedOffers += 1;
      row.totalCost += Number(offer.ctc || 0);
      sourceStats.set(source, row);
    }

    const sourceEffectiveness = Array.from(sourceStats.entries()).map(([source, row]) => ({
      source,
      applications: row.applications,
      hires: row.hires,
      acceptedOffers: row.acceptedOffers,
      conversionRate: row.applications > 0 ? Math.round((row.hires / row.applications) * 100) : 0,
      roiCostPerHire: row.hires > 0 ? Math.round(row.totalCost / row.hires) : 0,
    }));

    const completedInterviews = interviews.filter(
      interview => interview.status === 'COMPLETED'
    ).length;
    const interviewToOfferRatio =
      offersExtended > 0 ? Math.round((completedInterviews / offersExtended) * 100) / 100 : 0;

    const experienceScores = offers
      .map(offer => Number(offer.candidateExperienceScore || 0))
      .filter(score => score > 0);
    const candidateExperienceScore =
      experienceScores.length > 0
        ? Math.round((experienceScores.reduce((a, b) => a + b, 0) / experienceScores.length) * 10) /
          10
        : 0;

    const hiredGender = applications
      .filter(application => application.status === 'HIRED')
      .reduce<Record<string, number>>((acc, application) => {
        const key = application.candidate.gender || 'NOT_SPECIFIED';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {});

    const recruiterPerformance = requisitions.reduce<
      Record<string, { requisitions: number; closed: number }>
    >((acc, requisition) => {
      const key = requisition.requesterId || 'UNASSIGNED';
      const row = acc[key] || { requisitions: 0, closed: 0 };
      row.requisitions += 1;
      if (requisition.status === 'CLOSED') row.closed += 1;
      acc[key] = row;
      return acc;
    }, {});

    const hiringManagerSatisfaction = Object.entries(
      offers.reduce<Record<string, { totalScore: number; count: number }>>((acc, offer) => {
        const managerId = offer.application.requisition.requesterId || 'UNASSIGNED';
        const score = Number(offer.candidateExperienceScore || 0);
        const row = acc[managerId] || { totalScore: 0, count: 0 };
        if (score > 0) {
          row.totalScore += score;
          row.count += 1;
        }
        acc[managerId] = row;
        return acc;
      }, {})
    ).map(([managerId, row]) => ({
      managerId,
      averageScore: row.count > 0 ? Math.round((row.totalScore / row.count) * 10) / 10 : 0,
      responses: row.count,
    }));

    return {
      metrics: {
        openRequisitions,
        totalApplications,
        timeToFill,
        timeToHire,
        costPerHire,
        offerAcceptanceRate:
          offersExtended > 0 ? Math.round((offersAccepted / offersExtended) * 100) : 0,
        interviewToOfferRatio,
        candidateExperienceScore,
        diversityMetrics: hiredGender,
      },
      reports: {
        recruitmentFunnel: Object.entries(stageCounts).map(([stage, count]) => ({ stage, count })),
        pipelineAnalysis: Object.entries(stageCounts).map(([stage, count]) => ({ stage, count })),
        recruiterPerformance: Object.entries(recruiterPerformance).map(([recruiterId, row]) => ({
          recruiterId,
          requisitions: row.requisitions,
          closedRequisitions: row.closed,
          closureRate: row.requisitions > 0 ? Math.round((row.closed / row.requisitions) * 100) : 0,
        })),
        hiringManagerSatisfaction,
        sourceEffectiveness,
        sourceRoi: sourceEffectiveness.map(row => ({
          source: row.source,
          hires: row.hires,
          costPerHire: row.roiCostPerHire,
        })),
      },
    };
  }

  async captureRecruitmentSnapshot(companyId: string, snapshotDate?: string) {
    const date = snapshotDate ? new Date(snapshotDate) : new Date();
    date.setHours(0, 0, 0, 0);

    const data = await this.getRecruitmentAnalytics({ companyId });

    await this.prisma.recruitmentMetricSnapshot.upsert({
      where: { companyId_snapshotDate: { companyId, snapshotDate: date } },
      update: {
        metrics: data.metrics as Prisma.InputJsonValue,
        reports: data.reports as Prisma.InputJsonValue,
      },
      create: {
        companyId,
        snapshotDate: date,
        metrics: data.metrics as Prisma.InputJsonValue,
        reports: data.reports as Prisma.InputJsonValue,
      },
    });

    return { companyId, snapshotDate: date, captured: true };
  }

  /**
   * Daily capture of the recruitment metric snapshot for every active company so the
   * historical recruitment-trend read endpoint (getRecruitmentSnapshots) has real data.
   */
  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async captureDailyRecruitmentSnapshots() {
    const companies = await this.prisma.company.findMany({
      select: { id: true },
    });
    for (const company of companies) {
      try {
        await this.captureRecruitmentSnapshot(company.id);
      } catch (error) {
        this.logger.warn(
          `Failed to capture recruitment snapshot for company ${company.id}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
  }

  async getRecruitmentSnapshots(companyId: string, startDate: string, endDate: string) {
    return this.prisma.recruitmentMetricSnapshot.findMany({
      where: {
        companyId,
        snapshotDate: {
          gte: new Date(startDate),
          lte: new Date(endDate),
        },
      },
      orderBy: { snapshotDate: 'asc' },
    });
  }

  // ─── PERFORMANCE ANALYTICS ──────────────────────────────────────────
  async getPerformanceAnalytics(filters: AnalyticsFilterDto) {
    const empFilter = filters.companyId ? { employee: { companyId: filters.companyId } } : {};

    const [totalGoals, goalsByStatus, reviewsByStatus, activePips] = await Promise.all([
      this.prisma.goal.count({ where: empFilter }),
      this.prisma.goal.groupBy({ by: ['status'], where: empFilter, _count: true }),
      this.prisma.performanceReview.groupBy({ by: ['status'], where: empFilter, _count: true }),
      this.prisma.pIP.count({ where: { ...empFilter, status: 'ACTIVE' } }),
    ]);

    return {
      totalGoals,
      goalsByStatus: goalsByStatus.map(g => ({ status: g.status, count: g._count })),
      reviewsByStatus: reviewsByStatus.map(r => ({ status: r.status, count: r._count })),
      activePips,
    };
  }

  // ─── ENGAGEMENT ANALYTICS ──────────────────────────────────────────
  async getEngagementAnalytics(filters: AnalyticsFilterDto) {
    const employeeFilter = filters.companyId
      ? { employee: { companyId: filters.companyId } }
      : undefined;
    const giverFilter = filters.companyId ? { giver: { companyId: filters.companyId } } : {};

    const [totalRecognitions, totalSurveys, moods, totalIdeas] = await Promise.all([
      this.prisma.recognition.count({ where: giverFilter }),
      this.prisma.survey.count({ where: { status: 'ACTIVE' } }),
      this.prisma.moodCheckIn.findMany({
        where: employeeFilter,
        orderBy: { date: 'desc' },
        take: 200,
        select: { date: true, mood: true },
      }),
      this.prisma.idea.count({
        where: filters.companyId ? { author: { companyId: filters.companyId } } : undefined,
      }),
    ]);

    const moodBuckets = new Map<string, { total: number; count: number; date: Date }>();
    for (const mood of moods) {
      const key = mood.date.toISOString().split('T')[0];
      const score = this.moodToScore(mood.mood);
      const entry = moodBuckets.get(key) ?? { total: 0, count: 0, date: mood.date };
      entry.total += score;
      entry.count += 1;
      moodBuckets.set(key, entry);
    }

    const moodTrend = Array.from(moodBuckets.values())
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .slice(-30)
      .map(entry => ({
        date: entry.date,
        averageRating: entry.count > 0 ? Math.round((entry.total / entry.count) * 10) / 10 : 0,
        responses: entry.count,
      }));

    const moodAverage =
      moods.length > 0
        ? moods.reduce((sum, item) => sum + this.moodToScore(item.mood), 0) / moods.length
        : 0;

    return {
      totalRecognitions,
      activeSurveys: totalSurveys,
      averageMoodRating: moodAverage > 0 ? Math.round(moodAverage * 10) / 10 : 0,
      totalIdeas,
      moodTrend,
    };
  }

  // ─── SNAPSHOT (for historical tracking) ────────────────────────────
  async captureSnapshot(companyId: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const where = { companyId };
    const [headcount, costMetrics] = await Promise.all([
      this.getHeadcountSummary(where),
      this.getCostMetrics(where),
    ]);

    await this.prisma.analyticsSnapshot.upsert({
      where: {
        companyId_snapshotDate_category: {
          companyId,
          snapshotDate: today,
          category: 'DAILY_SUMMARY',
        },
      },
      update: { metrics: { headcount, costMetrics } as Prisma.InputJsonValue },
      create: {
        companyId,
        snapshotDate: today,
        category: 'DAILY_SUMMARY',
        metrics: { headcount, costMetrics } as Prisma.InputJsonValue,
      },
    });

    return { success: true, snapshotDate: today };
  }

  async getHistoricalSnapshots(
    companyId: string,
    category: string,
    startDate: string,
    endDate: string
  ) {
    return this.prisma.analyticsSnapshot.findMany({
      where: {
        companyId,
        category,
        snapshotDate: { gte: new Date(startDate), lte: new Date(endDate) },
      },
      orderBy: { snapshotDate: 'asc' },
    });
  }

  // ─── PRIVATE HELPERS ───────────────────────────────────────────────
  private buildEmployeeWhere(filters: AnalyticsFilterDto): Prisma.EmployeeWhereInput {
    const where: Prisma.EmployeeWhereInput = {};
    if (filters.companyId) where.companyId = filters.companyId;
    if (filters.departmentId) where.departmentId = filters.departmentId;
    if (filters.locationId) where.locationId = filters.locationId;
    return where;
  }

  private async getTenureDistribution(where: Prisma.EmployeeWhereInput) {
    const employees = await this.prisma.employee.findMany({
      where,
      select: { dateOfJoining: true },
    });

    const now = new Date();
    const buckets: Record<string, number> = {
      '<1 year': 0,
      '1-2 years': 0,
      '2-5 years': 0,
      '5-10 years': 0,
      '10+ years': 0,
    };

    for (const emp of employees) {
      if (!emp.dateOfJoining) continue;
      const years = (now.getTime() - emp.dateOfJoining.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
      if (years < 1) buckets['<1 year']++;
      else if (years < 2) buckets['1-2 years']++;
      else if (years < 5) buckets['2-5 years']++;
      else if (years < 10) buckets['5-10 years']++;
      else buckets['10+ years']++;
    }

    return Object.entries(buckets).map(([range, count]) => ({ range, count }));
  }

  private async getDepartmentDistribution(where: Prisma.EmployeeWhereInput) {
    const result = await this.prisma.employee.groupBy({
      by: ['departmentId'],
      where,
      _count: true,
    });

    const deptIds = result.filter(r => r.departmentId).map(r => r.departmentId!);
    const departments = await this.prisma.department.findMany({
      where: { id: { in: deptIds } },
      select: { id: true, name: true },
    });

    const deptMap = new Map(departments.map(d => [d.id, d.name]));

    return result.map(r => ({
      departmentId: r.departmentId,
      department: r.departmentId ? deptMap.get(r.departmentId) || 'Unknown' : 'Unassigned',
      count: r._count,
    }));
  }

  private async getLocationDistribution(where: Prisma.EmployeeWhereInput) {
    const result = await this.prisma.employee.groupBy({
      by: ['locationId'],
      where,
      _count: true,
    });

    const locIds = result.filter(r => r.locationId).map(r => r.locationId!);
    const locations = await this.prisma.location.findMany({
      where: { id: { in: locIds } },
      select: { id: true, name: true },
    });

    const locMap = new Map(locations.map(l => [l.id, l.name]));

    return result.map(r => ({
      locationId: r.locationId,
      location: r.locationId ? locMap.get(r.locationId) || 'Unknown' : 'Unassigned',
      count: r._count,
    }));
  }

  private async getGradeDistribution(where: Prisma.EmployeeWhereInput) {
    const result = await this.prisma.employee.groupBy({
      by: ['gradeId'],
      where,
      _count: true,
    });

    const gradeIds = result.filter(r => r.gradeId).map(r => r.gradeId!);
    const grades = await this.prisma.grade.findMany({
      where: { id: { in: gradeIds } },
      select: { id: true, name: true },
    });

    const gradeMap = new Map(grades.map(g => [g.id, g.name]));

    return result.map(r => ({
      gradeId: r.gradeId,
      grade: r.gradeId ? gradeMap.get(r.gradeId) || 'Unknown' : 'Unassigned',
      count: r._count,
    }));
  }

  private async getAgeDistribution(where: Prisma.EmployeeWhereInput) {
    const employees = await this.prisma.employee.findMany({
      where,
      select: { dateOfBirth: true },
    });

    const now = new Date();
    const buckets: Record<string, number> = {
      '<25': 0,
      '25-30': 0,
      '30-35': 0,
      '35-40': 0,
      '40-50': 0,
      '50+': 0,
    };

    for (const emp of employees) {
      if (!emp.dateOfBirth) continue;
      const age = (now.getTime() - emp.dateOfBirth.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
      if (age < 25) buckets['<25']++;
      else if (age < 30) buckets['25-30']++;
      else if (age < 35) buckets['30-35']++;
      else if (age < 40) buckets['35-40']++;
      else if (age < 50) buckets['40-50']++;
      else buckets['50+']++;
    }

    return Object.entries(buckets).map(([range, count]) => ({ range, count }));
  }

  private async getSpanOfControl(where: Prisma.EmployeeWhereInput) {
    const managers = await this.prisma.employee.findMany({
      where: { ...where, reportees: { some: {} } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        _count: { select: { reportees: true } },
      },
    });

    const spans = managers.map(m => m._count.reportees);
    const avgSpan =
      spans.length > 0
        ? Math.round((spans.reduce((a, b) => a + b, 0) / spans.length) * 10) / 10
        : 0;

    return {
      totalManagers: managers.length,
      averageSpanOfControl: avgSpan,
      maxSpan: spans.length > 0 ? Math.max(...spans) : 0,
      minSpan: spans.length > 0 ? Math.min(...spans) : 0,
    };
  }

  private async getOrgHealthIndex(filters: AnalyticsFilterDto) {
    const [attrition, engagement, goalStats, attendanceStats] = await Promise.all([
      this.getAttritionTrends(filters),
      this.getEngagementAnalytics(filters),
      this.prisma.goal.groupBy({
        by: ['status'],
        where: filters.companyId ? { employee: { companyId: filters.companyId } } : undefined,
        _count: true,
      }),
      this.prisma.attendance.groupBy({
        by: ['status'],
        where: {
          ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
          date: {
            gte: (() => {
              const date = new Date();
              date.setDate(date.getDate() - 30);
              return date;
            })(),
          },
        },
        _count: true,
      }),
    ]);

    const completedGoals = goalStats
      .filter(row => row.status === 'COMPLETED')
      .reduce((sum, row) => sum + row._count, 0);
    const totalGoals = goalStats.reduce((sum, row) => sum + row._count, 0);
    const goalExecutionScore = totalGoals > 0 ? (completedGoals / totalGoals) * 100 : 0;

    const presentCount = attendanceStats
      .filter(row => row.status === 'PRESENT')
      .reduce((sum, row) => sum + row._count, 0);
    const totalAttendance = attendanceStats.reduce((sum, row) => sum + row._count, 0);
    const attendanceScore = totalAttendance > 0 ? (presentCount / totalAttendance) * 100 : 0;

    const retentionScore = Math.max(0, Math.min(100, 100 - Number(attrition.attritionRate || 0)));
    const engagementScore = Math.max(
      0,
      Math.min(100, (Number(engagement.averageMoodRating || 0) / 5) * 100)
    );

    const weightedScore =
      Math.round(
        (retentionScore * 0.35 +
          engagementScore * 0.25 +
          goalExecutionScore * 0.2 +
          attendanceScore * 0.2) *
          10
      ) / 10;

    return {
      score: weightedScore,
      scale: '0-100',
      components: {
        retentionScore: Math.round(retentionScore * 10) / 10,
        engagementScore: Math.round(engagementScore * 10) / 10,
        goalExecutionScore: Math.round(goalExecutionScore * 10) / 10,
        attendanceScore: Math.round(attendanceScore * 10) / 10,
      },
      formula: 'Retention(35%) + Engagement(25%) + GoalExecution(20%) + Attendance(20%)',
    };
  }

  private async getTimeToProductivityMetric(filters: AnalyticsFilterDto) {
    const eighteenMonthsAgo = new Date();
    eighteenMonthsAgo.setMonth(eighteenMonthsAgo.getMonth() - 18);

    const employees = await this.prisma.employee.findMany({
      where: {
        ...(filters.companyId ? { companyId: filters.companyId } : {}),
        isActive: true,
        dateOfJoining: { not: null, gte: eighteenMonthsAgo },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        dateOfJoining: true,
        goals: {
          where: { status: 'COMPLETED', completedAt: { not: null } },
          select: { completedAt: true },
          orderBy: { completedAt: 'asc' },
          take: 1,
        },
        performanceReviews: {
          where: {
            OR: [
              { finalRating: { not: null } },
              { managerRating: { not: null } },
              { selfRating: { not: null } },
            ],
          },
          select: { createdAt: true, finalRating: true, managerRating: true, selfRating: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    const productivityDays: number[] = [];
    for (const employee of employees) {
      if (!employee.dateOfJoining) continue;

      const firstGoalDate = employee.goals[0]?.completedAt || null;
      const firstGoodReviewDate =
        employee.performanceReviews.find(review => {
          const rating = review.finalRating ?? review.managerRating ?? review.selfRating;
          return rating != null && Number(rating) >= 3.5;
        })?.createdAt || null;

      const candidateDates = [firstGoalDate, firstGoodReviewDate].filter((value): value is Date =>
        Boolean(value)
      );
      if (!candidateDates.length) continue;

      const productivityDate = candidateDates.sort((a, b) => a.getTime() - b.getTime())[0];
      const days =
        (productivityDate.getTime() - employee.dateOfJoining.getTime()) / (1000 * 60 * 60 * 24);
      if (days >= 0) {
        productivityDays.push(days);
      }
    }

    if (productivityDays.length === 0) {
      return {
        averageDays: null,
        medianDays: null,
        measuredEmployees: 0,
        analyzedEmployees: employees.length,
      };
    }

    const sorted = [...productivityDays].sort((a, b) => a - b);
    const average =
      productivityDays.reduce((sum, value) => sum + value, 0) / productivityDays.length;
    const median =
      sorted.length % 2 === 1
        ? sorted[(sorted.length - 1) / 2]
        : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;

    return {
      averageDays: Math.round(average * 10) / 10,
      medianDays: Math.round(median * 10) / 10,
      measuredEmployees: productivityDays.length,
      analyzedEmployees: employees.length,
    };
  }

  private async getHighPerformerRetentionMetric(filters: AnalyticsFilterDto) {
    const reviews = await this.prisma.performanceReview.findMany({
      where: {
        ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
        OR: [
          { finalRating: { not: null } },
          { managerRating: { not: null } },
          { selfRating: { not: null } },
        ],
      },
      select: {
        employeeId: true,
        createdAt: true,
        finalRating: true,
        managerRating: true,
        selfRating: true,
        employee: { select: { isActive: true, employmentStatus: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const latestByEmployee = new Map<
      string,
      {
        rating: number;
        isActive: boolean;
        employmentStatus: string;
      }
    >();

    for (const review of reviews) {
      if (latestByEmployee.has(review.employeeId)) continue;
      const rating = review.finalRating ?? review.managerRating ?? review.selfRating;
      if (rating == null) continue;
      latestByEmployee.set(review.employeeId, {
        rating: Number(rating),
        isActive: Boolean(review.employee?.isActive),
        employmentStatus: String(review.employee?.employmentStatus || ''),
      });
    }

    const highPerformers = Array.from(latestByEmployee.values()).filter(row => row.rating >= 4);
    const retained = highPerformers.filter(
      row => row.isActive && !['TERMINATED', 'RESIGNED'].includes(row.employmentStatus)
    );

    return {
      totalHighPerformers: highPerformers.length,
      retainedHighPerformers: retained.length,
      retentionRate:
        highPerformers.length > 0
          ? Math.round((retained.length / highPerformers.length) * 1000) / 10
          : 0,
    };
  }

  private async getInternalMobilityMetric(filters: AnalyticsFilterDto) {
    const twelveMonthsAgo = new Date();
    twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);

    const [mobilityEvents, activeHeadcount] = await Promise.all([
      this.prisma.employeeLifecycleEvent.count({
        where: {
          ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
          approvalStatus: 'APPROVED',
          eventType: { in: ['PROMOTION', 'TRANSFER', 'ROLE_CHANGE', 'REDESIGNATION'] },
          effectiveDate: { gte: twelveMonthsAgo },
        },
      }),
      this.prisma.employee.count({
        where: {
          ...(filters.companyId ? { companyId: filters.companyId } : {}),
          isActive: true,
        },
      }),
    ]);

    return {
      mobilityEvents,
      periodMonths: 12,
      mobilityRate:
        activeHeadcount > 0 ? Math.round((mobilityEvents / activeHeadcount) * 1000) / 10 : 0,
    };
  }

  private async getSuccessionReadinessMetric(filters: AnalyticsFilterDto) {
    const plans = await this.prisma.successionPlan.groupBy({
      by: ['readiness'],
      where: {
        ...(filters.companyId ? { companyId: filters.companyId } : {}),
        isActive: true,
      },
      _count: true,
    });

    const weightMap: Record<string, number> = {
      READY_NOW: 100,
      READY_1_2_YEARS: 60,
      READY_3_PLUS_YEARS: 25,
    };

    const total = plans.reduce((sum, row) => sum + row._count, 0);
    const weighted = plans.reduce(
      (sum, row) => sum + (weightMap[row.readiness] || 0) * row._count,
      0
    );

    return {
      totalCriticalPositionsTracked: total,
      readinessIndex: total > 0 ? Math.round((weighted / total) * 10) / 10 : 0,
      distribution: plans.map(row => ({
        readiness: row.readiness,
        count: row._count,
      })),
    };
  }

  private async getPeopleFinancialMetrics(filters: AnalyticsFilterDto, activeHeadcount: number) {
    const [recruitment, trainingRoi, leaveLiability, company] = await Promise.all([
      this.getRecruitmentAnalytics(filters),
      this.getTrainingRoiMetric(filters),
      this.getLeaveLiabilityMetric(filters),
      this.prisma.company.findUnique({
        where: { id: filters.companyId || '' },
        select: { currency: true, settings: true },
      }),
    ]);

    const settings =
      company?.settings && typeof company.settings === 'object'
        ? (company.settings as Record<string, unknown>)
        : {};
    const analyticsSettings = this.readObject(settings.analytics);
    const financialSettings = this.readObject(analyticsSettings.financialMetrics);
    const annualRevenueInput = this.readNumber(financialSettings.annualRevenue);

    const revenuePerEmployee =
      annualRevenueInput != null && activeHeadcount > 0
        ? Math.round((annualRevenueInput / activeHeadcount) * 100) / 100
        : null;

    return {
      revenuePerEmployee: {
        annualRevenueInput,
        value: revenuePerEmployee,
        currency: normalizeOptionalCurrencyCode(company?.currency) ?? undefined,
        dataAvailable: revenuePerEmployee !== null,
      },
      costPerHire: recruitment.metrics?.costPerHire ?? 0,
      trainingROI: trainingRoi,
      leaveLiability,
    };
  }

  private async getTrainingRoiMetric(filters: AnalyticsFilterDto) {
    const [nominations, company] = await Promise.all([
      this.prisma.trainingNomination.findMany({
        where: {
          attended: true,
          ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
        },
        include: {
          session: { select: { costPerPerson: true, totalBudget: true, maxCapacity: true } },
        },
        take: 5000,
      }),
      this.prisma.company.findUnique({
        where: { id: filters.companyId || '' },
        select: { settings: true },
      }),
    ]);

    if (nominations.length === 0) {
      return {
        value: null,
        dataAvailable: false,
        reason: 'No attended training records found',
      };
    }

    const settings =
      company?.settings && typeof company.settings === 'object'
        ? (company.settings as Record<string, unknown>)
        : {};
    const analyticsSettings = this.readObject(settings.analytics);
    const financialSettings = this.readObject(analyticsSettings.financialMetrics);
    const benefitMultiplier = this.readNumber(financialSettings.trainingBenefitMultiplier);

    if (benefitMultiplier == null || benefitMultiplier <= 0) {
      return {
        value: null,
        dataAvailable: false,
        reason:
          'Set company.settings.analytics.financialMetrics.trainingBenefitMultiplier to compute ROI',
      };
    }

    let totalTrainingCost = 0;
    let ratingSum = 0;
    let ratingCount = 0;

    for (const nomination of nominations) {
      const perPersonCost =
        nomination.session.costPerPerson != null
          ? Number(nomination.session.costPerPerson)
          : nomination.session.totalBudget != null && nomination.session.maxCapacity > 0
            ? Number(nomination.session.totalBudget) / Number(nomination.session.maxCapacity)
            : 0;
      totalTrainingCost += Math.max(0, perPersonCost);

      if (nomination.feedbackRating != null && nomination.feedbackRating > 0) {
        ratingSum += nomination.feedbackRating;
        ratingCount += 1;
      }
    }

    if (totalTrainingCost <= 0) {
      return {
        value: null,
        dataAvailable: false,
        reason: 'Training cost data is not available in attended sessions',
      };
    }

    const feedbackFactor = ratingCount > 0 ? ratingSum / ratingCount / 5 : 1;
    const estimatedBenefit = totalTrainingCost * benefitMultiplier * feedbackFactor;
    const roi = ((estimatedBenefit - totalTrainingCost) / totalTrainingCost) * 100;

    return {
      value: Math.round(roi * 10) / 10,
      dataAvailable: true,
      basis: {
        totalTrainingCost: Math.round(totalTrainingCost * 100) / 100,
        benefitMultiplier,
        averageFeedbackRating:
          ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null,
      },
    };
  }

  private async getLeaveLiabilityMetric(filters: AnalyticsFilterDto) {
    const year = new Date().getFullYear();
    const balances = await this.prisma.leaveBalance.findMany({
      where: {
        year,
        ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
      },
      include: {
        employee: {
          select: {
            salaries: {
              where: { isCurrent: true },
              select: { annualCTC: true },
              take: 1,
            },
          },
        },
      },
      take: 10000,
    });

    let totalLiability = 0;
    let contributingEmployees = 0;

    for (const balance of balances) {
      const availableDays =
        Number(balance.openingBalance || 0) +
        Number(balance.accrued || 0) +
        Number(balance.carryForwarded || 0) -
        Number(balance.used || 0) -
        Number(balance.adjusted || 0);

      const annualCtc = Number(balance.employee?.salaries?.[0]?.annualCTC || 0);
      if (availableDays <= 0 || annualCtc <= 0) continue;

      totalLiability += availableDays * (annualCtc / 365);
      contributingEmployees += 1;
    }

    return {
      year,
      totalValue: Math.round(totalLiability * 100) / 100,
      contributingEmployees,
      dataAvailable: contributingEmployees > 0,
    };
  }

  private async getAttendanceHeatMap(filters: AnalyticsFilterDto) {
    const endDate = filters.endDate ? new Date(filters.endDate) : new Date();
    const startDate = filters.startDate
      ? new Date(filters.startDate)
      : (() => {
          const date = new Date(endDate);
          date.setDate(date.getDate() - 83);
          return date;
        })();

    const records = await this.prisma.attendance.findMany({
      where: {
        ...(filters.companyId ? { employee: { companyId: filters.companyId } } : {}),
        date: { gte: startDate, lte: endDate },
      },
      select: { date: true },
      take: 50000,
    });

    const dayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const weeks = new Set<string>();
    const counts = new Map<string, number>();

    for (const record of records) {
      const weekStart = this.toWeekStartIso(record.date);
      const dayIndex = (record.date.getDay() + 6) % 7;
      const key = `${weekStart}:${dayIndex}`;
      weeks.add(weekStart);
      counts.set(key, (counts.get(key) || 0) + 1);
    }

    const sortedWeeks = Array.from(weeks).sort();
    const cells: Array<{ week: string; day: string; dayIndex: number; count: number }> = [];

    for (const week of sortedWeeks) {
      for (let dayIndex = 0; dayIndex < dayLabels.length; dayIndex += 1) {
        const key = `${week}:${dayIndex}`;
        cells.push({
          week,
          day: dayLabels[dayIndex],
          dayIndex,
          count: counts.get(key) || 0,
        });
      }
    }

    return {
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      weeks: sortedWeeks,
      days: dayLabels,
      cells,
      maxCount: cells.reduce((max, cell) => Math.max(max, cell.count), 0),
    };
  }

  async getGeoDistribution(filters: AnalyticsFilterDto) {
    const where = this.buildEmployeeWhere(filters);
    const activeWhere: Prisma.EmployeeWhereInput = { ...where, isActive: true };

    const points = await this.getGeoWorkforceDistribution(activeWhere);

    const totalMappedHeadcount = points.reduce((sum, point) => sum + point.headcount, 0);

    const aggregateBy = (key: 'country' | 'state' | 'city') => {
      const buckets = new Map<string, number>();
      for (const point of points) {
        const value = point[key];
        const bucketKey = value && value.trim() !== '' ? value : 'Unknown';
        buckets.set(bucketKey, (buckets.get(bucketKey) || 0) + point.headcount);
      }
      return Array.from(buckets.entries())
        .map(([name, headcount]) => ({
          name,
          headcount,
          percentage:
            totalMappedHeadcount > 0
              ? Math.round((headcount / totalMappedHeadcount) * 1000) / 10
              : 0,
        }))
        .sort((a, b) => b.headcount - a.headcount);
    };

    return {
      totalMappedHeadcount,
      points,
      byCountry: aggregateBy('country'),
      byState: aggregateBy('state'),
      byCity: aggregateBy('city'),
    };
  }

  private async getGeoWorkforceDistribution(activeWhere: Prisma.EmployeeWhereInput) {
    const grouped = await this.prisma.employee.groupBy({
      by: ['locationId'],
      where: {
        ...activeWhere,
        locationId: { not: null },
      },
      _count: true,
    });

    const locationIds = grouped
      .map(row => row.locationId)
      .filter((value): value is string => Boolean(value));

    if (locationIds.length === 0) {
      return [];
    }

    const locations = await this.prisma.location.findMany({
      where: { id: { in: locationIds } },
      select: {
        id: true,
        name: true,
        city: true,
        state: true,
        country: true,
        latitude: true,
        longitude: true,
      },
    });

    const locationMap = new Map(locations.map(location => [location.id, location]));

    return grouped
      .map(row => {
        const location = row.locationId ? locationMap.get(row.locationId) : null;
        const latitude = location?.latitude != null ? Number(location.latitude) : null;
        const longitude = location?.longitude != null ? Number(location.longitude) : null;

        return {
          locationId: row.locationId,
          location: location?.name || 'Unknown',
          city: location?.city || null,
          state: location?.state || null,
          country: location?.country || null,
          latitude,
          longitude,
          headcount: row._count,
        };
      })
      .filter(row => row.latitude != null && row.longitude != null);
  }

  private toWeekStartIso(date: Date) {
    const normalized = new Date(date);
    normalized.setHours(0, 0, 0, 0);
    const day = (normalized.getDay() + 6) % 7;
    normalized.setDate(normalized.getDate() - day);
    return normalized.toISOString().slice(0, 10);
  }

  private readObject(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  }

  private readNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  private moodToScore(mood: MoodLevel) {
    switch (mood) {
      case 'VERY_HAPPY':
        return 5;
      case 'HAPPY':
        return 4;
      case 'NEUTRAL':
        return 3;
      case 'SAD':
        return 2;
      case 'VERY_SAD':
        return 1;
      default:
        return 3;
    }
  }
}
