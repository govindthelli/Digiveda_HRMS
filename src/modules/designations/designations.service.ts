import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { CreateDesignationDto, UpdateDesignationDto } from './dto';
import { PaginationDto, PaginatedResponseDto } from '../../common/dto';
import { safeSortBy } from '../../common/utils/safe-sort.util';

const DESIGNATION_SORT_FIELDS = ['name', 'code', 'createdAt', 'updatedAt'] as const;

@Injectable()
export class DesignationsService {
  constructor(private prisma: PrismaService) {}

  /**
   * Ensure a referenced grade exists and belongs to the same company before it is
   * written onto a designation (prevents cross-tenant FK references / FK write errors).
   */
  private async assertGrade(gradeId: string | undefined, companyId: string) {
    if (!gradeId) {
      return;
    }
    const grade = await this.prisma.grade.findFirst({
      where: { id: gradeId, companyId, isActive: true },
      select: { id: true },
    });
    if (!grade) {
      throw new BadRequestException('Grade not found in company');
    }
  }

  async create(createDesignationDto: CreateDesignationDto) {
    const { code, companyId, gradeId } = createDesignationDto;
    const existing = await this.prisma.designation.findFirst({ where: { code, companyId } });
    if (existing) throw new ConflictException('Designation with this code already exists');
    await this.assertGrade(gradeId, companyId);
    return this.prisma.designation.create({ data: createDesignationDto, include: { grade: true } });
  }

  async findAll(companyId: string, paginationDto: PaginationDto) {
    const { page = 1, limit = 10, search, sortBy = 'name', sortOrder = 'asc' } = paginationDto;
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
    const [designations, total] = await Promise.all([
      this.prisma.designation.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, DESIGNATION_SORT_FIELDS, 'name', sortOrder),
        include: { grade: true, _count: { select: { employees: true } } },
      }),
      this.prisma.designation.count({ where }),
    ]);
    return new PaginatedResponseDto(designations, total, page, limit);
  }

  async findOne(id: string) {
    const designation = await this.prisma.designation.findUnique({
      where: { id },
      include: { grade: true, _count: { select: { employees: true } } },
    });
    if (!designation) throw new NotFoundException('Designation not found');
    return designation;
  }

  async update(id: string, updateDesignationDto: UpdateDesignationDto) {
    const designation = await this.prisma.designation.findUnique({ where: { id } });
    if (!designation) throw new NotFoundException('Designation not found');
    await this.assertGrade(updateDesignationDto.gradeId, designation.companyId);
    return this.prisma.designation.update({
      where: { id },
      data: updateDesignationDto,
      include: { grade: true },
    });
  }

  async remove(id: string) {
    const designation = await this.prisma.designation.findUnique({
      where: { id },
      include: { _count: { select: { employees: true } } },
    });
    if (!designation) throw new NotFoundException('Designation not found');
    if (designation._count.employees > 0)
      return this.prisma.designation.update({ where: { id }, data: { isActive: false } });
    await this.prisma.designation.delete({ where: { id } });
    return { message: 'Designation deleted successfully' };
  }
}
