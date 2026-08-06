import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ManpowerPlanStatus, RequisitionStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  CreateManpowerPlanDto,
  FilterManpowerPlansDto,
  ManpowerPlanDepartmentInputDto,
  UpdateManpowerPlanDto,
  ValidateRequisitionAgainstPlanDto,
} from './dto';

@Injectable()
export class ManpowerPlanningService {
  constructor(private readonly prisma: PrismaService) {}

  async create(createdByEmployeeId: string | undefined, dto: CreateManpowerPlanDto) {
    await this.ensureCompanyExists(dto.companyId);
    await this.ensureDepartmentsBelongToCompany(
      dto.companyId,
      dto.departments.map(d => d.departmentId)
    );

    return this.prisma.manpowerPlan.create({
      data: {
        companyId: dto.companyId,
        fiscalYear: dto.fiscalYear,
        title: dto.title,
        description: dto.description,
        totalBudget: dto.totalBudget,
        createdByEmployeeId,
        planningData: {
          departmentCount: dto.departments.length,
          createdAt: new Date().toISOString(),
        },
        departments: {
          create: dto.departments.map(department => this.toDepartmentCreateData(department)),
        },
      },
      include: {
        departments: true,
      },
    });
  }

  async findAll(filters: FilterManpowerPlansDto) {
    const where: Record<string, unknown> = {};
    if (filters.companyId) where.companyId = filters.companyId;
    if (filters.fiscalYear) where.fiscalYear = filters.fiscalYear;
    if (filters.status) where.status = filters.status;

    const plans = await this.prisma.manpowerPlan.findMany({
      where,
      include: { departments: true },
      orderBy: [{ fiscalYear: 'desc' }, { createdAt: 'desc' }],
    });

    return {
      data: plans,
      total: plans.length,
    };
  }

  async findOne(id: string) {
    const plan = await this.prisma.manpowerPlan.findUnique({
      where: { id },
      include: { departments: true },
    });

    if (!plan) {
      throw new NotFoundException('Manpower plan not found');
    }

    return plan;
  }

  async update(id: string, dto: UpdateManpowerPlanDto) {
    const existing = await this.findOne(id);

    if (
      existing.status !== ManpowerPlanStatus.DRAFT &&
      existing.status !== ManpowerPlanStatus.REJECTED
    ) {
      throw new BadRequestException('Only draft or rejected manpower plans can be updated');
    }

    if (dto.departments?.length) {
      await this.ensureDepartmentsBelongToCompany(
        existing.companyId,
        dto.departments.map(d => d.departmentId)
      );
    }

    return this.prisma.$transaction(async tx => {
      const updated = await tx.manpowerPlan.update({
        where: { id },
        data: {
          title: dto.title,
          description: dto.description,
          totalBudget: dto.totalBudget,
          planningData: {
            ...(existing.planningData && typeof existing.planningData === 'object'
              ? existing.planningData
              : {}),
            updatedAt: new Date().toISOString(),
          },
        },
      });

      if (dto.departments) {
        await tx.manpowerPlanDepartment.deleteMany({ where: { planId: id } });
        if (dto.departments.length > 0) {
          await tx.manpowerPlanDepartment.createMany({
            data: dto.departments.map(department => ({
              planId: id,
              ...this.toDepartmentCreateData(department),
            })),
          });
        }
      }

      return tx.manpowerPlan.findUnique({
        where: { id: updated.id },
        include: { departments: true },
      });
    });
  }

  async submit(id: string) {
    const existing = await this.findOne(id);
    if (existing.status !== ManpowerPlanStatus.DRAFT) {
      throw new BadRequestException('Only draft manpower plans can be submitted');
    }

    return this.prisma.manpowerPlan.update({
      where: { id },
      data: {
        status: ManpowerPlanStatus.SUBMITTED,
        submittedAt: new Date(),
      },
      include: { departments: true },
    });
  }

  async approve(id: string, approverEmployeeId: string | undefined, remarks?: string) {
    const existing = await this.findOne(id);
    if (existing.status !== ManpowerPlanStatus.SUBMITTED) {
      throw new BadRequestException('Only submitted manpower plans can be approved');
    }

    return this.prisma.manpowerPlan.update({
      where: { id },
      data: {
        status: ManpowerPlanStatus.APPROVED,
        approvedByEmployeeId: approverEmployeeId,
        approvedAt: new Date(),
        planningData: {
          ...(existing.planningData && typeof existing.planningData === 'object'
            ? existing.planningData
            : {}),
          approvalRemarks: remarks,
        },
      },
      include: { departments: true },
    });
  }

  async reject(id: string, reason: string) {
    const existing = await this.findOne(id);
    if (existing.status !== ManpowerPlanStatus.SUBMITTED) {
      throw new BadRequestException('Only submitted manpower plans can be rejected');
    }

    return this.prisma.manpowerPlan.update({
      where: { id },
      data: {
        status: ManpowerPlanStatus.REJECTED,
        planningData: {
          ...(existing.planningData && typeof existing.planningData === 'object'
            ? existing.planningData
            : {}),
          rejectionReason: reason,
          rejectedAt: new Date().toISOString(),
        },
      },
      include: { departments: true },
    });
  }

  async close(id: string) {
    await this.findOne(id);

    return this.prisma.manpowerPlan.update({
      where: { id },
      data: {
        status: ManpowerPlanStatus.CLOSED,
        closedAt: new Date(),
      },
      include: { departments: true },
    });
  }

  async getGapAnalysis(id: string) {
    const plan = await this.findOne(id);
    const departmentIds = plan.departments.map(d => d.departmentId);

    if (departmentIds.length === 0) {
      return {
        planId: plan.id,
        summary: {
          plannedHeadcount: 0,
          approvedHeadcount: 0,
          currentHeadcount: 0,
          vacancies: 0,
          gapCount: 0,
        },
        departments: [],
      };
    }

    const [employees, positions] = await Promise.all([
      this.prisma.employee.groupBy({
        by: ['departmentId'],
        where: {
          companyId: plan.companyId,
          isActive: true,
          departmentId: { in: departmentIds },
        },
        _count: true,
      }),
      this.prisma.position.findMany({
        where: {
          companyId: plan.companyId,
          departmentId: { in: departmentIds },
          isActive: true,
        },
        select: {
          departmentId: true,
          headcount: true,
          filledCount: true,
        },
      }),
    ]);

    const employeeCountByDepartment = new Map(employees.map(row => [row.departmentId, row._count]));
    const vacancyByDepartment = new Map<string, number>();

    for (const position of positions) {
      if (!position.departmentId) continue;
      const currentVacancy = vacancyByDepartment.get(position.departmentId) || 0;
      vacancyByDepartment.set(
        position.departmentId,
        currentVacancy + Math.max(0, Number(position.headcount) - Number(position.filledCount))
      );
    }

    // Compute the gap figures in-memory first, then persist the recalculated
    // snapshot in a SINGLE transaction. Previously each department was updated
    // with its own awaited query (an N-query write fan-out on a GET) which let
    // concurrent reads race on the same rows and produced partial writes; the
    // transaction makes the snapshot refresh atomic.
    const recalculatedAt = new Date().toISOString();
    const departmentGapRows = plan.departments.map(departmentPlan => {
      const currentHeadcount = Number(
        employeeCountByDepartment.get(departmentPlan.departmentId) || 0
      );
      const vacancies = Number(vacancyByDepartment.get(departmentPlan.departmentId) || 0);
      const approvedHeadcount = departmentPlan.approvedHeadcount ?? departmentPlan.plannedHeadcount;
      const gapCount = Math.max(0, Number(approvedHeadcount) - currentHeadcount);

      return {
        ...departmentPlan,
        currentHeadcount,
        vacancies,
        approvedHeadcount,
        gapCount,
      };
    });

    await this.prisma.$transaction(
      departmentGapRows.map(row =>
        this.prisma.manpowerPlanDepartment.update({
          where: { id: row.id },
          data: {
            currentHeadcount: row.currentHeadcount,
            vacancies: row.vacancies,
            gapCount: row.gapCount,
            metrics: {
              currentHeadcount: row.currentHeadcount,
              vacancies: row.vacancies,
              gapCount: row.gapCount,
              recalculatedAt,
            },
          },
        })
      )
    );

    return {
      planId: plan.id,
      summary: {
        plannedHeadcount: departmentGapRows.reduce(
          (sum, row) => sum + Number(row.plannedHeadcount || 0),
          0
        ),
        approvedHeadcount: departmentGapRows.reduce(
          (sum, row) => sum + Number(row.approvedHeadcount || 0),
          0
        ),
        currentHeadcount: departmentGapRows.reduce(
          (sum, row) => sum + Number(row.currentHeadcount || 0),
          0
        ),
        vacancies: departmentGapRows.reduce((sum, row) => sum + Number(row.vacancies || 0), 0),
        gapCount: departmentGapRows.reduce((sum, row) => sum + Number(row.gapCount || 0), 0),
      },
      departments: departmentGapRows,
    };
  }

  async validateRequisitionAgainstPlan(payload: ValidateRequisitionAgainstPlanDto) {
    const fiscalYear = this.resolveFiscalYear(
      payload.targetJoinDate ? new Date(payload.targetJoinDate) : new Date()
    );

    const plan = await this.prisma.manpowerPlan.findFirst({
      where: {
        companyId: payload.companyId,
        fiscalYear,
        status: ManpowerPlanStatus.APPROVED,
      },
      orderBy: [{ approvedAt: 'desc' }, { updatedAt: 'desc' }],
    });

    if (!plan) {
      return {
        isValid: false,
        headcountValid: false,
        budgetValid: false,
        planId: null,
        fiscalYear,
        message: 'No approved manpower plan found for requisition fiscal year',
        availableHeadcount: 0,
        remainingBudget: 0,
        requiredBudget: Number(payload.maxSalary || 0) * Number(payload.positions || 0),
      };
    }

    const departmentPlan = await this.prisma.manpowerPlanDepartment.findFirst({
      where: {
        planId: plan.id,
        departmentId: payload.departmentId,
      },
    });

    if (!departmentPlan) {
      return {
        isValid: false,
        headcountValid: false,
        budgetValid: false,
        planId: plan.id,
        fiscalYear,
        message: 'Selected department is not part of approved manpower plan',
        availableHeadcount: 0,
        remainingBudget: 0,
        requiredBudget: Number(payload.maxSalary || 0) * Number(payload.positions || 0),
      };
    }

    const [currentHeadcount, activeRequisitions] = await Promise.all([
      this.prisma.employee.count({
        where: {
          companyId: payload.companyId,
          departmentId: payload.departmentId,
          isActive: true,
        },
      }),
      this.prisma.jobRequisition.findMany({
        where: {
          companyId: payload.companyId,
          departmentId: payload.departmentId,
          status: {
            in: [
              RequisitionStatus.DRAFT,
              RequisitionStatus.PENDING_APPROVAL,
              RequisitionStatus.APPROVED,
              RequisitionStatus.OPEN,
              RequisitionStatus.ON_HOLD,
            ],
          },
        },
        select: {
          positions: true,
          maxSalary: true,
        },
      }),
    ]);

    const committedHeadcount = activeRequisitions.reduce(
      (sum, item) => sum + Number(item.positions || 0),
      0
    );
    const committedBudget = activeRequisitions.reduce(
      (sum, item) => sum + Number(item.maxSalary || 0) * Number(item.positions || 0),
      0
    );

    const approvedHeadcount = Number(
      departmentPlan.approvedHeadcount ?? departmentPlan.plannedHeadcount ?? 0
    );
    const hiringCapacity = Math.max(0, approvedHeadcount - Number(currentHeadcount));
    const availableHeadcount = Math.max(0, hiringCapacity - committedHeadcount);

    const requiredBudget = Number(payload.maxSalary || 0) * Number(payload.positions || 0);
    const allocatedBudget = Number(departmentPlan.allocatedBudget || 0);
    const remainingBudget = Math.max(0, allocatedBudget - committedBudget);

    const headcountValid = Number(payload.positions || 0) <= availableHeadcount;
    const budgetValid = allocatedBudget <= 0 ? true : requiredBudget <= remainingBudget;

    const messages: string[] = [];
    if (!headcountValid) {
      messages.push(
        `Requested positions exceed available headcount budget (available: ${availableHeadcount}).`
      );
    }
    if (!budgetValid) {
      messages.push(
        `Requested salary budget exceeds remaining department budget (remaining: ${remainingBudget}).`
      );
    }

    return {
      isValid: headcountValid && budgetValid,
      headcountValid,
      budgetValid,
      planId: plan.id,
      fiscalYear,
      message:
        messages.length > 0
          ? messages.join(' ')
          : 'Requisition is within approved manpower plan budget.',
      approvedHeadcount,
      currentHeadcount,
      committedHeadcount,
      availableHeadcount,
      allocatedBudget,
      committedBudget,
      remainingBudget,
      requiredBudget,
    };
  }

  private toDepartmentCreateData(department: ManpowerPlanDepartmentInputDto) {
    return {
      departmentId: department.departmentId,
      plannedHeadcount: department.plannedHeadcount,
      approvedHeadcount: department.approvedHeadcount,
      allocatedBudget: department.allocatedBudget,
      forecastedAttrition: department.forecastedAttrition,
      notes: department.notes,
      metrics: {
        plannedHeadcount: department.plannedHeadcount,
      },
    };
  }

  private resolveFiscalYear(referenceDate: Date) {
    const year = referenceDate.getFullYear();
    const month = referenceDate.getMonth();
    return month >= 3 ? year : year - 1;
  }

  private async ensureCompanyExists(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      throw new BadRequestException('Company not found');
    }
  }

  private async ensureDepartmentsBelongToCompany(companyId: string, departmentIds: string[]) {
    const uniqueDepartmentIds = Array.from(new Set(departmentIds));
    if (uniqueDepartmentIds.length === 0) {
      return;
    }

    const departments = await this.prisma.department.findMany({
      where: {
        id: { in: uniqueDepartmentIds },
        companyId,
      },
      select: { id: true },
    });

    if (departments.length !== uniqueDepartmentIds.length) {
      throw new BadRequestException('One or more departments are invalid for the selected company');
    }
  }
}
