import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SkillProficiency, SuccessionReadiness } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  CreateCareerInterestDto,
  CreateCareerJobFamilyDto,
  CreateCareerLevelDto,
  CreateCareerLevelSkillRequirementDto,
  CreateCareerPathPlanDto,
  CreateCareerTrackDto,
  CreateSuccessionNominationDto,
  CreateSuccessionPlanDto,
  UpdateCareerInterestDto,
  UpdateCareerJobFamilyDto,
  UpdateCareerLevelDto,
  UpdateCareerLevelSkillRequirementDto,
  UpdateCareerPathPlanDto,
  UpdateCareerTrackDto,
  UpdateSuccessionNominationDto,
  UpdateSuccessionPlanDto,
} from './dto';

interface SuccessionPlanFilters {
  companyId: string;
  isActive?: boolean;
  page?: number;
  limit?: number;
}

/**
 * Bounded pagination for succession/career list endpoints. Audit 2026-06-08: every list
 * method previously called `findMany` with no `take`/`skip`, so a large tenant could return
 * unbounded rows (some lists deep-include tracks->levels->skills, multiplying volume). These
 * defaults cap the page size while still defaulting to a generous window so existing callers
 * that don't paginate keep working.
 */
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 200;

export type Module19PaginationInput = {
  page?: number;
  limit?: number;
};

export type Module19ActorContext = {
  companyId?: string | null;
  employeeId?: string | null;
  roleCode?: string | null;
  isSuperAdmin?: boolean;
};

type EmployeeAccessRecord = {
  id: string;
  companyId: string;
  reportingManagerId: string | null;
  secondaryManagerId: string | null;
  hrPartnerId: string | null;
  skipLevelManagerId: string | null;
};

type CareerJobFamilyRecord = {
  id: string;
  companyId: string;
};

type CareerTrackRecord = {
  id: string;
  companyId: string;
  jobFamilyId: string;
};

type CareerLevelRecord = {
  id: string;
  companyId: string;
  trackId: string;
  track: {
    id: string;
    jobFamilyId: string;
    name?: string;
    jobFamily: {
      id: string;
      name?: string;
    };
  };
};

type EmployeeWithSkills = Prisma.EmployeeGetPayload<{
  include: { employeeSkills: { include: { skill: true } } };
}>;

type CareerLevelWithRequirements = Prisma.CareerLevelDefinitionGetPayload<{
  include: {
    track: { include: { jobFamily: true } };
    skillRequirements: { include: { skill: true } };
  };
}>;

const READINESS_ORDER: SuccessionReadiness[] = [
  SuccessionReadiness.READY_NOW,
  SuccessionReadiness.READY_1_2_YEARS,
  SuccessionReadiness.READY_3_PLUS_YEARS,
];

const PROFICIENCY_ORDER: Record<SkillProficiency, number> = {
  NOVICE: 1,
  BEGINNER: 2,
  INTERMEDIATE: 3,
  ADVANCED: 4,
  EXPERT: 5,
};

@Injectable()
export class SuccessionService {
  constructor(private readonly prisma: PrismaService) {}

  private asJson(value: unknown): Prisma.InputJsonValue | undefined {
    if (value === undefined) {
      return undefined;
    }
    return value as Prisma.InputJsonValue;
  }

  private requireText(value: string | undefined, field: string): string {
    const normalized = String(value || '').trim();
    if (!normalized) {
      throw new BadRequestException(`${field} is required`);
    }
    return normalized;
  }

  private trimOptionalText(value?: string | null): string | undefined {
    if (value === undefined || value === null) {
      return undefined;
    }
    const normalized = String(value).trim();
    return normalized || undefined;
  }

  private normalizeRiskLevel(value?: string) {
    return (value ?? 'MEDIUM').toUpperCase();
  }

  private normalizeRiskBand(value: string): 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' {
    const normalized = value.toUpperCase();
    if (
      normalized === 'LOW' ||
      normalized === 'MEDIUM' ||
      normalized === 'HIGH' ||
      normalized === 'CRITICAL'
    ) {
      return normalized;
    }
    return 'MEDIUM';
  }

  private resolvePagination(input?: Module19PaginationInput): { take: number; skip: number } {
    const rawLimit = Number(input?.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), MAX_LIST_LIMIT)
        : DEFAULT_LIST_LIMIT;

    const rawPage = Number(input?.page);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;

    return { take: limit, skip: (page - 1) * limit };
  }

  private normalizeRoleCode(actor?: Module19ActorContext) {
    return String(actor?.roleCode || '')
      .trim()
      .toUpperCase();
  }

  private isSuperAdmin(actor?: Module19ActorContext) {
    return actor?.isSuperAdmin === true || this.normalizeRoleCode(actor) === 'SUPER_ADMIN';
  }

  private isFrameworkAdmin(actor?: Module19ActorContext) {
    const roleCode = this.normalizeRoleCode(actor);
    return (
      this.isSuperAdmin(actor) ||
      roleCode === 'ADMIN' ||
      roleCode === 'HR_ADMIN' ||
      roleCode === 'HR_MANAGER'
    );
  }

  private isManager(actor?: Module19ActorContext) {
    return this.normalizeRoleCode(actor) === 'MANAGER';
  }

  private resolveReadCompanyId(companyId: string | undefined, actor?: Module19ActorContext) {
    const requestedCompanyId = String(companyId || '').trim();
    const actorCompanyId = String(actor?.companyId || '').trim();

    if (this.isSuperAdmin(actor)) {
      if (requestedCompanyId) {
        return requestedCompanyId;
      }
      if (actorCompanyId) {
        return actorCompanyId;
      }
      throw new BadRequestException('companyId is required');
    }

    if (actorCompanyId) {
      if (requestedCompanyId && requestedCompanyId !== actorCompanyId) {
        throw new ForbiddenException('companyId does not match your company context');
      }
      return actorCompanyId;
    }

    if (requestedCompanyId) {
      return requestedCompanyId;
    }

    throw new BadRequestException('Company context is required for this operation');
  }

  private resolveWriteCompanyId(companyId: string | undefined, actor?: Module19ActorContext) {
    const requestedCompanyId = String(companyId || '').trim();
    const actorCompanyId = String(actor?.companyId || '').trim();

    if (this.isSuperAdmin(actor)) {
      if (requestedCompanyId) {
        return requestedCompanyId;
      }
      if (actorCompanyId) {
        return actorCompanyId;
      }
      throw new BadRequestException('companyId is required');
    }

    if (actorCompanyId) {
      if (requestedCompanyId && requestedCompanyId !== actorCompanyId) {
        throw new ForbiddenException('companyId does not match your company context');
      }
      return actorCompanyId;
    }

    if (requestedCompanyId) {
      return requestedCompanyId;
    }

    throw new BadRequestException('Company context is required for this operation');
  }

  private requireEmployeeId(actor: Module19ActorContext | undefined, message: string) {
    const employeeId = String(actor?.employeeId || '').trim();
    if (!employeeId) {
      throw new BadRequestException(message);
    }
    return employeeId;
  }

  private assertRecordCompany(
    companyId: string,
    actor: Module19ActorContext | undefined,
    message: string
  ) {
    const actorCompanyId = String(actor?.companyId || '').trim();
    if (actorCompanyId && companyId !== actorCompanyId) {
      throw new NotFoundException(message);
    }
  }

  private getReadinessCounts<T extends { readiness: SuccessionReadiness }>(rows: T[]) {
    const counts: Record<SuccessionReadiness, number> = {
      READY_NOW: 0,
      READY_1_2_YEARS: 0,
      READY_3_PLUS_YEARS: 0,
    };

    rows.forEach(row => {
      counts[row.readiness] += 1;
    });

    return counts;
  }

  private buildBenchStrengthScore(readinessCounts: Record<SuccessionReadiness, number>) {
    const total =
      readinessCounts.READY_NOW +
      readinessCounts.READY_1_2_YEARS +
      readinessCounts.READY_3_PLUS_YEARS;

    if (total === 0) {
      return 0;
    }

    const weighted =
      readinessCounts.READY_NOW * 1 +
      readinessCounts.READY_1_2_YEARS * 0.65 +
      readinessCounts.READY_3_PLUS_YEARS * 0.35;

    return Math.round((weighted / total) * 100);
  }

  private calculateRiskScore(
    riskLevel: string,
    impactScore: number | null,
    readinessCounts: Record<SuccessionReadiness, number>
  ) {
    const riskWeightMap: Record<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', number> = {
      LOW: 1,
      MEDIUM: 2,
      HIGH: 3,
      CRITICAL: 4,
    };

    const normalizedRisk = this.normalizeRiskBand(riskLevel);
    const riskWeight = riskWeightMap[normalizedRisk];
    const impactWeight = impactScore ?? 3;
    const noReadyNowPenalty = readinessCounts.READY_NOW > 0 ? 0 : 15;

    const score = Math.min(
      100,
      Math.max(
        0,
        riskWeight * 15 +
          impactWeight * 8 +
          noReadyNowPenalty +
          readinessCounts.READY_1_2_YEARS * 2 +
          readinessCounts.READY_3_PLUS_YEARS * 5
      )
    );

    return Math.round(score);
  }

  private calculateBenchRisk(
    benchStrengthScore: number,
    successorCount: number
  ): 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' {
    if (successorCount === 0) {
      return 'CRITICAL';
    }
    if (benchStrengthScore < 35) {
      return 'HIGH';
    }
    if (benchStrengthScore < 65) {
      return 'MEDIUM';
    }
    return 'LOW';
  }

  private getProficiencyRank(value: SkillProficiency | null | undefined) {
    if (!value) {
      return 0;
    }
    return PROFICIENCY_ORDER[value] ?? 0;
  }

  private async findEmployeeAccessRecord(employeeId: string, companyId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: {
        id: true,
        companyId: true,
        reportingManagerId: true,
        secondaryManagerId: true,
        hrPartnerId: true,
        skipLevelManagerId: true,
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return employee as EmployeeAccessRecord;
  }

  private async validateOptionalEmployeeId(
    employeeId: string | undefined,
    companyId: string,
    message: string
  ) {
    const normalized = String(employeeId || '').trim();
    if (!normalized) {
      return undefined;
    }

    const employee = await this.prisma.employee.findFirst({
      where: { id: normalized, companyId },
      select: { id: true },
    });

    if (!employee) {
      throw new NotFoundException(message);
    }

    return employee.id;
  }

  private async resolveScopedEmployeeId(
    employeeId: string | undefined,
    actor: Module19ActorContext | undefined,
    options?: { allowManagedByManager?: boolean }
  ) {
    const companyId = this.resolveWriteCompanyId(undefined, actor);
    const candidateEmployeeId =
      String(employeeId || '').trim() ||
      this.requireEmployeeId(actor, 'Employee profile is required for this operation');
    const targetEmployee = await this.findEmployeeAccessRecord(candidateEmployeeId, companyId);

    if (this.isFrameworkAdmin(actor)) {
      return targetEmployee.id;
    }

    const actorEmployeeId = this.requireEmployeeId(
      actor,
      'Employee profile is required for this operation'
    );
    if (targetEmployee.id === actorEmployeeId) {
      return targetEmployee.id;
    }

    if (
      options?.allowManagedByManager &&
      this.isManager(actor) &&
      [
        targetEmployee.reportingManagerId,
        targetEmployee.secondaryManagerId,
        targetEmployee.hrPartnerId,
        targetEmployee.skipLevelManagerId,
      ].includes(actorEmployeeId)
    ) {
      return targetEmployee.id;
    }

    throw new ForbiddenException('You do not have access to that employee record');
  }

  private async employeeIsManagedBy(
    employeeId: string,
    managerEmployeeId: string,
    companyId: string
  ) {
    const employee = await this.findEmployeeAccessRecord(employeeId, companyId);
    return [
      employee.reportingManagerId,
      employee.secondaryManagerId,
      employee.hrPartnerId,
      employee.skipLevelManagerId,
    ].includes(managerEmployeeId);
  }

  /**
   * Authorization for succession nomination writes. Audit 2026-06-08: createNomination /
   * updateNomination were exposed to MANAGER but the service only checked the plan belonged to
   * the actor's company, so any manager could nominate (and demote primaries) for every critical
   * position company-wide. Framework admins (HR/SUPER_ADMIN) retain full access; a plain MANAGER
   * may only write nominations on plans whose incumbent they directly manage (mirrors the
   * per-employee scoping already enforced for career-path/career-interest writes). Plans with no
   * incumbent give a manager no ownership claim and are therefore admin-only.
   */
  private async assertCanWriteNomination(
    plan: { companyId: string; incumbentEmployeeId: string | null },
    actor?: Module19ActorContext
  ) {
    if (this.isFrameworkAdmin(actor)) {
      return;
    }

    if (!this.isManager(actor)) {
      throw new ForbiddenException('You do not have access to manage this succession nomination');
    }

    const actorEmployeeId = this.requireEmployeeId(
      actor,
      'Employee profile is required for this operation'
    );

    if (
      !plan.incumbentEmployeeId ||
      !(await this.employeeIsManagedBy(plan.incumbentEmployeeId, actorEmployeeId, plan.companyId))
    ) {
      throw new ForbiddenException(
        'Managers may only nominate successors for positions they directly manage'
      );
    }
  }

  private async getVisibleEmployeeIds(actor?: Module19ActorContext) {
    if (!actor) {
      return undefined;
    }

    if (this.isFrameworkAdmin(actor)) {
      return undefined;
    }

    const companyId = this.resolveReadCompanyId(undefined, actor);
    const actorEmployeeId = this.requireEmployeeId(
      actor,
      'Employee profile is required for this operation'
    );

    if (!this.isManager(actor)) {
      return [actorEmployeeId];
    }

    const managedEmployees = await this.prisma.employee.findMany({
      where: {
        companyId,
        OR: [
          { reportingManagerId: actorEmployeeId },
          { secondaryManagerId: actorEmployeeId },
          { hrPartnerId: actorEmployeeId },
          { skipLevelManagerId: actorEmployeeId },
        ],
      },
      select: { id: true },
    });

    return Array.from(new Set([actorEmployeeId, ...managedEmployees.map(employee => employee.id)]));
  }

  private async findCareerJobFamilyRecord(companyId: string, id: string, message: string) {
    const jobFamily = await this.prisma.careerJobFamily.findFirst({
      where: { id, companyId },
      select: { id: true, companyId: true },
    });

    if (!jobFamily) {
      throw new NotFoundException(message);
    }

    return jobFamily as CareerJobFamilyRecord;
  }

  private async findCareerTrackRecord(companyId: string, id: string, message: string) {
    const track = await this.prisma.careerTrackDefinition.findFirst({
      where: { id, companyId },
      select: {
        id: true,
        companyId: true,
        jobFamilyId: true,
      },
    });

    if (!track) {
      throw new NotFoundException(message);
    }

    return track as CareerTrackRecord;
  }

  private async findCareerLevelRecord(companyId: string, id: string, message: string) {
    const level = await this.prisma.careerLevelDefinition.findFirst({
      where: { id, companyId },
      select: {
        id: true,
        companyId: true,
        trackId: true,
        track: {
          select: {
            id: true,
            jobFamilyId: true,
            name: true,
            jobFamily: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    if (!level) {
      throw new NotFoundException(message);
    }

    return level as CareerLevelRecord;
  }

  private async validateSkillId(skillId: string | undefined) {
    const normalized = String(skillId || '').trim();
    if (!normalized) {
      return undefined;
    }

    const skill = await this.prisma.skill.findUnique({
      where: { id: normalized },
      select: { id: true, name: true },
    });

    if (!skill) {
      throw new NotFoundException('Skill not found');
    }

    return skill;
  }

  private async normalizeCareerReferences(
    companyId: string,
    refs: {
      jobFamilyId?: string;
      trackId?: string;
      targetLevelId?: string;
      levelId?: string;
    }
  ) {
    let jobFamily: CareerJobFamilyRecord | undefined;
    let track: CareerTrackRecord | undefined;
    let targetLevel: CareerLevelRecord | undefined;
    let level: CareerLevelRecord | undefined;

    if (refs.jobFamilyId) {
      jobFamily = await this.findCareerJobFamilyRecord(
        companyId,
        refs.jobFamilyId,
        'Career job family not found'
      );
    }

    if (refs.trackId) {
      track = await this.findCareerTrackRecord(companyId, refs.trackId, 'Career track not found');
      if (jobFamily && track.jobFamilyId !== jobFamily.id) {
        throw new BadRequestException('Career track does not belong to the selected job family');
      }
      if (!jobFamily) {
        jobFamily = await this.findCareerJobFamilyRecord(
          companyId,
          track.jobFamilyId,
          'Career job family not found'
        );
      }
    }

    if (refs.targetLevelId) {
      targetLevel = await this.findCareerLevelRecord(
        companyId,
        refs.targetLevelId,
        'Target career level not found'
      );
      if (track && targetLevel.trackId !== track.id) {
        throw new BadRequestException('Target level does not belong to the selected career track');
      }
      if (jobFamily && targetLevel.track.jobFamilyId !== jobFamily.id) {
        throw new BadRequestException('Target level does not belong to the selected job family');
      }
      if (!track) {
        track = await this.findCareerTrackRecord(
          companyId,
          targetLevel.trackId,
          'Career track not found'
        );
      }
      if (!jobFamily) {
        jobFamily = await this.findCareerJobFamilyRecord(
          companyId,
          targetLevel.track.jobFamilyId,
          'Career job family not found'
        );
      }
    }

    if (refs.levelId) {
      level =
        targetLevel && targetLevel.id === refs.levelId
          ? targetLevel
          : await this.findCareerLevelRecord(companyId, refs.levelId, 'Career level not found');
      if (track && level.trackId !== track.id) {
        throw new BadRequestException('Career level does not belong to the selected career track');
      }
      if (jobFamily && level.track.jobFamilyId !== jobFamily.id) {
        throw new BadRequestException('Career level does not belong to the selected job family');
      }
    }

    return {
      jobFamilyId: jobFamily?.id,
      trackId: track?.id,
      targetLevelId: targetLevel?.id,
      levelId: level?.id,
    };
  }

  async createSuccessionPlan(dto: CreateSuccessionPlanDto, actor?: Module19ActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const incumbentEmployeeId = await this.validateOptionalEmployeeId(
      dto.incumbentEmployeeId,
      companyId,
      'Incumbent employee not found'
    );

    return this.prisma.successionPlan.create({
      data: {
        companyId,
        position: this.requireText(dto.position, 'position'),
        incumbentEmployeeId,
        readiness: dto.readiness ?? SuccessionReadiness.READY_1_2_YEARS,
        riskLevel: this.normalizeRiskLevel(dto.riskLevel),
        impactScore: dto.impactScore,
        impactAssessment: this.trimOptionalText(dto.impactAssessment),
        notes: this.trimOptionalText(dto.notes),
        isCritical: dto.isCritical ?? true,
        isActive: dto.isActive ?? true,
        createdByEmployeeId: this.trimOptionalText(actor?.employeeId ?? undefined),
      },
      include: {
        nominations: {
          where: { isActive: true },
          orderBy: [{ isPrimary: 'desc' }, { readiness: 'asc' }, { updatedAt: 'desc' }],
        },
      },
    });
  }

  async findSuccessionPlans(filters: SuccessionPlanFilters, actor?: Module19ActorContext) {
    const companyId = this.resolveReadCompanyId(filters.companyId, actor);
    const { take, skip } = this.resolvePagination(filters);
    return this.prisma.successionPlan.findMany({
      where: {
        companyId,
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      },
      include: {
        nominations: {
          where: { isActive: true },
          orderBy: [{ isPrimary: 'desc' }, { readiness: 'asc' }, { updatedAt: 'desc' }],
        },
      },
      orderBy: [{ isCritical: 'desc' }, { isActive: 'desc' }, { position: 'asc' }],
      take,
      skip,
    });
  }

  async findSuccessionPlanById(id: string, actor?: Module19ActorContext) {
    const plan = await this.prisma.successionPlan.findUnique({
      where: { id },
      include: {
        nominations: {
          where: { isActive: true },
          orderBy: [{ isPrimary: 'desc' }, { readiness: 'asc' }, { updatedAt: 'desc' }],
        },
      },
    });
    if (!plan) {
      throw new NotFoundException('Succession plan not found');
    }
    this.assertRecordCompany(plan.companyId, actor, 'Succession plan not found');
    return plan;
  }

  async updateSuccessionPlan(
    id: string,
    dto: UpdateSuccessionPlanDto,
    actor?: Module19ActorContext
  ) {
    const existing = await this.findSuccessionPlanById(id, actor);
    if (dto.companyId) {
      const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
      if (companyId !== existing.companyId) {
        throw new BadRequestException(
          'companyId cannot be changed for an existing succession plan'
        );
      }
    }

    const incumbentEmployeeId =
      dto.incumbentEmployeeId !== undefined
        ? await this.validateOptionalEmployeeId(
            dto.incumbentEmployeeId,
            existing.companyId,
            'Incumbent employee not found'
          )
        : undefined;

    return this.prisma.successionPlan.update({
      where: { id },
      data: {
        position: dto.position ? this.requireText(dto.position, 'position') : undefined,
        incumbentEmployeeId,
        readiness: dto.readiness,
        riskLevel: dto.riskLevel ? this.normalizeRiskLevel(dto.riskLevel) : undefined,
        impactScore: dto.impactScore,
        impactAssessment:
          dto.impactAssessment !== undefined
            ? this.trimOptionalText(dto.impactAssessment)
            : undefined,
        notes: dto.notes !== undefined ? this.trimOptionalText(dto.notes) : undefined,
        isCritical: dto.isCritical,
        isActive: dto.isActive,
      },
      include: {
        nominations: {
          where: { isActive: true },
          orderBy: [{ isPrimary: 'desc' }, { readiness: 'asc' }, { updatedAt: 'desc' }],
        },
      },
    });
  }

  async createSuccessionNomination(
    planId: string,
    dto: CreateSuccessionNominationDto,
    actor?: Module19ActorContext
  ) {
    const plan = await this.findSuccessionPlanById(planId, actor);
    await this.assertCanWriteNomination(plan, actor);
    const companyId = this.resolveWriteCompanyId(dto.companyId ?? plan.companyId, actor);
    if (plan.companyId !== companyId) {
      throw new BadRequestException('Company mismatch for succession nomination');
    }

    const successorEmployeeId = await this.validateOptionalEmployeeId(
      dto.successorEmployeeId,
      companyId,
      'Successor employee not found'
    );
    const nominatedByEmployeeId = await this.validateOptionalEmployeeId(
      dto.nominatedByEmployeeId ?? this.trimOptionalText(actor?.employeeId ?? undefined),
      companyId,
      'Nominating employee not found'
    );

    // Real gap analysis: benchmark the successor against the plan's incumbent skill profile.
    // Skipped (null) when the client supplies an explicit gapAnalysis or there is no incumbent.
    const derivedGap =
      dto.gapAnalysis === undefined && plan.incumbentEmployeeId
        ? await this.computeSuccessionGapAnalysis(
            companyId,
            successorEmployeeId as string,
            plan.incumbentEmployeeId
          )
        : null;
    const resolvedGapAnalysis = dto.gapAnalysis ?? derivedGap?.gapAnalysis;
    const resolvedDevelopmentPlan = dto.developmentPlan ?? derivedGap?.developmentSuggestions;
    const resolvedReadinessScore = dto.readinessScore ?? derivedGap?.readinessScore;

    return this.prisma.$transaction(async tx => {
      if (dto.isPrimary === true) {
        await tx.successionNomination.updateMany({
          where: { successionPlanId: planId, isActive: true },
          data: { isPrimary: false },
        });
      }

      return tx.successionNomination.upsert({
        where: {
          successionPlanId_successorEmployeeId: {
            successionPlanId: planId,
            successorEmployeeId: successorEmployeeId as string,
          },
        },
        update: {
          readiness: dto.readiness,
          readinessScore: resolvedReadinessScore,
          isPrimary: dto.isPrimary,
          developmentPlan: this.asJson(resolvedDevelopmentPlan),
          gapAnalysis: this.asJson(resolvedGapAnalysis),
          nominationNotes:
            dto.nominationNotes !== undefined
              ? this.trimOptionalText(dto.nominationNotes)
              : undefined,
          nominatedByEmployeeId,
          isActive: dto.isActive,
        },
        create: {
          companyId,
          successionPlanId: planId,
          successorEmployeeId: successorEmployeeId as string,
          readiness: dto.readiness ?? SuccessionReadiness.READY_1_2_YEARS,
          readinessScore: resolvedReadinessScore,
          isPrimary: dto.isPrimary ?? false,
          developmentPlan: this.asJson(resolvedDevelopmentPlan),
          gapAnalysis: this.asJson(resolvedGapAnalysis),
          nominationNotes: this.trimOptionalText(dto.nominationNotes),
          nominatedByEmployeeId,
          isActive: dto.isActive ?? true,
        },
      });
    });
  }

  async findSuccessionNominations(planId: string, actor?: Module19ActorContext) {
    const plan = await this.findSuccessionPlanById(planId, actor);
    return this.prisma.successionNomination.findMany({
      where: {
        companyId: plan.companyId,
        successionPlanId: planId,
        isActive: true,
      },
      orderBy: [{ isPrimary: 'desc' }, { readiness: 'asc' }, { updatedAt: 'desc' }],
    });
  }

  async updateSuccessionNomination(
    planId: string,
    nominationId: string,
    dto: UpdateSuccessionNominationDto,
    actor?: Module19ActorContext
  ) {
    const plan = await this.findSuccessionPlanById(planId, actor);
    await this.assertCanWriteNomination(plan, actor);
    const nomination = await this.prisma.successionNomination.findFirst({
      where: { id: nominationId, successionPlanId: planId },
    });

    if (!nomination) {
      throw new NotFoundException('Succession nomination not found');
    }
    this.assertRecordCompany(nomination.companyId, actor, 'Succession nomination not found');

    if (dto.companyId) {
      const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
      if (companyId !== plan.companyId) {
        throw new BadRequestException('companyId cannot be changed for an existing nomination');
      }
    }

    const nominatedByEmployeeId =
      dto.nominatedByEmployeeId !== undefined
        ? await this.validateOptionalEmployeeId(
            dto.nominatedByEmployeeId,
            plan.companyId,
            'Nominating employee not found'
          )
        : undefined;

    // Refresh the computed gap analysis against the incumbent benchmark unless the caller
    // supplied an explicit gapAnalysis override.
    const derivedGap =
      dto.gapAnalysis === undefined && plan.incumbentEmployeeId
        ? await this.computeSuccessionGapAnalysis(
            plan.companyId,
            nomination.successorEmployeeId,
            plan.incumbentEmployeeId
          )
        : null;
    const resolvedGapAnalysis =
      dto.gapAnalysis !== undefined ? dto.gapAnalysis : derivedGap?.gapAnalysis;
    const resolvedDevelopmentPlan =
      dto.developmentPlan !== undefined ? dto.developmentPlan : derivedGap?.developmentSuggestions;
    const resolvedReadinessScore =
      dto.readinessScore !== undefined ? dto.readinessScore : derivedGap?.readinessScore;

    return this.prisma.$transaction(async tx => {
      if (dto.isPrimary === true) {
        await tx.successionNomination.updateMany({
          where: {
            successionPlanId: planId,
            isActive: true,
            id: { not: nominationId },
          },
          data: { isPrimary: false },
        });
      }

      return tx.successionNomination.update({
        where: { id: nominationId },
        data: {
          readiness: dto.readiness,
          readinessScore: resolvedReadinessScore,
          isPrimary: dto.isPrimary,
          developmentPlan:
            resolvedDevelopmentPlan !== undefined
              ? this.asJson(resolvedDevelopmentPlan)
              : undefined,
          gapAnalysis:
            resolvedGapAnalysis !== undefined ? this.asJson(resolvedGapAnalysis) : undefined,
          nominationNotes:
            dto.nominationNotes !== undefined
              ? this.trimOptionalText(dto.nominationNotes)
              : undefined,
          nominatedByEmployeeId,
          isActive: dto.isActive,
        },
      });
    });
  }

  async getPipeline(companyId: string, actor?: Module19ActorContext) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const plans = await this.prisma.successionPlan.findMany({
      where: {
        companyId: resolvedCompanyId,
        isActive: true,
        isCritical: true,
      },
      include: {
        nominations: {
          where: { isActive: true },
          orderBy: [{ isPrimary: 'desc' }, { readiness: 'asc' }, { updatedAt: 'desc' }],
        },
      },
      orderBy: [{ position: 'asc' }],
    });

    const readinessTotals: Record<SuccessionReadiness, number> = {
      READY_NOW: 0,
      READY_1_2_YEARS: 0,
      READY_3_PLUS_YEARS: 0,
    };

    const riskVisualization: Record<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', number> = {
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      CRITICAL: 0,
    };

    const pipeline = plans.map(plan => {
      const readinessCounts = this.getReadinessCounts(plan.nominations);
      readinessTotals.READY_NOW += readinessCounts.READY_NOW;
      readinessTotals.READY_1_2_YEARS += readinessCounts.READY_1_2_YEARS;
      readinessTotals.READY_3_PLUS_YEARS += readinessCounts.READY_3_PLUS_YEARS;

      const benchStrengthScore = this.buildBenchStrengthScore(readinessCounts);
      const calculatedRiskScore = this.calculateRiskScore(
        plan.riskLevel,
        plan.impactScore,
        readinessCounts
      );
      const benchRisk = this.calculateBenchRisk(benchStrengthScore, plan.nominations.length);
      const normalizedRisk = this.normalizeRiskBand(plan.riskLevel);
      const overallRisk =
        normalizedRisk === 'CRITICAL' || benchRisk === 'CRITICAL'
          ? 'CRITICAL'
          : normalizedRisk === 'HIGH' || benchRisk === 'HIGH'
            ? 'HIGH'
            : normalizedRisk === 'LOW' && benchRisk === 'LOW'
              ? 'LOW'
              : 'MEDIUM';

      riskVisualization[overallRisk] += 1;

      return {
        planId: plan.id,
        position: plan.position,
        incumbentEmployeeId: plan.incumbentEmployeeId,
        impactScore: plan.impactScore,
        impactAssessment: plan.impactAssessment,
        riskLevel: plan.riskLevel,
        overallRisk,
        calculatedRiskScore,
        successorCount: plan.nominations.length,
        readinessCounts,
        benchStrengthScore,
        nominations: plan.nominations,
      };
    });

    const totalPositions = pipeline.length;
    const totalSuccessors = pipeline.reduce((sum, row) => sum + row.successorCount, 0);
    const positionsWithoutSuccessor = pipeline.filter(row => row.successorCount === 0).length;
    const averageBenchStrength =
      totalPositions > 0
        ? Math.round(
            pipeline.reduce((sum, row) => sum + row.benchStrengthScore, 0) / totalPositions
          )
        : 0;

    const benchStrengthMetrics = {
      totalCriticalPositions: totalPositions,
      positionsWithoutSuccessor,
      totalNominatedSuccessors: totalSuccessors,
      averageSuccessorsPerCriticalPosition:
        totalPositions > 0 ? Math.round((totalSuccessors / totalPositions) * 100) / 100 : 0,
      averageBenchStrength,
      readinessDistribution: readinessTotals,
    };

    return {
      summary: {
        totalCriticalPositions: totalPositions,
        positionsWithoutSuccessor,
        highRiskPositions: riskVisualization.HIGH + riskVisualization.CRITICAL,
        averageBenchStrength,
      },
      riskVisualization,
      benchStrengthMetrics,
      pipeline,
    };
  }

  async createCareerPath(dto: CreateCareerPathPlanDto, actor?: Module19ActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const employeeId = await this.resolveScopedEmployeeId(dto.employeeId, actor, {
      allowManagedByManager: true,
    });
    const references = await this.normalizeCareerReferences(companyId, {
      jobFamilyId: dto.jobFamilyId,
      trackId: dto.trackId,
      targetLevelId: dto.targetLevelId,
    });
    const derived =
      references.targetLevelId !== undefined
        ? await this.computeCareerGapAnalysis(companyId, employeeId, references.targetLevelId)
        : undefined;

    return this.prisma.careerPathPlan.create({
      data: {
        companyId,
        employeeId,
        currentRole: this.requireText(dto.currentRole, 'currentRole'),
        targetRole: this.requireText(dto.targetRole, 'targetRole'),
        jobFamilyId: references.jobFamilyId,
        trackId: references.trackId,
        targetLevelId: references.targetLevelId,
        status: this.trimOptionalText(dto.status) ?? 'ACTIVE',
        milestones: this.asJson(dto.milestones),
        gapAnalysis: this.asJson(dto.gapAnalysis ?? derived?.gapAnalysis),
        developmentSuggestions: this.asJson(
          dto.developmentSuggestions ?? derived?.developmentSuggestions
        ),
        pathRecommendations: this.asJson(dto.pathRecommendations ?? derived?.pathRecommendations),
        createdByEmployeeId: this.trimOptionalText(actor?.employeeId ?? undefined),
      },
    });
  }

  async findCareerPaths(
    companyId: string,
    employeeId?: string,
    actor?: Module19ActorContext,
    pagination?: Module19PaginationInput
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const where: Prisma.CareerPathPlanWhereInput = {
      companyId: resolvedCompanyId,
    };

    if (employeeId) {
      where.employeeId = await this.resolveScopedEmployeeId(employeeId, actor, {
        allowManagedByManager: true,
      });
    } else {
      const visibleEmployeeIds = await this.getVisibleEmployeeIds(actor);
      if (visibleEmployeeIds) {
        where.employeeId = { in: visibleEmployeeIds };
      }
    }

    const { take, skip } = this.resolvePagination(pagination);
    return this.prisma.careerPathPlan.findMany({
      where,
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      take,
      skip,
    });
  }

  async updateCareerPath(id: string, dto: UpdateCareerPathPlanDto, actor?: Module19ActorContext) {
    const existing = await this.prisma.careerPathPlan.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Career path plan not found');
    }

    this.assertRecordCompany(existing.companyId, actor, 'Career path plan not found');
    await this.resolveScopedEmployeeId(existing.employeeId, actor, {
      allowManagedByManager: true,
    });

    if (dto.companyId) {
      const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
      if (companyId !== existing.companyId) {
        throw new BadRequestException('companyId cannot be changed for an existing career path');
      }
    }

    if (dto.employeeId && dto.employeeId !== existing.employeeId) {
      throw new BadRequestException('employeeId cannot be changed for an existing career path');
    }

    const references = await this.normalizeCareerReferences(existing.companyId, {
      jobFamilyId: dto.jobFamilyId ?? existing.jobFamilyId ?? undefined,
      trackId: dto.trackId ?? existing.trackId ?? undefined,
      targetLevelId: dto.targetLevelId ?? existing.targetLevelId ?? undefined,
    });
    const derived =
      dto.targetLevelId !== undefined && references.targetLevelId
        ? await this.computeCareerGapAnalysis(
            existing.companyId,
            existing.employeeId,
            references.targetLevelId
          )
        : undefined;

    return this.prisma.careerPathPlan.update({
      where: { id },
      data: {
        currentRole: dto.currentRole ? this.requireText(dto.currentRole, 'currentRole') : undefined,
        targetRole: dto.targetRole ? this.requireText(dto.targetRole, 'targetRole') : undefined,
        jobFamilyId: references.jobFamilyId,
        trackId: references.trackId,
        targetLevelId: references.targetLevelId,
        status: dto.status !== undefined ? this.trimOptionalText(dto.status) : undefined,
        milestones: dto.milestones !== undefined ? this.asJson(dto.milestones) : undefined,
        gapAnalysis: this.asJson(dto.gapAnalysis ?? derived?.gapAnalysis),
        developmentSuggestions: this.asJson(
          dto.developmentSuggestions ?? derived?.developmentSuggestions
        ),
        pathRecommendations: this.asJson(dto.pathRecommendations ?? derived?.pathRecommendations),
      },
    });
  }

  async createCareerJobFamily(dto: CreateCareerJobFamilyDto, actor?: Module19ActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    return this.prisma.careerJobFamily.create({
      data: {
        companyId,
        name: this.requireText(dto.name, 'name'),
        description: this.trimOptionalText(dto.description),
        isActive: dto.isActive ?? true,
        createdByEmployeeId: this.trimOptionalText(actor?.employeeId ?? undefined),
      },
    });
  }

  async findCareerJobFamilies(
    companyId: string,
    isActive?: boolean,
    actor?: Module19ActorContext,
    pagination?: Module19PaginationInput
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const { take, skip } = this.resolvePagination(pagination);
    return this.prisma.careerJobFamily.findMany({
      where: {
        companyId: resolvedCompanyId,
        ...(isActive !== undefined ? { isActive } : {}),
      },
      include: {
        tracks: {
          where: isActive !== undefined ? { isActive } : undefined,
          include: {
            levels: {
              where: isActive !== undefined ? { isActive } : undefined,
              orderBy: { levelOrder: 'asc' },
            },
          },
          orderBy: { name: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
      take,
      skip,
    });
  }

  async updateCareerJobFamily(
    id: string,
    dto: UpdateCareerJobFamilyDto,
    actor?: Module19ActorContext
  ) {
    const existing = await this.prisma.careerJobFamily.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Career job family not found');
    }

    this.assertRecordCompany(existing.companyId, actor, 'Career job family not found');
    if (dto.companyId) {
      const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
      if (companyId !== existing.companyId) {
        throw new BadRequestException(
          'companyId cannot be changed for an existing career job family'
        );
      }
    }

    return this.prisma.careerJobFamily.update({
      where: { id },
      data: {
        name: dto.name ? this.requireText(dto.name, 'name') : undefined,
        description:
          dto.description !== undefined ? this.trimOptionalText(dto.description) : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async createCareerTrack(dto: CreateCareerTrackDto, actor?: Module19ActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const jobFamily = await this.findCareerJobFamilyRecord(
      companyId,
      dto.jobFamilyId,
      'Career job family not found'
    );

    return this.prisma.careerTrackDefinition.create({
      data: {
        companyId,
        jobFamilyId: jobFamily.id,
        name: this.requireText(dto.name, 'name'),
        description: this.trimOptionalText(dto.description),
        isActive: dto.isActive ?? true,
        createdByEmployeeId: this.trimOptionalText(actor?.employeeId ?? undefined),
      },
    });
  }

  async findCareerTracks(
    companyId: string,
    jobFamilyId?: string,
    isActive?: boolean,
    actor?: Module19ActorContext,
    pagination?: Module19PaginationInput
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    if (jobFamilyId) {
      await this.findCareerJobFamilyRecord(
        resolvedCompanyId,
        jobFamilyId,
        'Career job family not found'
      );
    }

    const { take, skip } = this.resolvePagination(pagination);
    return this.prisma.careerTrackDefinition.findMany({
      where: {
        companyId: resolvedCompanyId,
        ...(jobFamilyId ? { jobFamilyId } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      },
      include: {
        jobFamily: true,
        levels: {
          where: isActive !== undefined ? { isActive } : undefined,
          orderBy: { levelOrder: 'asc' },
        },
      },
      orderBy: [{ jobFamilyId: 'asc' }, { name: 'asc' }],
      take,
      skip,
    });
  }

  async updateCareerTrack(id: string, dto: UpdateCareerTrackDto, actor?: Module19ActorContext) {
    const existing = await this.prisma.careerTrackDefinition.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Career track not found');
    }

    this.assertRecordCompany(existing.companyId, actor, 'Career track not found');
    if (dto.companyId) {
      const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
      if (companyId !== existing.companyId) {
        throw new BadRequestException('companyId cannot be changed for an existing career track');
      }
    }

    const nextJobFamilyId = dto.jobFamilyId
      ? (
          await this.findCareerJobFamilyRecord(
            existing.companyId,
            dto.jobFamilyId,
            'Career job family not found'
          )
        ).id
      : undefined;

    return this.prisma.careerTrackDefinition.update({
      where: { id },
      data: {
        jobFamilyId: nextJobFamilyId,
        name: dto.name ? this.requireText(dto.name, 'name') : undefined,
        description:
          dto.description !== undefined ? this.trimOptionalText(dto.description) : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async createCareerLevel(dto: CreateCareerLevelDto, actor?: Module19ActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const track = await this.findCareerTrackRecord(
      companyId,
      dto.trackId,
      'Career track not found'
    );

    return this.prisma.careerLevelDefinition.create({
      data: {
        companyId,
        trackId: track.id,
        code: this.requireText(dto.code, 'code'),
        name: this.requireText(dto.name, 'name'),
        levelOrder: dto.levelOrder,
        description: this.trimOptionalText(dto.description),
        isTerminal: dto.isTerminal ?? false,
        isActive: dto.isActive ?? true,
        createdByEmployeeId: this.trimOptionalText(actor?.employeeId ?? undefined),
      },
      include: {
        skillRequirements: true,
      },
    });
  }

  async findCareerLevels(
    companyId: string,
    trackId?: string,
    isActive?: boolean,
    actor?: Module19ActorContext,
    pagination?: Module19PaginationInput
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    if (trackId) {
      await this.findCareerTrackRecord(resolvedCompanyId, trackId, 'Career track not found');
    }

    const { take, skip } = this.resolvePagination(pagination);
    return this.prisma.careerLevelDefinition.findMany({
      where: {
        companyId: resolvedCompanyId,
        ...(trackId ? { trackId } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      },
      include: {
        track: {
          include: { jobFamily: true },
        },
        skillRequirements: {
          include: { skill: true },
          orderBy: [{ isMandatory: 'desc' }, { skillName: 'asc' }],
        },
      },
      orderBy: [{ trackId: 'asc' }, { levelOrder: 'asc' }],
      take,
      skip,
    });
  }

  async updateCareerLevel(id: string, dto: UpdateCareerLevelDto, actor?: Module19ActorContext) {
    const existing = await this.prisma.careerLevelDefinition.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Career level not found');
    }

    this.assertRecordCompany(existing.companyId, actor, 'Career level not found');
    if (dto.companyId) {
      const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
      if (companyId !== existing.companyId) {
        throw new BadRequestException('companyId cannot be changed for an existing career level');
      }
    }

    const nextTrackId = dto.trackId
      ? (
          await this.findCareerTrackRecord(
            existing.companyId,
            dto.trackId,
            'Career track not found'
          )
        ).id
      : undefined;

    return this.prisma.careerLevelDefinition.update({
      where: { id },
      data: {
        trackId: nextTrackId,
        code: dto.code ? this.requireText(dto.code, 'code') : undefined,
        name: dto.name ? this.requireText(dto.name, 'name') : undefined,
        levelOrder: dto.levelOrder,
        description:
          dto.description !== undefined ? this.trimOptionalText(dto.description) : undefined,
        isTerminal: dto.isTerminal,
        isActive: dto.isActive,
      },
      include: {
        skillRequirements: {
          include: { skill: true },
          orderBy: [{ isMandatory: 'desc' }, { skillName: 'asc' }],
        },
      },
    });
  }

  async createCareerLevelSkillRequirement(
    dto: CreateCareerLevelSkillRequirementDto,
    actor?: Module19ActorContext
  ) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const references = await this.normalizeCareerReferences(companyId, { levelId: dto.levelId });
    const skill = await this.validateSkillId(dto.skillId);

    return this.prisma.careerLevelSkillRequirement.create({
      data: {
        companyId,
        levelId: references.levelId as string,
        skillId: skill?.id,
        skillName: this.requireText(dto.skillName, 'skillName'),
        requiredProficiency: dto.requiredProficiency,
        isMandatory: dto.isMandatory ?? true,
        weight: dto.weight,
        notes: this.trimOptionalText(dto.notes),
      },
      include: {
        skill: true,
      },
    });
  }

  async findCareerLevelSkillRequirements(
    companyId: string,
    levelId?: string,
    actor?: Module19ActorContext,
    pagination?: Module19PaginationInput
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    if (levelId) {
      await this.findCareerLevelRecord(resolvedCompanyId, levelId, 'Career level not found');
    }

    const { take, skip } = this.resolvePagination(pagination);
    return this.prisma.careerLevelSkillRequirement.findMany({
      where: {
        companyId: resolvedCompanyId,
        ...(levelId ? { levelId } : {}),
      },
      include: {
        skill: true,
        level: {
          include: {
            track: {
              include: { jobFamily: true },
            },
          },
        },
      },
      orderBy: [{ isMandatory: 'desc' }, { skillName: 'asc' }],
      take,
      skip,
    });
  }

  async updateCareerLevelSkillRequirement(
    id: string,
    dto: UpdateCareerLevelSkillRequirementDto,
    actor?: Module19ActorContext
  ) {
    const existing = await this.prisma.careerLevelSkillRequirement.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Career level skill requirement not found');
    }

    this.assertRecordCompany(existing.companyId, actor, 'Career level skill requirement not found');
    if (dto.companyId) {
      const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
      if (companyId !== existing.companyId) {
        throw new BadRequestException(
          'companyId cannot be changed for an existing skill requirement'
        );
      }
    }

    const references = await this.normalizeCareerReferences(existing.companyId, {
      levelId: dto.levelId ?? existing.levelId,
    });
    const skill = dto.skillId !== undefined ? await this.validateSkillId(dto.skillId) : undefined;

    return this.prisma.careerLevelSkillRequirement.update({
      where: { id },
      data: {
        levelId: references.levelId,
        skillId: skill ? skill.id : dto.skillId === undefined ? undefined : null,
        skillName:
          dto.skillName !== undefined
            ? this.requireText(dto.skillName, 'skillName')
            : (skill?.name ?? undefined),
        requiredProficiency: dto.requiredProficiency,
        isMandatory: dto.isMandatory,
        weight: dto.weight,
        notes: dto.notes !== undefined ? this.trimOptionalText(dto.notes) : undefined,
      },
      include: {
        skill: true,
      },
    });
  }

  async createCareerInterest(dto: CreateCareerInterestDto, actor?: Module19ActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const employeeId = await this.resolveScopedEmployeeId(dto.employeeId, actor, {
      allowManagedByManager: true,
    });
    const references = await this.normalizeCareerReferences(companyId, {
      jobFamilyId: dto.jobFamilyId,
      trackId: dto.trackId,
      targetLevelId: dto.targetLevelId,
    });

    return this.prisma.employeeCareerInterest.create({
      data: {
        companyId,
        employeeId,
        jobFamilyId: references.jobFamilyId,
        trackId: references.trackId,
        targetLevelId: references.targetLevelId,
        preferredRoles: this.asJson(dto.preferredRoles),
        interestAreas: this.asJson(dto.interestAreas),
        notes: this.trimOptionalText(dto.notes),
        priority: dto.priority ?? 1,
        isActive: dto.isActive ?? true,
      },
      include: {
        jobFamily: true,
        track: true,
        targetLevel: true,
      },
    });
  }

  async findCareerInterests(
    companyId: string,
    employeeId?: string,
    actor?: Module19ActorContext,
    pagination?: Module19PaginationInput
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const where: Prisma.EmployeeCareerInterestWhereInput = {
      companyId: resolvedCompanyId,
    };

    if (employeeId) {
      where.employeeId = await this.resolveScopedEmployeeId(employeeId, actor, {
        allowManagedByManager: true,
      });
    } else {
      const visibleEmployeeIds = await this.getVisibleEmployeeIds(actor);
      if (visibleEmployeeIds) {
        where.employeeId = { in: visibleEmployeeIds };
      }
    }

    const { take, skip } = this.resolvePagination(pagination);
    return this.prisma.employeeCareerInterest.findMany({
      where,
      include: {
        jobFamily: true,
        track: true,
        targetLevel: true,
      },
      orderBy: [{ priority: 'asc' }, { updatedAt: 'desc' }],
      take,
      skip,
    });
  }

  async updateCareerInterest(
    id: string,
    dto: UpdateCareerInterestDto,
    actor?: Module19ActorContext
  ) {
    const existing = await this.prisma.employeeCareerInterest.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Employee career interest not found');
    }

    this.assertRecordCompany(existing.companyId, actor, 'Employee career interest not found');
    await this.resolveScopedEmployeeId(existing.employeeId, actor, {
      allowManagedByManager: true,
    });

    if (dto.companyId) {
      const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
      if (companyId !== existing.companyId) {
        throw new BadRequestException(
          'companyId cannot be changed for an existing career interest'
        );
      }
    }

    if (dto.employeeId && dto.employeeId !== existing.employeeId) {
      throw new BadRequestException('employeeId cannot be changed for an existing career interest');
    }

    const references = await this.normalizeCareerReferences(existing.companyId, {
      jobFamilyId: dto.jobFamilyId ?? existing.jobFamilyId ?? undefined,
      trackId: dto.trackId ?? existing.trackId ?? undefined,
      targetLevelId: dto.targetLevelId ?? existing.targetLevelId ?? undefined,
    });

    return this.prisma.employeeCareerInterest.update({
      where: { id },
      data: {
        jobFamilyId: references.jobFamilyId,
        trackId: references.trackId,
        targetLevelId: references.targetLevelId,
        preferredRoles:
          dto.preferredRoles !== undefined ? this.asJson(dto.preferredRoles) : undefined,
        interestAreas: dto.interestAreas !== undefined ? this.asJson(dto.interestAreas) : undefined,
        notes: dto.notes !== undefined ? this.trimOptionalText(dto.notes) : undefined,
        priority: dto.priority,
        isActive: dto.isActive,
      },
      include: {
        jobFamily: true,
        track: true,
        targetLevel: true,
      },
    });
  }

  async getCareerExploration(companyId: string, employeeId?: string, actor?: Module19ActorContext) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const scopedEmployeeId = await this.resolveScopedEmployeeId(employeeId, actor, {
      allowManagedByManager: true,
    });
    const [employee, interests, framework] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: scopedEmployeeId, companyId: resolvedCompanyId },
        include: {
          designation: { select: { id: true, name: true } },
          employeeSkills: {
            include: {
              skill: { select: { id: true, name: true, code: true } },
            },
          },
        },
      }),
      this.prisma.employeeCareerInterest.findMany({
        where: { companyId: resolvedCompanyId, employeeId: scopedEmployeeId, isActive: true },
        include: { jobFamily: true, track: true, targetLevel: true },
        orderBy: [{ priority: 'asc' }, { updatedAt: 'desc' }],
      }),
      this.prisma.careerJobFamily.findMany({
        where: { companyId: resolvedCompanyId, isActive: true },
        include: {
          tracks: {
            where: { isActive: true },
            include: {
              levels: {
                where: { isActive: true },
                include: {
                  skillRequirements: {
                    include: { skill: true },
                    orderBy: [{ isMandatory: 'desc' }, { skillName: 'asc' }],
                  },
                },
                orderBy: { levelOrder: 'asc' },
              },
            },
            orderBy: { name: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
    ]);

    if (!employee) {
      throw new NotFoundException('Employee not found for career exploration');
    }

    return {
      employeeProfile: {
        employeeId: employee.id,
        currentRole: employee.designation?.name ?? null,
        skills: employee.employeeSkills.map(row => ({
          skillId: row.skillId,
          name: row.skill.name,
          code: row.skill.code,
          selfRating: row.selfRating,
          managerRating: row.managerRating,
          targetProficiency: row.targetProficiency,
        })),
      },
      interests,
      framework,
    };
  }

  private async loadEmployeeWithSkills(
    companyId: string,
    employeeId: string
  ): Promise<EmployeeWithSkills> {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: {
        employeeSkills: {
          include: { skill: true },
        },
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found for gap analysis');
    }

    return employee;
  }

  private async computeCareerGapAnalysis(
    companyId: string,
    employeeId: string,
    targetLevelId: string
  ) {
    const [employee, targetLevel] = await Promise.all([
      this.loadEmployeeWithSkills(companyId, employeeId),
      this.prisma.careerLevelDefinition.findFirst({
        where: { id: targetLevelId, companyId },
        include: {
          track: {
            include: {
              jobFamily: true,
            },
          },
          skillRequirements: {
            include: { skill: true },
            orderBy: [{ isMandatory: 'desc' }, { skillName: 'asc' }],
          },
        },
      }),
    ]);

    if (!targetLevel) {
      throw new NotFoundException('Target career level not found for gap analysis');
    }

    return this.buildCareerGapAnalysis(employee, targetLevel);
  }

  /**
   * Pure (no DB) career gap computation. Audit 2026-06-08: extracted so callers that evaluate
   * an employee against multiple target levels (e.g. getCareerPathRecommendations) can load the
   * employee+skills once and reuse them, instead of re-querying the employee per target level.
   */
  private buildCareerGapAnalysis(
    employee: EmployeeWithSkills,
    targetLevel: CareerLevelWithRequirements
  ) {
    const employeeBySkillId = new Map(employee.employeeSkills.map(row => [row.skillId, row]));
    const employeeBySkillName = new Map(
      employee.employeeSkills.map(row => [row.skill.name.toLowerCase(), row])
    );

    const mandatoryGaps: Array<Record<string, unknown>> = [];
    const optionalGaps: Array<Record<string, unknown>> = [];
    const matchedRequirements: Array<Record<string, unknown>> = [];

    // Weighted fit: each requirement contributes by its configured weight (mandatory weighs
    // more than optional), so a heavily-weighted critical-skill gap lowers the score more
    // than a trivial one.
    let weightedTotal = 0;
    let weightedGap = 0;

    targetLevel.skillRequirements.forEach(requirement => {
      const employeeSkill =
        (requirement.skillId ? employeeBySkillId.get(requirement.skillId) : undefined) ??
        employeeBySkillName.get(requirement.skillName.toLowerCase());

      const employeeProficiency = this.getProficiencyRank(
        employeeSkill?.managerRating ?? employeeSkill?.selfRating
      );
      const requiredProficiency = this.getProficiencyRank(requirement.requiredProficiency);
      const gapMagnitude = Math.max(0, requiredProficiency - employeeProficiency);

      const weight = Number(requirement.weight ?? 1) || 1;
      const severity = requirement.isMandatory ? 1 : 0.5;
      const effectiveWeight = weight * severity;
      const gapFraction =
        requiredProficiency > 0 ? Math.min(1, gapMagnitude / requiredProficiency) : 0;
      weightedTotal += effectiveWeight;
      weightedGap += effectiveWeight * gapFraction;

      const payload = {
        skillId: requirement.skillId,
        skillName: requirement.skill?.name ?? requirement.skillName,
        isMandatory: requirement.isMandatory,
        weight,
        requiredProficiency: requirement.requiredProficiency,
        employeeProficiency: employeeSkill?.managerRating ?? employeeSkill?.selfRating ?? null,
        gapMagnitude,
      };

      if (gapMagnitude > 0) {
        if (requirement.isMandatory) {
          mandatoryGaps.push(payload);
        } else {
          optionalGaps.push(payload);
        }
      } else {
        matchedRequirements.push(payload);
      }
    });

    const developmentSuggestions = [
      ...mandatoryGaps.map(gap => ({
        type: 'MANDATORY_UPSKILL',
        skillName: gap.skillName,
        suggestion: `Complete an advanced learning plan for ${String(gap.skillName)} with manager checkpoints.`,
      })),
      ...optionalGaps.map(gap => ({
        type: 'OPTIONAL_STRETCH',
        skillName: gap.skillName,
        suggestion: `Take a stretch assignment to build ${String(gap.skillName)} capability.`,
      })),
    ];

    const fitScore =
      weightedTotal > 0 ? Math.max(0, Math.round(100 * (1 - weightedGap / weightedTotal))) : 100;

    return {
      gapAnalysis: {
        targetLevel: {
          levelId: targetLevel.id,
          levelCode: targetLevel.code,
          levelName: targetLevel.name,
          trackId: targetLevel.trackId,
          trackName: targetLevel.track.name,
          jobFamilyId: targetLevel.track.jobFamilyId,
          jobFamilyName: targetLevel.track.jobFamily.name,
        },
        summary: {
          totalRequirements: targetLevel.skillRequirements.length,
          matchedRequirements: matchedRequirements.length,
          mandatoryGaps: mandatoryGaps.length,
          optionalGaps: optionalGaps.length,
          fitScore,
        },
        mandatoryGaps,
        optionalGaps,
        matchedRequirements,
      },
      developmentSuggestions,
      pathRecommendations: {
        fitScore,
        readinessBand:
          fitScore >= 80 ? 'READY_NOW' : fitScore >= 55 ? 'READY_1_2_YEARS' : 'READY_3_PLUS_YEARS',
        suggestedTimeToReadyMonths: fitScore >= 80 ? 6 : fitScore >= 55 ? 18 : 36,
      },
    };
  }

  /**
   * Computes a real readiness gap analysis for a succession candidate by benchmarking the
   * successor's rated skills against the incumbent's skill profile (the de-facto bar for the
   * critical position). Returns null when there is no incumbent or the incumbent has no rated
   * skills to benchmark against, so the caller can degrade gracefully instead of fabricating a gap.
   */
  private async computeSuccessionGapAnalysis(
    companyId: string,
    successorEmployeeId: string,
    incumbentEmployeeId: string | null | undefined
  ) {
    if (!incumbentEmployeeId || successorEmployeeId === incumbentEmployeeId) {
      return null;
    }

    const [successor, incumbent] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: successorEmployeeId, companyId },
        include: { employeeSkills: { include: { skill: true } } },
      }),
      this.prisma.employee.findFirst({
        where: { id: incumbentEmployeeId, companyId },
        include: { employeeSkills: { include: { skill: true } } },
      }),
    ]);

    if (!successor || !incumbent || (incumbent.employeeSkills?.length ?? 0) === 0) {
      return null;
    }

    const successorBySkillId = new Map(successor.employeeSkills.map(row => [row.skillId, row]));
    const successorBySkillName = new Map(
      successor.employeeSkills.map(row => [row.skill.name.toLowerCase(), row])
    );

    const gaps: Array<Record<string, unknown>> = [];
    const matchedSkills: Array<Record<string, unknown>> = [];
    let requiredRankTotal = 0;
    let coveredRankTotal = 0;

    incumbent.employeeSkills.forEach(requirement => {
      const requiredProficiency = requirement.managerRating ?? requirement.selfRating;
      const requiredRank = this.getProficiencyRank(requiredProficiency);
      // Skills the incumbent has not been rated on do not define a benchmark bar.
      if (requiredRank <= 0) {
        return;
      }

      const successorSkill =
        successorBySkillId.get(requirement.skillId) ??
        successorBySkillName.get(requirement.skill.name.toLowerCase());
      const successorProficiency = successorSkill?.managerRating ?? successorSkill?.selfRating;
      const successorRank = this.getProficiencyRank(successorProficiency);
      const gapMagnitude = Math.max(0, requiredRank - successorRank);

      requiredRankTotal += requiredRank;
      coveredRankTotal += Math.min(successorRank, requiredRank);

      const payload = {
        skillId: requirement.skillId,
        skillName: requirement.skill?.name ?? null,
        requiredProficiency: requiredProficiency ?? null,
        successorProficiency: successorProficiency ?? null,
        gapMagnitude,
      };

      if (gapMagnitude > 0) {
        gaps.push(payload);
      } else {
        matchedSkills.push(payload);
      }
    });

    const benchmarkedSkills = gaps.length + matchedSkills.length;
    if (benchmarkedSkills === 0 || requiredRankTotal === 0) {
      return null;
    }

    const fitScore = Math.round((coveredRankTotal / requiredRankTotal) * 100);
    const readinessBand =
      fitScore >= 80 ? 'READY_NOW' : fitScore >= 55 ? 'READY_1_2_YEARS' : 'READY_3_PLUS_YEARS';

    const developmentSuggestions = gaps.map(gap => ({
      type: (gap.gapMagnitude as number) >= 2 ? 'CRITICAL_UPSKILL' : 'TARGETED_UPSKILL',
      skillName: gap.skillName,
      suggestion: `Develop ${String(gap.skillName)} toward ${String(
        gap.requiredProficiency
      )} to match the incumbent benchmark for this position.`,
    }));

    return {
      gapAnalysis: {
        method: 'INCUMBENT_BENCHMARK',
        incumbentEmployeeId,
        summary: {
          benchmarkedSkills,
          matchedSkills: matchedSkills.length,
          gaps: gaps.length,
          fitScore,
          readinessBand,
        },
        gaps,
        matchedSkills,
      },
      developmentSuggestions,
      readinessBand,
      readinessScore: fitScore,
      suggestedTimeToReadyMonths: fitScore >= 80 ? 6 : fitScore >= 55 ? 18 : 36,
    };
  }

  async getCareerPathRecommendations(
    companyId: string,
    employeeId?: string,
    actor?: Module19ActorContext
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const scopedEmployeeId = await this.resolveScopedEmployeeId(employeeId, actor, {
      allowManagedByManager: true,
    });
    // Audit 2026-06-08: load the employee+skills once (was re-fetched per target level via
    // computeCareerGapAnalysis -> N+1), and load all active levels (with their requirements)
    // in a single query so each recommendation is computed in-memory against the same employee.
    const [employee, interests, allLevels] = await Promise.all([
      this.loadEmployeeWithSkills(resolvedCompanyId, scopedEmployeeId),
      this.prisma.employeeCareerInterest.findMany({
        where: { companyId: resolvedCompanyId, employeeId: scopedEmployeeId, isActive: true },
        orderBy: [{ priority: 'asc' }, { updatedAt: 'desc' }],
      }),
      this.prisma.careerLevelDefinition.findMany({
        where: { companyId: resolvedCompanyId, isActive: true },
        include: {
          track: {
            include: {
              jobFamily: true,
            },
          },
          skillRequirements: {
            include: { skill: true },
            orderBy: [{ isMandatory: 'desc' }, { skillName: 'asc' }],
          },
        },
        orderBy: [{ trackId: 'asc' }, { levelOrder: 'asc' }],
      }),
    ]);

    const levelsById = new Map(allLevels.map(level => [level.id, level]));

    const interestedLevels = interests
      .map(interest => interest.targetLevelId)
      .filter((levelId): levelId is string => Boolean(levelId))
      .map(levelId => levelsById.get(levelId))
      .filter((level): level is (typeof allLevels)[number] => Boolean(level));

    // De-duplicate while preserving order; fall back to the first 6 active levels when the
    // employee has no interest with a resolvable target level.
    const seen = new Set<string>();
    const targetLevels = (
      interestedLevels.length > 0 ? interestedLevels : allLevels.slice(0, 6)
    ).filter(level => {
      if (seen.has(level.id)) {
        return false;
      }
      seen.add(level.id);
      return true;
    });

    const recommendations = targetLevels.map(targetLevel => {
      const derived = this.buildCareerGapAnalysis(employee, targetLevel);
      const recommendationSummary = derived.pathRecommendations as {
        fitScore?: number;
        readinessBand?: string;
        suggestedTimeToReadyMonths?: number;
      };
      return {
        targetLevelId: targetLevel.id,
        fitScore: recommendationSummary.fitScore ?? 0,
        readinessBand: recommendationSummary.readinessBand ?? 'READY_3_PLUS_YEARS',
        suggestedTimeToReadyMonths: recommendationSummary.suggestedTimeToReadyMonths ?? 36,
        gapAnalysis: derived.gapAnalysis,
        developmentSuggestions: derived.developmentSuggestions,
      };
    });

    return recommendations.sort((a, b) => {
      const scoreA = typeof a.fitScore === 'number' ? a.fitScore : 0;
      const scoreB = typeof b.fitScore === 'number' ? b.fitScore : 0;
      return scoreB - scoreA;
    });
  }

  async getDashboard(companyId: string, actor?: Module19ActorContext) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const [activeSuccessionPlans, nominationReadiness, careerPaths, pipeline] = await Promise.all([
      this.prisma.successionPlan.count({
        where: { companyId: resolvedCompanyId, isActive: true, isCritical: true },
      }),
      this.prisma.successionNomination.groupBy({
        by: ['readiness'],
        where: { companyId: resolvedCompanyId, isActive: true },
        _count: { _all: true },
      }),
      this.prisma.careerPathPlan.groupBy({
        by: ['status'],
        where: { companyId: resolvedCompanyId },
        _count: { _all: true },
      }),
      this.getPipeline(resolvedCompanyId, actor),
    ]);

    const readiness = READINESS_ORDER.reduce<Record<string, number>>((acc, value) => {
      acc[value] = 0;
      return acc;
    }, {});

    nominationReadiness.forEach(row => {
      readiness[row.readiness] = row._count._all;
    });

    const careerPathStatus = careerPaths.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = row._count._all;
      return acc;
    }, {});

    return {
      activeSuccessionPlans,
      readiness,
      careerPathStatus,
      pipelineSummary: pipeline.summary,
      riskVisualization: pipeline.riskVisualization,
      benchStrengthMetrics: pipeline.benchStrengthMetrics,
    };
  }
}
