import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { EnrollmentStatus, CertificationStatus } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const PRIVILEGED_LEARNING_ROLES = [
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
  'ADMIN',
  'FINANCE_ADMIN',
];

@Injectable()
export class LearningAnalyticsService {
  constructor(private prisma: PrismaService) {}

  private isPrivilegedRole(user?: AuthenticatedUser) {
    const roleCode = String(user?.role?.code || '').toUpperCase();
    return PRIVILEGED_LEARNING_ROLES.includes(roleCode);
  }

  /**
   * Filter fragment that scopes a learner table (courseEnrollment / employeeSkill /
   * employeeCertification) to the caller's company via the `employee` relation.
   * Returns `{}` for super-admins / unbound actors (companyId null) so they retain
   * the global, cross-tenant view; otherwise every org-wide aggregate is confined
   * to the caller's own tenant (SEC-026).
   */
  private learnerCompanyFilter(companyId: string | null) {
    return companyId ? { employee: { companyId } } : {};
  }

  /**
   * `TrainingSession` has no own companyId and relates to employees only through
   * its nominations — scope it to the caller's company via
   * `nominations: { some: { employee: { companyId } } }`.
   */
  private trainingSessionCompanyFilter(companyId: string | null) {
    return companyId ? { nominations: { some: { employee: { companyId } } } } : {};
  }

  /**
   * Resolve the target employee through the tenant-scoped `employee` table and
   * assert it is visible to the caller before any non-tenant-scoped learner
   * tables (courseEnrollment/employeeSkill/employeeCertification) are queried.
   * Throws NotFoundException (not Forbidden) when the employee is outside the
   * caller's company so record existence across tenants is not leaked.
   */
  private async assertEmployeeVisible(employeeId: string, user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true, reportingManagerId: true },
    });
    if (!employee || (companyId !== null && employee.companyId !== companyId)) {
      throw new NotFoundException('Employee not found');
    }

    if (this.isPrivilegedRole(user)) {
      return employee;
    }

    const actorEmployeeId = user?.employee?.id;
    // A plain caller may only see their own dashboard or that of a direct report.
    if (
      actorEmployeeId &&
      (actorEmployeeId === employeeId || employee.reportingManagerId === actorEmployeeId)
    ) {
      return employee;
    }

    throw new ForbiddenException('You can only view your own or your direct reports learning data');
  }

  async getCourseCompletionRates(user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const scope = this.learnerCompanyFilter(companyId);
    const [total, completed, inProgress] = await Promise.all([
      this.prisma.courseEnrollment.count({ where: { ...scope } }),
      this.prisma.courseEnrollment.count({
        where: { ...scope, status: EnrollmentStatus.COMPLETED },
      }),
      this.prisma.courseEnrollment.count({
        where: { ...scope, status: EnrollmentStatus.IN_PROGRESS },
      }),
    ]);

    return {
      totalEnrollments: total,
      completed,
      inProgress,
      completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  }

  async getTimeLearningMetrics(user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const enrollments = await this.prisma.courseEnrollment.findMany({
      where: { ...this.learnerCompanyFilter(companyId), timeSpentMinutes: { gt: 0 } },
      select: { timeSpentMinutes: true, employeeId: true },
    });

    const totalMinutes = enrollments.reduce((sum, e) => sum + e.timeSpentMinutes, 0);
    const uniqueEmployees = new Set(enrollments.map(e => e.employeeId)).size;

    return {
      totalHoursSpent: Math.round(totalMinutes / 60),
      averageHoursPerEmployee:
        uniqueEmployees > 0 ? Math.round((totalMinutes / 60 / uniqueEmployees) * 10) / 10 : 0,
      activeLearnersCount: uniqueEmployees,
    };
  }

  async getAssessmentScoreMetrics(user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const enrollments = await this.prisma.courseEnrollment.findMany({
      where: { ...this.learnerCompanyFilter(companyId), score: { not: null } },
      select: { score: true },
    });

    const scores = enrollments.map(e => e.score!);
    const avgScore =
      scores.length > 0
        ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10
        : 0;

    const highestScore = scores.reduce((max, s) => (s > max ? s : max), scores[0] ?? 0);
    const lowestScore = scores.reduce((min, s) => (s < min ? s : min), scores[0] ?? 0);

    return {
      totalAssessments: scores.length,
      averageScore: avgScore,
      highestScore: scores.length > 0 ? highestScore : 0,
      lowestScore: scores.length > 0 ? lowestScore : 0,
    };
  }

  async getSkillImprovementMetrics(user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const skills = await this.prisma.employeeSkill.findMany({
      where: {
        ...this.learnerCompanyFilter(companyId),
        selfRating: { not: null },
        managerRating: { not: null },
      },
      select: { selfRating: true, managerRating: true, targetProficiency: true },
    });

    const proficiencyOrder: Record<string, number> = {
      NOVICE: 1,
      BEGINNER: 2,
      INTERMEDIATE: 3,
      ADVANCED: 4,
      EXPERT: 5,
    };

    const atTarget = skills.filter(
      s =>
        s.targetProficiency &&
        s.managerRating &&
        proficiencyOrder[s.managerRating] >= proficiencyOrder[s.targetProficiency]
    ).length;

    return {
      totalAssessedSkills: skills.length,
      atTargetProficiency: atTarget,
      atTargetRate: skills.length > 0 ? Math.round((atTarget / skills.length) * 100) : 0,
    };
  }

  async getTrainingROI(user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const sessions = await this.prisma.trainingSession.findMany({
      where: { ...this.trainingSessionCompanyFilter(companyId), status: 'COMPLETED' },
      select: { totalBudget: true },
    });

    const nominations = await this.prisma.trainingNomination.findMany({
      where: {
        attended: true,
        ...(companyId ? { employee: { companyId } } : {}),
      },
      select: { feedbackRating: true, effectiveness: true },
    });

    const totalBudget = sessions.reduce(
      (sum, s) => sum + (s.totalBudget ? Number(s.totalBudget) : 0),
      0
    );
    const feedbackSamples = nominations.filter(
      n => n.feedbackRating !== null && n.feedbackRating !== undefined
    );
    const avgFeedback =
      feedbackSamples.length > 0
        ? Math.round(
            (feedbackSamples.reduce((s, n) => s + (n.feedbackRating || 0), 0) /
              feedbackSamples.length) *
              10
          ) / 10
        : 0;

    const effectiveCount = nominations.filter(
      n => n.effectiveness === 'HIGHLY_EFFECTIVE' || n.effectiveness === 'EFFECTIVE'
    ).length;

    const attended = nominations.length;
    const effectivenessRate = attended > 0 ? Math.round((effectiveCount / attended) * 100) : 0;

    // Cost-efficiency metrics that make up a real training ROI view.
    const costPerTrainee = attended > 0 ? Math.round((totalBudget / attended) * 100) / 100 : 0;
    const costPerEffectiveOutcome =
      effectiveCount > 0 ? Math.round((totalBudget / effectiveCount) * 100) / 100 : 0;

    // ROI % from a transparent benefit model: each "effective" trainee is valued at a
    // configurable benefit multiple of the average per-trainee cost (default 3x — i.e. an
    // effective training is assumed to return 3x its cost). ROI = (benefit - cost) / cost * 100.
    // When no budget is recorded ROI is null (cannot be computed) rather than a fabricated number.
    const benefitMultiple = 3;
    const benefitValue = effectiveCount * costPerTrainee * benefitMultiple;
    const roiPercentage =
      totalBudget > 0 ? Math.round(((benefitValue - totalBudget) / totalBudget) * 100) : null;

    return {
      totalBudgetSpent: totalBudget,
      totalTraineesAttended: attended,
      effectiveOutcomes: effectiveCount,
      averageFeedbackRating: avgFeedback,
      effectivenessRate,
      costPerTrainee,
      costPerEffectiveOutcome,
      benefitMultiple,
      estimatedBenefitValue: Math.round(benefitValue * 100) / 100,
      roiPercentage,
    };
  }

  async getComplianceStatus(user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const scope = this.learnerCompanyFilter(companyId);
    const [totalCerts, active, expired, pendingRenewal] = await Promise.all([
      this.prisma.employeeCertification.count({ where: { ...scope } }),
      this.prisma.employeeCertification.count({
        where: { ...scope, status: CertificationStatus.ACTIVE },
      }),
      this.prisma.employeeCertification.count({
        where: { ...scope, status: CertificationStatus.EXPIRED },
      }),
      this.prisma.employeeCertification.count({
        where: { ...scope, status: CertificationStatus.PENDING_RENEWAL },
      }),
    ]);

    return {
      totalCertifications: totalCerts,
      activeCertifications: active,
      expiredCertifications: expired,
      pendingRenewal,
      complianceRate: totalCerts > 0 ? Math.round((active / totalCerts) * 100) : 0,
    };
  }

  async getIndividualDashboard(employeeId: string, user?: AuthenticatedUser) {
    await this.assertEmployeeVisible(employeeId, user);

    const [enrollments, skills, certifications] = await Promise.all([
      this.prisma.courseEnrollment.findMany({
        where: { employeeId },
        include: { course: { select: { id: true, title: true, courseType: true } } },
      }),
      this.prisma.employeeSkill.findMany({
        where: { employeeId },
        include: { skill: { select: { id: true, name: true } } },
      }),
      this.prisma.employeeCertification.findMany({
        where: { employeeId },
        include: { certification: { select: { id: true, name: true } } },
      }),
    ]);

    const completed = enrollments.filter(e => e.status === EnrollmentStatus.COMPLETED).length;
    const totalTime = enrollments.reduce((sum, e) => sum + e.timeSpentMinutes, 0);

    return {
      courses: {
        total: enrollments.length,
        completed,
        inProgress: enrollments.filter(e => e.status === EnrollmentStatus.IN_PROGRESS).length,
        completionRate:
          enrollments.length > 0 ? Math.round((completed / enrollments.length) * 100) : 0,
      },
      totalHoursLearned: Math.round((totalTime / 60) * 10) / 10,
      skillsAssessed: skills.length,
      activeCertifications: certifications.filter(c => c.status === CertificationStatus.ACTIVE)
        .length,
      expiringCertifications: certifications.filter(
        c =>
          c.expiryDate &&
          c.expiryDate <= new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) &&
          c.status === CertificationStatus.ACTIVE
      ).length,
    };
  }

  async getTeamLearningReport(managerId: string, user?: AuthenticatedUser) {
    // A non-privileged caller may only pull their OWN team report; ignore any
    // foreign managerId in the path. Privileged roles may target any manager,
    // but only within their own company (verified via the manager record).
    const effectiveManagerId = this.isPrivilegedRole(user) ? managerId : user?.employee?.id;
    if (!effectiveManagerId) {
      throw new ForbiddenException('Employee profile is required to view a team report');
    }

    const companyId = resolveTenantScopeCompanyId(user);
    const manager = await this.prisma.employee.findUnique({
      where: { id: effectiveManagerId },
      select: { id: true, companyId: true },
    });
    if (!manager || (companyId !== null && manager.companyId !== companyId)) {
      throw new NotFoundException('Manager not found');
    }

    const directReports = await this.prisma.employee.findMany({
      where: { reportingManagerId: effectiveManagerId },
      select: { id: true, firstName: true, lastName: true, employeeCode: true },
    });

    const employeeIds = directReports.map(e => e.id);

    const [enrollments, completedCount] = await Promise.all([
      this.prisma.courseEnrollment.count({ where: { employeeId: { in: employeeIds } } }),
      this.prisma.courseEnrollment.count({
        where: { employeeId: { in: employeeIds }, status: EnrollmentStatus.COMPLETED },
      }),
    ]);

    return {
      teamSize: directReports.length,
      totalEnrollments: enrollments,
      totalCompleted: completedCount,
      completionRate: enrollments > 0 ? Math.round((completedCount / enrollments) * 100) : 0,
    };
  }

  async getLearningBudgetUtilization(user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const sessions = await this.prisma.trainingSession.findMany({
      where: { ...this.trainingSessionCompanyFilter(companyId) },
      select: { totalBudget: true, status: true },
    });

    const certCosts = await this.prisma.employeeCertification.findMany({
      where: { ...this.learnerCompanyFilter(companyId), costIncurred: { not: null } },
      select: { costIncurred: true, reimbursed: true },
    });

    const trainingBudget = sessions.reduce(
      (s, t) => s + (t.totalBudget ? Number(t.totalBudget) : 0),
      0
    );
    const certBudget = certCosts.reduce(
      (s, c) => s + (c.costIncurred ? Number(c.costIncurred) : 0),
      0
    );
    const reimbursed = certCosts
      .filter(c => c.reimbursed)
      .reduce((s, c) => s + (c.costIncurred ? Number(c.costIncurred) : 0), 0);

    return {
      totalTrainingBudget: trainingBudget,
      totalCertificationCost: certBudget,
      totalReimbursed: reimbursed,
      totalSpent: trainingBudget + certBudget,
    };
  }

  async getOverallDashboard(user?: AuthenticatedUser) {
    const [completionRates, timeMetrics, skillMetrics, complianceStatus] = await Promise.all([
      this.getCourseCompletionRates(user),
      this.getTimeLearningMetrics(user),
      this.getSkillImprovementMetrics(user),
      this.getComplianceStatus(user),
    ]);

    return {
      courseCompletion: completionRates,
      learningTime: timeMetrics,
      skillImprovement: skillMetrics,
      compliance: complianceStatus,
    };
  }
}
