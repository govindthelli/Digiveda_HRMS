import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { CreateDivisionDto, UpdateDivisionDto } from './dto';
import { PaginationDto, PaginatedResponseDto } from '../../common/dto';
import { safeSortBy } from '../../common/utils/safe-sort.util';

const DIVISION_SORT_FIELDS = ['name', 'code', 'createdAt', 'updatedAt'] as const;

@Injectable()
export class DivisionsService {
  constructor(private prisma: PrismaService) {}

  private toPositiveInteger(value: unknown, fallback: number) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  private toJsonValue(value: unknown): Prisma.InputJsonValue {
    return value as Prisma.InputJsonValue;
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

    const parent = await this.prisma.division.findFirst({
      where: { id: parentId, companyId, isActive: true },
      select: { id: true },
    });

    if (!parent) {
      throw new NotFoundException('Parent division not found');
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
      throw new ConflictException('Division cannot be its own parent');
    }

    let cursorId: string | null = parentId;
    const visited = new Set<string>([id]);

    while (cursorId) {
      if (visited.has(cursorId)) {
        throw new ConflictException(
          'Cannot set parent: would create a circular division hierarchy'
        );
      }
      visited.add(cursorId);
      const ancestor: { parentId: string | null } | null = await this.prisma.division.findUnique({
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
      throw new NotFoundException('Division head not found in company');
    }
  }

  async create(createDivisionDto: CreateDivisionDto) {
    const { code, companyId } = createDivisionDto;
    this.validateDateRange(createDivisionDto.effectiveFrom, createDivisionDto.effectiveTo);
    const existing = await this.prisma.division.findFirst({ where: { code, companyId } });
    if (existing) throw new ConflictException('Division with this code already exists');

    await this.assertParent(companyId, createDivisionDto.parentId);
    await this.assertHead(companyId, createDivisionDto.headId);

    const data: Prisma.DivisionUncheckedCreateInput = {
      name: createDivisionDto.name.trim(),
      code: createDivisionDto.code.trim().toUpperCase(),
      description: createDivisionDto.description?.trim(),
      companyId,
      parentId: createDivisionDto.parentId,
      headId: createDivisionDto.headId,
      budgetAmount: createDivisionDto.budgetAmount,
      headcountLimit: createDivisionDto.headcountLimit,
      effectiveFrom: this.mapDate(createDivisionDto.effectiveFrom),
      effectiveTo: this.mapDate(createDivisionDto.effectiveTo),
      ...(createDivisionDto.customAttributes !== undefined
        ? { customAttributes: this.toJsonValue(createDivisionDto.customAttributes) }
        : {}),
    };

    return this.prisma.division.create({
      data,
      include: { parent: true, head: { select: { id: true, firstName: true, lastName: true } } },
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
    const [divisions, total] = await Promise.all([
      this.prisma.division.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, DIVISION_SORT_FIELDS, 'name', sortOrder),
        include: {
          parent: { select: { id: true, name: true } },
          head: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { employees: true, children: true } },
        },
      }),
      this.prisma.division.count({ where }),
    ]);
    return new PaginatedResponseDto(divisions, total, page, limit);
  }

  async findOne(id: string) {
    const division = await this.prisma.division.findUnique({
      where: { id },
      include: {
        parent: true,
        children: { where: { isActive: true } },
        head: { select: { id: true, firstName: true, lastName: true, profilePhoto: true } },
        _count: { select: { employees: true } },
      },
    });
    if (!division) throw new NotFoundException('Division not found');
    return division;
  }

  async getTree(companyId: string) {
    const divisions = await this.prisma.division.findMany({
      where: { companyId, isActive: true },
      include: {
        head: { select: { id: true, firstName: true, lastName: true } },
        _count: { select: { employees: true } },
      },
      orderBy: { name: 'asc' },
    });
    const divisionMap = new Map();
    const roots: typeof divisions = [];
    divisions.forEach(div => divisionMap.set(div.id, { ...div, children: [] }));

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
        const node = divisionMap.get(cursorId);
        if (!node || !node.parentId) return true;
        if (!divisionMap.has(node.parentId)) return true;
        cursorId = node.parentId;
      }
      return true;
    };

    divisions.forEach(div => {
      const parent = div.parentId ? divisionMap.get(div.parentId) : undefined;
      if (parent && reachesRoot(div.id)) {
        parent.children.push(divisionMap.get(div.id));
      } else {
        roots.push(divisionMap.get(div.id));
      }
    });
    return roots;
  }

  async update(id: string, updateDivisionDto: UpdateDivisionDto) {
    const division = await this.prisma.division.findUnique({ where: { id } });
    if (!division) throw new NotFoundException('Division not found');
    this.validateDateRange(updateDivisionDto.effectiveFrom, updateDivisionDto.effectiveTo);
    // Prevent circular parent reference (direct self-parent and indirect cycles)
    if (updateDivisionDto.parentId !== undefined) {
      await this.assertNoParentCycle(id, updateDivisionDto.parentId);
    }

    if (updateDivisionDto.code && updateDivisionDto.code !== division.code) {
      const duplicate = await this.prisma.division.findFirst({
        where: { code: updateDivisionDto.code, companyId: division.companyId, NOT: { id } },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException('Division with this code already exists');
      }
    }

    await this.assertParent(division.companyId, updateDivisionDto.parentId);
    await this.assertHead(division.companyId, updateDivisionDto.headId);

    const data: Prisma.DivisionUncheckedUpdateInput = {};
    if (updateDivisionDto.name !== undefined) data.name = updateDivisionDto.name.trim();
    if (updateDivisionDto.code !== undefined) {
      data.code = updateDivisionDto.code.trim().toUpperCase();
    }
    if (updateDivisionDto.description !== undefined) {
      data.description = updateDivisionDto.description?.trim() || null;
    }
    if (updateDivisionDto.parentId !== undefined)
      data.parentId = updateDivisionDto.parentId || null;
    if (updateDivisionDto.headId !== undefined) data.headId = updateDivisionDto.headId || null;
    if (updateDivisionDto.budgetAmount !== undefined) {
      data.budgetAmount = updateDivisionDto.budgetAmount;
    }
    if (updateDivisionDto.headcountLimit !== undefined) {
      data.headcountLimit = updateDivisionDto.headcountLimit;
    }
    if (updateDivisionDto.effectiveFrom !== undefined) {
      data.effectiveFrom = updateDivisionDto.effectiveFrom
        ? new Date(updateDivisionDto.effectiveFrom)
        : null;
    }
    if (updateDivisionDto.effectiveTo !== undefined) {
      data.effectiveTo = updateDivisionDto.effectiveTo
        ? new Date(updateDivisionDto.effectiveTo)
        : null;
    }
    if (updateDivisionDto.customAttributes !== undefined) {
      data.customAttributes = this.toJsonValue(updateDivisionDto.customAttributes);
    }
    if (updateDivisionDto.isActive !== undefined) {
      data.isActive = updateDivisionDto.isActive;
      data.deletedAt = updateDivisionDto.isActive ? null : new Date();
    }

    return this.prisma.division.update({
      where: { id },
      data,
      include: { parent: true, head: { select: { id: true, firstName: true, lastName: true } } },
    });
  }

  async remove(id: string) {
    const division = await this.prisma.division.findUnique({
      where: { id },
      include: { _count: { select: { employees: true, children: true } } },
    });
    if (!division) throw new NotFoundException('Division not found');
    if (division._count.employees > 0 || division._count.children > 0)
      return this.prisma.division.update({
        where: { id },
        data: { isActive: false, deletedAt: new Date() },
      });
    await this.prisma.division.delete({ where: { id } });
    return { message: 'Division deleted successfully' };
  }
}
