import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  CertificationStatus,
  EnrollmentStatus,
  LearningPathType,
  Prisma,
  SkillProficiency,
} from '@prisma/client';
import { AddPathCourseDto, CreateLearningPathDto, UpdateLearningPathDto } from './dto';

type CompletionCriteria = {
  minCourses?: number;
  minCredits?: number;
  mandatoryCourseIds?: string[];
};

const proficiencyRank: Record<SkillProficiency, number> = {
  NOVICE: 1,
  BEGINNER: 2,
  INTERMEDIATE: 3,
  ADVANCED: 4,
  EXPERT: 5,
};

@Injectable()
export class LearningPathsService {
  constructor(private prisma: PrismaService) {}

  private parseCompletionCriteria(raw: Prisma.JsonValue | null | undefined): CompletionCriteria {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const value = raw as Record<string, unknown>;

    return {
      minCourses:
        typeof value.minCourses === 'number' && value.minCourses > 0
          ? Math.floor(value.minCourses)
          : undefined,
      minCredits:
        typeof value.minCredits === 'number' && value.minCredits >= 0
          ? value.minCredits
          : undefined,
      mandatoryCourseIds: Array.isArray(value.mandatoryCourseIds)
        ? value.mandatoryCourseIds.filter((item): item is string => typeof item === 'string')
        : undefined,
    };
  }

  async create(dto: CreateLearningPathDto) {
    return this.prisma.learningPath.create({
      data: {
        title: dto.title,
        code: dto.code,
        description: dto.description,
        pathType: dto.pathType,
        category: dto.category,
        isSequential: dto.isSequential !== undefined ? dto.isSequential : true,
        totalCredits: dto.totalCredits,
        estimatedDays: dto.estimatedDays,
        completionCriteria: dto.completionCriteria as Prisma.JsonObject | undefined,
        thumbnail: dto.thumbnail,
      },
      include: {
        courses: { include: { course: { select: { id: true, title: true, code: true } } } },
      },
    });
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    pathType?: LearningPathType;
    search?: string;
  }) {
    const where: Prisma.LearningPathWhereInput = { isActive: true };
    if (params.pathType) where.pathType = params.pathType;
    if (params.search) {
      where.OR = [
        { title: { contains: params.search, mode: 'insensitive' } },
        { description: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.learningPath.findMany({
        where,
        skip: params.skip ? Number(params.skip) : undefined,
        // Default + hard-cap page size so an omitted/oversized take cannot
        // return the entire learning-path catalog in one response.
        take: Math.min(params.take ? Number(params.take) : 50, 100),
        include: {
          _count: { select: { courses: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.learningPath.count({ where }),
    ]);

    return { data, total };
  }

  async findOne(id: string) {
    const path = await this.prisma.learningPath.findUnique({
      where: { id },
      include: {
        courses: {
          include: {
            course: {
              select: {
                id: true,
                title: true,
                code: true,
                courseType: true,
                durationMinutes: true,
                difficultyLevel: true,
                creditHours: true,
              },
            },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (!path) throw new NotFoundException('Learning path not found');
    return path;
  }

  async update(id: string, dto: UpdateLearningPathDto) {
    await this.findOne(id);
    return this.prisma.learningPath.update({
      where: { id },
      data: {
        title: dto.title,
        code: dto.code,
        description: dto.description,
        pathType: dto.pathType,
        category: dto.category,
        isSequential: dto.isSequential,
        isActive: dto.isActive,
        totalCredits: dto.totalCredits,
        estimatedDays: dto.estimatedDays,
        thumbnail: dto.thumbnail,
        completionCriteria: dto.completionCriteria as Prisma.JsonObject | undefined,
      },
      include: { courses: { include: { course: { select: { id: true, title: true } } } } },
    });
  }

  async addCourse(pathId: string, dto: AddPathCourseDto) {
    await this.findOne(pathId);
    return this.prisma.learningPathCourse.create({
      data: {
        learningPathId: pathId,
        courseId: dto.courseId,
        sortOrder: dto.sortOrder || 0,
        isMandatory: dto.isMandatory !== undefined ? dto.isMandatory : true,
      },
      include: {
        course: { select: { id: true, title: true, code: true } },
      },
    });
  }

  async removeCourse(pathCourseId: string) {
    return this.prisma.learningPathCourse.delete({ where: { id: pathCourseId } });
  }

  async getRecommendations(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        businessUnit: true,
        businessUnitRef: { select: { name: true, code: true } },
        department: { select: { name: true } },
        designation: { select: { name: true } },
      },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const [employeeSkills, employeeCertifications, paths] = await Promise.all([
      this.prisma.employeeSkill.findMany({
        where: { employeeId, managerRating: { not: null }, targetProficiency: { not: null } },
        include: {
          skill: {
            select: {
              name: true,
              category: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.employeeCertification.findMany({
        where: {
          employeeId,
          status: { in: [CertificationStatus.ACTIVE, CertificationStatus.PENDING_RENEWAL] },
          expiryDate: { lte: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) },
        },
        include: {
          certification: {
            select: {
              category: true,
              name: true,
            },
          },
        },
      }),
      this.prisma.learningPath.findMany({
        where: { isActive: true },
        include: {
          _count: { select: { courses: true } },
        },
        take: 100,
      }),
    ]);

    const roleHints = new Set(
      [
        employee.businessUnitRef?.name,
        employee.businessUnitRef?.code,
        employee.businessUnit,
        employee.department?.name,
        employee.designation?.name,
      ]
        .filter((value): value is string => Boolean(value))
        .map(value => value.toLowerCase())
    );

    const skillCategoryHints = new Set<string>();
    for (const item of employeeSkills) {
      if (!item.managerRating || !item.targetProficiency) continue;
      const gap =
        proficiencyRank[item.targetProficiency] -
        proficiencyRank[item.managerRating as SkillProficiency];
      if (gap > 0) {
        if (item.skill.category?.name) {
          skillCategoryHints.add(item.skill.category.name.toLowerCase());
        }
        skillCategoryHints.add(item.skill.name.toLowerCase());
      }
    }

    const certificationHints = new Set(
      employeeCertifications
        .map(item => item.certification.category?.toLowerCase())
        .filter((value): value is string => Boolean(value))
    );

    const ranked = paths
      .map(path => {
        let score = 0;
        const reasons: string[] = [];
        const category = path.category?.toLowerCase();

        if (path.pathType === LearningPathType.ROLE_BASED && category && roleHints.has(category)) {
          score += 50;
          reasons.push('role-aligned');
        }

        if (
          path.pathType === LearningPathType.SKILL_BASED &&
          category &&
          skillCategoryHints.has(category)
        ) {
          score += 45;
          reasons.push('skill-gap-aligned');
        }

        if (
          path.pathType === LearningPathType.CERTIFICATION &&
          category &&
          certificationHints.has(category)
        ) {
          score += 40;
          reasons.push('certification-renewal-aligned');
        }

        if (path.pathType === LearningPathType.COMPLIANCE) {
          score += 25;
          reasons.push('compliance-priority');
        }

        if (path.pathType === LearningPathType.CUSTOM) {
          score += 10;
          reasons.push('custom-development');
        }

        if (path.isSequential) {
          score += 5;
        }

        if ((path._count?.courses || 0) > 0) {
          score += 5;
        }

        return {
          ...path,
          recommendationScore: score,
          recommendationReasons: reasons,
        };
      })
      .filter(path => path.recommendationScore > 0)
      .sort(
        (a, b) =>
          b.recommendationScore - a.recommendationScore ||
          b.createdAt.getTime() - a.createdAt.getTime()
      )
      .slice(0, 10);

    if (ranked.length > 0) {
      return ranked;
    }

    return this.prisma.learningPath.findMany({
      where: { isActive: true },
      include: {
        _count: { select: { courses: true } },
      },
      take: 10,
      orderBy: { createdAt: 'desc' },
    });
  }

  async getPathAnalytics(pathId: string) {
    const path = await this.prisma.learningPath.findUnique({
      where: { id: pathId },
      include: {
        courses: {
          orderBy: { sortOrder: 'asc' },
          include: {
            course: {
              select: {
                id: true,
                title: true,
                code: true,
                creditHours: true,
              },
            },
          },
        },
      },
    });
    if (!path) throw new NotFoundException('Learning path not found');

    const courseIds = path.courses.map(item => item.courseId);
    if (courseIds.length === 0) {
      return {
        pathId,
        participants: 0,
        completedParticipants: 0,
        completionRate: 0,
        mandatoryCourses: 0,
        courseAnalytics: [],
      };
    }

    const enrollments = await this.prisma.courseEnrollment.findMany({
      where: { courseId: { in: courseIds } },
      select: {
        employeeId: true,
        courseId: true,
        status: true,
        completedAt: true,
      },
    });

    const criteria = this.parseCompletionCriteria(path.completionCriteria);
    const mandatoryCourseIds =
      criteria.mandatoryCourseIds && criteria.mandatoryCourseIds.length > 0
        ? criteria.mandatoryCourseIds
        : path.courses.filter(item => item.isMandatory).map(item => item.courseId);

    const courseCreditMap = new Map(
      path.courses.map(item => [item.courseId, Number(item.course.creditHours || 0)])
    );

    const byEmployee = new Map<
      string,
      {
        completed: Set<string>;
        completionTimeline: Array<{ courseId: string; completedAt: Date | null }>;
      }
    >();

    // Aggregate per-course enrolled/completed counts in the same single pass so
    // courseAnalytics is an O(1) Map lookup instead of two O(enrollments) filters
    // per course (previously O(courses * enrollments)).
    const perCourseStats = new Map<string, { enrolled: number; completed: number }>();

    for (const enrollment of enrollments) {
      if (!byEmployee.has(enrollment.employeeId)) {
        byEmployee.set(enrollment.employeeId, {
          completed: new Set<string>(),
          completionTimeline: [],
        });
      }
      const item = byEmployee.get(enrollment.employeeId)!;

      let courseStats = perCourseStats.get(enrollment.courseId);
      if (!courseStats) {
        courseStats = { enrolled: 0, completed: 0 };
        perCourseStats.set(enrollment.courseId, courseStats);
      }
      courseStats.enrolled += 1;

      if (enrollment.status === EnrollmentStatus.COMPLETED) {
        courseStats.completed += 1;
        item.completed.add(enrollment.courseId);
        item.completionTimeline.push({
          courseId: enrollment.courseId,
          completedAt: enrollment.completedAt,
        });
      }
    }

    const orderedCourseIds = path.courses.map(item => item.courseId);
    const minCourses = criteria.minCourses || mandatoryCourseIds.length;

    let completedParticipants = 0;
    for (const [, value] of byEmployee) {
      const completedIds = Array.from(value.completed);
      const completedCredits = completedIds.reduce(
        (sum, courseId) => sum + (courseCreditMap.get(courseId) || 0),
        0
      );

      const mandatorySatisfied = mandatoryCourseIds.every(courseId =>
        value.completed.has(courseId)
      );
      const minCoursesSatisfied = completedIds.length >= minCourses;
      const minCreditsSatisfied =
        criteria.minCredits !== undefined ? completedCredits >= criteria.minCredits : true;

      let sequenceSatisfied = true;
      if (path.isSequential && orderedCourseIds.length > 1) {
        const timeline = value.completionTimeline
          .filter(entry => entry.completedAt)
          .sort((a, b) => a.completedAt!.getTime() - b.completedAt!.getTime());
        const completedInOrder = timeline.map(entry => entry.courseId);

        let lastIndex = -1;
        for (const courseId of orderedCourseIds) {
          if (!value.completed.has(courseId)) continue;
          const index = completedInOrder.indexOf(courseId);
          if (index < lastIndex) {
            sequenceSatisfied = false;
            break;
          }
          lastIndex = index;
        }
      }

      if (mandatorySatisfied && minCoursesSatisfied && minCreditsSatisfied && sequenceSatisfied) {
        completedParticipants += 1;
      }
    }

    const participantCount = byEmployee.size;

    const courseAnalytics = path.courses.map(item => {
      const stats = perCourseStats.get(item.courseId);
      const enrolled = stats?.enrolled ?? 0;
      const completed = stats?.completed ?? 0;

      return {
        courseId: item.courseId,
        courseTitle: item.course.title,
        courseCode: item.course.code,
        isMandatory: item.isMandatory,
        enrolled,
        completed,
        completionRate: enrolled > 0 ? Math.round((completed / enrolled) * 100) : 0,
      };
    });

    return {
      pathId,
      participants: participantCount,
      completedParticipants,
      completionRate:
        participantCount > 0 ? Math.round((completedParticipants / participantCount) * 100) : 0,
      mandatoryCourses: mandatoryCourseIds.length,
      completionCriteria: {
        minCourses,
        minCredits: criteria.minCredits,
        mandatoryCourseIds,
      },
      courseAnalytics,
    };
  }
}
