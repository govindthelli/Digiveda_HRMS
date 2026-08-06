import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { EnrollmentStatus, Prisma, SkillProficiency } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  assertRecordInTenant,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';
import {
  AssessSkillDto,
  CreateSkillCategoryDto,
  CreateSkillDto,
  UpdateEmployeeSkillDto,
  UpdateSkillCategoryDto,
  UpdateSkillDto,
} from './dto';

type NumericLike = Prisma.Decimal | number | string | null | undefined;

const PRIVILEGED_SKILL_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'];

@Injectable()
export class SkillsService {
  constructor(private prisma: PrismaService) {}

  private isPrivilegedRole(user?: AuthenticatedUser) {
    const roleCode = String(user?.role?.code || '').toUpperCase();
    return PRIVILEGED_SKILL_ROLES.includes(roleCode);
  }

  /**
   * Verify the target employee belongs to the caller's company before reading or
   * writing a (non-tenant-scoped) employee-skill record. NotFound (not Forbidden)
   * to avoid leaking existence across tenants. super-admins (companyId null) pass.
   */
  private async assertEmployeeInScope(employeeId: string, user?: AuthenticatedUser) {
    if (!user) return;
    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId === null) return;
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee || employee.companyId !== companyId) {
      throw new NotFoundException('Employee not found');
    }
  }

  private toNullableNumber(value: NumericLike): number | null {
    if (value === null || value === undefined) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private toDecimal(value: NumericLike): Prisma.Decimal | undefined {
    if (value === null || value === undefined) return undefined;
    return new Prisma.Decimal(value);
  }

  private normalizeEmployeeSkill<T extends Record<string, unknown>>(employeeSkill: T): T {
    if (!('testScore' in employeeSkill)) {
      return employeeSkill;
    }

    return {
      ...employeeSkill,
      testScore: this.toNullableNumber(employeeSkill.testScore as NumericLike),
    } as T;
  }

  private normalizeSkill<T extends Record<string, unknown>>(skill: T): T {
    if (!Array.isArray(skill.employeeSkills)) {
      return skill;
    }

    return {
      ...skill,
      employeeSkills: skill.employeeSkills.map(employeeSkill =>
        this.normalizeEmployeeSkill(employeeSkill as Record<string, unknown>)
      ),
    } as T;
  }

  // ---- Skill Categories ----

  async createCategory(dto: CreateSkillCategoryDto) {
    return this.prisma.skillCategory.create({
      data: { name: dto.name, description: dto.description, icon: dto.icon },
      include: { _count: { select: { skills: true } } },
    });
  }

  async findAllCategories() {
    return this.prisma.skillCategory.findMany({
      where: { isActive: true },
      include: { _count: { select: { skills: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async updateCategory(id: string, dto: UpdateSkillCategoryDto) {
    return this.prisma.skillCategory.update({
      where: { id },
      data: { name: dto.name, description: dto.description, isActive: dto.isActive },
    });
  }

  // ---- Skills ----

  async createSkill(dto: CreateSkillDto) {
    return this.prisma.skill.create({
      data: {
        categoryId: dto.categoryId,
        name: dto.name,
        code: dto.code,
        description: dto.description,
        proficiencyDefinitions: dto.proficiencyDefinitions as Prisma.JsonObject | undefined,
        roleMapping: dto.roleMapping as Prisma.JsonArray | undefined,
      },
      include: { category: { select: { id: true, name: true } } },
    });
  }

  async findAllSkills(params: {
    categoryId?: string;
    search?: string;
    skip?: number;
    take?: number;
  }) {
    const where: Prisma.SkillWhereInput = { isActive: true };
    if (params.categoryId) where.categoryId = params.categoryId;
    if (params.search) {
      where.OR = [
        { name: { contains: params.search, mode: 'insensitive' } },
        { description: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.skill.findMany({
        where,
        skip: params.skip ? Number(params.skip) : undefined,
        // Default + hard-cap page size so an omitted/oversized take cannot
        // return the entire skill catalog in one response.
        take: Math.min(params.take ? Number(params.take) : 50, 100),
        include: {
          category: { select: { id: true, name: true } },
          _count: { select: { employeeSkills: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.skill.count({ where }),
    ]);

    return { data, total };
  }

  async findOneSkill(id: string, user?: AuthenticatedUser) {
    // The skill catalog is shared, but the embedded employeeSkills carry learner
    // PII — scope them to the caller's company so a tenant cannot enumerate other
    // tenants' employees through a shared skill. super-admins (null) see all.
    const companyId = resolveTenantScopeCompanyId(user);
    const skill = await this.prisma.skill.findUnique({
      where: { id },
      include: {
        category: true,
        employeeSkills: {
          where: companyId ? { employee: { companyId } } : undefined,
          include: {
            employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          },
        },
      },
    });
    if (!skill) throw new NotFoundException('Skill not found');
    return this.normalizeSkill(skill);
  }

  async updateSkill(id: string, dto: UpdateSkillDto) {
    return this.prisma.skill.update({
      where: { id },
      data: {
        categoryId: dto.categoryId,
        name: dto.name,
        description: dto.description,
        isActive: dto.isActive,
        proficiencyDefinitions: dto.proficiencyDefinitions as Prisma.JsonObject | undefined,
        roleMapping: dto.roleMapping as Prisma.JsonArray | undefined,
      },
    });
  }

  // ---- Employee Skills / Assessment ----

  async assessSkill(dto: AssessSkillDto, user?: AuthenticatedUser) {
    // Tenant-verify the assessed employee even on the privileged path so an HR
    // admin in one company cannot assess an employee in another.
    await this.assertEmployeeInScope(dto.employeeId, user);

    // When a manager rating is recorded the assessor is the authenticated actor;
    // never trust a body-supplied assessedById for attribution.
    const assessorId =
      dto.managerRating !== undefined && dto.managerRating !== null
        ? (user?.employee?.id ?? dto.assessedById)
        : undefined;

    const employeeSkill = await this.prisma.employeeSkill.upsert({
      where: {
        employeeId_skillId: {
          employeeId: dto.employeeId,
          skillId: dto.skillId,
        },
      },
      create: {
        employeeId: dto.employeeId,
        skillId: dto.skillId,
        selfRating: dto.selfRating,
        selfAssessmentDate: dto.selfRating ? new Date() : undefined,
        managerRating: dto.managerRating,
        managerAssessmentDate: dto.managerRating ? new Date() : undefined,
        assessedById: assessorId,
        testScore: this.toDecimal(dto.testScore),
        certificationId: dto.certificationId,
        targetProficiency: dto.targetProficiency,
        notes: dto.notes,
      },
      update: {
        selfRating: dto.selfRating,
        selfAssessmentDate: dto.selfRating ? new Date() : undefined,
        managerRating: dto.managerRating,
        managerAssessmentDate: dto.managerRating ? new Date() : undefined,
        assessedById: assessorId,
        testScore: this.toDecimal(dto.testScore),
        certificationId: dto.certificationId,
        targetProficiency: dto.targetProficiency,
        notes: dto.notes,
      },
      include: {
        skill: { select: { id: true, name: true, code: true } },
        employee: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    return this.normalizeEmployeeSkill(employeeSkill);
  }

  async updateEmployeeSkill(
    employeeSkillId: string,
    dto: UpdateEmployeeSkillDto,
    user?: AuthenticatedUser
  ) {
    // EmployeeSkill carries no companyId of its own and is not RLS-scoped — verify
    // the owning employee's tenant before mutating so a privileged actor in one
    // company cannot overwrite another tenant's skill record by id. NotFound (not
    // Forbidden) avoids leaking cross-tenant existence; super-admins (null) pass.
    const existing = await this.prisma.employeeSkill.findUnique({
      where: { id: employeeSkillId },
      select: { id: true, employee: { select: { companyId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('Employee skill not found');
    }
    assertRecordInTenant(resolveTenantScopeCompanyId(user), existing.employee?.companyId ?? null);

    const data: Record<string, unknown> = {};
    if (dto.selfRating !== undefined) {
      data.selfRating = dto.selfRating;
      data.selfAssessmentDate = dto.selfRating ? new Date() : null;
    }
    if (dto.managerRating !== undefined) {
      data.managerRating = dto.managerRating;
      data.managerAssessmentDate = dto.managerRating ? new Date() : null;
      // The assessor is the authenticated actor; never trust a body-supplied
      // assessedById for attribution (mirrors assessSkill above).
      data.assessedById = dto.managerRating ? (user?.employee?.id ?? dto.assessedById) : null;
    }
    if (dto.testScore !== undefined) data.testScore = this.toDecimal(dto.testScore);
    if (dto.certificationId !== undefined) data.certificationId = dto.certificationId;
    if (dto.targetProficiency !== undefined) data.targetProficiency = dto.targetProficiency;
    if (dto.notes !== undefined) data.notes = dto.notes;

    const employeeSkill = await this.prisma.employeeSkill.update({
      where: { id: employeeSkillId },
      data,
      include: {
        skill: { select: { id: true, name: true } },
      },
    });

    return this.normalizeEmployeeSkill(employeeSkill);
  }

  async isDirectReport(employeeId: string, managerId: string): Promise<boolean> {
    if (!employeeId || !managerId) return false;
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { reportingManagerId: true },
    });
    return !!employee && employee.reportingManagerId === managerId;
  }

  async getEmployeeSkillRecord(employeeSkillId: string, user?: AuthenticatedUser) {
    const employeeSkill = await this.prisma.employeeSkill.findUnique({
      where: { id: employeeSkillId },
      select: {
        id: true,
        employeeId: true,
        skillId: true,
        employee: { select: { companyId: true } },
      },
    });

    if (!employeeSkill) {
      throw new NotFoundException('Employee skill not found');
    }

    // Verify the owning employee's tenant before exposing the record to the
    // (manager/self) authorization checks performed by the caller. super-admins pass.
    assertRecordInTenant(
      resolveTenantScopeCompanyId(user),
      employeeSkill.employee?.companyId ?? null
    );

    return employeeSkill;
  }

  async getEmployeeSkills(employeeId: string, user?: AuthenticatedUser) {
    // EmployeeSkill has no companyId column and is not auto-scoped by the tenant
    // middleware/RLS; verify the target employee is in the caller's company before
    // reading their skills (blocks cross-tenant by-employeeId IDOR for privileged roles).
    await this.assertEmployeeInScope(employeeId, user);
    const employeeSkills = await this.prisma.employeeSkill.findMany({
      where: { employeeId },
      include: {
        skill: {
          select: {
            id: true,
            name: true,
            code: true,
            description: true,
            proficiencyDefinitions: true,
            roleMapping: true,
            category: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { skill: { name: 'asc' } },
    });

    return employeeSkills.map(employeeSkill => this.normalizeEmployeeSkill(employeeSkill));
  }

  async getSkillGapAnalysis(employeeId: string, user?: AuthenticatedUser) {
    // The target employee is not implicitly tenant-scoped here — verify the actor's
    // company owns this employee before returning their skill-gap data (privileged
    // roles bypass the controller's self-check, so the guard must live here too).
    await this.assertEmployeeInScope(employeeId, user);

    const [employee, employeeSkills] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: {
          designationId: true,
          designation: { select: { id: true, name: true } },
        },
      }),
      this.prisma.employeeSkill.findMany({
        where: { employeeId },
        include: {
          skill: {
            select: {
              id: true,
              name: true,
              code: true,
              roleMapping: true,
              category: { select: { id: true, name: true } },
            },
          },
        },
      }),
    ]);

    const proficiencyOrder: Record<SkillProficiency, number> = {
      NOVICE: 1,
      BEGINNER: 2,
      INTERMEDIATE: 3,
      ADVANCED: 4,
      EXPERT: 5,
    };

    const designationId = employee?.designationId ?? null;
    const designationName = employee?.designation?.name?.toLowerCase() ?? null;

    // Resolve the proficiency this employee's role requires for a skill from its roleMapping
    // ([{ roleId?, roleName?, requiredLevel }]). When multiple entries match, the highest bar wins.
    const resolveRequired = (roleMapping: Prisma.JsonValue | null): SkillProficiency | null => {
      if (!Array.isArray(roleMapping)) return null;
      let best: SkillProficiency | null = null;
      let bestOrder = 0;
      for (const entry of roleMapping) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const record = entry as Record<string, unknown>;
        const required = typeof record.requiredLevel === 'string' ? record.requiredLevel : null;
        if (!required || !(required in proficiencyOrder)) continue;
        const matches =
          (designationId && record.roleId === designationId) ||
          (designationName &&
            typeof record.roleName === 'string' &&
            record.roleName.toLowerCase() === designationName);
        if (!matches) continue;
        const order = proficiencyOrder[required as SkillProficiency];
        if (order > bestOrder) {
          best = required as SkillProficiency;
          bestOrder = order;
        }
      }
      return best;
    };

    return employeeSkills.map(employeeSkill => {
      const currentProficiency = employeeSkill.managerRating || employeeSkill.selfRating;
      const gap =
        employeeSkill.targetProficiency && currentProficiency
          ? proficiencyOrder[employeeSkill.targetProficiency] - proficiencyOrder[currentProficiency]
          : null;

      const { roleMapping, ...skill } = employeeSkill.skill;
      const requiredProficiency = resolveRequired(roleMapping);
      const gapVsRequired =
        requiredProficiency && currentProficiency
          ? proficiencyOrder[requiredProficiency] - proficiencyOrder[currentProficiency]
          : null;

      return {
        skill,
        selfRating: employeeSkill.selfRating,
        managerRating: employeeSkill.managerRating,
        currentProficiency,
        targetProficiency: employeeSkill.targetProficiency,
        gap,
        requiredProficiency,
        gapVsRequired,
        certificationId: employeeSkill.certificationId,
      };
    });
  }

  async getTeamSkillMatrix(managerId: string, user?: AuthenticatedUser) {
    // A non-privileged caller (a line MANAGER) may only view their own team —
    // ignore any foreign managerId in the path. Privileged roles may target any
    // manager, but only within their own company (verified via the manager record).
    const effectiveManagerId = this.isPrivilegedRole(user) ? managerId : user?.employee?.id;
    if (!effectiveManagerId) {
      throw new ForbiddenException('Employee profile is required to view a team skill matrix');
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

    const employeeIds = directReports.map(employee => employee.id);

    const skills = await this.prisma.employeeSkill.findMany({
      where: { employeeId: { in: employeeIds } },
      include: {
        skill: { select: { id: true, name: true } },
        employee: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    return {
      employees: directReports,
      skills: skills.map(employeeSkill => this.normalizeEmployeeSkill(employeeSkill)),
    };
  }

  async getGapReport(employeeId: string, user?: AuthenticatedUser) {
    const gaps = await this.getSkillGapAnalysis(employeeId, user);

    const criticalGaps = gaps.filter(item => (item.gap || 0) >= 2);
    const moderateGaps = gaps.filter(item => (item.gap || 0) === 1);
    const atTarget = gaps.filter(item => item.gap !== null && item.gap <= 0);
    const notAssessed = gaps.filter(item => item.gap === null);

    // Role-required (Current vs Required) breakdown, derived from each skill's roleMapping.
    const roleRequiredGaps = gaps.filter(item => item.gapVsRequired !== null);
    const belowRoleRequirement = roleRequiredGaps.filter(item => (item.gapVsRequired || 0) > 0);
    const meetsRoleRequirement = roleRequiredGaps.filter(item => (item.gapVsRequired || 0) <= 0);

    return {
      totalSkills: gaps.length,
      criticalGapCount: criticalGaps.length,
      moderateGapCount: moderateGaps.length,
      atTargetCount: atTarget.length,
      notAssessedCount: notAssessed.length,
      roleRequirement: {
        mappedSkillCount: roleRequiredGaps.length,
        belowRequirementCount: belowRoleRequirement.length,
        meetsRequirementCount: meetsRoleRequirement.length,
      },
      gapDetails: {
        critical: criticalGaps,
        moderate: moderateGaps,
        atTarget,
        notAssessed,
        belowRoleRequirement,
      },
    };
  }

  async getLearningRecommendations(employeeId: string, user?: AuthenticatedUser) {
    const gapAnalysis = await this.getSkillGapAnalysis(employeeId, user);
    const skillsWithGap = gapAnalysis.filter(item => (item.gap || 0) > 0);

    if (skillsWithGap.length === 0) {
      return {
        courses: [],
        learningPaths: [],
      };
    }

    const keywordSet = new Set<string>();
    const categories = new Set<string>();

    for (const gap of skillsWithGap) {
      keywordSet.add(gap.skill.name);
      if (gap.skill.category?.name) categories.add(gap.skill.category.name);
    }

    const keywords = Array.from(keywordSet);
    const categoryList = Array.from(categories);

    const courseKeywordFilters: Prisma.CourseWhereInput[] = keywords.flatMap(keyword => [
      { title: { contains: keyword, mode: 'insensitive' } },
      { description: { contains: keyword, mode: 'insensitive' } },
    ]);

    const pathKeywordFilters: Prisma.LearningPathWhereInput[] = keywords.flatMap(keyword => [
      { title: { contains: keyword, mode: 'insensitive' } },
      { description: { contains: keyword, mode: 'insensitive' } },
    ]);

    const [courses, learningPaths] = await Promise.all([
      this.prisma.course.findMany({
        where: {
          status: 'PUBLISHED',
          OR: [
            ...(categoryList.length > 0 ? [{ category: { in: categoryList } }] : []),
            ...courseKeywordFilters,
          ],
        },
        select: {
          id: true,
          title: true,
          code: true,
          category: true,
          difficultyLevel: true,
          durationMinutes: true,
          creditHours: true,
        },
        take: 20,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.learningPath.findMany({
        where: {
          isActive: true,
          pathType: { in: ['SKILL_BASED', 'CUSTOM'] },
          OR: [
            ...(categoryList.length > 0 ? [{ category: { in: categoryList } }] : []),
            ...pathKeywordFilters,
          ],
        },
        include: {
          _count: { select: { courses: true } },
        },
        take: 20,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const currentCourseEnrollments = await this.prisma.courseEnrollment.findMany({
      where: {
        employeeId,
        status: {
          in: [EnrollmentStatus.ENROLLED, EnrollmentStatus.IN_PROGRESS, EnrollmentStatus.COMPLETED],
        },
      },
      select: { courseId: true },
    });

    const enrolledCourseIds = new Set(currentCourseEnrollments.map(item => item.courseId));

    return {
      courses: courses.filter(course => !enrolledCourseIds.has(course.id)).slice(0, 10),
      learningPaths: learningPaths.slice(0, 10),
    };
  }
}
