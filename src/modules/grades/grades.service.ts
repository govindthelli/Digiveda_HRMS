import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { GradeApprovalArea, GradeChangeRequestStatus, Prisma, ReviewStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { PaginatedResponseDto, PaginationDto } from '../../common/dto';
import { safeSortBy } from '../../common/utils/safe-sort.util';
import {
  CreateGradeChangeRequestDto,
  CreateGradeDto,
  GradeChangeRequestFilterDto,
  ReviewGradeChangeRequestDto,
  UpdateGradeDto,
} from './dto';

const GRADE_SORT_FIELDS = ['name', 'code', 'level', 'createdAt', 'updatedAt'] as const;
const GRADE_CHANGE_REQUEST_SORT_FIELDS = [
  'status',
  'effectiveDate',
  'createdAt',
  'updatedAt',
] as const;

@Injectable()
export class GradesService {
  constructor(private prisma: PrismaService) {}

  private readonly gradeInclude = {
    designations: true,
    leaveEntitlementRules: {
      include: {
        leaveType: { select: { id: true, name: true, code: true, annualQuota: true } },
      },
      orderBy: { leaveType: { name: 'asc' } },
    },
    approvalLimitRules: { orderBy: [{ approvalArea: 'asc' }, { customArea: 'asc' }] },
    benefitEligibilityRules: {
      include: {
        benefitPlan: {
          select: { id: true, name: true, code: true, category: true, isActive: true },
        },
      },
      orderBy: { benefitPlan: { name: 'asc' } },
    },
    careerProgressionFrom: {
      include: { toGrade: { select: { id: true, name: true, code: true, level: true } } },
      orderBy: { toGrade: { level: 'asc' } },
    },
    careerProgressionTo: {
      include: { fromGrade: { select: { id: true, name: true, code: true, level: true } } },
      orderBy: { fromGrade: { level: 'asc' } },
    },
    _count: { select: { employees: true, designations: true } },
  } satisfies Prisma.GradeInclude;

  private toJsonValue(value: unknown): Prisma.InputJsonValue {
    return value as Prisma.InputJsonValue;
  }

  private normalizeCustomArea(value?: string | null) {
    const normalized = value?.trim().toUpperCase();
    return normalized || null;
  }

  private parseOptionalDate(value?: string) {
    return value ? new Date(value) : null;
  }

  private monthsBetween(start: Date, end: Date) {
    let months = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
    if (end.getDate() < start.getDate()) months -= 1;
    return Math.max(0, months);
  }

  private assertNoDuplicate(values: string[], label: string) {
    const duplicates = values.filter((value, index) => values.indexOf(value) !== index);
    if (duplicates.length > 0) {
      throw new BadRequestException(`${label} contains duplicate entries`);
    }
  }

  private hasStructuredPolicyInput(
    dto: Pick<
      CreateGradeDto,
      | 'leaveEntitlementRules'
      | 'approvalLimitRules'
      | 'benefitEligibilityRules'
      | 'careerProgressionRules'
    >
  ) {
    return (
      dto.leaveEntitlementRules !== undefined ||
      dto.approvalLimitRules !== undefined ||
      dto.benefitEligibilityRules !== undefined ||
      dto.careerProgressionRules !== undefined
    );
  }

  private validateSalaryRange(minSalary?: number, maxSalary?: number) {
    if (minSalary !== undefined && maxSalary !== undefined && maxSalary < minSalary) {
      throw new BadRequestException('maxSalary must be greater than or equal to minSalary');
    }
  }

  private validateStructuredPolicyPayload(
    dto: Pick<
      CreateGradeDto,
      | 'leaveEntitlementRules'
      | 'approvalLimitRules'
      | 'benefitEligibilityRules'
      | 'careerProgressionRules'
    >,
    gradeId?: string
  ) {
    if (dto.leaveEntitlementRules) {
      this.assertNoDuplicate(
        dto.leaveEntitlementRules.map(rule => rule.leaveTypeId),
        'leaveEntitlementRules'
      );
    }

    if (dto.approvalLimitRules) {
      this.assertNoDuplicate(
        dto.approvalLimitRules.map(
          rule => `${rule.approvalArea}:${this.normalizeCustomArea(rule.customArea) ?? ''}`
        ),
        'approvalLimitRules'
      );
      for (const rule of dto.approvalLimitRules) {
        const customArea = this.normalizeCustomArea(rule.customArea);
        if (rule.approvalArea === GradeApprovalArea.CUSTOM && !customArea) {
          throw new BadRequestException('customArea is required for CUSTOM approval limits');
        }
        if (rule.approvalArea !== GradeApprovalArea.CUSTOM && customArea) {
          throw new BadRequestException('customArea can only be used for CUSTOM approval limits');
        }
        if (rule.maxAmount === undefined && rule.maxDays === undefined) {
          throw new BadRequestException('Approval limits require maxAmount or maxDays');
        }
        if (rule.approvalArea === GradeApprovalArea.LEAVE_DAYS && rule.maxDays === undefined) {
          throw new BadRequestException('LEAVE_DAYS approval limit requires maxDays');
        }
      }
    }

    if (dto.benefitEligibilityRules) {
      this.assertNoDuplicate(
        dto.benefitEligibilityRules.map(rule => rule.benefitPlanId),
        'benefitEligibilityRules'
      );
      for (const rule of dto.benefitEligibilityRules) {
        if (rule.effectiveFrom && rule.effectiveTo) {
          const from = new Date(rule.effectiveFrom);
          const to = new Date(rule.effectiveTo);
          if (from > to) {
            throw new BadRequestException(
              'Benefit eligibility effectiveFrom must be before effectiveTo'
            );
          }
        }
      }
    }

    if (dto.careerProgressionRules) {
      this.assertNoDuplicate(
        dto.careerProgressionRules.map(rule => rule.toGradeId),
        'careerProgressionRules'
      );
      if (gradeId && dto.careerProgressionRules.some(rule => rule.toGradeId === gradeId)) {
        throw new BadRequestException('A grade cannot progress to itself');
      }
    }
  }

  private async validateStructuredPolicyReferences(
    companyId: string,
    dto: Pick<
      CreateGradeDto,
      'leaveEntitlementRules' | 'benefitEligibilityRules' | 'careerProgressionRules'
    >,
    gradeId?: string
  ) {
    const leaveTypeIds = [
      ...new Set(dto.leaveEntitlementRules?.map(rule => rule.leaveTypeId) ?? []),
    ];
    const benefitPlanIds = [
      ...new Set(dto.benefitEligibilityRules?.map(rule => rule.benefitPlanId) ?? []),
    ];
    const toGradeIds = [...new Set(dto.careerProgressionRules?.map(rule => rule.toGradeId) ?? [])];

    const [leaveTypes, benefitPlans, targetGrades] = await Promise.all([
      leaveTypeIds.length > 0
        ? this.prisma.leaveType.findMany({
            where: { id: { in: leaveTypeIds }, companyId, isActive: true },
            select: { id: true },
          })
        : [],
      benefitPlanIds.length > 0
        ? this.prisma.benefitPlan.findMany({
            where: { id: { in: benefitPlanIds }, companyId, isActive: true },
            select: { id: true },
          })
        : [],
      toGradeIds.length > 0
        ? this.prisma.grade.findMany({
            where: {
              id: { in: gradeId ? toGradeIds.filter(id => id !== gradeId) : toGradeIds },
              companyId,
              isActive: true,
            },
            select: { id: true },
          })
        : [],
    ]);

    if (leaveTypes.length !== leaveTypeIds.length) {
      throw new NotFoundException('One or more leave entitlement leave types were not found');
    }
    if (benefitPlans.length !== benefitPlanIds.length) {
      throw new NotFoundException('One or more benefit plans were not found');
    }
    if (targetGrades.length !== toGradeIds.length) {
      throw new NotFoundException('One or more target career progression grades were not found');
    }
  }

  private buildLeaveEntitlementsSnapshot(rules?: CreateGradeDto['leaveEntitlementRules']) {
    if (rules === undefined) return undefined;
    return rules.reduce<Record<string, unknown>>((snapshot, rule) => {
      snapshot[rule.leaveTypeId] = {
        annualQuota: rule.annualQuota,
        monthlyAccrual: rule.monthlyAccrual ?? null,
        carryForwardLimit: rule.carryForwardLimit ?? null,
        isActive: rule.isActive ?? true,
      };
      return snapshot;
    }, {});
  }

  private buildApprovalLimitsSnapshot(rules?: CreateGradeDto['approvalLimitRules']) {
    if (rules === undefined) return undefined;
    return rules.reduce<Record<string, unknown>>((snapshot, rule) => {
      const key =
        rule.approvalArea === GradeApprovalArea.CUSTOM
          ? this.normalizeCustomArea(rule.customArea) || 'CUSTOM'
          : rule.approvalArea;
      snapshot[key] = {
        approvalArea: rule.approvalArea,
        customArea: this.normalizeCustomArea(rule.customArea),
        maxAmount: rule.maxAmount ?? null,
        maxDays: rule.maxDays ?? null,
        currency: rule.currency?.trim().toUpperCase() ?? null,
        isActive: rule.isActive ?? true,
      };
      return snapshot;
    }, {});
  }

  private buildBenefitMappingSnapshot(rules?: CreateGradeDto['benefitEligibilityRules']) {
    if (rules === undefined) return undefined;
    return rules.reduce<Record<string, unknown>>((snapshot, rule) => {
      snapshot[rule.benefitPlanId] = {
        isDefaultEligible: rule.isDefaultEligible ?? true,
        requiresApproval: rule.requiresApproval ?? true,
        effectiveFrom: rule.effectiveFrom ?? null,
        effectiveTo: rule.effectiveTo ?? null,
        isActive: rule.isActive ?? true,
      };
      return snapshot;
    }, {});
  }

  private buildCareerProgressionSnapshot(rules?: CreateGradeDto['careerProgressionRules']) {
    if (rules === undefined) return undefined;
    return rules.map(rule => ({
      toGradeId: rule.toGradeId,
      minTenureMonths: rule.minTenureMonths ?? null,
      requiredPerformanceRating: rule.requiredPerformanceRating ?? null,
      requiredSkillTags: rule.requiredSkillTags ?? [],
      isActive: rule.isActive ?? true,
    }));
  }

  private buildGradeCreateData(createGradeDto: CreateGradeDto): Prisma.GradeUncheckedCreateInput {
    const leaveEntitlements = this.buildLeaveEntitlementsSnapshot(
      createGradeDto.leaveEntitlementRules
    );
    const approvalLimits = this.buildApprovalLimitsSnapshot(createGradeDto.approvalLimitRules);
    const benefitsMapping = this.buildBenefitMappingSnapshot(
      createGradeDto.benefitEligibilityRules
    );
    const careerProgressionPaths = this.buildCareerProgressionSnapshot(
      createGradeDto.careerProgressionRules
    );

    return {
      companyId: createGradeDto.companyId,
      code: createGradeDto.code.trim().toUpperCase(),
      name: createGradeDto.name.trim(),
      level: createGradeDto.level,
      description: createGradeDto.description?.trim(),
      minSalary: createGradeDto.minSalary,
      maxSalary: createGradeDto.maxSalary,
      ...(createGradeDto.salaryBands !== undefined
        ? { salaryBands: this.toJsonValue(createGradeDto.salaryBands) }
        : {}),
      ...(benefitsMapping !== undefined
        ? { benefitsMapping: this.toJsonValue(benefitsMapping) }
        : createGradeDto.benefitsMapping !== undefined
          ? { benefitsMapping: this.toJsonValue(createGradeDto.benefitsMapping) }
          : {}),
      ...(leaveEntitlements !== undefined
        ? { leaveEntitlements: this.toJsonValue(leaveEntitlements) }
        : createGradeDto.leaveEntitlements !== undefined
          ? { leaveEntitlements: this.toJsonValue(createGradeDto.leaveEntitlements) }
          : {}),
      ...(approvalLimits !== undefined
        ? { approvalLimits: this.toJsonValue(approvalLimits) }
        : createGradeDto.approvalLimits !== undefined
          ? { approvalLimits: this.toJsonValue(createGradeDto.approvalLimits) }
          : {}),
      ...(careerProgressionPaths !== undefined
        ? { careerProgressionPaths: this.toJsonValue(careerProgressionPaths) }
        : createGradeDto.careerProgressionPaths !== undefined
          ? {
              careerProgressionPaths: this.toJsonValue(createGradeDto.careerProgressionPaths),
            }
          : {}),
    };
  }

  private buildGradeUpdateData(updateGradeDto: UpdateGradeDto): Prisma.GradeUncheckedUpdateInput {
    const leaveEntitlements = this.buildLeaveEntitlementsSnapshot(
      updateGradeDto.leaveEntitlementRules
    );
    const approvalLimits = this.buildApprovalLimitsSnapshot(updateGradeDto.approvalLimitRules);
    const benefitsMapping = this.buildBenefitMappingSnapshot(
      updateGradeDto.benefitEligibilityRules
    );
    const careerProgressionPaths = this.buildCareerProgressionSnapshot(
      updateGradeDto.careerProgressionRules
    );

    return {
      ...(updateGradeDto.name !== undefined ? { name: updateGradeDto.name.trim() } : {}),
      ...(updateGradeDto.code !== undefined
        ? { code: updateGradeDto.code.trim().toUpperCase() }
        : {}),
      ...(updateGradeDto.level !== undefined ? { level: updateGradeDto.level } : {}),
      ...(updateGradeDto.description !== undefined
        ? { description: updateGradeDto.description?.trim() || null }
        : {}),
      ...(updateGradeDto.minSalary !== undefined ? { minSalary: updateGradeDto.minSalary } : {}),
      ...(updateGradeDto.maxSalary !== undefined ? { maxSalary: updateGradeDto.maxSalary } : {}),
      ...(updateGradeDto.salaryBands !== undefined
        ? { salaryBands: this.toJsonValue(updateGradeDto.salaryBands) }
        : {}),
      ...(benefitsMapping !== undefined
        ? { benefitsMapping: this.toJsonValue(benefitsMapping) }
        : updateGradeDto.benefitsMapping !== undefined
          ? { benefitsMapping: this.toJsonValue(updateGradeDto.benefitsMapping) }
          : {}),
      ...(leaveEntitlements !== undefined
        ? { leaveEntitlements: this.toJsonValue(leaveEntitlements) }
        : updateGradeDto.leaveEntitlements !== undefined
          ? { leaveEntitlements: this.toJsonValue(updateGradeDto.leaveEntitlements) }
          : {}),
      ...(approvalLimits !== undefined
        ? { approvalLimits: this.toJsonValue(approvalLimits) }
        : updateGradeDto.approvalLimits !== undefined
          ? { approvalLimits: this.toJsonValue(updateGradeDto.approvalLimits) }
          : {}),
      ...(careerProgressionPaths !== undefined
        ? { careerProgressionPaths: this.toJsonValue(careerProgressionPaths) }
        : updateGradeDto.careerProgressionPaths !== undefined
          ? {
              careerProgressionPaths: this.toJsonValue(updateGradeDto.careerProgressionPaths),
            }
          : {}),
      ...(updateGradeDto.isActive !== undefined ? { isActive: updateGradeDto.isActive } : {}),
    };
  }

  private async replaceGradePolicyRules(
    tx: Prisma.TransactionClient,
    gradeId: string,
    companyId: string,
    dto: Pick<
      CreateGradeDto,
      | 'leaveEntitlementRules'
      | 'approvalLimitRules'
      | 'benefitEligibilityRules'
      | 'careerProgressionRules'
    >
  ) {
    if (dto.leaveEntitlementRules !== undefined) {
      await tx.gradeLeaveEntitlement.deleteMany({ where: { gradeId } });
      if (dto.leaveEntitlementRules.length > 0) {
        await tx.gradeLeaveEntitlement.createMany({
          data: dto.leaveEntitlementRules.map(rule => ({
            companyId,
            gradeId,
            leaveTypeId: rule.leaveTypeId,
            annualQuota: rule.annualQuota,
            monthlyAccrual: rule.monthlyAccrual,
            carryForwardLimit: rule.carryForwardLimit,
            isActive: rule.isActive ?? true,
          })),
        });
      }
    }

    if (dto.approvalLimitRules !== undefined) {
      await tx.gradeApprovalLimit.deleteMany({ where: { gradeId } });
      if (dto.approvalLimitRules.length > 0) {
        await tx.gradeApprovalLimit.createMany({
          data: dto.approvalLimitRules.map(rule => ({
            companyId,
            gradeId,
            approvalArea: rule.approvalArea,
            customArea:
              rule.approvalArea === GradeApprovalArea.CUSTOM
                ? this.normalizeCustomArea(rule.customArea)
                : null,
            maxAmount: rule.maxAmount,
            maxDays: rule.maxDays,
            currency: rule.currency?.trim().toUpperCase(),
            isActive: rule.isActive ?? true,
          })),
        });
      }
    }

    if (dto.benefitEligibilityRules !== undefined) {
      await tx.gradeBenefitEligibility.deleteMany({ where: { gradeId } });
      if (dto.benefitEligibilityRules.length > 0) {
        await tx.gradeBenefitEligibility.createMany({
          data: dto.benefitEligibilityRules.map(rule => ({
            companyId,
            gradeId,
            benefitPlanId: rule.benefitPlanId,
            isDefaultEligible: rule.isDefaultEligible ?? true,
            requiresApproval: rule.requiresApproval ?? true,
            effectiveFrom: this.parseOptionalDate(rule.effectiveFrom),
            effectiveTo: this.parseOptionalDate(rule.effectiveTo),
            isActive: rule.isActive ?? true,
          })),
        });
      }
    }

    if (dto.careerProgressionRules !== undefined) {
      await tx.careerProgressionPath.deleteMany({ where: { fromGradeId: gradeId } });
      if (dto.careerProgressionRules.length > 0) {
        await tx.careerProgressionPath.createMany({
          data: dto.careerProgressionRules.map(rule => ({
            companyId,
            fromGradeId: gradeId,
            toGradeId: rule.toGradeId,
            minTenureMonths: rule.minTenureMonths,
            requiredPerformanceRating: rule.requiredPerformanceRating,
            requiredSkillTags:
              rule.requiredSkillTags !== undefined
                ? this.toJsonValue(rule.requiredSkillTags)
                : undefined,
            isActive: rule.isActive ?? true,
          })),
        });
      }
    }
  }

  async create(createGradeDto: CreateGradeDto) {
    const { code, companyId, minSalary, maxSalary } = createGradeDto;
    this.validateSalaryRange(minSalary, maxSalary);
    this.validateStructuredPolicyPayload(createGradeDto);

    const existing = await this.prisma.grade.findFirst({ where: { code, companyId } });
    if (existing) {
      throw new ConflictException('Grade with this code already exists');
    }

    await this.validateStructuredPolicyReferences(companyId, createGradeDto);
    const data = this.buildGradeCreateData(createGradeDto);

    if (!this.hasStructuredPolicyInput(createGradeDto)) {
      return this.prisma.grade.create({
        data,
        include: this.gradeInclude,
      });
    }

    return this.prisma.$transaction(async tx => {
      const grade = await tx.grade.create({ data });
      await this.replaceGradePolicyRules(tx, grade.id, grade.companyId, createGradeDto);
      return tx.grade.findUnique({
        where: { id: grade.id },
        include: this.gradeInclude,
      });
    });
  }

  async findAll(companyId: string, paginationDto: PaginationDto) {
    const { page = 1, limit = 10, search, sortBy = 'level', sortOrder = 'asc' } = paginationDto;
    const skip = (page - 1) * limit;
    const where = {
      companyId,
      isActive: true,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { code: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [grades, total] = await Promise.all([
      this.prisma.grade.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, GRADE_SORT_FIELDS, 'level', sortOrder),
        include: this.gradeInclude,
      }),
      this.prisma.grade.count({ where }),
    ]);
    return new PaginatedResponseDto(grades, total, page, limit);
  }

  async findOne(id: string) {
    const grade = await this.prisma.grade.findUnique({
      where: { id },
      include: this.gradeInclude,
    });
    if (!grade) throw new NotFoundException('Grade not found');

    const pendingChangeCount = await this.prisma.gradeChangeRequest.count({
      where: { requestedGradeId: id, status: GradeChangeRequestStatus.PENDING_APPROVAL },
    });

    return {
      ...grade,
      pendingGradeChangeRequests: pendingChangeCount,
    };
  }

  async update(id: string, updateGradeDto: UpdateGradeDto) {
    const grade = await this.prisma.grade.findUnique({ where: { id } });
    if (!grade) throw new NotFoundException('Grade not found');

    this.validateSalaryRange(
      updateGradeDto.minSalary ?? undefined,
      updateGradeDto.maxSalary ?? undefined
    );
    this.validateStructuredPolicyPayload(updateGradeDto, id);

    if (updateGradeDto.code && updateGradeDto.code !== grade.code) {
      const duplicate = await this.prisma.grade.findFirst({
        where: { code: updateGradeDto.code, companyId: grade.companyId, NOT: { id } },
      });
      if (duplicate) {
        throw new ConflictException('Grade with this code already exists');
      }
    }

    await this.validateStructuredPolicyReferences(grade.companyId, updateGradeDto, id);
    const data = this.buildGradeUpdateData(updateGradeDto);

    if (!this.hasStructuredPolicyInput(updateGradeDto)) {
      return this.prisma.grade.update({
        where: { id },
        data,
        include: this.gradeInclude,
      });
    }

    return this.prisma.$transaction(async tx => {
      await tx.grade.update({ where: { id }, data });
      await this.replaceGradePolicyRules(tx, id, grade.companyId, updateGradeDto);
      return tx.grade.findUnique({ where: { id }, include: this.gradeInclude });
    });
  }

  async getGradePolicy(id: string) {
    const grade = await this.prisma.grade.findUnique({
      where: { id },
      include: this.gradeInclude,
    });
    if (!grade) throw new NotFoundException('Grade not found');

    return {
      id: grade.id,
      companyId: grade.companyId,
      name: grade.name,
      code: grade.code,
      leaveEntitlementRules: grade.leaveEntitlementRules,
      approvalLimitRules: grade.approvalLimitRules,
      benefitEligibilityRules: grade.benefitEligibilityRules,
      careerProgressionRules: grade.careerProgressionFrom,
    };
  }

  updateGradePolicy(id: string, dto: UpdateGradeDto) {
    return this.update(id, dto);
  }

  async remove(id: string) {
    const grade = await this.prisma.grade.findUnique({
      where: { id },
      include: { _count: { select: { employees: true } } },
    });
    if (!grade) throw new NotFoundException('Grade not found');

    if (grade._count.employees > 0)
      return this.prisma.grade.update({ where: { id }, data: { isActive: false } });

    await this.prisma.grade.delete({ where: { id } });
    return { message: 'Grade deleted successfully' };
  }

  private async evaluateCareerProgressionPath(path: any, employee?: any) {
    const reasons: string[] = [];
    if (!employee) {
      return { eligible: true, reasons, latestPerformanceRating: null, matchedSkillTags: [] };
    }

    const referenceDate = employee.lastPromotionDate || employee.dateOfJoining;
    if (path.minTenureMonths !== null && path.minTenureMonths !== undefined) {
      if (!referenceDate) {
        reasons.push('date of joining or last promotion date is required');
      } else {
        const tenureMonths = this.monthsBetween(new Date(referenceDate), new Date());
        if (tenureMonths < Number(path.minTenureMonths)) {
          reasons.push(`minimum tenure of ${path.minTenureMonths} months is not met`);
        }
      }
    }

    let latestPerformanceRating: number | null = null;
    if (path.requiredPerformanceRating !== null && path.requiredPerformanceRating !== undefined) {
      const review = await this.prisma.performanceReview.findFirst({
        where: {
          employeeId: employee.id,
          status: { in: [ReviewStatus.COMPLETED, ReviewStatus.ACKNOWLEDGED] },
          finalRating: { not: null },
        },
        select: { finalRating: true },
        orderBy: { updatedAt: 'desc' },
      });
      latestPerformanceRating = review?.finalRating ?? null;
      if (latestPerformanceRating === null) {
        reasons.push('completed performance review with final rating is required');
      } else if (latestPerformanceRating < Number(path.requiredPerformanceRating)) {
        reasons.push(`minimum performance rating of ${path.requiredPerformanceRating} is not met`);
      }
    }

    const requiredSkillTags: string[] = Array.isArray(path.requiredSkillTags)
      ? path.requiredSkillTags
          .map((tag: unknown) =>
            String(tag || '')
              .trim()
              .toUpperCase()
          )
          .filter(Boolean)
      : [];
    let matchedSkillTags: string[] = [];
    if (requiredSkillTags.length > 0) {
      const employeeSkills = await this.prisma.employeeSkill.findMany({
        where: { employeeId: employee.id },
        include: { skill: { select: { code: true, name: true } } },
      });
      const possessedTags = new Set(
        employeeSkills.flatMap(row => [
          row.skill.code.trim().toUpperCase(),
          row.skill.name.trim().toUpperCase(),
        ])
      );
      matchedSkillTags = requiredSkillTags.filter(tag => possessedTags.has(tag));
      const missing = requiredSkillTags.filter(tag => !possessedTags.has(tag));
      if (missing.length > 0) {
        reasons.push(`missing required skill tags: ${missing.join(', ')}`);
      }
    }

    return {
      eligible: reasons.length === 0,
      reasons,
      latestPerformanceRating,
      matchedSkillTags,
    };
  }

  private async assertCareerProgressionAllowed(employee: any, requestedGradeId: string) {
    if (!employee.gradeId) {
      return;
    }

    const paths = await this.prisma.careerProgressionPath.findMany({
      where: { companyId: employee.companyId, fromGradeId: employee.gradeId, isActive: true },
      include: {
        fromGrade: { select: { id: true, name: true, code: true, level: true } },
        toGrade: { select: { id: true, name: true, code: true, level: true } },
      },
    });

    if (paths.length === 0) {
      return;
    }

    const path = paths.find(item => item.toGradeId === requestedGradeId);
    if (!path) {
      throw new BadRequestException(
        'Requested grade is not an active career progression path from the current grade'
      );
    }

    const evaluation = await this.evaluateCareerProgressionPath(path, employee);
    if (!evaluation.eligible) {
      throw new BadRequestException(
        `Career progression requirements not met: ${evaluation.reasons.join('; ')}`
      );
    }
  }

  async getCareerProgressionOptions(id: string, employeeId?: string) {
    const grade = await this.prisma.grade.findUnique({
      where: { id },
      select: { id: true, companyId: true, name: true, code: true, level: true },
    });
    if (!grade) {
      throw new NotFoundException('Grade not found');
    }

    const [paths, employee] = await Promise.all([
      this.prisma.careerProgressionPath.findMany({
        where: { companyId: grade.companyId, fromGradeId: id, isActive: true },
        include: { toGrade: { select: { id: true, name: true, code: true, level: true } } },
        orderBy: { toGrade: { level: 'asc' } },
      }),
      employeeId
        ? this.prisma.employee.findFirst({
            where: { id: employeeId, companyId: grade.companyId, isActive: true },
            select: {
              id: true,
              companyId: true,
              gradeId: true,
              dateOfJoining: true,
              lastPromotionDate: true,
            },
          })
        : null,
    ]);

    return {
      grade,
      options: await Promise.all(
        paths.map(async path => ({
          ...path,
          eligibility: await this.evaluateCareerProgressionPath(path, employee),
        }))
      ),
    };
  }

  async createGradeChangeRequest(dto: CreateGradeChangeRequestDto, requesterEmployeeId?: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, companyId: dto.companyId, isActive: true },
      select: {
        id: true,
        gradeId: true,
        companyId: true,
        dateOfJoining: true,
        lastPromotionDate: true,
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found in company');
    }

    const requestedGrade = await this.prisma.grade.findFirst({
      where: { id: dto.requestedGradeId, companyId: dto.companyId, isActive: true },
      select: { id: true },
    });
    if (!requestedGrade) {
      throw new NotFoundException('Requested grade not found in company');
    }

    const currentGradeId = dto.currentGradeId || employee.gradeId || null;
    if (currentGradeId === dto.requestedGradeId) {
      throw new BadRequestException('Requested grade must differ from current grade');
    }

    if (dto.currentGradeId) {
      const currentGrade = await this.prisma.grade.findFirst({
        where: { id: dto.currentGradeId, companyId: dto.companyId },
        select: { id: true },
      });
      if (!currentGrade) {
        throw new NotFoundException('Current grade not found in company');
      }
    }

    await this.assertCareerProgressionAllowed(
      { ...employee, gradeId: currentGradeId },
      dto.requestedGradeId
    );

    return this.prisma.gradeChangeRequest.create({
      data: {
        companyId: dto.companyId,
        employeeId: dto.employeeId,
        currentGradeId,
        requestedGradeId: dto.requestedGradeId,
        reason: dto.reason?.trim(),
        effectiveDate: dto.effectiveDate ? new Date(dto.effectiveDate) : null,
        requestedByEmployeeId: requesterEmployeeId,
      },
    });
  }

  async listGradeChangeRequests(companyId: string, filterDto: GradeChangeRequestFilterDto) {
    const {
      page = 1,
      limit = 10,
      status,
      employeeId,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = filterDto;
    const skip = (page - 1) * limit;

    const where = {
      companyId,
      ...(status ? { status } : {}),
      ...(employeeId ? { employeeId } : {}),
    };

    const [requests, total] = await Promise.all([
      this.prisma.gradeChangeRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, GRADE_CHANGE_REQUEST_SORT_FIELDS, 'createdAt', sortOrder),
      }),
      this.prisma.gradeChangeRequest.count({ where }),
    ]);

    const employeeIds = [...new Set(requests.map(request => request.employeeId))];
    const gradeIds = [
      ...new Set(
        requests
          .flatMap(request => [request.currentGradeId, request.requestedGradeId])
          .filter(Boolean) as string[]
      ),
    ];
    const reviewerIds = [
      ...new Set(
        requests
          .flatMap(request => [request.requestedByEmployeeId, request.reviewedByEmployeeId])
          .filter(Boolean) as string[]
      ),
    ];

    const [employees, grades, reviewers] = await Promise.all([
      employeeIds.length > 0
        ? this.prisma.employee.findMany({
            where: { id: { in: employeeIds } },
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          })
        : [],
      gradeIds.length > 0
        ? this.prisma.grade.findMany({
            where: { id: { in: gradeIds } },
            select: { id: true, name: true, code: true, level: true },
          })
        : [],
      reviewerIds.length > 0
        ? this.prisma.employee.findMany({
            where: { id: { in: reviewerIds } },
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          })
        : [],
    ]);

    const employeeMap = new Map(employees.map(employee => [employee.id, employee]));
    const gradeMap = new Map(grades.map(grade => [grade.id, grade]));
    const reviewerMap = new Map(reviewers.map(reviewer => [reviewer.id, reviewer]));

    const enriched = requests.map(request => ({
      ...request,
      employee: employeeMap.get(request.employeeId) || null,
      currentGrade: request.currentGradeId ? gradeMap.get(request.currentGradeId) || null : null,
      requestedGrade: gradeMap.get(request.requestedGradeId) || null,
      requestedBy: request.requestedByEmployeeId
        ? reviewerMap.get(request.requestedByEmployeeId) || null
        : null,
      reviewedBy: request.reviewedByEmployeeId
        ? reviewerMap.get(request.reviewedByEmployeeId) || null
        : null,
    }));

    return new PaginatedResponseDto(enriched, total, page, limit);
  }

  async reviewGradeChangeRequest(
    requestId: string,
    dto: ReviewGradeChangeRequestDto,
    reviewerEmployeeId: string
  ) {
    const request = await this.prisma.gradeChangeRequest.findUnique({
      where: { id: requestId },
    });
    if (!request) {
      throw new NotFoundException('Grade change request not found');
    }

    if (request.status !== GradeChangeRequestStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Only pending grade change requests can be reviewed');
    }

    return this.prisma.$transaction(async tx => {
      if (dto.decision === GradeChangeRequestStatus.APPROVED) {
        // Re-validate at decision time: the request snapshot may have gone stale since
        // creation (grade deactivated, employee deactivated/moved grade, eligibility
        // changed). Re-load the live employee and requested grade and re-assert the
        // requested grade is still a valid, eligible career-progression target from the
        // employee's CURRENT grade before mutating employee.gradeId.
        const employee = await tx.employee.findFirst({
          where: { id: request.employeeId, companyId: request.companyId, isActive: true },
          select: {
            id: true,
            companyId: true,
            gradeId: true,
            dateOfJoining: true,
            lastPromotionDate: true,
          },
        });
        if (!employee) {
          throw new NotFoundException('Employee not found in company');
        }

        const requestedGrade = await tx.grade.findFirst({
          where: { id: request.requestedGradeId, companyId: request.companyId, isActive: true },
          select: { id: true },
        });
        if (!requestedGrade) {
          throw new BadRequestException('Requested grade is no longer active in the company');
        }

        if (employee.gradeId === request.requestedGradeId) {
          throw new BadRequestException('Requested grade must differ from current grade');
        }

        await this.assertCareerProgressionAllowed(employee, request.requestedGradeId);
      }

      const reviewed = await tx.gradeChangeRequest.update({
        where: { id: requestId },
        data: {
          status: dto.decision,
          reviewedByEmployeeId: reviewerEmployeeId,
          reviewedAt: new Date(),
          reviewNotes: dto.notes?.trim(),
        },
      });

      if (dto.decision === GradeChangeRequestStatus.APPROVED) {
        await tx.employee.update({
          where: { id: request.employeeId },
          data: {
            gradeId: request.requestedGradeId,
            lastPromotionDate: request.effectiveDate || new Date(),
          },
        });
      }

      return reviewed;
    });
  }
}
