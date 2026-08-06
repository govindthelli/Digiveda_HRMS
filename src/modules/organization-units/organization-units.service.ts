import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrganizationUnitType, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { PaginatedResponseDto } from '../../common/dto';
import { safeSortBy } from '../../common/utils/safe-sort.util';
import {
  CreateOrganizationUnitDto,
  OrganizationUnitFilterDto,
  UpdateOrganizationUnitDto,
} from './dto';

const ORGANIZATION_UNIT_SORT_FIELDS = [
  'name',
  'code',
  'unitType',
  'createdAt',
  'updatedAt',
] as const;

@Injectable()
export class OrganizationUnitsService {
  constructor(private readonly prisma: PrismaService) {}

  private toJsonValue(value: unknown): Prisma.InputJsonValue {
    return value as Prisma.InputJsonValue;
  }

  private validateDateRange(effectiveFrom?: string, effectiveTo?: string) {
    if (!effectiveFrom || !effectiveTo) return;

    const fromDate = new Date(effectiveFrom);
    const toDate = new Date(effectiveTo);

    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      throw new BadRequestException('Invalid effective date range');
    }

    if (fromDate > toDate) {
      throw new BadRequestException('effectiveFrom must be before or equal to effectiveTo');
    }
  }

  private async assertHeadEmployee(companyId: string, headEmployeeId?: string) {
    if (!headEmployeeId) return;

    const head = await this.prisma.employee.findFirst({
      where: { id: headEmployeeId, companyId, isActive: true },
      select: { id: true },
    });

    if (!head) {
      throw new NotFoundException('Head employee not found in the company');
    }
  }

  private async assertParent(companyId: string, parentId?: string) {
    if (!parentId) return;

    const parent = await this.prisma.organizationUnit.findFirst({
      where: { id: parentId, companyId },
      select: { id: true },
    });

    if (!parent) {
      throw new NotFoundException('Parent organization unit not found');
    }
  }

  /**
   * Reject parent re-links that would create a cycle. Walks the prospective
   * parent's ancestor chain; if `id` appears, the link would form a loop
   * (e.g. A->B then A.parent=B), which makes getTree() build a circular
   * structure that throws on JSON serialization (HTTP 500). A visited guard
   * stops the walk on any pre-existing corruption.
   */
  private async assertNoParentCycle(id: string, parentId?: string | null) {
    if (!parentId) return;
    if (parentId === id) {
      throw new ConflictException('Organization unit cannot be its own parent');
    }

    let cursorId: string | null = parentId;
    const visited = new Set<string>([id]);

    while (cursorId) {
      if (visited.has(cursorId)) {
        throw new ConflictException(
          'Cannot set parent: would create a circular organization unit hierarchy'
        );
      }
      visited.add(cursorId);
      const ancestor: { parentId: string | null } | null =
        await this.prisma.organizationUnit.findUnique({
          where: { id: cursorId },
          select: { parentId: true },
        });
      if (!ancestor) break;
      cursorId = ancestor.parentId;
    }
  }

  private async assertLegalEntityReference(
    companyId: string,
    unitType: OrganizationUnitType,
    referenceId?: string | null
  ) {
    if (unitType !== OrganizationUnitType.LEGAL_ENTITY) return;
    const canonicalCompanyId = referenceId?.trim();
    if (!canonicalCompanyId) {
      throw new BadRequestException(
        'LEGAL_ENTITY organization units must reference the canonical Company record'
      );
    }

    // The canonical Company record is the tenant root and is not covered by the
    // companyId-based tenant scoping, so an unconstrained lookup would let a unit
    // reference any other tenant's company. Bind the reference to the unit's own
    // company; surface a NotFound (not a distinct error) to avoid existence leakage.
    if (canonicalCompanyId !== companyId) {
      throw new NotFoundException('Canonical legal entity company not found');
    }

    const legalEntity = await this.prisma.company.findFirst({
      where: { id: canonicalCompanyId, isActive: true },
      select: { id: true },
    });
    if (!legalEntity) {
      throw new NotFoundException('Canonical legal entity company not found');
    }
  }

  private mapDateInput(value?: string): Date | undefined {
    return value ? new Date(value) : undefined;
  }

  private async withHeadDetails<T extends { headEmployeeId: string | null }>(
    items: T[]
  ): Promise<
    Array<
      T & { head: { id: string; firstName: string; lastName: string; employeeCode: string } | null }
    >
  > {
    const headIds = [
      ...new Set(items.map(item => item.headEmployeeId).filter(Boolean) as string[]),
    ];
    if (headIds.length === 0) {
      return items.map(item => ({ ...item, head: null }));
    }

    const heads = await this.prisma.employee.findMany({
      where: { id: { in: headIds } },
      select: { id: true, firstName: true, lastName: true, employeeCode: true },
    });
    const headMap = new Map(heads.map(head => [head.id, head]));

    return items.map(item => ({
      ...item,
      head: item.headEmployeeId ? headMap.get(item.headEmployeeId) || null : null,
    }));
  }

  async create(dto: CreateOrganizationUnitDto) {
    const { companyId, unitType, code, parentId, headEmployeeId, effectiveFrom, effectiveTo } = dto;

    this.validateDateRange(effectiveFrom, effectiveTo);
    await this.assertParent(companyId, parentId);
    await this.assertHeadEmployee(companyId, headEmployeeId);
    await this.assertLegalEntityReference(companyId, unitType, dto.referenceId);

    const existing = await this.prisma.organizationUnit.findFirst({
      where: { companyId, unitType, code: code.trim().toUpperCase() },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException(
        'Organization unit code already exists for this company and unit type'
      );
    }

    const data: Prisma.OrganizationUnitUncheckedCreateInput = {
      companyId,
      unitType,
      name: dto.name.trim(),
      code: dto.code.trim().toUpperCase(),
      description: dto.description?.trim(),
      parentId: dto.parentId,
      headEmployeeId: dto.headEmployeeId,
      budgetAmount: dto.budgetAmount,
      headcountLimit: dto.headcountLimit,
      effectiveFrom: this.mapDateInput(dto.effectiveFrom),
      effectiveTo: this.mapDateInput(dto.effectiveTo),
      ...(dto.customAttributes !== undefined
        ? { customAttributes: this.toJsonValue(dto.customAttributes) }
        : {}),
      referenceId: dto.referenceId?.trim(),
    };

    const created = await this.prisma.organizationUnit.create({
      data,
      include: {
        parent: { select: { id: true, name: true, code: true, unitType: true } },
        _count: { select: { children: true } },
      },
    });

    const [withHead] = await this.withHeadDetails([created]);
    return withHead;
  }

  async findAll(companyId: string, filter: OrganizationUnitFilterDto) {
    const {
      page = 1,
      limit = 10,
      search,
      sortBy = 'name',
      sortOrder = 'asc',
      unitType,
      parentId,
      includeInactive,
    } = filter;
    const skip = (page - 1) * limit;

    const where = {
      companyId,
      ...(includeInactive ? {} : { isActive: true }),
      ...(unitType ? { unitType } : {}),
      ...(parentId ? { parentId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { code: { contains: search, mode: 'insensitive' as const } },
              { description: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [units, total] = await Promise.all([
      this.prisma.organizationUnit.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, ORGANIZATION_UNIT_SORT_FIELDS, 'name', sortOrder),
        include: {
          parent: { select: { id: true, name: true, code: true, unitType: true } },
          _count: { select: { children: true } },
        },
      }),
      this.prisma.organizationUnit.count({ where }),
    ]);

    const enriched = await this.withHeadDetails(units);
    return new PaginatedResponseDto(enriched, total, page, limit);
  }

  async findOne(id: string) {
    const unit = await this.prisma.organizationUnit.findUnique({
      where: { id },
      include: {
        parent: { select: { id: true, name: true, code: true, unitType: true } },
        children: {
          where: { isActive: true },
          select: { id: true, name: true, code: true, unitType: true, headEmployeeId: true },
        },
        _count: { select: { children: true } },
      },
    });

    if (!unit) {
      throw new NotFoundException('Organization unit not found');
    }

    const [withHead] = await this.withHeadDetails([unit]);
    const children = await this.withHeadDetails(unit.children);

    return { ...withHead, children };
  }

  async getTree(companyId: string, unitType?: OrganizationUnitType) {
    const units = await this.prisma.organizationUnit.findMany({
      where: { companyId, isActive: true, ...(unitType ? { unitType } : {}) },
      orderBy: [{ unitType: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        companyId: true,
        unitType: true,
        name: true,
        code: true,
        description: true,
        parentId: true,
        headEmployeeId: true,
        budgetAmount: true,
        headcountLimit: true,
        effectiveFrom: true,
        effectiveTo: true,
        customAttributes: true,
        referenceId: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const treeMap = new Map<string, any>();
    const roots: any[] = [];

    units.forEach(unit => {
      treeMap.set(unit.id, { ...unit, children: [] });
    });

    // Defensive cycle guard: a corrupted hierarchy (A->B->A) would otherwise be
    // assembled into a circular object graph that throws on JSON serialization.
    // Detect whether a node can reach a parent-less root by walking ancestors; if
    // not, it sits on a cycle and is treated as a root so the result stays acyclic.
    const reachesRoot = (startId: string) => {
      let cursorId: string | undefined = startId;
      const seen = new Set<string>();
      while (cursorId) {
        if (seen.has(cursorId)) return false;
        seen.add(cursorId);
        const node = treeMap.get(cursorId);
        if (!node || !node.parentId) return true;
        if (!treeMap.has(node.parentId)) return true;
        cursorId = node.parentId;
      }
      return true;
    };

    units.forEach(unit => {
      const current = treeMap.get(unit.id);
      if (unit.parentId && treeMap.has(unit.parentId) && reachesRoot(unit.id)) {
        treeMap.get(unit.parentId).children.push(current);
      } else {
        roots.push(current);
      }
    });

    return this.withHeadDetails(roots);
  }

  async update(id: string, dto: UpdateOrganizationUnitDto) {
    const existing = await this.prisma.organizationUnit.findUnique({
      where: { id },
      select: { id: true, companyId: true, code: true, unitType: true, referenceId: true },
    });

    if (!existing) {
      throw new NotFoundException('Organization unit not found');
    }

    this.validateDateRange(dto.effectiveFrom, dto.effectiveTo);

    // Prevent circular parent reference (direct self-parent and indirect cycles)
    if (dto.parentId !== undefined) {
      await this.assertNoParentCycle(id, dto.parentId);
    }

    await this.assertParent(existing.companyId, dto.parentId);
    await this.assertHeadEmployee(existing.companyId, dto.headEmployeeId);
    await this.assertLegalEntityReference(
      existing.companyId,
      dto.unitType ?? existing.unitType,
      dto.referenceId !== undefined ? dto.referenceId : existing.referenceId
    );

    if (
      (dto.code && dto.code !== existing.code) ||
      (dto.unitType && dto.unitType !== existing.unitType)
    ) {
      const uniqueCode = dto.code || existing.code;
      const uniqueType = dto.unitType || existing.unitType;
      const duplicate = await this.prisma.organizationUnit.findFirst({
        where: {
          companyId: existing.companyId,
          unitType: uniqueType,
          code: uniqueCode.trim().toUpperCase(),
          NOT: { id },
        },
        select: { id: true },
      });

      if (duplicate) {
        throw new ConflictException(
          'Organization unit code already exists for this company and unit type'
        );
      }
    }

    const data: Prisma.OrganizationUnitUncheckedUpdateInput = {};
    if (dto.unitType !== undefined) data.unitType = dto.unitType;
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.code !== undefined) data.code = dto.code.trim().toUpperCase();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.parentId !== undefined) data.parentId = dto.parentId || null;
    if (dto.headEmployeeId !== undefined) data.headEmployeeId = dto.headEmployeeId || null;
    if (dto.budgetAmount !== undefined) data.budgetAmount = dto.budgetAmount;
    if (dto.headcountLimit !== undefined) data.headcountLimit = dto.headcountLimit;
    if (dto.effectiveFrom !== undefined) {
      data.effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : null;
    }
    if (dto.effectiveTo !== undefined) {
      data.effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    }
    if (dto.customAttributes !== undefined) {
      data.customAttributes = this.toJsonValue(dto.customAttributes);
    }
    if (dto.referenceId !== undefined) data.referenceId = dto.referenceId?.trim() || null;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    const updated = await this.prisma.organizationUnit.update({
      where: { id },
      data,
      include: {
        parent: { select: { id: true, name: true, code: true, unitType: true } },
        _count: { select: { children: true } },
      },
    });

    const [withHead] = await this.withHeadDetails([updated]);
    return withHead;
  }

  async remove(id: string) {
    const existing = await this.prisma.organizationUnit.findUnique({
      where: { id },
      include: { _count: { select: { children: true } } },
    });

    if (!existing) {
      throw new NotFoundException('Organization unit not found');
    }

    if (existing._count.children > 0) {
      return this.prisma.organizationUnit.update({
        where: { id },
        data: { isActive: false },
      });
    }

    await this.prisma.organizationUnit.delete({ where: { id } });
    return { message: 'Organization unit deleted successfully' };
  }
}
