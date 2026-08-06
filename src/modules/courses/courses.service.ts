import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import PDFDocument from 'pdfkit';
import { readFileSync } from 'fs';
import * as path from 'path';
import { PrismaService } from '../../common/prisma';
import { CourseStatus, DifficultyLevel, EnrollmentStatus, Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  assertRecordInTenant,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';
import { resolveSafeUploadPath } from '../../common/utils/storage-path.util';
import {
  CertificateDesignDto,
  CreateAssignmentDto,
  CreateCourseDto,
  CreateCourseModuleDto,
  CreateQuizDto,
  CreateQuizQuestionDto,
  GradeAssignmentSubmissionDto,
  EnrollCourseDto,
  FilterCoursesDto,
  QuizAnswerSubmissionDto,
  ScormCommitDto,
  ScormSetValueDto,
  SubmitAssignmentDto,
  SubmitQuizAttemptDto,
  UpdateCourseDto,
  UpdateEnrollmentDto,
  UpdateModuleProgressDto,
  COURSE_MODULE_CONTENT_TYPES,
} from './dto';

type NumericLike = Prisma.Decimal | number | string | null | undefined;

@Injectable()
export class CoursesService {
  private static readonly ASSIGNMENT_CONTENT_TYPE = 'ASSIGNMENT';
  private static readonly CERTIFICATE_TEMPLATE_CONTENT_TYPE = 'CERTIFICATE_TEMPLATE';
  private static readonly CERTIFICATE_TEMPLATE_TITLE = '__COURSE_CERTIFICATE_TEMPLATE__';

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService
  ) {}

  /**
   * For sequential learning paths the target course belongs to, ensure every earlier
   * (lower sortOrder) course in that path is completed by the employee before enrollment.
   */
  private async assertSequentialPathOrder(employeeId: string, courseId: string) {
    const pathMemberships = await this.prisma.learningPathCourse.findMany({
      where: {
        courseId,
        learningPath: { isSequential: true, isActive: true },
      },
      select: {
        sortOrder: true,
        learningPath: {
          select: {
            title: true,
            courses: { select: { courseId: true, sortOrder: true } },
          },
        },
      },
    });

    for (const membership of pathMemberships) {
      const priorCourseIds = membership.learningPath.courses
        .filter(item => item.sortOrder < membership.sortOrder)
        .map(item => item.courseId);
      if (priorCourseIds.length === 0) continue;

      const completed = await this.prisma.courseEnrollment.findMany({
        where: {
          employeeId,
          courseId: { in: priorCourseIds },
          status: EnrollmentStatus.COMPLETED,
        },
        select: { courseId: true },
      });
      const completedSet = new Set(completed.map(item => item.courseId));
      const missing = priorCourseIds.filter(id => !completedSet.has(id));
      if (missing.length > 0) {
        throw new BadRequestException(
          `This course is part of the sequential learning path "${membership.learningPath.title}". Complete the earlier courses in the path first.`
        );
      }
    }
  }

  private toNumber(value: NumericLike): number {
    if (value === null || value === undefined) return 0;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private toDecimal(value: NumericLike): Prisma.Decimal | undefined {
    if (value === null || value === undefined) return undefined;
    return new Prisma.Decimal(value);
  }

  private normalizeEnrollment<T extends Record<string, unknown>>(enrollment: T): T {
    if (!('progressPercent' in enrollment)) {
      return enrollment;
    }

    return {
      ...enrollment,
      progressPercent: this.toNumber(enrollment.progressPercent as NumericLike),
    } as T;
  }

  private parsePrerequisiteIds(raw: Prisma.JsonValue | null | undefined): string[] {
    if (!Array.isArray(raw)) return [];
    return raw.filter((value): value is string => typeof value === 'string');
  }

  private ensureAllowedModuleContentType(contentType?: string) {
    if (!contentType) return;
    if (!COURSE_MODULE_CONTENT_TYPES.some(type => type === contentType)) {
      throw new BadRequestException(`Unsupported module content type: ${contentType}`);
    }
  }

  private validateModulePayload(dto: CreateCourseModuleDto) {
    this.ensureAllowedModuleContentType(dto.contentType);
    const normalizedType = dto.contentType || 'HTML';
    const requiresUrl = ['SCORM', 'VIDEO', 'DOCUMENT'];
    if (requiresUrl.includes(normalizedType) && !dto.contentUrl) {
      throw new BadRequestException(`${normalizedType} module requires contentUrl`);
    }
    if (!dto.content && !dto.contentUrl) {
      throw new BadRequestException('Module must contain content or contentUrl');
    }
  }

  private async validateCoursePrerequisites(
    prerequisiteIds: string[] | undefined,
    currentCourseId?: string
  ) {
    if (!prerequisiteIds || prerequisiteIds.length === 0) return;

    const normalized = Array.from(new Set(prerequisiteIds.filter(Boolean)));
    if (normalized.length !== prerequisiteIds.length) {
      throw new BadRequestException('Prerequisites must not contain duplicates');
    }
    if (currentCourseId && normalized.includes(currentCourseId)) {
      throw new BadRequestException('Course cannot be a prerequisite of itself');
    }

    const count = await this.prisma.course.count({
      where: { id: { in: normalized } },
    });
    if (count !== normalized.length) {
      throw new BadRequestException('One or more prerequisite courses do not exist');
    }
  }

  private validateExternalCourseCost(
    courseType: string | undefined,
    cost: number | undefined | null
  ) {
    if (courseType === 'EXTERNAL' && (cost === null || cost === undefined)) {
      throw new BadRequestException('External courses require a cost');
    }
  }

  // ---- Course CRUD ----

  async create(dto: CreateCourseDto) {
    this.validateExternalCourseCost(dto.courseType, dto.cost);
    await this.validateCoursePrerequisites(dto.prerequisites);

    return this.prisma.course.create({
      data: {
        title: dto.title,
        code: dto.code,
        description: dto.description,
        courseType: dto.courseType,
        difficultyLevel: dto.difficultyLevel || DifficultyLevel.BEGINNER,
        category: dto.category,
        durationMinutes: dto.durationMinutes,
        creditHours: dto.creditHours,
        cost: dto.cost,
        contentUrl: dto.contentUrl,
        syllabus: dto.syllabus,
        instructorName: dto.instructorName,
        maxEnrollments: dto.maxEnrollments,
        isMandatory: dto.isMandatory || false,
        isPublic: dto.isPublic !== undefined ? dto.isPublic : true,
        validityDays: dto.validityDays,
        prerequisites: dto.prerequisites as Prisma.JsonArray | undefined,
        thumbnail: dto.thumbnail,
      },
      include: { modules: true, _count: { select: { enrollments: true } } },
    });
  }

  async findAll(filters: FilterCoursesDto) {
    const where: Prisma.CourseWhereInput = {};
    if (filters.courseType) where.courseType = filters.courseType;
    if (filters.status) where.status = filters.status;
    if (filters.difficultyLevel) where.difficultyLevel = filters.difficultyLevel;
    if (filters.category) where.category = filters.category;
    if (filters.search) {
      where.OR = [
        { title: { contains: filters.search, mode: 'insensitive' } },
        { description: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.course.findMany({
        where,
        skip: filters.skip ? Number(filters.skip) : undefined,
        // Default + hard-cap page size so an omitted/oversized take cannot
        // return the entire catalog (with its _count subqueries) in one response.
        take: Math.min(filters.take ? Number(filters.take) : 50, 100),
        include: {
          _count: { select: { enrollments: true, modules: true, quizzes: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.course.count({ where }),
    ]);

    return { data, total };
  }

  async findOne(id: string) {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: {
        modules: { orderBy: { sortOrder: 'asc' } },
        quizzes: { include: { _count: { select: { questions: true } } } },
        _count: { select: { enrollments: true } },
      },
    });
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }

  async update(id: string, dto: UpdateCourseDto) {
    const existing = await this.findOne(id);
    const nextCourseType = dto.courseType || existing.courseType;
    const existingCost =
      existing.cost && typeof existing.cost === 'object' && 'toNumber' in existing.cost
        ? existing.cost.toNumber()
        : Number(existing.cost || 0);
    this.validateExternalCourseCost(nextCourseType, dto.cost ?? existingCost);
    await this.validateCoursePrerequisites(dto.prerequisites, id);

    return this.prisma.course.update({
      where: { id },
      data: {
        title: dto.title,
        code: dto.code,
        description: dto.description,
        courseType: dto.courseType,
        status: dto.status,
        difficultyLevel: dto.difficultyLevel,
        category: dto.category,
        durationMinutes: dto.durationMinutes,
        creditHours: dto.creditHours,
        cost: dto.cost,
        contentUrl: dto.contentUrl,
        syllabus: dto.syllabus,
        instructorName: dto.instructorName,
        isMandatory: dto.isMandatory,
        isPublic: dto.isPublic,
        maxEnrollments: dto.maxEnrollments,
        validityDays: dto.validityDays,
        prerequisites: dto.prerequisites as Prisma.JsonArray | undefined,
        thumbnail: dto.thumbnail,
      },
      include: { modules: true },
    });
  }

  async getDashboardStats() {
    const [total, byType, byStatus, enrollments] = await Promise.all([
      this.prisma.course.count(),
      this.prisma.course.groupBy({ by: ['courseType'], _count: true }),
      this.prisma.course.groupBy({ by: ['status'], _count: true }),
      this.prisma.courseEnrollment.count(),
    ]);

    return {
      totalCourses: total,
      totalEnrollments: enrollments,
      byType: byType.reduce((acc, i) => ({ ...acc, [i.courseType]: i._count }), {}),
      byStatus: byStatus.reduce((acc, i) => ({ ...acc, [i.status]: i._count }), {}),
    };
  }

  // ---- Course Modules ----

  async addModule(courseId: string, dto: CreateCourseModuleDto) {
    await this.findOne(courseId);
    this.validateModulePayload(dto);

    return this.prisma.courseModule.create({
      data: {
        courseId,
        title: dto.title,
        description: dto.description,
        content: dto.content,
        contentUrl: dto.contentUrl,
        contentType: dto.contentType,
        sortOrder: dto.sortOrder || 0,
        durationMinutes: dto.durationMinutes,
        isMandatory: dto.isMandatory !== undefined ? dto.isMandatory : true,
      },
    });
  }

  async updateModule(moduleId: string, dto: CreateCourseModuleDto) {
    this.validateModulePayload(dto);

    const existing = await this.prisma.courseModule.findUnique({
      where: { id: moduleId },
      select: { id: true, contentType: true },
    });
    if (!existing) throw new NotFoundException('Course module not found');

    // Changing a module's contentType after learners have progress silently
    // re-bases everyone's computed enrollment progress (recalculateEnrollmentProgress
    // keys off contentType/isMandatory) and can flip COMPLETED state. Block the
    // content-type change once any learner progress exists for this module.
    if (dto.contentType !== undefined && dto.contentType !== existing.contentType) {
      const progressCount = await this.prisma.courseModuleProgress.count({
        where: { moduleId },
      });
      if (progressCount > 0) {
        throw new ConflictException(
          'Cannot change module content type after learners have started this module; ' +
            'recreate the module or migrate learner progress explicitly.'
        );
      }
    }

    return this.prisma.courseModule.update({
      where: { id: moduleId },
      data: {
        title: dto.title,
        description: dto.description,
        content: dto.content,
        contentUrl: dto.contentUrl,
        contentType: dto.contentType,
        sortOrder: dto.sortOrder,
        durationMinutes: dto.durationMinutes,
        isMandatory: dto.isMandatory,
      },
    });
  }

  async deleteModule(moduleId: string) {
    return this.prisma.courseModule.delete({ where: { id: moduleId } });
  }

  // ---- Enrollment ----

  async enroll(dto: EnrollCourseDto, user?: AuthenticatedUser) {
    const course = await this.prisma.course.findUnique({
      where: { id: dto.courseId },
      select: {
        id: true,
        status: true,
        maxEnrollments: true,
        prerequisites: true,
        validityDays: true,
      },
    });
    if (!course) throw new NotFoundException('Course not found');
    if (course.status !== CourseStatus.PUBLISHED) {
      throw new BadRequestException('Only published courses can be enrolled');
    }

    // Verify the target employee exists in / belongs to the caller's company before
    // creating a courseEnrollment (courseEnrollment is not tenant-scoped — it has no
    // companyId column — so without this an admin could enroll a foreign-tenant employee).
    await this.assertEmployeeInScope(dto.employeeId, user);

    const existing = await this.prisma.courseEnrollment.findUnique({
      where: {
        employeeId_courseId: {
          employeeId: dto.employeeId,
          courseId: dto.courseId,
        },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Employee is already enrolled in this course');
    }

    const prerequisiteIds = this.parsePrerequisiteIds(course.prerequisites);
    if (prerequisiteIds.length > 0) {
      const completedPrerequisites = await this.prisma.courseEnrollment.findMany({
        where: {
          employeeId: dto.employeeId,
          courseId: { in: prerequisiteIds },
          status: EnrollmentStatus.COMPLETED,
        },
        select: { courseId: true },
      });
      const completedSet = new Set(completedPrerequisites.map(item => item.courseId));
      const missing = prerequisiteIds.filter(id => !completedSet.has(id));
      if (missing.length > 0) {
        throw new BadRequestException(`Prerequisites not completed: ${missing.join(', ')}`);
      }
    }

    // Enforce sequential learning-path order: a course that belongs to a sequential
    // learning path can only be enrolled once every earlier (lower sortOrder) course in
    // that path has been completed by the employee.
    await this.assertSequentialPathOrder(dto.employeeId, dto.courseId);

    const expiresAt = course.validityDays
      ? new Date(Date.now() + course.validityDays * 24 * 60 * 60 * 1000)
      : undefined;

    // Re-check capacity and create the enrollment atomically so concurrent
    // enrollments cannot both pass the check and exceed maxEnrollments.
    const enrollment = await this.prisma.$transaction(async tx => {
      if (course.maxEnrollments) {
        const activeEnrollments = await tx.courseEnrollment.count({
          where: {
            courseId: course.id,
            status: {
              notIn: [EnrollmentStatus.DROPPED, EnrollmentStatus.FAILED, EnrollmentStatus.EXPIRED],
            },
          },
        });
        if (activeEnrollments >= course.maxEnrollments) {
          throw new BadRequestException('Course capacity reached');
        }
      }

      return tx.courseEnrollment.create({
        data: {
          employeeId: dto.employeeId,
          courseId: dto.courseId,
          status: EnrollmentStatus.ENROLLED,
          expiresAt,
        },
        include: {
          course: { select: { id: true, title: true, code: true, courseType: true } },
          employee: { select: { id: true, firstName: true, lastName: true } },
        },
      });
    });

    return this.normalizeEnrollment(enrollment);
  }

  /**
   * Resolve the target employee through the tenant-scoped `employee` table and
   * assert it belongs to the caller's company. Learner tables (courseEnrollment,
   * quizAttempt, employeeCertification) carry no companyId, so this is the only
   * cross-tenant write guard for admin-initiated learner writes. A `null` company
   * scope (super-admin / API client) skips the company match but still validates
   * the employee exists. When no user context is supplied (internal callers /
   * existing tests) the check is skipped.
   */
  private async assertEmployeeInScope(employeeId: string, user?: AuthenticatedUser) {
    if (!user) return;
    const companyId = resolveTenantScopeCompanyId(user);
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee || (companyId !== null && employee.companyId !== companyId)) {
      throw new NotFoundException('Employee not found');
    }
  }

  async updateEnrollment(enrollmentId: string, dto: UpdateEnrollmentDto) {
    const existing = await this.prisma.courseEnrollment.findUnique({
      where: { id: enrollmentId },
      include: {
        course: { select: { id: true, validityDays: true } },
      },
    });
    if (!existing) throw new NotFoundException('Enrollment not found');

    const data: Record<string, unknown> = {};
    if (dto.status) {
      data.status = dto.status;
      if (dto.status === EnrollmentStatus.IN_PROGRESS && !existing.startedAt) {
        data.startedAt = new Date();
      }
      if (dto.status === EnrollmentStatus.COMPLETED) {
        data.completedAt = new Date();
        if (dto.progressPercent === undefined) data.progressPercent = this.toDecimal(100);
        if (existing.course.validityDays) {
          data.expiresAt = new Date(
            Date.now() + existing.course.validityDays * 24 * 60 * 60 * 1000
          );
        }
      }
    }

    if (dto.progressPercent !== undefined) {
      data.progressPercent = this.toDecimal(dto.progressPercent);
      if (!dto.status && dto.progressPercent > 0 && existing.status === EnrollmentStatus.ENROLLED) {
        data.status = EnrollmentStatus.IN_PROGRESS;
        data.startedAt = existing.startedAt || new Date();
      }
      if (!dto.status && dto.progressPercent >= 100) {
        data.status = EnrollmentStatus.COMPLETED;
        data.completedAt = new Date();
        if (existing.course.validityDays) {
          data.expiresAt = new Date(
            Date.now() + existing.course.validityDays * 24 * 60 * 60 * 1000
          );
        }
      }
    }

    if (dto.timeSpentMinutes !== undefined) data.timeSpentMinutes = dto.timeSpentMinutes;
    if (dto.score !== undefined) data.score = dto.score;
    if (dto.grade) data.grade = dto.grade;
    if (dto.rating) data.rating = dto.rating;
    if (dto.feedbackText) data.feedbackText = dto.feedbackText;
    data.lastAccessedAt = new Date();

    const enrollment = await this.prisma.courseEnrollment.update({
      where: { id: enrollmentId },
      data,
      include: {
        course: { select: { id: true, title: true, code: true } },
      },
    });

    return this.normalizeEnrollment(enrollment);
  }

  async getEnrollmentRecord(enrollmentId: string, user?: AuthenticatedUser) {
    const enrollment = await this.prisma.courseEnrollment.findUnique({
      where: { id: enrollmentId },
      select: {
        id: true,
        employeeId: true,
        courseId: true,
        status: true,
        // CourseEnrollment has no companyId column and is covered by neither the
        // Prisma tenant-isolation middleware nor Postgres RLS, so the owning
        // company can only be resolved via its tenant-scoped Employee relation.
        employee: { select: { companyId: true } },
      },
    });
    if (!enrollment) throw new NotFoundException('Enrollment not found');
    // Assert the enrollment belongs to the caller's tenant BEFORE any admin
    // branch can read/mutate it. Super-admin (null scope) passes. When no user
    // context is supplied (internal callers) the check is skipped.
    if (user) {
      assertRecordInTenant(resolveTenantScopeCompanyId(user), enrollment.employee?.companyId ?? null);
    }
    return enrollment;
  }

  async employeeHasCourseAccess(courseId: string, employeeId: string) {
    const enrollment = await this.prisma.courseEnrollment.findUnique({
      where: {
        employeeId_courseId: {
          employeeId,
          courseId,
        },
      },
      select: { id: true },
    });

    return Boolean(enrollment);
  }

  async getMyEnrollments(employeeId: string, user?: AuthenticatedUser) {
    // The target employee is supplied by the caller and CourseEnrollment is not
    // tenant-scoped, so verify the employee belongs to the caller's company
    // before reading their learning records (blocks cross-tenant by-employeeId IDOR).
    await this.assertEmployeeInScope(employeeId, user);
    const enrollments = await this.prisma.courseEnrollment.findMany({
      where: { employeeId },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            code: true,
            courseType: true,
            difficultyLevel: true,
            durationMinutes: true,
            thumbnail: true,
            description: true,
          },
        },
        moduleProgresses: {
          include: {
            module: { select: { id: true, title: true, contentType: true, sortOrder: true } },
          },
          orderBy: { module: { sortOrder: 'asc' } },
        },
        quizAttempts: {
          include: { quiz: { select: { id: true, title: true, passingScore: true } } },
          orderBy: [{ submittedAt: 'desc' }],
        },
        assignmentSubmissions: {
          include: {
            assignmentModule: { select: { id: true, title: true, contentType: true } },
          },
          orderBy: { submittedAt: 'desc' },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    });

    return enrollments.map(enrollment => this.normalizeEnrollment(enrollment));
  }

  async getCourseEnrollments(courseId: string, user?: AuthenticatedUser) {
    await this.findOne(courseId);
    // Scope the returned learner records (which carry employee PII) to the
    // actor's company so a tenant admin cannot read enrollees from other tenants.
    const companyId = resolveTenantScopeCompanyId(user);
    const enrollments = await this.prisma.courseEnrollment.findMany({
      where: { courseId, ...(companyId ? { employee: { companyId } } : {}) },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
      orderBy: { enrolledAt: 'desc' },
    });

    return enrollments.map(enrollment => this.normalizeEnrollment(enrollment));
  }

  async getModuleProgress(enrollmentId: string) {
    await this.getEnrollmentRecord(enrollmentId);

    return this.prisma.courseModuleProgress.findMany({
      where: { enrollmentId },
      include: {
        module: {
          select: {
            id: true,
            title: true,
            description: true,
            contentType: true,
            durationMinutes: true,
            sortOrder: true,
            isMandatory: true,
          },
        },
      },
      orderBy: { module: { sortOrder: 'asc' } },
    });
  }

  async updateModuleProgress(enrollmentId: string, moduleId: string, dto: UpdateModuleProgressDto) {
    const enrollment = await this.prisma.courseEnrollment.findUnique({
      where: { id: enrollmentId },
      select: {
        id: true,
        employeeId: true,
        courseId: true,
        status: true,
        startedAt: true,
      },
    });
    if (!enrollment) throw new NotFoundException('Enrollment not found');

    const module = await this.prisma.courseModule.findUnique({
      where: { id: moduleId },
      select: { id: true, courseId: true },
    });
    if (!module) throw new NotFoundException('Course module not found');
    if (module.courseId !== enrollment.courseId) {
      throw new BadRequestException('Module does not belong to the enrollment course');
    }

    const current = await this.prisma.courseModuleProgress.findUnique({
      where: { enrollmentId_moduleId: { enrollmentId, moduleId } },
      select: { startedAt: true, completedAt: true },
    });

    const progressPercent =
      dto.progressPercent !== undefined
        ? dto.progressPercent
        : dto.status === 'COMPLETED'
          ? 100
          : undefined;
    const status =
      dto.status ||
      (progressPercent !== undefined
        ? progressPercent >= 100
          ? 'COMPLETED'
          : progressPercent > 0
            ? 'IN_PROGRESS'
            : 'NOT_STARTED'
        : undefined);

    const now = new Date();
    const record = await this.prisma.courseModuleProgress.upsert({
      where: { enrollmentId_moduleId: { enrollmentId, moduleId } },
      update: {
        status,
        progressPercent:
          progressPercent !== undefined ? this.toDecimal(progressPercent) : undefined,
        timeSpentMinutes: dto.timeSpentMinutes,
        notes: dto.notes,
        startedAt:
          status === 'IN_PROGRESS' || status === 'COMPLETED'
            ? current?.startedAt || now
            : current?.startedAt,
        completedAt: status === 'COMPLETED' ? current?.completedAt || now : undefined,
        lastAccessedAt: now,
      },
      create: {
        enrollmentId,
        moduleId,
        employeeId: enrollment.employeeId,
        status: status || 'NOT_STARTED',
        progressPercent: this.toDecimal(progressPercent || 0),
        timeSpentMinutes: dto.timeSpentMinutes || 0,
        notes: dto.notes,
        startedAt: status === 'IN_PROGRESS' || status === 'COMPLETED' ? now : undefined,
        completedAt: status === 'COMPLETED' ? now : undefined,
        lastAccessedAt: now,
      },
      include: {
        module: { select: { id: true, title: true, contentType: true, sortOrder: true } },
      },
    });

    await this.recalculateEnrollmentProgress(enrollmentId);

    return {
      ...record,
      progressPercent: this.toNumber(record.progressPercent as NumericLike),
    };
  }

  // ---- SCORM Runtime Tracking ----

  private async loadScormProgress(enrollmentId: string, moduleId: string) {
    const enrollment = await this.prisma.courseEnrollment.findUnique({
      where: { id: enrollmentId },
      select: { id: true, employeeId: true, courseId: true },
    });
    if (!enrollment) throw new NotFoundException('Enrollment not found');

    const module = await this.prisma.courseModule.findUnique({
      where: { id: moduleId },
      select: { id: true, courseId: true, contentType: true },
    });
    if (!module) throw new NotFoundException('Course module not found');
    if (module.courseId !== enrollment.courseId) {
      throw new BadRequestException('Module does not belong to the enrollment course');
    }
    if (module.contentType !== 'SCORM') {
      throw new BadRequestException('SCORM tracking is only allowed on SCORM modules');
    }

    const progress = await this.prisma.courseModuleProgress.findUnique({
      where: { enrollmentId_moduleId: { enrollmentId, moduleId } },
    });

    return { enrollment, progress };
  }

  private parseCmiData(raw: Prisma.JsonValue | null | undefined): Record<string, string> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
      else if (v !== null && v !== undefined) out[k] = String(v);
    }
    return out;
  }

  private deriveScormStatus(cmi: Record<string, string>): {
    status: string;
    progressPercent: number;
    completion?: string;
    success?: string;
    scoreScaled?: number;
    scoreRaw?: number;
  } {
    // SCORM 2004
    const completion = cmi['cmi.completion_status'] || cmi['cmi.core.lesson_status'] || undefined;
    const success = cmi['cmi.success_status'] || undefined;

    const scaledRaw = cmi['cmi.score.scaled'];
    const scoreScaled = scaledRaw !== undefined && scaledRaw !== '' ? Number(scaledRaw) : undefined;

    const rawScoreRaw = cmi['cmi.score.raw'] || cmi['cmi.core.score.raw'];
    const scoreRaw =
      rawScoreRaw !== undefined && rawScoreRaw !== '' ? Number(rawScoreRaw) : undefined;

    let status = 'IN_PROGRESS';
    let progressPercent = 0;

    if (completion === 'completed' || completion === 'passed' || success === 'passed') {
      status = 'COMPLETED';
      progressPercent = 100;
    } else if (completion === 'failed' || success === 'failed') {
      // A failed SCORM attempt is NOT a completion: the learner reached the end of
      // the content but did not pass. It must never report 100% (which would let
      // recalculateEnrollmentProgress mark the enrollment COMPLETED and unlock the
      // certificate). Reflect "content reached but not passed" with sub-100 progress.
      status = 'IN_PROGRESS';
      progressPercent = 99;
    } else if (
      completion === 'incomplete' ||
      completion === 'browsed' ||
      Object.keys(cmi).length > 0
    ) {
      status = 'IN_PROGRESS';
      const progressMeasure = cmi['cmi.progress_measure'];
      if (progressMeasure !== undefined && progressMeasure !== '') {
        const measure = Number(progressMeasure);
        if (Number.isFinite(measure)) {
          progressPercent = Math.min(100, Math.max(0, measure * 100));
        }
      }
    }

    return {
      status,
      progressPercent,
      completion,
      success,
      scoreScaled:
        scoreScaled !== undefined && Number.isFinite(scoreScaled) ? scoreScaled : undefined,
      scoreRaw: scoreRaw !== undefined && Number.isFinite(scoreRaw) ? scoreRaw : undefined,
    };
  }

  async getScormState(enrollmentId: string, moduleId: string) {
    const { progress } = await this.loadScormProgress(enrollmentId, moduleId);
    const cmi = this.parseCmiData(progress?.scormCmiData ?? null);
    return {
      enrollmentId,
      moduleId,
      cmi,
      completion: progress?.scormCompletion ?? null,
      success: progress?.scormSuccess ?? null,
      scoreScaled: progress?.scormScoreScaled ?? null,
      scoreRaw: progress?.scormScoreRaw ?? null,
      totalTimeSeconds: progress?.scormTotalTime ?? 0,
      sessionTimeSeconds: progress?.scormSessionTime ?? null,
    };
  }

  async getScormValue(enrollmentId: string, moduleId: string, key: string) {
    const { progress } = await this.loadScormProgress(enrollmentId, moduleId);
    const cmi = this.parseCmiData(progress?.scormCmiData ?? null);
    return { key, value: cmi[key] ?? '' };
  }

  async setScormValue(enrollmentId: string, moduleId: string, dto: ScormSetValueDto) {
    return this.commitScormData(enrollmentId, moduleId, { data: { [dto.key]: dto.value } });
  }

  async commitScormData(enrollmentId: string, moduleId: string, dto: ScormCommitDto) {
    const { enrollment, progress } = await this.loadScormProgress(enrollmentId, moduleId);

    const existing = this.parseCmiData(progress?.scormCmiData ?? null);
    const incoming: Record<string, string> = {};
    for (const [k, v] of Object.entries(dto.data || {})) {
      if (typeof k !== 'string' || k.length === 0) continue;
      incoming[k] = v == null ? '' : String(v);
    }
    const merged = { ...existing, ...incoming };

    const derived = this.deriveScormStatus(merged);
    const sessionSeconds = dto.sessionTimeSeconds ?? 0;
    const previousTotal = progress?.scormTotalTime ?? 0;
    const newTotal = previousTotal + Math.max(0, sessionSeconds);
    const newTimeSpentMinutes =
      (progress?.timeSpentMinutes ?? 0) + Math.floor(Math.max(0, sessionSeconds) / 60);

    const now = new Date();
    const status = derived.status;

    const record = await this.prisma.courseModuleProgress.upsert({
      where: { enrollmentId_moduleId: { enrollmentId, moduleId } },
      update: {
        scormCmiData: merged as unknown as Prisma.InputJsonValue,
        scormCompletion: derived.completion ?? null,
        scormSuccess: derived.success ?? null,
        scormScoreScaled: derived.scoreScaled ?? null,
        scormScoreRaw: derived.scoreRaw ?? null,
        scormSessionTime: sessionSeconds > 0 ? sessionSeconds : progress?.scormSessionTime,
        scormTotalTime: newTotal,
        status,
        progressPercent: this.toDecimal(derived.progressPercent),
        timeSpentMinutes: newTimeSpentMinutes,
        startedAt: progress?.startedAt ?? now,
        completedAt:
          status === 'COMPLETED' ? (progress?.completedAt ?? now) : progress?.completedAt,
        lastAccessedAt: now,
      },
      create: {
        enrollmentId,
        moduleId,
        employeeId: enrollment.employeeId,
        scormCmiData: merged as unknown as Prisma.InputJsonValue,
        scormCompletion: derived.completion ?? null,
        scormSuccess: derived.success ?? null,
        scormScoreScaled: derived.scoreScaled ?? null,
        scormScoreRaw: derived.scoreRaw ?? null,
        scormSessionTime: sessionSeconds > 0 ? sessionSeconds : null,
        scormTotalTime: Math.max(0, sessionSeconds),
        status,
        progressPercent: this.toDecimal(derived.progressPercent),
        timeSpentMinutes: Math.floor(Math.max(0, sessionSeconds) / 60),
        startedAt: now,
        completedAt: status === 'COMPLETED' ? now : null,
        lastAccessedAt: now,
      },
    });

    await this.recalculateEnrollmentProgress(enrollmentId);

    return {
      enrollmentId,
      moduleId,
      status: record.status,
      progressPercent: this.toNumber(record.progressPercent as NumericLike),
      completion: record.scormCompletion,
      success: record.scormSuccess,
      scoreScaled: record.scormScoreScaled,
      scoreRaw: record.scormScoreRaw,
      totalTimeSeconds: record.scormTotalTime,
      cmi: this.parseCmiData(record.scormCmiData ?? null),
    };
  }

  // ---- Quiz ----

  async createQuiz(dto: CreateQuizDto) {
    await this.findOne(dto.courseId);

    return this.prisma.quiz.create({
      data: {
        courseId: dto.courseId,
        title: dto.title,
        description: dto.description,
        passingScore: dto.passingScore || 70,
        timeLimitMinutes: dto.timeLimitMinutes,
        maxAttempts: dto.maxAttempts || 3,
        shuffleQuestions: dto.shuffleQuestions !== undefined ? dto.shuffleQuestions : true,
      },
      include: { _count: { select: { questions: true } } },
    });
  }

  async addQuizQuestion(quizId: string, dto: CreateQuizQuestionDto) {
    const quiz = await this.prisma.quiz.findUnique({
      where: { id: quizId },
      select: { id: true },
    });
    if (!quiz) throw new NotFoundException('Quiz not found');

    return this.prisma.quizQuestion.create({
      data: {
        quizId,
        questionText: dto.questionText,
        questionType: dto.questionType || 'MULTIPLE_CHOICE',
        options: dto.options,
        correctAnswer: dto.correctAnswer,
        explanation: dto.explanation,
        points: dto.points || 1,
        sortOrder: dto.sortOrder || 0,
      },
    });
  }

  async getQuizWithQuestions(quizId: string) {
    const quiz = await this.prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        questions: { orderBy: { sortOrder: 'asc' } },
        course: { select: { id: true, title: true } },
      },
    });
    if (!quiz) throw new NotFoundException('Quiz not found');
    return quiz;
  }

  async getQuizForLearner(quizId: string, employeeId: string) {
    const quiz = await this.getQuizWithQuestions(quizId);
    const enrollment = await this.findEnrollmentForCourse(quiz.course.id, employeeId);
    if (!enrollment) {
      throw new BadRequestException('Employee is not enrolled in this course');
    }

    return {
      ...quiz,
      questions: quiz.questions.map(question => ({
        id: question.id,
        quizId: question.quizId,
        questionText: question.questionText,
        questionType: question.questionType,
        options: this.sanitizeLearnerOptions(question.options),
        points: question.points,
        sortOrder: question.sortOrder,
      })),
    };
  }

  /**
   * Strip answer-key markers from quiz options before exposing them to a learner.
   * Options may be authored as plain strings (already safe) or as objects that can
   * carry an `isCorrect`/`correct` flag the grader reads (correctTokensFromOptions).
   * For object options we return only display fields so the correct answer is not
   * revealed in the learner-facing payload.
   */
  private sanitizeLearnerOptions(options: Prisma.JsonValue | null | undefined): Prisma.JsonValue {
    if (!Array.isArray(options)) return options ?? null;

    return options.map(option => {
      if (!option || typeof option !== 'object' || Array.isArray(option)) {
        return option as Prisma.JsonValue;
      }
      const record = option as Record<string, unknown>;
      const safe: Record<string, Prisma.JsonValue> = {};
      for (const key of ['value', 'label', 'text', 'id'] as const) {
        if (record[key] !== undefined) {
          safe[key] = record[key] as Prisma.JsonValue;
        }
      }
      return safe;
    }) as Prisma.JsonValue;
  }

  async submitQuizAttempt(quizId: string, employeeId: string, dto: SubmitQuizAttemptDto) {
    const quiz = await this.prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        questions: { orderBy: { sortOrder: 'asc' } },
        course: { select: { id: true, title: true } },
      },
    });
    if (!quiz) throw new NotFoundException('Quiz not found');

    const enrollment = await this.findEnrollmentForCourse(quiz.courseId, employeeId);
    if (!enrollment) {
      throw new BadRequestException('Employee is not enrolled in this course');
    }

    const answersByQuestion = new Map<string, QuizAnswerSubmissionDto>();
    for (const answer of dto.answers) {
      if (answersByQuestion.has(answer.questionId)) {
        throw new BadRequestException(`Duplicate answer for question: ${answer.questionId}`);
      }
      answersByQuestion.set(answer.questionId, answer);
    }
    const submittedQuestionIds = new Set(answersByQuestion.keys());
    const validQuestionIds = new Set(quiz.questions.map(question => question.id));
    const invalidQuestionIds = Array.from(submittedQuestionIds).filter(
      id => !validQuestionIds.has(id)
    );
    if (invalidQuestionIds.length > 0) {
      throw new BadRequestException(
        `Answer contains questions outside this quiz: ${invalidQuestionIds.join(', ')}`
      );
    }

    const answerRows = quiz.questions.map(question => {
      const submitted = answersByQuestion.get(question.id);
      const isCorrect = submitted
        ? this.isAnswerCorrect(question.correctAnswer, question.options, submitted.answer)
        : false;
      const pointsAwarded = isCorrect ? question.points : 0;

      return {
        questionId: question.id,
        answer: submitted?.answer as Prisma.InputJsonValue | undefined,
        isCorrect,
        pointsAwarded,
      };
    });

    const totalPoints = quiz.questions.reduce((sum, question) => sum + question.points, 0);
    const earnedPoints = answerRows.reduce((sum, answer) => sum + answer.pointsAwarded, 0);
    const score = totalPoints > 0 ? Number(((earnedPoints / totalPoints) * 100).toFixed(2)) : 0;
    const passed = score >= quiz.passingScore;

    // Count prior attempts and create the new attempt atomically so concurrent
    // submissions cannot both pass the max-attempts check and exceed maxAttempts.
    const attempt = await this.prisma.$transaction(async tx => {
      const attemptCount = await tx.quizAttempt.count({
        where: { quizId, employeeId },
      });
      if (attemptCount >= quiz.maxAttempts) {
        throw new BadRequestException(
          `Maximum attempts reached for this quiz (${quiz.maxAttempts})`
        );
      }

      const created = await tx.quizAttempt.create({
        data: {
          quizId,
          employeeId,
          enrollmentId: enrollment.id,
          attemptNumber: attemptCount + 1,
          totalPoints,
          earnedPoints,
          score,
          passed,
          answers: {
            create: answerRows.map(answer => ({
              questionId: answer.questionId,
              answer: answer.answer === undefined ? Prisma.JsonNull : answer.answer,
              isCorrect: answer.isCorrect,
              pointsAwarded: answer.pointsAwarded,
            })),
          },
        },
        include: {
          quiz: { select: { id: true, title: true, passingScore: true } },
          answers: {
            include: {
              question: {
                select: { id: true, questionText: true, points: true, explanation: true },
              },
            },
            orderBy: { question: { sortOrder: 'asc' } },
          },
        },
      });

      const existingScore = Number(enrollment.score || 0);
      await tx.courseEnrollment.update({
        where: { id: enrollment.id },
        data: {
          score: Math.max(existingScore, score),
          grade: passed ? 'PASS' : enrollment.grade,
          lastAccessedAt: new Date(),
          status:
            enrollment.status === EnrollmentStatus.ENROLLED
              ? EnrollmentStatus.IN_PROGRESS
              : enrollment.status,
          startedAt: enrollment.startedAt || new Date(),
        },
      });

      return created;
    });

    return attempt;
  }

  async getQuizAttempts(quizId: string, employeeId?: string, user?: AuthenticatedUser) {
    const quiz = await this.prisma.quiz.findUnique({
      where: { id: quizId },
      select: { id: true },
    });
    if (!quiz) throw new NotFoundException('Quiz not found');

    // Quizzes carry no companyId and QuizAttempt is not RLS-scoped. When no
    // employeeId is supplied (admin branch) the attempts must still be confined
    // to the caller's tenant via the employee relation so a tenant admin cannot
    // read every tenant's learners (and their PII) for a shared quiz.
    const companyId = resolveTenantScopeCompanyId(user);
    return this.prisma.quizAttempt.findMany({
      where: { quizId, employeeId, ...(companyId ? { employee: { companyId } } : {}) },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        answers: {
          include: {
            question: { select: { id: true, questionText: true, points: true, explanation: true } },
          },
          orderBy: { question: { sortOrder: 'asc' } },
        },
      },
      orderBy: [{ employeeId: 'asc' }, { attemptNumber: 'desc' }],
    });
  }

  // ---- Assignment ----

  async createAssignment(courseId: string, dto: CreateAssignmentDto) {
    await this.findOne(courseId);

    const lastModule = await this.prisma.courseModule.findFirst({
      where: { courseId },
      select: { sortOrder: true },
      orderBy: { sortOrder: 'desc' },
    });

    return this.prisma.courseModule.create({
      data: {
        courseId,
        title: dto.title,
        description: dto.instructions?.trim() || dto.title,
        contentType: CoursesService.ASSIGNMENT_CONTENT_TYPE,
        content: JSON.stringify({
          instructions: dto.instructions || null,
          dueInDays: dto.dueInDays || null,
          maxScore: dto.maxScore || null,
          submissionType: dto.submissionType || 'TEXT',
          allowLateSubmissions: dto.allowLateSubmissions || false,
          attachments: dto.attachments || [],
        }),
        isMandatory: true,
        sortOrder: (lastModule?.sortOrder ?? -1) + 1,
      },
    });
  }

  async getAssignments(courseId: string) {
    await this.findOne(courseId);
    const modules = await this.prisma.courseModule.findMany({
      where: { courseId, contentType: CoursesService.ASSIGNMENT_CONTENT_TYPE },
      orderBy: { sortOrder: 'asc' },
    });

    return modules.map(module => ({
      ...module,
      assignment: this.parseJsonObject(module.content),
    }));
  }

  async submitAssignment(assignmentModuleId: string, employeeId: string, dto: SubmitAssignmentDto) {
    const assignmentModule = await this.prisma.courseModule.findUnique({
      where: { id: assignmentModuleId },
      select: {
        id: true,
        courseId: true,
        contentType: true,
        content: true,
        createdAt: true,
      },
    });
    if (!assignmentModule) throw new NotFoundException('Assignment not found');
    if (assignmentModule.contentType !== CoursesService.ASSIGNMENT_CONTENT_TYPE) {
      throw new BadRequestException('Module is not an assignment');
    }

    const enrollment = await this.findEnrollmentForCourse(assignmentModule.courseId, employeeId);
    if (!enrollment) {
      throw new BadRequestException('Employee is not enrolled in this course');
    }
    const hasSubmission =
      Boolean(dto.submissionText?.trim()) ||
      Boolean(dto.submissionUrl?.trim()) ||
      Boolean(dto.attachments?.length);
    if (!hasSubmission) {
      throw new BadRequestException('Assignment submission requires text, URL, or attachment');
    }

    const assignment = this.parseJsonObject(assignmentModule.content);
    const dueInDays = Number(assignment?.dueInDays || 0);
    const allowLateSubmissions = Boolean(assignment?.allowLateSubmissions);
    if (dueInDays > 0 && !allowLateSubmissions) {
      // Anchor the due date to a stable per-assignment reference (the assignment
      // module's createdAt) so every learner shares the same deadline, rather than
      // a per-learner enrolledAt that shifts the deadline based on enrollment time.
      const dueAt = new Date(assignmentModule.createdAt);
      dueAt.setDate(dueAt.getDate() + dueInDays);
      if (Date.now() > dueAt.getTime()) {
        throw new BadRequestException('Assignment due date has passed');
      }
    }

    const existing = await this.prisma.assignmentSubmission.findUnique({
      where: {
        assignmentModuleId_employeeId: {
          assignmentModuleId,
          employeeId,
        },
      },
      select: { id: true, status: true },
    });

    const data = {
      submissionText: dto.submissionText,
      submissionUrl: dto.submissionUrl,
      attachments: (dto.attachments || []) as Prisma.JsonArray,
      status: existing ? 'RESUBMITTED' : 'SUBMITTED',
      submittedAt: new Date(),
      score: null,
      feedback: null,
      gradedById: null,
      gradedAt: null,
    };

    return this.prisma.assignmentSubmission.upsert({
      where: {
        assignmentModuleId_employeeId: {
          assignmentModuleId,
          employeeId,
        },
      },
      update: data,
      create: {
        assignmentModuleId,
        enrollmentId: enrollment.id,
        employeeId,
        ...data,
      },
      include: {
        assignmentModule: { select: { id: true, title: true, contentType: true } },
      },
    });
  }

  async getAssignmentSubmissions(
    assignmentModuleId: string,
    employeeId?: string,
    user?: AuthenticatedUser
  ) {
    const assignmentModule = await this.prisma.courseModule.findUnique({
      where: { id: assignmentModuleId },
      select: { id: true, contentType: true },
    });
    if (!assignmentModule) throw new NotFoundException('Assignment not found');
    if (assignmentModule.contentType !== CoursesService.ASSIGNMENT_CONTENT_TYPE) {
      throw new BadRequestException('Module is not an assignment');
    }

    // Assignment modules carry no companyId and AssignmentSubmission is not
    // RLS-scoped. Confine the (admin) listing to the caller's tenant via the
    // employee relation so submissions/PII from other tenants are never exposed.
    const companyId = resolveTenantScopeCompanyId(user);
    return this.prisma.assignmentSubmission.findMany({
      where: { assignmentModuleId, employeeId, ...(companyId ? { employee: { companyId } } : {}) },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        gradedBy: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
      orderBy: { submittedAt: 'desc' },
    });
  }

  async getMyAssignmentSubmissions(courseId: string, employeeId: string, user?: AuthenticatedUser) {
    // Verify the target employee is in the caller's tenant before reading their
    // submissions — AssignmentSubmission has no companyId and is not RLS-scoped.
    await this.assertEmployeeInScope(employeeId, user);
    await this.findOne(courseId);
    return this.prisma.assignmentSubmission.findMany({
      where: {
        employeeId,
        assignmentModule: { courseId },
      },
      include: {
        assignmentModule: { select: { id: true, title: true, contentType: true } },
      },
      orderBy: { submittedAt: 'desc' },
    });
  }

  async getAssignmentSubmissionRecord(submissionId: string) {
    const submission = await this.prisma.assignmentSubmission.findUnique({
      where: { id: submissionId },
      select: { id: true, employeeId: true, assignmentModuleId: true },
    });
    if (!submission) throw new NotFoundException('Assignment submission not found');
    return submission;
  }

  async gradeAssignmentSubmission(
    submissionId: string,
    dto: GradeAssignmentSubmissionDto,
    gradedById?: string
  ) {
    const submission = await this.prisma.assignmentSubmission.findUnique({
      where: { id: submissionId },
      include: { assignmentModule: { select: { content: true } } },
    });
    if (!submission) throw new NotFoundException('Assignment submission not found');

    const assignment = this.parseJsonObject(submission.assignmentModule.content);
    const configuredMaxScore = Number(assignment?.maxScore || 0);
    // Enforce an upper bound unconditionally: use the assignment's configured
    // maxScore when present, otherwise a sane default ceiling so an assignment
    // authored without a maxScore cannot accept an arbitrarily large score.
    const effectiveMaxScore = configuredMaxScore > 0 ? configuredMaxScore : 100;
    if (dto.score > effectiveMaxScore) {
      throw new BadRequestException(
        `Score cannot exceed assignment max score (${effectiveMaxScore})`
      );
    }

    return this.prisma.assignmentSubmission.update({
      where: { id: submissionId },
      data: {
        score: dto.score,
        feedback: dto.feedback,
        status: dto.status || 'GRADED',
        gradedById: gradedById || dto.gradedById,
        gradedAt: new Date(),
      },
      include: {
        assignmentModule: { select: { id: true, title: true } },
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        gradedBy: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
    });
  }

  // ---- Certificate Design ----

  async upsertCertificateDesign(courseId: string, dto: CertificateDesignDto) {
    await this.findOne(courseId);

    const payload = JSON.stringify({
      templateName: dto.templateName,
      headerText: dto.headerText || null,
      footerText: dto.footerText || null,
      backgroundUrl: dto.backgroundUrl || null,
      signatories: dto.signatories || [],
      fields: dto.fields || ['employeeName', 'courseTitle', 'completionDate', 'certificateId'],
      style: dto.style || {},
    });

    const existing = await this.prisma.courseModule.findFirst({
      where: {
        courseId,
        contentType: CoursesService.CERTIFICATE_TEMPLATE_CONTENT_TYPE,
        title: CoursesService.CERTIFICATE_TEMPLATE_TITLE,
      },
    });

    if (existing) {
      return this.prisma.courseModule.update({
        where: { id: existing.id },
        data: {
          content: payload,
          description: 'Certificate template for course completions',
        },
      });
    }

    return this.prisma.courseModule.create({
      data: {
        courseId,
        title: CoursesService.CERTIFICATE_TEMPLATE_TITLE,
        description: 'Certificate template for course completions',
        contentType: CoursesService.CERTIFICATE_TEMPLATE_CONTENT_TYPE,
        content: payload,
        sortOrder: -1,
        isMandatory: false,
      },
    });
  }

  async getCertificateDesign(courseId: string) {
    await this.findOne(courseId);

    const module = await this.prisma.courseModule.findFirst({
      where: {
        courseId,
        contentType: CoursesService.CERTIFICATE_TEMPLATE_CONTENT_TYPE,
        title: CoursesService.CERTIFICATE_TEMPLATE_TITLE,
      },
    });

    if (!module) return null;

    return {
      ...module,
      design: this.parseJsonObject(module.content),
    };
  }

  private async findEnrollmentForCourse(courseId: string, employeeId: string) {
    return this.prisma.courseEnrollment.findUnique({
      where: {
        employeeId_courseId: {
          employeeId,
          courseId,
        },
      },
      select: {
        id: true,
        employeeId: true,
        courseId: true,
        enrolledAt: true,
        status: true,
        startedAt: true,
        score: true,
        grade: true,
      },
    });
  }

  private answerTokens(value: unknown): string[] {
    if (value === null || value === undefined) return [];

    if (Array.isArray(value)) {
      return value
        .flatMap(entry => this.answerTokens(entry))
        .map(entry => entry.trim().toLowerCase())
        .filter(Boolean);
    }

    if (typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return this.answerTokens(
        record.value ?? record.label ?? record.text ?? JSON.stringify(record)
      );
    }

    const raw = String(value).trim();
    if (!raw) return [];

    if ((raw.startsWith('[') && raw.endsWith(']')) || (raw.startsWith('"') && raw.endsWith('"'))) {
      try {
        return this.answerTokens(JSON.parse(raw));
      } catch {
        // Fall back to delimiter parsing below.
      }
    }

    return raw
      .split('|')
      .flatMap(part => part.split(','))
      .map(part => part.trim().toLowerCase())
      .filter(Boolean);
  }

  private correctTokensFromOptions(options: Prisma.JsonValue | null | undefined): string[] {
    if (!Array.isArray(options)) return [];

    return options.flatMap(option => {
      if (!option || typeof option !== 'object' || Array.isArray(option)) return [];
      const record = option as Record<string, unknown>;
      if (record.isCorrect !== true && record.correct !== true) return [];
      return this.answerTokens(record.value ?? record.label ?? record.text);
    });
  }

  private isAnswerCorrect(
    correctAnswer: string | null,
    options: Prisma.JsonValue | null | undefined,
    submittedAnswer: unknown
  ) {
    const correctTokens =
      this.answerTokens(correctAnswer).length > 0
        ? this.answerTokens(correctAnswer)
        : this.correctTokensFromOptions(options);
    const submittedTokens = this.answerTokens(submittedAnswer);

    if (correctTokens.length === 0 || submittedTokens.length === 0) return false;

    const expected = Array.from(new Set(correctTokens)).sort();
    const actual = Array.from(new Set(submittedTokens)).sort();

    return (
      expected.length === actual.length && expected.every((token, index) => token === actual[index])
    );
  }

  // Recomputes an enrollment's overall progress/completion from its module
  // progress rows. Side effect: the result depends on each module's isMandatory
  // flag and contentType (the certificate-template module is excluded). Mutating
  // those flags on a course with active learners re-bases everyone's computed
  // progress and can flip COMPLETED state, which is why updateModule guards
  // contentType changes once learner progress exists.
  private async recalculateEnrollmentProgress(enrollmentId: string) {
    const enrollment = await this.prisma.courseEnrollment.findUnique({
      where: { id: enrollmentId },
      select: { id: true, courseId: true, status: true, startedAt: true },
    });
    if (!enrollment) return;

    const modules = await this.prisma.courseModule.findMany({
      where: {
        courseId: enrollment.courseId,
        contentType: { not: CoursesService.CERTIFICATE_TEMPLATE_CONTENT_TYPE },
      },
      select: { id: true, isMandatory: true },
    });
    if (modules.length === 0) return;

    const mandatoryModules = modules.filter(module => module.isMandatory);
    const trackedModules = mandatoryModules.length > 0 ? mandatoryModules : modules;
    const trackedIds = new Set(trackedModules.map(module => module.id));

    const progressRows = await this.prisma.courseModuleProgress.findMany({
      where: {
        enrollmentId,
        moduleId: { in: Array.from(trackedIds) },
      },
      select: { moduleId: true, progressPercent: true, status: true },
    });
    const progressByModule = new Map(
      progressRows.map(row => {
        const value = this.toNumber(row.progressPercent as NumericLike);
        // A module only counts as fully complete when its own status is COMPLETED.
        // A failed/in-progress SCORM module must never contribute 100% (which would
        // wrongly drive the enrollment to COMPLETED and unlock the certificate).
        const contribution = row.status === 'COMPLETED' ? value : Math.min(value, 99);
        return [row.moduleId, contribution];
      })
    );
    const aggregate =
      trackedModules.reduce((sum, module) => sum + (progressByModule.get(module.id) || 0), 0) /
      trackedModules.length;
    const rounded = Number(aggregate.toFixed(2));

    const data: Record<string, unknown> = {
      progressPercent: this.toDecimal(rounded),
      lastAccessedAt: new Date(),
    };

    if (rounded >= 100) {
      data.status = EnrollmentStatus.COMPLETED;
      data.completedAt = new Date();
    } else if (rounded > 0 && enrollment.status === EnrollmentStatus.ENROLLED) {
      data.status = EnrollmentStatus.IN_PROGRESS;
      data.startedAt = enrollment.startedAt || new Date();
    }

    await this.prisma.courseEnrollment.update({
      where: { id: enrollmentId },
      data,
    });
  }

  private parseJsonObject(raw: string | null): Record<string, unknown> | null {
    if (!raw) return null;

    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }

  // --- Course completion certificate -------------------------------------------------

  private buildCourseCertificateUrl(enrollmentId: string) {
    const baseUrl =
      String(this.configService.get<string>('APP_BASE_URL') || '').trim() ||
      String(this.configService.get<string>('WEB_URL') || '').trim();
    const relativePath = `/api/v1/courses/certificate-files/${enrollmentId}.pdf`;
    return baseUrl ? `${baseUrl.replace(/\/$/, '')}${relativePath}` : relativePath;
  }

  /**
   * Issues a completion certificate for a COMPLETED enrollment: stamps certificateUrl
   * (resolved lazily by the PDF download endpoint). Requires the enrollment to be complete.
   */
  async generateCourseCertificate(enrollmentId: string) {
    const enrollment = await this.prisma.courseEnrollment.findUnique({
      where: { id: enrollmentId },
      select: { id: true, status: true },
    });
    if (!enrollment) throw new NotFoundException('Enrollment not found');
    if (enrollment.status !== EnrollmentStatus.COMPLETED) {
      throw new BadRequestException('Certificate is only available once the course is completed');
    }

    const certificateUrl = this.buildCourseCertificateUrl(enrollmentId);
    const updated = await this.prisma.courseEnrollment.update({
      where: { id: enrollmentId },
      data: { certificateUrl },
      include: {
        course: { select: { id: true, title: true, code: true, courseType: true } },
        employee: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    return this.normalizeEnrollment(updated);
  }

  private readStyleString(style: Record<string, unknown>, key: string, fallback: string) {
    const value = style[key];
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }

  /**
   * Safely resolve a certificate background image into image bytes.
   *
   * The ONLY accepted sources are (SEC-025 — prevents local file disclosure):
   *  - a base64 `data:image/(png|jpe?g)` URI, decoded directly, or
   *  - a server-managed relative asset path resolved INSIDE the upload sandbox
   *    via `resolveSafeUploadPath` (which rejects absolute paths, traversal and
   *    remote URLs, and asserts the resolved path stays within the sandbox root).
   *
   * Raw filesystem paths and http(s) URLs are never read here, so an attacker
   * cannot point `backgroundUrl` at `/etc/passwd`, `.env`, signing keys, etc.
   * Any invalid/missing value is ignored (background simply omitted) rather than
   * failing certificate generation.
   */
  private resolveCertificateBackgroundImage(backgroundUrl?: string): Buffer | null {
    const value = typeof backgroundUrl === 'string' ? backgroundUrl.trim() : '';
    if (!value) {
      return null;
    }

    if (value.startsWith('data:image/')) {
      if (!/^data:image\/(png|jpe?g);base64,/i.test(value)) {
        return null;
      }
      const [, payload] = value.split(',');
      if (!payload) {
        return null;
      }
      try {
        return Buffer.from(payload, 'base64');
      } catch {
        return null;
      }
    }

    // Reject anything with a URL scheme (http(s), file:, etc.); only sandboxed
    // relative asset paths are permitted as on-disk sources.
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      return null;
    }

    try {
      const uploadRoot = path.resolve(
        String(this.configService.get<string>('UPLOAD_PATH') || './uploads')
      );
      const resolved = resolveSafeUploadPath(uploadRoot, value);
      if (!/\.(png|jpe?g)$/i.test(resolved)) {
        return null;
      }
      return readFileSync(resolved);
    } catch {
      return null;
    }
  }

  async renderCourseCertificatePdf(enrollmentId: string): Promise<Buffer> {
    const enrollment = await this.prisma.courseEnrollment.findUnique({
      where: { id: enrollmentId },
      include: {
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
        course: {
          select: {
            title: true,
            code: true,
            modules: {
              where: {
                contentType: CoursesService.CERTIFICATE_TEMPLATE_CONTENT_TYPE,
                title: CoursesService.CERTIFICATE_TEMPLATE_TITLE,
              },
              select: { content: true },
              take: 1,
            },
          },
        },
      },
    });
    if (!enrollment) throw new NotFoundException('Enrollment not found');
    if (enrollment.status !== EnrollmentStatus.COMPLETED) {
      throw new BadRequestException('Certificate is only available once the course is completed');
    }

    const design = this.parseJsonObject(enrollment.course.modules?.[0]?.content ?? null) || {};
    const style =
      design.style && typeof design.style === 'object' && !Array.isArray(design.style)
        ? (design.style as Record<string, unknown>)
        : {};
    const signatories = Array.isArray(design.signatories)
      ? (design.signatories as unknown[]).filter((item): item is string => typeof item === 'string')
      : [];
    const headerText = typeof design.headerText === 'string' ? design.headerText : undefined;
    const footerText = typeof design.footerText === 'string' ? design.footerText : undefined;
    const backgroundUrl =
      typeof design.backgroundUrl === 'string' ? design.backgroundUrl : undefined;

    const employeeName =
      `${enrollment.employee.firstName} ${enrollment.employee.lastName}`.trim() || 'Employee';
    const completionDate = (enrollment.completedAt || new Date()).toISOString().slice(0, 10);
    const certificateNumber = `${enrollment.course.code}-${enrollment.id.slice(0, 8).toUpperCase()}`;
    const primaryColor = this.readStyleString(style, 'primaryColor', '#1f2937');
    const accentColor = this.readStyleString(style, 'accentColor', '#4f46e5');
    const textColor = this.readStyleString(style, 'textColor', '#111827');
    const backgroundColor = this.readStyleString(style, 'backgroundColor', '');

    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 50 });
      doc.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      if (backgroundColor) {
        doc.save().rect(0, 0, doc.page.width, doc.page.height).fill(backgroundColor).restore();
      }
      const backgroundImage = this.resolveCertificateBackgroundImage(backgroundUrl);
      if (backgroundImage) {
        doc.image(backgroundImage, 0, 0, {
          width: doc.page.width,
          height: doc.page.height,
        });
      }

      doc
        .fillColor(primaryColor)
        .fontSize(30)
        .text(headerText || 'Certificate of Completion', {
          align: 'center',
        });
      doc.moveDown(1.5);
      doc.fillColor(textColor).fontSize(14).text('This certifies that', { align: 'center' });
      doc.moveDown();
      doc
        .fillColor(accentColor)
        .fontSize(26)
        .text(employeeName, { align: 'center', underline: true });
      doc.moveDown(1.2);
      doc
        .fillColor(textColor)
        .fontSize(14)
        .text(`has successfully completed the course "${enrollment.course.title}"`, {
          align: 'center',
        });
      doc.moveDown(2);
      doc.fontSize(12).text(`Completion Date: ${completionDate}`, { align: 'center' });
      doc.fontSize(12).text(`Certificate Number: ${certificateNumber}`, { align: 'center' });
      if (enrollment.employee.employeeCode) {
        doc.fontSize(12).text(`Employee Code: ${enrollment.employee.employeeCode}`, {
          align: 'center',
        });
      }
      if (signatories.length > 0) {
        doc.moveDown(2);
        doc.fontSize(10).text(signatories.join('    |    '), { align: 'center' });
      }
      doc.moveDown(2);
      doc
        .fontSize(10)
        .text(footerText || 'Generated by HRMS Learning Management', { align: 'center' });
      doc.end();
    });
  }
}
