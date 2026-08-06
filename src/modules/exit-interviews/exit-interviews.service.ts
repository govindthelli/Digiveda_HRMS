import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  ScheduleExitInterviewDto,
  UpdateExitInterviewDto,
  ConductExitInterviewDto,
  CreateExitInterviewQuestionTemplateDto,
  UpdateExitInterviewQuestionTemplateDto,
} from './dto';
import { Prisma } from '@prisma/client';

/**
 * Identity of the user acting on an exit interview. `employeeId` is matched
 * against the interview's assigned `interviewerId` (also an employee id); roles
 * decide whether the actor may act on interviews they are not assigned to.
 */
export type ExitInterviewActor = {
  employeeId?: string | null;
  userId?: string | null;
  roleCode?: string | null;
  isSuperAdmin?: boolean;
};

/**
 * HR-admin tier allowed to conduct/re-assign ANY exit interview in the company,
 * not just the ones assigned to them. A plain MANAGER who happens to be gated in
 * at the controller can only act on interviews where they are the interviewer.
 */
const EXIT_INTERVIEW_MANAGE_ROLES = new Set(['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN']);

// Server-side page-size cap so a client-supplied `take` cannot request an
// unbounded result set.
const MAX_PAGE_SIZE = 100;

@Injectable()
export class ExitInterviewsService {
  constructor(private prisma: PrismaService) {}

  // Clamp a client-supplied page size to [1, MAX_PAGE_SIZE]; default to the cap
  // when unspecified or invalid.
  private clampTake(take?: number): number {
    if (take === undefined || Number.isNaN(take) || take <= 0) {
      return MAX_PAGE_SIZE;
    }
    return Math.min(Math.floor(take), MAX_PAGE_SIZE);
  }

  private hasManageAccess(actor?: ExitInterviewActor): boolean {
    if (!actor) {
      return false;
    }
    if (actor.isSuperAdmin) {
      return true;
    }
    return EXIT_INTERVIEW_MANAGE_ROLES.has(
      String(actor.roleCode || '')
        .trim()
        .toUpperCase()
    );
  }

  /**
   * Authorize a conduct/re-assign action against the assigned interviewer. When
   * no actor context is supplied (e.g. internal/system callers) the check is a
   * no-op and authorization falls back to the controller-level role gate and the
   * tenant scope already enforced by findOne(). When an actor IS supplied, only
   * the assigned interviewer or an HR-admin may proceed.
   */
  private assertCanActOnInterview(
    interview: { interviewerId: string },
    actor?: ExitInterviewActor
  ): void {
    if (!actor) {
      return;
    }
    if (this.hasManageAccess(actor)) {
      return;
    }
    if (actor.employeeId && actor.employeeId === interview.interviewerId) {
      return;
    }
    throw new ForbiddenException(
      'Only the assigned interviewer or an HR admin may perform this action'
    );
  }

  private async ensureInterviewerExists(interviewerId: string) {
    const interviewer = await this.prisma.employee.findUnique({
      where: { id: interviewerId },
      select: { id: true },
    });

    if (!interviewer) {
      throw new NotFoundException(`Interviewer with ID ${interviewerId} not found`);
    }
  }

  async schedule(dto: ScheduleExitInterviewDto, companyId?: string | null) {
    // Check the resignation exists AND belongs to the caller's company. Resignation
    // has no companyId column, so scope through the employee relation.
    const resignation = await this.prisma.resignation.findUnique({
      where: { id: dto.resignationId },
      include: { employee: { select: { companyId: true } } },
    });

    if (!resignation || (companyId && resignation.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Resignation with ID ${dto.resignationId} not found`);
    }

    // Check if exit interview already exists
    const existing = await this.prisma.exitInterview.findUnique({
      where: { resignationId: dto.resignationId },
    });

    if (existing) {
      throw new BadRequestException('Exit interview already scheduled for this resignation');
    }

    await this.ensureInterviewerExists(dto.interviewerId);

    return this.prisma.exitInterview.create({
      data: {
        resignationId: dto.resignationId,
        scheduledDate: new Date(dto.scheduledDate),
        interviewerId: dto.interviewerId,
      },
      include: {
        resignation: {
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true, employeeCode: true },
            },
          },
        },
      },
    });
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    conducted?: boolean;
    companyId?: string | null;
  }) {
    const { skip, conducted, companyId } = params;
    const take = this.clampTake(params.take);

    const where: Prisma.ExitInterviewWhereInput = {};
    if (conducted !== undefined) {
      where.conductedAt = conducted ? { not: null } : null;
    }
    // ExitInterview has no companyId; scope through resignation -> employee.
    if (companyId) where.resignation = { employee: { companyId } };

    const [data, total] = await Promise.all([
      this.prisma.exitInterview.findMany({
        where,
        skip,
        take,
        include: {
          resignation: {
            include: {
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  employeeCode: true,
                  department: true,
                },
              },
            },
          },
        },
        orderBy: { scheduledDate: 'desc' },
      }),
      this.prisma.exitInterview.count({ where }),
    ]);

    return { data, total, skip, take };
  }

  async findOne(id: string, companyId?: string | null) {
    const interview = await this.prisma.exitInterview.findUnique({
      where: { id },
      include: {
        resignation: {
          include: {
            employee: true,
          },
        },
      },
    });

    if (!interview || (companyId && interview.resignation?.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Exit interview with ID ${id} not found`);
    }

    return interview;
  }

  async findByResignation(resignationId: string, companyId?: string | null) {
    const interview = await this.prisma.exitInterview.findUnique({
      where: { resignationId },
      include: {
        resignation: {
          include: {
            employee: true,
          },
        },
      },
    });

    if (!interview || (companyId && interview.resignation?.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Exit interview for resignation ${resignationId} not found`);
    }

    return interview;
  }

  async update(
    id: string,
    dto: UpdateExitInterviewDto,
    companyId?: string | null,
    actor?: ExitInterviewActor
  ) {
    const interview = await this.findOne(id, companyId);

    // Re-scheduling / re-assigning an interview is restricted to the assigned
    // interviewer or an HR admin; a non-assigned MANAGER cannot silently reassign
    // another interviewer's exit interview.
    this.assertCanActOnInterview(interview, actor);

    if (dto.interviewerId) {
      await this.ensureInterviewerExists(dto.interviewerId);
    }

    return this.prisma.exitInterview.update({
      where: { id },
      data: {
        scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : undefined,
        interviewerId: dto.interviewerId,
      },
      include: {
        resignation: {
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true },
            },
          },
        },
      },
    });
  }

  async conduct(
    id: string,
    dto: ConductExitInterviewDto,
    companyId?: string | null,
    actor?: ExitInterviewActor
  ) {
    const interview = await this.findOne(id, companyId);

    // Confidential ratings / rehire verdict may only be written by the assigned
    // interviewer or an HR admin — not by any manager in the company.
    this.assertCanActOnInterview(interview, actor);

    if (interview.conductedAt) {
      throw new BadRequestException('Exit interview has already been conducted');
    }

    return this.prisma.exitInterview.update({
      where: { id },
      data: {
        conductedAt: new Date(),
        // Record who actually conducted the interview. Fall back to the assigned
        // interviewer when no actor context is supplied (internal/system callers).
        conductedById: actor?.employeeId ?? interview.interviewerId,
        feedback: dto.feedback as Prisma.JsonObject,
        notes: dto.notes,
        overallExperience: dto.overallExperience,
        managementRating: dto.managementRating,
        growthOpportunities: dto.growthOpportunities,
        workLifeBalance: dto.workLifeBalance,
        compensationRating: dto.compensationRating,
        wouldRecommend: dto.wouldRecommend,
        isRehireEligible: dto.isRehireEligible,
        rehireComments: dto.rehireComments,
        questionTemplateId: dto.questionTemplateId,
      },
      include: {
        resignation: {
          include: {
            employee: true,
          },
        },
      },
    });
  }

  async createQuestionTemplate(
    dto: CreateExitInterviewQuestionTemplateDto,
    companyId?: string | null
  ) {
    // ExitInterviewQuestionTemplate has a companyId column but is NOT covered by
    // the tenant-isolation middleware. Always bind it to the caller's resolved
    // company; never trust dto.companyId. Super-admins (null) may target the
    // company supplied in the body.
    const effectiveCompanyId = companyId ?? dto.companyId;
    if (!effectiveCompanyId) {
      throw new BadRequestException('A company context is required to create a question template');
    }

    return this.prisma.$transaction(async tx => {
      if (dto.isDefault) {
        await tx.exitInterviewQuestionTemplate.updateMany({
          where: { companyId: effectiveCompanyId, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.exitInterviewQuestionTemplate.create({
        data: {
          companyId: effectiveCompanyId,
          name: dto.name,
          description: dto.description,
          isActive: dto.isActive,
          isDefault: dto.isDefault,
          questions: dto.questions as unknown as Prisma.InputJsonValue,
        },
      });
    });
  }

  async updateQuestionTemplate(
    id: string,
    dto: UpdateExitInterviewQuestionTemplateDto,
    companyId?: string | null
  ) {
    // Re-fetch with the company scope so callers cannot read/flip another
    // tenant's template by id.
    const template = await this.getQuestionTemplate(id, companyId);
    // The template stays bound to its own company; never reassign it across tenants.
    const scopedCompanyId = template.companyId;

    return this.prisma.$transaction(async tx => {
      if (dto.isDefault) {
        await tx.exitInterviewQuestionTemplate.updateMany({
          where: {
            companyId: scopedCompanyId,
            isDefault: true,
            id: { not: id },
          },
          data: { isDefault: false },
        });
      }

      return tx.exitInterviewQuestionTemplate.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          isActive: dto.isActive,
          isDefault: dto.isDefault,
          questions:
            dto.questions !== undefined
              ? (dto.questions as unknown as Prisma.InputJsonValue)
              : undefined,
        },
      });
    });
  }

  async listQuestionTemplates(companyId?: string | null, includeInactive?: boolean) {
    const where: Prisma.ExitInterviewQuestionTemplateWhereInput = {};
    if (companyId) {
      where.companyId = companyId;
    }
    if (!includeInactive) {
      where.isActive = true;
    }

    return this.prisma.exitInterviewQuestionTemplate.findMany({
      where,
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async getQuestionTemplate(id: string, companyId?: string | null) {
    const template = await this.prisma.exitInterviewQuestionTemplate.findUnique({
      where: { id },
    });

    if (!template || (companyId && template.companyId !== companyId)) {
      throw new NotFoundException(`Exit interview question template with ID ${id} not found`);
    }

    return template;
  }

  async getDefaultQuestionTemplate(companyId?: string | null) {
    if (!companyId) {
      // Super-admins / callers without a bound company have no single default.
      return null;
    }

    const defaultTemplate = await this.prisma.exitInterviewQuestionTemplate.findFirst({
      where: { companyId, isDefault: true, isActive: true },
    });

    if (defaultTemplate) {
      return defaultTemplate;
    }

    return this.prisma.exitInterviewQuestionTemplate.findFirst({
      where: { companyId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async getUpcoming(companyId?: string | null) {
    return this.prisma.exitInterview.findMany({
      where: {
        conductedAt: null,
        scheduledDate: {
          gte: new Date(),
        },
        ...(companyId ? { resignation: { employee: { companyId } } } : {}),
      },
      include: {
        resignation: {
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true, employeeCode: true },
            },
          },
        },
      },
      orderBy: { scheduledDate: 'asc' },
      take: 10,
    });
  }

  async getPendingCount(companyId?: string | null) {
    return this.prisma.exitInterview.count({
      where: {
        conductedAt: null,
        ...(companyId ? { resignation: { employee: { companyId } } } : {}),
      },
    });
  }

  async getAnalytics(companyId?: string | null) {
    const interviews = await this.prisma.exitInterview.findMany({
      where: {
        conductedAt: { not: null },
        ...(companyId ? { resignation: { employee: { companyId } } } : {}),
      },
      select: {
        overallExperience: true,
        managementRating: true,
        growthOpportunities: true,
        workLifeBalance: true,
        compensationRating: true,
        wouldRecommend: true,
        isRehireEligible: true,
      },
    });

    const total = interviews.length;
    if (total === 0) {
      return {
        totalConducted: 0,
        averageRatings: null,
        wouldRecommendPercentage: 0,
        rehireEligiblePercentage: 0,
      };
    }

    const sum = {
      overallExperience: 0,
      managementRating: 0,
      growthOpportunities: 0,
      workLifeBalance: 0,
      compensationRating: 0,
    };

    let wouldRecommendCount = 0;
    let rehireEligibleCount = 0;
    let ratingCount = 0;

    interviews.forEach(i => {
      if (i.overallExperience) {
        sum.overallExperience += i.overallExperience;
        ratingCount++;
      }
      if (i.managementRating) sum.managementRating += i.managementRating;
      if (i.growthOpportunities) sum.growthOpportunities += i.growthOpportunities;
      if (i.workLifeBalance) sum.workLifeBalance += i.workLifeBalance;
      if (i.compensationRating) sum.compensationRating += i.compensationRating;
      if (i.wouldRecommend) wouldRecommendCount++;
      if (i.isRehireEligible) rehireEligibleCount++;
    });

    return {
      totalConducted: total,
      averageRatings:
        ratingCount > 0
          ? {
              overallExperience: Math.round((sum.overallExperience / ratingCount) * 10) / 10,
              managementRating: Math.round((sum.managementRating / ratingCount) * 10) / 10,
              growthOpportunities: Math.round((sum.growthOpportunities / ratingCount) * 10) / 10,
              workLifeBalance: Math.round((sum.workLifeBalance / ratingCount) * 10) / 10,
              compensationRating: Math.round((sum.compensationRating / ratingCount) * 10) / 10,
            }
          : null,
      wouldRecommendPercentage: Math.round((wouldRecommendCount / total) * 100),
      rehireEligiblePercentage: Math.round((rehireEligibleCount / total) * 100),
    };
  }
}
