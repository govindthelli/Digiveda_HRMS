import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { CreateDepartmentDto } from './dto/create-department.dto';
import { UpdateDepartmentDto } from './dto/update-department.dto';
import { PaginationDto, PaginatedResponseDto } from '../../common/dto';
import { safeSortBy } from '../../common/utils/safe-sort.util';

const DEPARTMENT_SORT_FIELDS = ['name', 'code', 'createdAt', 'updatedAt'] as const;

@Injectable()
export class DepartmentsService {
  constructor(private prisma: PrismaService) {}

  private toJsonValue(value: unknown): Prisma.InputJsonValue {
    return value as Prisma.InputJsonValue;
  }

  private toPositiveInteger(value: unknown, fallback: number) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  private mapDate(value?: string): Date | undefined {
    return value ? new Date(value) : undefined;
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

  private async assertParent(companyId: string, parentId?: string) {
    if (!parentId) return;

    const parent = await this.prisma.department.findFirst({
      where: { id: parentId, companyId, isActive: true },
      select: { id: true },
    });

    if (!parent) {
      throw new NotFoundException('Parent department not found');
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
      throw new ConflictException('Department cannot be its own parent');
    }

    let cursorId: string | null = parentId;
    const visited = new Set<string>([id]);

    while (cursorId) {
      if (visited.has(cursorId)) {
        throw new ConflictException(
          'Cannot set parent: would create a circular department hierarchy'
        );
      }
      visited.add(cursorId);
      const ancestor: { parentId: string | null } | null =
        await this.prisma.department.findUnique({
          where: { id: cursorId },
          select: { parentId: true },
        });
      if (!ancestor) break;
      cursorId = ancestor.parentId;
    }
  }

  private async assertHead(companyId: string, headId?: string) {
    if (!headId) return;

    const head = await this.prisma.employee.findFirst({
      where: { id: headId, companyId, isActive: true },
      select: { id: true },
    });

    if (!head) {
      throw new NotFoundException('Department head not found in company');
    }
  }

  async create(createDepartmentDto: CreateDepartmentDto) {
    const { code, companyId } = createDepartmentDto;
    this.validateDateRange(createDepartmentDto.effectiveFrom, createDepartmentDto.effectiveTo);

    // Check if department code already exists in this company
    const existingDepartment = await this.prisma.department.findFirst({
      where: { code, companyId },
    });

    if (existingDepartment) {
      throw new ConflictException('Department with this code already exists in this company');
    }

    await this.assertParent(companyId, createDepartmentDto.parentId);
    await this.assertHead(companyId, createDepartmentDto.headId);

    const data: Prisma.DepartmentUncheckedCreateInput = {
      name: createDepartmentDto.name.trim(),
      code: createDepartmentDto.code.trim().toUpperCase(),
      description: createDepartmentDto.description?.trim(),
      companyId,
      parentId: createDepartmentDto.parentId,
      headId: createDepartmentDto.headId,
      budgetAmount: createDepartmentDto.budgetAmount,
      headcountLimit: createDepartmentDto.headcountLimit,
      effectiveFrom: this.mapDate(createDepartmentDto.effectiveFrom),
      effectiveTo: this.mapDate(createDepartmentDto.effectiveTo),
      ...(createDepartmentDto.customAttributes !== undefined
        ? { customAttributes: this.toJsonValue(createDepartmentDto.customAttributes) }
        : {}),
    };

    return this.prisma.department.create({
      data,
      include: {
        parent: true,
        head: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });
  }

  async findAll(companyId: string, paginationDto: PaginationDto) {
    const {
      page: rawPage = 1,
      limit: rawLimit = 10,
      search,
      sortBy = 'name',
      sortOrder = 'asc',
    } = paginationDto;
    const page = this.toPositiveInteger(rawPage, 1);
    const limit = this.toPositiveInteger(rawLimit, 10);
    const skip = (page - 1) * limit;

    const where = {
      companyId,
      isActive: true,
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' as const } },
          { code: { contains: search, mode: 'insensitive' as const } },
        ],
      }),
    };

    const [departments, total] = await Promise.all([
      this.prisma.department.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, DEPARTMENT_SORT_FIELDS, 'name', sortOrder),
        include: {
          parent: { select: { id: true, name: true, code: true } },
          head: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          _count: { select: { employees: true, children: true } },
        },
      }),
      this.prisma.department.count({ where }),
    ]);

    return new PaginatedResponseDto(departments, total, page, limit);
  }

  async findOne(id: string) {
    const department = await this.prisma.department.findUnique({
      where: { id },
      include: {
        parent: true,
        children: {
          where: { isActive: true },
          select: { id: true, name: true, code: true },
        },
        head: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            profilePhoto: true,
          },
        },
        _count: { select: { employees: true } },
      },
    });

    if (!department) {
      throw new NotFoundException('Department not found');
    }

    return department;
  }

  async getTree(companyId: string) {
    // Get all departments and build tree structure
    const departments = await this.prisma.department.findMany({
      where: { companyId, isActive: true },
      include: {
        head: { select: { id: true, firstName: true, lastName: true } },
        _count: { select: { employees: true } },
      },
      orderBy: { name: 'asc' },
    });

    // Build tree
    const departmentMap = new Map();
    const roots: typeof departments = [];

    departments.forEach(dept => departmentMap.set(dept.id, { ...dept, children: [] }));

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
        const node = departmentMap.get(cursorId);
        if (!node || !node.parentId) return true;
        if (!departmentMap.has(node.parentId)) return true;
        cursorId = node.parentId;
      }
      return true;
    };

    departments.forEach(dept => {
      const parent = dept.parentId ? departmentMap.get(dept.parentId) : undefined;
      if (parent && reachesRoot(dept.id)) {
        parent.children.push(departmentMap.get(dept.id));
      } else {
        roots.push(departmentMap.get(dept.id));
      }
    });

    return roots;
  }

  async update(id: string, updateDepartmentDto: UpdateDepartmentDto) {
    const department = await this.prisma.department.findUnique({ where: { id } });

    if (!department) {
      throw new NotFoundException('Department not found');
    }

    this.validateDateRange(updateDepartmentDto.effectiveFrom, updateDepartmentDto.effectiveTo);

    // Check code uniqueness if being updated
    if (updateDepartmentDto.code && updateDepartmentDto.code !== department.code) {
      const existing = await this.prisma.department.findFirst({
        where: { code: updateDepartmentDto.code, companyId: department.companyId, NOT: { id } },
      });
      if (existing) {
        throw new ConflictException('Department with this code already exists');
      }
    }

    // Prevent circular parent reference (direct self-parent and indirect cycles)
    if (updateDepartmentDto.parentId !== undefined) {
      await this.assertNoParentCycle(id, updateDepartmentDto.parentId);
    }

    await this.assertParent(department.companyId, updateDepartmentDto.parentId);
    await this.assertHead(department.companyId, updateDepartmentDto.headId);

    const data: Prisma.DepartmentUncheckedUpdateInput = {};
    if (updateDepartmentDto.name !== undefined) data.name = updateDepartmentDto.name.trim();
    if (updateDepartmentDto.code !== undefined) {
      data.code = updateDepartmentDto.code.trim().toUpperCase();
    }
    if (updateDepartmentDto.description !== undefined) {
      data.description = updateDepartmentDto.description?.trim() || null;
    }
    if (updateDepartmentDto.parentId !== undefined)
      data.parentId = updateDepartmentDto.parentId || null;
    if (updateDepartmentDto.headId !== undefined) data.headId = updateDepartmentDto.headId || null;
    if (updateDepartmentDto.budgetAmount !== undefined) {
      data.budgetAmount = updateDepartmentDto.budgetAmount;
    }
    if (updateDepartmentDto.headcountLimit !== undefined) {
      data.headcountLimit = updateDepartmentDto.headcountLimit;
    }
    if (updateDepartmentDto.effectiveFrom !== undefined) {
      data.effectiveFrom = updateDepartmentDto.effectiveFrom
        ? new Date(updateDepartmentDto.effectiveFrom)
        : null;
    }
    if (updateDepartmentDto.effectiveTo !== undefined) {
      data.effectiveTo = updateDepartmentDto.effectiveTo
        ? new Date(updateDepartmentDto.effectiveTo)
        : null;
    }
    if (updateDepartmentDto.customAttributes !== undefined) {
      data.customAttributes = this.toJsonValue(updateDepartmentDto.customAttributes);
    }
    if (updateDepartmentDto.isActive !== undefined) {
      data.isActive = updateDepartmentDto.isActive;
      data.deletedAt = updateDepartmentDto.isActive ? null : new Date();
    }

    return this.prisma.department.update({
      where: { id },
      data,
      include: {
        parent: true,
        head: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  async remove(id: string) {
    const department = await this.prisma.department.findUnique({
      where: { id },
      include: { _count: { select: { employees: true, children: true } } },
    });

    if (!department) {
      throw new NotFoundException('Department not found');
    }

    if (department._count.employees > 0 || department._count.children > 0) {
      // Soft delete
      return this.prisma.department.update({
        where: { id },
        data: { isActive: false, deletedAt: new Date() },
      });
    }

    await this.prisma.department.delete({ where: { id } });
    return { message: 'Department deleted successfully' };
  }
}
