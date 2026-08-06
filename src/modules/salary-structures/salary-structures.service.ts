import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { ComponentType } from '@prisma/client';
import {
  CreateSalaryComponentDto,
  UpdateSalaryComponentDto,
  CreateSalaryStructureDto,
  UpdateSalaryStructureDto,
  AddStructureComponentDto,
  AssignEmployeeSalaryDto,
  UpdateEmployeeSalaryDto,
} from './dto';
import { assertValidSalaryFormulaExpression, evaluateSalaryFormula } from './salary-formula.util';

@Injectable()
export class SalaryStructuresService {
  constructor(private prisma: PrismaService) {}

  private parseComponentType(type?: string): ComponentType | undefined {
    if (!type) {
      return undefined;
    }

    const normalized = type.trim().toUpperCase();
    const componentType = Object.values(ComponentType).find(candidate => candidate === normalized);
    if (!componentType) {
      throw new BadRequestException(`Invalid salary component type: ${type}`);
    }
    return componentType;
  }

  // ============================================
  // SALARY COMPONENTS
  // ============================================

  async createComponent(dto: CreateSalaryComponentDto) {
    // Check for duplicate code
    const existing = await this.prisma.salaryComponent.findFirst({
      where: { code: dto.code, companyId: dto.companyId },
    });

    if (existing) {
      throw new ConflictException(`Component with code ${dto.code} already exists`);
    }

    return this.prisma.salaryComponent.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        code: dto.code,
        description: dto.description,
        componentType: dto.componentType,
        calculationType: dto.calculationType ?? 'FIXED',
        percentageValue: dto.percentageValue,
        formulaExpression: assertValidSalaryFormulaExpression(dto.formulaExpression),
        isTaxable: dto.isTaxable ?? true,
        taxExemptLimit: dto.taxExemptLimit,
        isStatutory: dto.isStatutory ?? false,
        isPFApplicable: dto.isPFApplicable ?? false,
        isESIApplicable: dto.isESIApplicable ?? false,
        isPTApplicable: dto.isPTApplicable ?? false,
        displayOrder: dto.displayOrder ?? 0,
        showInPayslip: dto.showInPayslip ?? true,
      },
    });
  }

  async findAllComponents(companyId: string, type?: string) {
    const componentType = this.parseComponentType(type);
    return this.prisma.salaryComponent.findMany({
      where: {
        companyId,
        isActive: true,
        ...(componentType ? { componentType } : {}),
      },
      orderBy: [{ componentType: 'asc' }, { displayOrder: 'asc' }],
    });
  }

  async findComponentById(id: string) {
    const component = await this.prisma.salaryComponent.findUnique({
      where: { id },
    });

    if (!component) {
      throw new NotFoundException('Salary component not found');
    }

    return component;
  }

  async updateComponent(id: string, dto: UpdateSalaryComponentDto) {
    await this.findComponentById(id);

    return this.prisma.salaryComponent.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.calculationType !== undefined && { calculationType: dto.calculationType }),
        ...(dto.percentageValue !== undefined && { percentageValue: dto.percentageValue }),
        ...(dto.formulaExpression !== undefined && {
          formulaExpression: assertValidSalaryFormulaExpression(dto.formulaExpression),
        }),
        ...(dto.isTaxable !== undefined && { isTaxable: dto.isTaxable }),
        ...(dto.taxExemptLimit !== undefined && { taxExemptLimit: dto.taxExemptLimit }),
        ...(dto.isStatutory !== undefined && { isStatutory: dto.isStatutory }),
        ...(dto.isPFApplicable !== undefined && { isPFApplicable: dto.isPFApplicable }),
        ...(dto.isESIApplicable !== undefined && { isESIApplicable: dto.isESIApplicable }),
        ...(dto.isPTApplicable !== undefined && { isPTApplicable: dto.isPTApplicable }),
        ...(dto.displayOrder !== undefined && { displayOrder: dto.displayOrder }),
        ...(dto.showInPayslip !== undefined && { showInPayslip: dto.showInPayslip }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    });
  }

  async deleteComponent(id: string) {
    await this.findComponentById(id);

    // Soft delete
    return this.prisma.salaryComponent.update({
      where: { id },
      data: { isActive: false },
    });
  }

  // ============================================
  // SALARY STRUCTURES
  // ============================================

  async createStructure(dto: CreateSalaryStructureDto) {
    // Check for duplicate code
    const existing = await this.prisma.salaryStructure.findFirst({
      where: { code: dto.code, companyId: dto.companyId },
    });

    if (existing) {
      throw new ConflictException(`Structure with code ${dto.code} already exists`);
    }

    // Use transaction to unset other defaults and create new structure atomically
    return this.prisma.$transaction(async tx => {
      // If setting as default, unset other defaults
      if (dto.isDefault) {
        await tx.salaryStructure.updateMany({
          where: { companyId: dto.companyId, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.salaryStructure.create({
        data: {
          companyId: dto.companyId,
          name: dto.name,
          code: dto.code,
          description: dto.description,
          structureType: dto.structureType ?? 'CUSTOM',
          gradeId: dto.gradeId,
          effectiveFrom: new Date(dto.effectiveFrom),
          effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : undefined,
          isDefault: dto.isDefault ?? false,
        },
        include: {
          grade: { select: { name: true, code: true } },
          components: {
            include: {
              component: { select: { name: true, code: true, componentType: true } },
            },
          },
        },
      });
    });
  }

  async findAllStructures(companyId: string, gradeId?: string) {
    return this.prisma.salaryStructure.findMany({
      where: {
        companyId,
        isActive: true,
        ...(gradeId && { gradeId }),
      },
      include: {
        grade: { select: { name: true, code: true } },
        components: {
          include: {
            component: { select: { name: true, code: true, componentType: true } },
          },
        },
        _count: { select: { employeeSalaries: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findStructureById(id: string) {
    const structure = await this.prisma.salaryStructure.findUnique({
      where: { id },
      include: {
        grade: { select: { name: true, code: true } },
        components: {
          include: {
            component: true,
          },
          orderBy: { component: { displayOrder: 'asc' } },
        },
      },
    });

    if (!structure) {
      throw new NotFoundException('Salary structure not found');
    }

    return structure;
  }

  async updateStructure(id: string, dto: UpdateSalaryStructureDto) {
    const structure = await this.findStructureById(id);

    // Use transaction to unset other defaults and update structure atomically
    return this.prisma.$transaction(async tx => {
      // If setting as default, unset other defaults
      if (dto.isDefault) {
        await tx.salaryStructure.updateMany({
          where: { companyId: structure.companyId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      return tx.salaryStructure.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.structureType !== undefined && { structureType: dto.structureType }),
          ...(dto.gradeId !== undefined && { gradeId: dto.gradeId }),
          ...(dto.effectiveFrom !== undefined && { effectiveFrom: new Date(dto.effectiveFrom) }),
          ...(dto.effectiveTo !== undefined && { effectiveTo: new Date(dto.effectiveTo) }),
          ...(dto.isDefault !== undefined && { isDefault: dto.isDefault }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        },
        include: {
          grade: { select: { name: true, code: true } },
          components: {
            include: {
              component: { select: { name: true, code: true, componentType: true } },
            },
          },
        },
      });
    });
  }

  async deleteStructure(id: string) {
    await this.findStructureById(id);

    return this.prisma.salaryStructure.update({
      where: { id },
      data: { isActive: false },
    });
  }

  // ============================================
  // STRUCTURE COMPONENTS
  // ============================================

  async addComponentToStructure(structureId: string, dto: AddStructureComponentDto) {
    await this.findStructureById(structureId);
    await this.findComponentById(dto.componentId);

    // Check if already exists
    const existing = await this.prisma.salaryStructureComponent.findUnique({
      where: {
        structureId_componentId: {
          structureId,
          componentId: dto.componentId,
        },
      },
    });

    if (existing) {
      throw new ConflictException('Component already exists in this structure');
    }

    return this.prisma.salaryStructureComponent.create({
      data: {
        structureId,
        componentId: dto.componentId,
        calculationType: dto.calculationType,
        percentageValue: dto.percentageValue,
        fixedAmount: dto.fixedAmount,
      },
      include: {
        component: true,
      },
    });
  }

  async removeComponentFromStructure(structureId: string, componentId: string) {
    // Tenant gate via the RLS-protected parent: salary_structure_components has Postgres RLS DISABLED
    // and is not in the tenant-isolation middleware, so a direct composite-key delete would otherwise
    // cross tenants (CWE-639 — any FINANCE/HR/SUPER admin in another tenant could delete this row).
    // findStructureById does a plain salaryStructure.findUnique that RLS scopes, so it 404s
    // cross-tenant before the child delete runs (mirrors addComponentToStructure/deleteStructure).
    await this.findStructureById(structureId);

    const existing = await this.prisma.salaryStructureComponent.findUnique({
      where: {
        structureId_componentId: { structureId, componentId },
      },
    });

    if (!existing) {
      throw new NotFoundException('Component not found in this structure');
    }

    return this.prisma.salaryStructureComponent.delete({
      where: {
        structureId_componentId: { structureId, componentId },
      },
    });
  }

  async updateStructureComponent(
    structureId: string,
    componentId: string,
    dto: AddStructureComponentDto
  ) {
    // Same tenant gate as removeComponentFromStructure — the child table is not RLS-protected, so
    // gate on the RLS-protected parent structure (404s cross-tenant) before mutating the child row.
    await this.findStructureById(structureId);

    const existing = await this.prisma.salaryStructureComponent.findUnique({
      where: {
        structureId_componentId: { structureId, componentId },
      },
    });

    if (!existing) {
      throw new NotFoundException('Component not found in this structure');
    }

    return this.prisma.salaryStructureComponent.update({
      where: {
        structureId_componentId: { structureId, componentId },
      },
      data: {
        calculationType: dto.calculationType,
        percentageValue: dto.percentageValue,
        fixedAmount: dto.fixedAmount,
      },
      include: {
        component: true,
      },
    });
  }

  // ============================================
  // EMPLOYEE SALARY
  // ============================================

  async assignSalary(dto: AssignEmployeeSalaryDto, scopeCompanyId?: string | null) {
    // Validate employee exists and (for non-super-admins) belongs to the actor's tenant,
    // so an admin cannot assign/overwrite salary for another company's employee.
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      select: { id: true, companyId: true },
    });

    if (!employee || (scopeCompanyId && employee.companyId !== scopeCompanyId)) {
      throw new NotFoundException('Employee not found');
    }

    // EmployeeSalary/EmployeeSalaryComponent are not tenant-scoped models, so validate that the
    // referenced structure and each component belong to the same company as the employee. This
    // prevents attaching a structure/component id from another tenant (cross-tenant reference).
    if (dto.structureId) {
      const structure = await this.prisma.salaryStructure.findFirst({
        where: { id: dto.structureId, companyId: employee.companyId },
        select: { id: true },
      });
      if (!structure) {
        throw new NotFoundException('Salary structure not found');
      }
    }

    if (dto.components && dto.components.length > 0) {
      const componentIds = [...new Set(dto.components.map(c => c.componentId))];
      const validComponents = await this.prisma.salaryComponent.findMany({
        where: { id: { in: componentIds }, companyId: employee.companyId },
        select: { id: true },
      });
      if (validComponents.length !== componentIds.length) {
        throw new NotFoundException('Salary component not found');
      }
    }

    // Use transaction to mark old salary inactive, create new salary, and add components atomically
    return this.prisma.$transaction(async tx => {
      // Mark previous salary as not current
      await tx.employeeSalary.updateMany({
        where: { employeeId: dto.employeeId, isCurrent: true },
        data: {
          isCurrent: false,
          effectiveTo: new Date(dto.effectiveFrom),
        },
      });

      // Create new salary
      const salary = await tx.employeeSalary.create({
        data: {
          employeeId: dto.employeeId,
          structureId: dto.structureId,
          annualCTC: dto.annualCTC,
          monthlyGross: dto.monthlyGross,
          monthlyNet: dto.monthlyNet,
          effectiveFrom: new Date(dto.effectiveFrom),
          revisionReason: dto.revisionReason,
          isCurrent: true,
        },
        include: {
          structure: { select: { name: true, code: true } },
        },
      });

      // Add component breakdown if provided
      if (dto.components && dto.components.length > 0) {
        await tx.employeeSalaryComponent.createMany({
          data: dto.components.map(c => ({
            employeeSalaryId: salary.id,
            componentId: c.componentId,
            monthlyAmount: c.monthlyAmount,
            annualAmount: c.annualAmount,
          })),
        });
      }

      // Fetch and return the complete salary record with components
      return tx.employeeSalary.findUnique({
        where: { id: salary.id },
        include: {
          structure: { select: { name: true, code: true } },
          components: {
            include: {
              component: { select: { name: true, code: true, componentType: true } },
            },
          },
        },
      });
    });
  }

  async findCompanyEmployeeSalaries(companyId: string) {
    return this.prisma.employeeSalary.findMany({
      where: {
        isCurrent: true,
        employee: {
          companyId,
          isActive: true,
        },
      },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
        structure: { select: { name: true, code: true } },
      },
      orderBy: [{ employee: { firstName: 'asc' } }, { employee: { lastName: 'asc' } }],
    });
  }

  async findEmployeeSalaries(employeeId: string, scopeCompanyId?: string | null) {
    return this.prisma.employeeSalary.findMany({
      where: {
        employeeId,
        // EmployeeSalary is not auto tenant-scoped; bind to the actor's tenant via the
        // employee relation. null scope (super-admin) => no extra filter.
        ...(scopeCompanyId ? { employee: { companyId: scopeCompanyId } } : {}),
      },
      include: {
        structure: { select: { name: true, code: true } },
        components: {
          include: {
            component: { select: { name: true, code: true, componentType: true } },
          },
        },
      },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  async findCurrentSalary(employeeId: string, scopeCompanyId?: string | null) {
    const salary = await this.prisma.employeeSalary.findFirst({
      where: {
        employeeId,
        isCurrent: true,
        ...(scopeCompanyId ? { employee: { companyId: scopeCompanyId } } : {}),
      },
      include: {
        structure: { select: { name: true, code: true } },
        components: {
          include: {
            component: true,
          },
          orderBy: { component: { displayOrder: 'asc' } },
        },
      },
    });

    if (!salary) {
      throw new NotFoundException('No current salary found for employee');
    }

    return salary;
  }

  async findEmployeeSalaryById(id: string, scopeCompanyId?: string | null) {
    const salary = await this.prisma.employeeSalary.findUnique({
      where: { id },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true, companyId: true },
        },
        structure: { select: { name: true, code: true } },
        components: {
          include: {
            component: true,
          },
          orderBy: { component: { displayOrder: 'asc' } },
        },
      },
    });

    // EmployeeSalary has no companyId column (scoped via employee.companyId) and is not in
    // MULTI_TENANT_MODELS, so by-id reads are not auto-scoped. Treat a cross-tenant record
    // as not-found (do not leak existence). null scope (super-admin) => no extra check.
    if (!salary || (scopeCompanyId && salary.employee?.companyId !== scopeCompanyId)) {
      throw new NotFoundException('Employee salary record not found');
    }

    return salary;
  }

  async updateEmployeeSalary(
    id: string,
    dto: UpdateEmployeeSalaryDto,
    scopeCompanyId?: string | null
  ) {
    await this.findEmployeeSalaryById(id, scopeCompanyId);

    return this.prisma.employeeSalary.update({
      where: { id },
      data: {
        ...(dto.annualCTC !== undefined && { annualCTC: dto.annualCTC }),
        ...(dto.monthlyGross !== undefined && { monthlyGross: dto.monthlyGross }),
        ...(dto.monthlyNet !== undefined && { monthlyNet: dto.monthlyNet }),
        ...(dto.effectiveTo !== undefined && { effectiveTo: new Date(dto.effectiveTo) }),
        ...(dto.isCurrent !== undefined && { isCurrent: dto.isCurrent }),
      },
      include: {
        structure: { select: { name: true, code: true } },
        components: {
          include: {
            component: { select: { name: true, code: true, componentType: true } },
          },
        },
      },
    });
  }

  // ============================================
  // SALARY CALCULATION HELPERS
  // ============================================

  async calculateSalaryBreakdown(monthlyGross: number, structureId: string) {
    const structure = await this.findStructureById(structureId);

    const breakdown: { componentId: string; name: string; monthly: number; annual: number }[] = [];
    let basicSalary = 0;

    // Variable bindings available to FORMULA components. Monthly CTC is treated as monthlyGross.
    const variables: Record<string, number> = { GROSS: monthlyGross, CTC: monthlyGross };
    const amountByComponentId: Record<string, number> = {};

    const computeNonFormula = (sc: (typeof structure.components)[number]): number | null => {
      if (sc.fixedAmount) {
        return Number(sc.fixedAmount);
      }
      if (sc.component.code === 'BASIC') {
        // Basic is usually 40-50% of gross
        basicSalary = monthlyGross * 0.4;
        return basicSalary;
      }
      if (sc.calculationType === 'PERCENTAGE_OF_GROSS' && sc.percentageValue) {
        return monthlyGross * (Number(sc.percentageValue) / 100);
      }
      if (sc.calculationType === 'PERCENTAGE_OF_CTC' && sc.percentageValue) {
        return monthlyGross * (Number(sc.percentageValue) / 100);
      }
      if (sc.calculationType === 'PERCENTAGE_OF_BASIC' && sc.percentageValue && basicSalary > 0) {
        return basicSalary * (Number(sc.percentageValue) / 100);
      }
      if (sc.calculationType === 'FORMULA') {
        return null; // deferred to the formula pass
      }
      return 0;
    };

    // Pass 1: fixed / basic / percentage components — register each by component code.
    for (const sc of structure.components) {
      const computed = computeNonFormula(sc);
      if (computed === null) {
        continue;
      }
      amountByComponentId[sc.componentId] = computed;
      if (sc.component.code) {
        variables[sc.component.code] = computed;
      }
    }

    // Pass 2: FORMULA components — evaluate against the resolved variable bindings.
    // Skip anything already resolved in pass 1 (e.g. a BASIC-coded component that also
    // carries a FORMULA calculationType is computed as BASIC, not re-evaluated to 0).
    for (const sc of structure.components) {
      if (sc.calculationType !== 'FORMULA' || amountByComponentId[sc.componentId] !== undefined) {
        continue;
      }
      const amount = evaluateSalaryFormula(sc.component.formulaExpression, variables);
      amountByComponentId[sc.componentId] = amount;
      if (sc.component.code) {
        variables[sc.component.code] = amount;
      }
    }

    // Build the breakdown preserving the structure's component order.
    for (const sc of structure.components) {
      const amount = amountByComponentId[sc.componentId] ?? 0;
      breakdown.push({
        componentId: sc.componentId,
        name: sc.component.name,
        monthly: Math.round(amount * 100) / 100,
        annual: Math.round(amount * 12 * 100) / 100,
      });
    }

    return breakdown;
  }
}
