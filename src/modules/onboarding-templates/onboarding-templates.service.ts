import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  CreateOnboardingTemplateDto,
  UpdateOnboardingTemplateDto,
  CreateTemplateTaskDto,
} from './dto';
import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@Injectable()
export class OnboardingTemplatesService {
  constructor(private prisma: PrismaService) {}

  /**
   * Build the "own-or-global" scope filter for OnboardingTemplate.
   *
   * A company actor (companyId !== null) sees its own templates plus the
   * legacy/global templates (companyId === null). A super-admin / cross-tenant
   * client (companyId === null) sees everything (no filter).
   */
  private scopeWhere(companyId: string | null): Prisma.OnboardingTemplateWhereInput {
    if (companyId === null) {
      return {};
    }
    return { OR: [{ companyId }, { companyId: null }] };
  }

  /**
   * Assert that the actor may mutate the given template, then return it.
   *  - Out-of-scope company template (owned by another company) => NotFound (no leak).
   *  - Global (companyId null) template + non-super-admin actor => Forbidden.
   */
  private async assertMutableTemplate(id: string, companyId: string | null) {
    const template = await this.prisma.onboardingTemplate.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });

    if (!template) {
      throw new NotFoundException(`Onboarding template with ID ${id} not found`);
    }

    if (companyId !== null) {
      // A company actor cannot reach another company's template.
      if (template.companyId !== null && template.companyId !== companyId) {
        throw new NotFoundException(`Onboarding template with ID ${id} not found`);
      }
      // A company actor must not mutate a shared global (null) template.
      if (template.companyId === null) {
        throw new ForbiddenException('Cannot modify a shared global template');
      }
    }

    return template;
  }

  async create(dto: CreateOnboardingTemplateDto, user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const {
      tasks,
      isDefault,
      formSchema,
      policyDocuments,
      requiredDocuments,
      officeTour,
      learningModules,
      meetGreets,
      ...templateData
    } = dto;
    const createData = {
      ...templateData,
      companyId,
      isDefault: Boolean(isDefault),
      formSchema: formSchema as Prisma.InputJsonValue | undefined,
      policyDocuments: policyDocuments as Prisma.InputJsonValue | undefined,
      requiredDocuments: requiredDocuments as Prisma.InputJsonValue | undefined,
      officeTour: officeTour as Prisma.InputJsonValue | undefined,
      learningModules: learningModules as Prisma.InputJsonValue | undefined,
      meetGreets: meetGreets as Prisma.InputJsonValue | undefined,
      tasks: tasks
        ? {
            create: tasks.map((task, index) => ({
              ...task,
              displayOrder: task.displayOrder ?? index,
            })),
          }
        : undefined,
    };

    if (isDefault) {
      const [, created] = await this.prisma.$transaction([
        this.prisma.onboardingTemplate.updateMany({
          where: { isDefault: true, ...this.scopeWhere(companyId) },
          data: { isDefault: false },
        }),
        this.prisma.onboardingTemplate.create({
          data: createData,
          include: {
            tasks: {
              orderBy: { displayOrder: 'asc' },
            },
          },
        }),
      ]);
      return created;
    }

    return this.prisma.onboardingTemplate.create({
      data: createData,
      include: {
        tasks: {
          orderBy: { displayOrder: 'asc' },
        },
      },
    });
  }

  async findAll(
    params: {
      skip?: number;
      take?: number;
      isActive?: boolean;
      departmentId?: string;
      designationId?: string;
    },
    user?: AuthenticatedUser
  ) {
    const { skip, take, isActive, departmentId, designationId } = params;
    const companyId = resolveTenantScopeCompanyId(user);

    const where: Prisma.OnboardingTemplateWhereInput = { ...this.scopeWhere(companyId) };
    if (isActive !== undefined) where.isActive = isActive;
    if (departmentId) where.departmentId = departmentId;
    if (designationId) where.designationId = designationId;

    const [data, total] = await Promise.all([
      this.prisma.onboardingTemplate.findMany({
        where,
        skip,
        take,
        include: {
          tasks: {
            orderBy: { displayOrder: 'asc' },
          },
          _count: {
            select: { onboardings: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.onboardingTemplate.count({ where }),
    ]);

    return { data, total, skip, take };
  }

  async findOne(id: string, user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const template = await this.prisma.onboardingTemplate.findFirst({
      where: { id, ...this.scopeWhere(companyId) },
      include: {
        tasks: {
          orderBy: { displayOrder: 'asc' },
        },
      },
    });

    if (!template) {
      throw new NotFoundException(`Onboarding template with ID ${id} not found`);
    }

    return template;
  }

  /**
   * Internal lookup by id constrained to a company scope (own-or-global). Used by
   * the onboarding flow where the scope is the new-hire's company, not the actor.
   * Returns null (rather than throwing) so callers can fall back gracefully.
   */
  async findScopedById(id: string, companyId: string | null = null) {
    return this.prisma.onboardingTemplate.findFirst({
      where: { id, ...this.scopeWhere(companyId) },
      include: {
        tasks: {
          orderBy: { displayOrder: 'asc' },
        },
      },
    });
  }

  async update(id: string, dto: UpdateOnboardingTemplateDto, user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    await this.assertMutableTemplate(id, companyId);

    const {
      tasks,
      isDefault,
      formSchema,
      policyDocuments,
      requiredDocuments,
      officeTour,
      learningModules,
      meetGreets,
      ...templateData
    } = dto;

    // If tasks are provided, replace all existing tasks
    if (tasks) {
      await this.prisma.onboardingTemplateTask.deleteMany({
        where: { templateId: id },
      });
    }

    const updateTemplate = () =>
      this.prisma.onboardingTemplate.update({
        where: { id },
        data: {
          ...templateData,
          isDefault,
          formSchema: formSchema as Prisma.InputJsonValue | undefined,
          policyDocuments: policyDocuments as Prisma.InputJsonValue | undefined,
          requiredDocuments: requiredDocuments as Prisma.InputJsonValue | undefined,
          officeTour: officeTour as Prisma.InputJsonValue | undefined,
          learningModules: learningModules as Prisma.InputJsonValue | undefined,
          meetGreets: meetGreets as Prisma.InputJsonValue | undefined,
          tasks: tasks
            ? {
                create: tasks.map((task, index) => ({
                  ...task,
                  displayOrder: task.displayOrder ?? index,
                })),
              }
            : undefined,
        },
        include: {
          tasks: {
            orderBy: { displayOrder: 'asc' },
          },
        },
      });

    if (isDefault) {
      const [, updated] = await this.prisma.$transaction([
        this.prisma.onboardingTemplate.updateMany({
          where: { isDefault: true, id: { not: id }, ...this.scopeWhere(companyId) },
          data: { isDefault: false },
        }),
        updateTemplate(),
      ]);
      return updated;
    }

    return updateTemplate();
  }

  async remove(id: string, user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    await this.assertMutableTemplate(id, companyId);
    return this.prisma.onboardingTemplate.delete({
      where: { id },
    });
  }

  async addTask(templateId: string, dto: CreateTemplateTaskDto, user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    await this.assertMutableTemplate(templateId, companyId);

    return this.prisma.onboardingTemplateTask.create({
      data: {
        templateId,
        ...dto,
      },
    });
  }

  async removeTask(templateId: string, taskId: string, user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    await this.assertMutableTemplate(templateId, companyId);

    const task = await this.prisma.onboardingTemplateTask.findFirst({
      where: { id: taskId, templateId },
    });

    if (!task) {
      throw new NotFoundException(`Task with ID ${taskId} not found in template ${templateId}`);
    }

    return this.prisma.onboardingTemplateTask.delete({
      where: { id: taskId },
    });
  }

  /**
   * Resolve the default template for a company scope. Company-owned defaults win
   * over the global (companyId null) default when both exist.
   */
  async getDefault(companyId: string | null = null) {
    return this.prisma.onboardingTemplate.findFirst({
      where: { isDefault: true, isActive: true, ...this.scopeWhere(companyId) },
      include: {
        tasks: {
          orderBy: { displayOrder: 'asc' },
        },
      },
      // Company-owned (non-null companyId) rows sort before global (null) rows.
      orderBy: [{ companyId: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    });
  }

  /**
   * Resolve the best-matching active template for a department/designation within
   * a company scope. At every precedence level a company-owned match wins over a
   * global one.
   */
  async findBestMatch(
    departmentId?: string | null,
    designationId?: string | null,
    companyId: string | null = null
  ) {
    const scope = this.scopeWhere(companyId);
    // Company-owned rows (non-null companyId) sort before global (null) rows.
    const preferOwned: Prisma.OnboardingTemplateOrderByWithRelationInput[] = [
      { companyId: { sort: 'desc', nulls: 'last' } },
      { createdAt: 'desc' },
    ];

    if (departmentId && designationId) {
      const exact = await this.prisma.onboardingTemplate.findFirst({
        where: {
          isActive: true,
          departmentId,
          designationId,
          ...scope,
        },
        include: {
          tasks: {
            orderBy: { displayOrder: 'asc' },
          },
        },
        orderBy: preferOwned,
      });
      if (exact) return exact;
    }

    if (designationId) {
      const designationLevel = await this.prisma.onboardingTemplate.findFirst({
        where: {
          isActive: true,
          designationId,
          departmentId: null,
          ...scope,
        },
        include: {
          tasks: {
            orderBy: { displayOrder: 'asc' },
          },
        },
        orderBy: preferOwned,
      });
      if (designationLevel) return designationLevel;
    }

    if (departmentId) {
      const departmentLevel = await this.prisma.onboardingTemplate.findFirst({
        where: {
          isActive: true,
          departmentId,
          designationId: null,
          ...scope,
        },
        include: {
          tasks: {
            orderBy: { displayOrder: 'asc' },
          },
        },
        orderBy: preferOwned,
      });
      if (departmentLevel) return departmentLevel;
    }

    const fallback = await this.getDefault(companyId);
    if (fallback) return fallback;

    return this.prisma.onboardingTemplate.findFirst({
      where: { isActive: true, ...scope },
      include: {
        tasks: {
          orderBy: { displayOrder: 'asc' },
        },
      },
      orderBy: preferOwned,
    });
  }
}
