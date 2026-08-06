import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { RecommendationFilterDto } from './dto';
import { EnrollmentStatus, MoodLevel, Prisma, RecommendationType } from '@prisma/client';

type RecommendationActorContext = {
  employeeId?: string;
  companyId?: string;
  roleCode?: string | null;
};

@Injectable()
export class AiRecommendationsService {
  constructor(private prisma: PrismaService) {}

  private parseRecommendationType(value?: string): RecommendationType | undefined {
    if (!value) {
      return undefined;
    }

    const normalized = value.trim().toUpperCase();
    const recommendationType = Object.values(RecommendationType).find(
      candidate => candidate === normalized
    );
    if (!recommendationType) {
      throw new BadRequestException(`Invalid recommendation type: ${value}`);
    }
    return recommendationType;
  }

  private toJsonValue(value?: Record<string, unknown>) {
    if (value === undefined) {
      return undefined;
    }
    return value as Prisma.InputJsonValue;
  }

  // ─── GENERATE RECOMMENDATIONS ──────────────────────────────────────
  async generateForEmployee(
    employeeId: string,
    companyId: string,
    actor: RecommendationActorContext,
    options: { skipAccessCheck?: boolean } = {}
  ) {
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    // When iterating a company's already-scoped, company-filtered employee list,
    // the per-employee access lookup is redundant: company scope is validated once
    // in generateForCompany and every employee is guaranteed to belong to it.
    if (!options.skipAccessCheck) {
      await this.assertEmployeeAccess(employeeId, scopedCompanyId, actor);
    }
    const generated: string[] = [];

    const [learning, career, retention, wellness] = await Promise.all([
      this.generateLearningRecommendations(employeeId, scopedCompanyId),
      this.generateCareerPathRecommendations(employeeId, scopedCompanyId),
      this.generateRetentionRecommendations(employeeId, scopedCompanyId),
      this.generateWellnessRecommendations(employeeId, scopedCompanyId),
    ]);

    generated.push(...learning, ...career, ...retention, ...wellness);

    return {
      employeeId,
      companyId: scopedCompanyId,
      totalGenerated: generated.length,
      types: generated,
    };
  }

  async generateForCompany(companyId: string, actor: RecommendationActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const employees = await this.prisma.employee.findMany({
      where: { companyId: scopedCompanyId, isActive: true },
      select: { id: true },
    });

    let totalGenerated = 0;
    for (const emp of employees) {
      const result = await this.generateForEmployee(emp.id, scopedCompanyId, actor, {
        skipAccessCheck: true,
      });
      totalGenerated += result.totalGenerated;
    }

    return {
      companyId: scopedCompanyId,
      employeesProcessed: employees.length,
      totalRecommendations: totalGenerated,
    };
  }

  // ─── GET RECOMMENDATIONS ───────────────────────────────────────────
  async getForEmployee(
    employeeId: string,
    filters: RecommendationFilterDto,
    actor: RecommendationActorContext
  ) {
    const companyId = this.requireCompanyId(actor);
    await this.assertEmployeeAccess(employeeId, companyId, actor);
    const where: Prisma.RecommendationWhereInput = {
      employeeId,
      companyId,
      isDismissed: filters.isDismissed ?? false,
      OR: [{ expiresAt: null }, { expiresAt: { gte: new Date() } }],
    };
    const recommendationType = this.parseRecommendationType(filters.type);
    if (recommendationType) where.type = recommendationType;
    if (filters.isViewed !== undefined) where.isViewed = filters.isViewed;

    return this.prisma.recommendation.findMany({
      where,
      orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
      take: 20,
    });
  }

  async markAsViewed(id: string, actor: RecommendationActorContext) {
    await this.getOwnedRecommendationOrThrow(id, actor);
    return this.prisma.recommendation.update({
      where: { id },
      data: { isViewed: true, viewedAt: new Date() },
    });
  }

  async dismiss(id: string, actor: RecommendationActorContext) {
    await this.getOwnedRecommendationOrThrow(id, actor);
    return this.prisma.recommendation.update({
      where: { id },
      data: { isDismissed: true, dismissedAt: new Date() },
    });
  }

  async markAsActedUpon(id: string, actor: RecommendationActorContext) {
    await this.getOwnedRecommendationOrThrow(id, actor);
    return this.prisma.recommendation.update({
      where: { id },
      data: { isActedUpon: true, actedUponAt: new Date() },
    });
  }

  async getRecommendationStats(companyId: string, actor: RecommendationActorContext) {
    this.assertAnalyticsAccess(actor);
    const scopedCompanyId = this.resolveActorCompanyId(actor, companyId);
    const [total, byType, viewed, actedUpon] = await Promise.all([
      this.prisma.recommendation.count({ where: { companyId: scopedCompanyId } }),
      this.prisma.recommendation.groupBy({
        by: ['type'],
        where: { companyId: scopedCompanyId },
        _count: true,
      }),
      this.prisma.recommendation.count({ where: { companyId: scopedCompanyId, isViewed: true } }),
      this.prisma.recommendation.count({
        where: { companyId: scopedCompanyId, isActedUpon: true },
      }),
    ]);

    return {
      total,
      byType: byType.map(t => ({ type: t.type, count: t._count })),
      viewedCount: viewed,
      actedUponCount: actedUpon,
      viewRate: total > 0 ? Math.round((viewed / total) * 100) : 0,
      actionRate: total > 0 ? Math.round((actedUpon / total) * 100) : 0,
    };
  }

  // ─── LEARNING RECOMMENDATIONS ──────────────────────────────────────
  private async generateLearningRecommendations(
    employeeId: string,
    companyId: string
  ): Promise<string[]> {
    const types: string[] = [];

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        designationId: true,
        designation: { select: { name: true } },
        employeeSkills: {
          select: {
            skill: { select: { name: true, category: true } },
            selfRating: true,
            targetProficiency: true,
          },
        },
        courseEnrollments: {
          where: { status: { in: [EnrollmentStatus.COMPLETED, EnrollmentStatus.IN_PROGRESS] } },
          select: { courseId: true },
        },
      },
    });

    if (!employee) return types;

    // Find skill gaps
    const proficiencyOrder: Record<string, number> = {
      NOVICE: 1,
      BEGINNER: 2,
      INTERMEDIATE: 3,
      ADVANCED: 4,
      EXPERT: 5,
    };
    const skillGaps = employee.employeeSkills.filter(
      s =>
        s.targetProficiency &&
        s.selfRating &&
        proficiencyOrder[s.selfRating] < proficiencyOrder[s.targetProficiency]
    );

    if (skillGaps.length > 0) {
      const completedCourseIds = employee.courseEnrollments.map(e => e.courseId);
      const courses = await this.prisma.course.findMany({
        where: { status: 'PUBLISHED', id: { notIn: completedCourseIds } },
        take: 40,
        select: {
          id: true,
          title: true,
          description: true,
          category: true,
          tags: true,
        },
      });

      const gapSkillNames = skillGaps.map(gap => gap.skill.name);
      const rankedCourses = courses
        .map(course => {
          const haystack = [
            course.title,
            course.description || '',
            course.category || '',
            ...this.readStringArray(course.tags),
          ]
            .join(' ')
            .toLowerCase();

          const matchedSkills = gapSkillNames.filter(skill =>
            haystack.includes(skill.toLowerCase())
          );
          const score =
            matchedSkills.length * 10 +
            (employee.designation?.name &&
            haystack.includes(employee.designation.name.toLowerCase())
              ? 2
              : 0);

          return {
            ...course,
            matchedSkills,
            score,
          };
        })
        .filter(course => course.score > 0)
        .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title))
        .slice(0, 3);

      for (const course of rankedCourses) {
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30);

        await this.upsertRecommendation({
          employeeId,
          companyId,
          type: 'LEARNING_COURSE',
          title: `Recommended Course: ${course.title}`,
          description: `This course aligns to your current skill gaps and is the strongest published match in the learning catalog.`,
          reasoning: `Matched gap skills: ${course.matchedSkills.join(', ')}. Total gap skills identified: ${gapSkillNames.join(', ')}.`,
          priority: 3,
          confidence: Math.min(0.95, 0.55 + course.matchedSkills.length * 0.1),
          actionUrl: `/learning/courses/${course.id}`,
          actionLabel: 'View Course',
          expiresAt,
          metadata: {
            matchedSkills: course.matchedSkills,
            courseId: course.id,
          },
        });
        types.push('LEARNING_COURSE');
      }
    }

    // Skill development recommendations
    if (employee.employeeSkills.length < 3) {
      await this.upsertRecommendation({
        employeeId,
        companyId,
        type: 'SKILL_DEVELOPMENT',
        title: 'Update Your Skills Profile',
        description:
          'Adding more skills to your profile helps us recommend better learning opportunities and career paths.',
        reasoning: `Only ${employee.employeeSkills.length} skills recorded. Industry average is 5-8 skills per profile.`,
        priority: 5,
        confidence: 0.85,
        actionUrl: '/learning/skills',
        actionLabel: 'Update Skills',
      });
      types.push('SKILL_DEVELOPMENT');
    }

    return types;
  }

  // ─── CAREER PATH RECOMMENDATIONS ───────────────────────────────────
  private async generateCareerPathRecommendations(
    employeeId: string,
    companyId: string
  ): Promise<string[]> {
    const types: string[] = [];

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        dateOfJoining: true,
        gradeId: true,
        designationId: true,
        departmentId: true,
        designation: { select: { name: true } },
        employeeSkills: {
          select: {
            skill: { select: { name: true } },
            selfRating: true,
            managerRating: true,
            targetProficiency: true,
          },
        },
        experience: {
          select: {
            startDate: true,
            endDate: true,
            isCurrentJob: true,
          },
        },
        performanceReviews: {
          orderBy: { createdAt: 'desc' },
          take: 2,
          select: { finalRating: true, managerRating: true, selfRating: true },
        },
      },
    });

    if (!employee) return types;

    // If tenure > 2 years and good performance, suggest career advancement
    if (employee.dateOfJoining) {
      const tenureYears =
        (Date.now() - employee.dateOfJoining.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
      const latestReview = employee.performanceReviews[0];
      const latestRating =
        latestReview?.finalRating ?? latestReview?.managerRating ?? latestReview?.selfRating;

      if (tenureYears >= 2 && latestRating && Number(latestRating) >= 4) {
        await this.upsertRecommendation({
          employeeId,
          companyId,
          type: 'CAREER_PATH',
          title: 'Explore Career Growth Opportunities',
          description: `With ${Math.round(tenureYears)} years of experience and strong performance ratings, you may be ready for the next level. Discuss growth opportunities with your manager.`,
          reasoning: `Tenure: ${Math.round(tenureYears)} years, Latest rating: ${latestRating}/5`,
          priority: 2,
          confidence: 0.72,
          actionUrl: '/performance/my-goals',
          actionLabel: 'View Career Goals',
        });
        types.push('CAREER_PATH');
      }
    }

    const employeeSkillNames = (employee.employeeSkills || []).map(row => row.skill.name);
    const totalExperienceYears = this.calculateExperienceYears(
      employee.dateOfJoining,
      employee.experience || []
    );
    const openPositions = await this.prisma.jobRequisition.findMany({
      where: {
        companyId,
        status: 'OPEN',
        internalPostingEnabled: true,
      },
      select: {
        id: true,
        title: true,
        departmentId: true,
        requiredSkills: true,
        minExperience: true,
        maxExperience: true,
      },
      take: 50,
    });

    const rankedJobs = openPositions
      .map(job => {
        const matchedSkills = job.requiredSkills.filter(skill =>
          employeeSkillNames.some(
            employeeSkill => employeeSkill.toLowerCase() === skill.toLowerCase()
          )
        );
        const skillMatchPercent =
          job.requiredSkills.length > 0
            ? Math.round((matchedSkills.length / job.requiredSkills.length) * 100)
            : 0;
        const experienceFit =
          totalExperienceYears >= job.minExperience &&
          (job.maxExperience == null || totalExperienceYears <= job.maxExperience + 1);
        const departmentFit =
          employee.departmentId != null && employee.departmentId === job.departmentId;
        const score = skillMatchPercent + (experienceFit ? 15 : 0) + (departmentFit ? 10 : 0);

        return {
          ...job,
          matchedSkills,
          skillMatchPercent,
          experienceFit,
          departmentFit,
          score,
        };
      })
      .filter(job => job.score >= 40)
      .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title))
      .slice(0, 3);

    for (const job of rankedJobs) {
      await this.upsertRecommendation({
        employeeId,
        companyId,
        type: 'INTERNAL_JOB',
        title: `Internal Job Match: ${job.title}`,
        description: `This open internal role aligns with your current skills and experience profile.`,
        reasoning: `Skill match ${job.skillMatchPercent}% (${job.matchedSkills.join(', ') || 'no direct skill matches'}). Experience fit: ${job.experienceFit ? 'yes' : 'partial'}.`,
        priority: 4,
        confidence: Math.min(0.96, 0.45 + job.score / 100),
        actionUrl: `/recruitment/requisitions/${job.id}`,
        actionLabel: 'View Position',
        metadata: {
          requisitionId: job.id,
          matchedSkills: job.matchedSkills,
          skillMatchPercent: job.skillMatchPercent,
        },
      });
      types.push('INTERNAL_JOB');
    }

    return types;
  }

  // ─── RETENTION RECOMMENDATIONS ─────────────────────────────────────
  private async generateRetentionRecommendations(
    employeeId: string,
    companyId: string
  ): Promise<string[]> {
    const types: string[] = [];

    const recognitionsCount = await this.prisma.recognition.count({
      where: {
        receiverId: employeeId,
        createdAt: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) },
      },
    });

    if (recognitionsCount === 0) {
      await this.upsertRecommendation({
        employeeId,
        companyId,
        type: 'RECOGNITION',
        title: 'You Deserve Recognition!',
        description:
          "You haven't received any recognition recently. Don't forget to recognize your colleagues too - it boosts team morale!",
        reasoning: 'No recognition received in the last 90 days.',
        priority: 6,
        confidence: 0.8,
        actionUrl: '/engagement/recognition',
        actionLabel: 'Give Recognition',
      });
      types.push('RECOGNITION');
    }

    return types;
  }

  // ─── WELLNESS RECOMMENDATIONS ──────────────────────────────────────
  private async generateWellnessRecommendations(
    employeeId: string,
    companyId: string
  ): Promise<string[]> {
    const types: string[] = [];

    const recentMoods = await this.prisma.moodCheckIn.findMany({
      where: { employeeId, date: { gte: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) } },
      select: { mood: true },
    });

    if (recentMoods.length > 0) {
      const avgMood =
        recentMoods.reduce((sum, m) => sum + this.moodToScore(m.mood), 0) / recentMoods.length;
      if (avgMood < 3) {
        await this.upsertRecommendation({
          employeeId,
          companyId,
          type: 'WELLNESS_SUGGESTION',
          title: 'Take Care of Your Well-being',
          description:
            'We noticed your recent mood has been lower than usual. Consider taking a break, talking to a colleague, or exploring our wellness programs.',
          reasoning: `Average mood rating: ${Math.round(avgMood * 10) / 10}/5 over last 14 days.`,
          priority: 1,
          confidence: 0.75,
          actionUrl: '/engagement/mood-wellness',
          actionLabel: 'Wellness Programs',
        });
        types.push('WELLNESS_SUGGESTION');
      }
    }

    return types;
  }

  // ─── HELPER ────────────────────────────────────────────────────────
  private async upsertRecommendation(data: {
    employeeId: string;
    companyId: string;
    type: RecommendationType;
    title: string;
    description: string;
    reasoning: string;
    priority: number;
    confidence: number;
    actionUrl?: string;
    actionLabel?: string;
    expiresAt?: Date;
    metadata?: Record<string, unknown>;
  }) {
    const existing = await this.prisma.recommendation.findFirst({
      where: {
        employeeId: data.employeeId,
        type: data.type,
        title: data.title,
        isDismissed: false,
        OR: [{ expiresAt: null }, { expiresAt: { gte: new Date() } }],
      },
    });

    if (!existing) {
      await this.prisma.recommendation.create({
        data: {
          employeeId: data.employeeId,
          companyId: data.companyId,
          type: data.type,
          title: data.title,
          description: data.description,
          reasoning: data.reasoning,
          priority: data.priority,
          confidence: data.confidence,
          actionUrl: data.actionUrl,
          actionLabel: data.actionLabel,
          metadata: this.toJsonValue(data.metadata),
          expiresAt: data.expiresAt,
        },
      });
    }
  }

  private readStringArray(value: unknown) {
    if (!Array.isArray(value)) {
      return [];
    }

    return Array.from(
      new Set(
        value
          .filter((item): item is string => typeof item === 'string')
          .map(item => item.trim())
          .filter(Boolean)
      )
    );
  }

  private calculateExperienceYears(
    dateOfJoining: Date | null,
    experiences: Array<{ startDate: Date | null; endDate: Date | null; isCurrentJob: boolean }>
  ) {
    const now = new Date();
    let totalMonths = 0;

    for (const experience of experiences) {
      if (!experience.startDate) continue;
      const endDate = experience.endDate || now;
      const months = Math.max(
        0,
        Math.round(
          (endDate.getTime() - experience.startDate.getTime()) / (30.4375 * 24 * 60 * 60 * 1000)
        )
      );
      totalMonths += months;
    }

    if (totalMonths === 0 && dateOfJoining) {
      totalMonths = Math.max(
        0,
        Math.round((now.getTime() - dateOfJoining.getTime()) / (30.4375 * 24 * 60 * 60 * 1000))
      );
    }

    return Math.round((totalMonths / 12) * 10) / 10;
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

  private requireEmployeeId(actor: RecommendationActorContext) {
    const employeeId = String(actor.employeeId || '').trim();
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for recommendation operations');
    }
    return employeeId;
  }

  private requireCompanyId(actor: RecommendationActorContext) {
    const companyId = String(actor.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for recommendation operations');
    }
    return companyId;
  }

  private resolveActorCompanyId(actor: RecommendationActorContext, requestedCompanyId?: string) {
    const companyId = this.requireCompanyId(actor);
    const requested = String(requestedCompanyId || '').trim();
    if (requested && requested !== companyId) {
      throw new ForbiddenException('Cross-company recommendation access is not allowed');
    }
    return companyId;
  }

  private async assertEmployeeAccess(
    employeeId: string,
    companyId: string,
    actor: RecommendationActorContext
  ) {
    const actorEmployeeId = this.requireEmployeeId(actor);
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });

    if (!employee || employee.companyId !== companyId) {
      throw new NotFoundException('Employee not found in your company');
    }

    if (employeeId !== actorEmployeeId && !this.isAnalyticsRole(actor.roleCode)) {
      throw new ForbiddenException('You can only access your own recommendations');
    }
  }

  private async getOwnedRecommendationOrThrow(id: string, actor: RecommendationActorContext) {
    const employeeId = this.requireEmployeeId(actor);
    const companyId = this.requireCompanyId(actor);
    const recommendation = await this.prisma.recommendation.findUnique({
      where: { id },
      select: { id: true, employeeId: true, companyId: true },
    });

    if (!recommendation || recommendation.companyId !== companyId) {
      throw new NotFoundException('Recommendation not found');
    }

    if (recommendation.employeeId !== employeeId) {
      throw new ForbiddenException('You can only update your own recommendations');
    }

    return recommendation;
  }

  private assertAnalyticsAccess(actor: RecommendationActorContext) {
    if (!this.isAnalyticsRole(actor.roleCode)) {
      throw new ForbiddenException('You do not have access to company-wide recommendations');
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
