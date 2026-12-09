import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { CreateLocationDto, UpdateLocationDto } from './dto';
import { PaginationDto, PaginatedResponseDto } from '../../common/dto';
import { safeSortBy } from '../../common/utils/safe-sort.util';
import { Prisma } from '@prisma/client';

const LOCATION_SORT_FIELDS = ['name', 'city', 'code', 'createdAt', 'updatedAt'] as const;

type LocationAccessContext = {
  companyId?: string;
};

@Injectable()
export class LocationsService {
  constructor(private prisma: PrismaService) {}

  private toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }

  async assignByDepartment(locationId: string, companyId: string, departmentId: string) {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, companyId },
      select: { id: true },
    });
    if (!location) throw new NotFoundException('Location not found');
    const department = await this.prisma.department.findFirst({
      where: { id: departmentId, companyId },
      select: { id: true },
    });
    if (!department) throw new BadRequestException('Department was not found in this company');
    const updated = await this.prisma.employee.updateMany({
      where: { companyId, departmentId },
      data: { locationId },
    });
    return { locationId, departmentId, updated: updated.count };
  }

  async create(createLocationDto: CreateLocationDto) {
    const { code, companyId } = createLocationDto;
    const existing = await this.prisma.location.findFirst({ where: { code, companyId } });
    if (existing) throw new ConflictException('Location with this code already exists');

    const data: Prisma.LocationUncheckedCreateInput = {
      ...createLocationDto,
      polygonGeoJson: this.toJsonValue(createLocationDto.polygonGeoJson),
      floorZones: this.toJsonValue(createLocationDto.floorZones),
      workingHours: this.toJsonValue(createLocationDto.workingHours),
    };

    return this.prisma.location.create({ data });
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
          { city: { contains: search, mode: 'insensitive' as const } },
        ],
      }),
    };
    const [locations, total] = await Promise.all([
      this.prisma.location.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, LOCATION_SORT_FIELDS, 'name', sortOrder),
        include: { _count: { select: { employees: true } } },
      }),
      this.prisma.location.count({ where }),
    ]);
    return new PaginatedResponseDto(locations, total, page, limit);
  }

  async findOne(id: string, access: LocationAccessContext) {
    const companyId = this.requireCompanyId(access.companyId);
    const location = await this.prisma.location.findFirst({
      where: {
        id,
        companyId,
      },
      include: { _count: { select: { employees: true } } },
    });
    if (!location) throw new NotFoundException('Location not found');
    return location;
  }

  async update(id: string, updateLocationDto: UpdateLocationDto, access: LocationAccessContext) {
    const companyId = this.requireCompanyId(access.companyId);
    const location = await this.prisma.location.findFirst({
      where: {
        id,
        companyId,
      },
    });
    if (!location) throw new NotFoundException('Location not found');

    const data: Prisma.LocationUncheckedUpdateInput = {
      ...updateLocationDto,
      polygonGeoJson: this.toJsonValue(updateLocationDto.polygonGeoJson),
      floorZones: this.toJsonValue(updateLocationDto.floorZones),
      workingHours: this.toJsonValue(updateLocationDto.workingHours),
    };

    return this.prisma.location.update({ where: { id }, data });
  }

  async remove(id: string, access: LocationAccessContext) {
    const companyId = this.requireCompanyId(access.companyId);
    const location = await this.prisma.location.findFirst({
      where: {
        id,
        companyId,
      },
      include: { _count: { select: { employees: true } } },
    });
    if (!location) throw new NotFoundException('Location not found');
    if (location._count.employees > 0)
      return this.prisma.location.update({ where: { id }, data: { isActive: false } });
    await this.prisma.location.delete({ where: { id } });
    return { message: 'Location deleted successfully' };
  }

  private requireCompanyId(companyId: string | undefined) {
    const normalized = String(companyId || '').trim();
    if (!normalized) {
      throw new BadRequestException('Company context is required');
    }
    return normalized;
  }
}
