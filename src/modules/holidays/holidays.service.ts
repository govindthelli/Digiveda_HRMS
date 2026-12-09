import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { CreateHolidayDto, ImportHolidaysDto, UpdateHolidayDto, MAX_BULK_HOLIDAYS } from './dto';
import { Prisma } from '@prisma/client';

@Injectable()
export class HolidaysService {
  constructor(private prisma: PrismaService) {}

  private readonly holidayInclude = {
    location: { select: { id: true, name: true, code: true } },
    locationHolidays: {
      include: {
        location: { select: { id: true, name: true, code: true } },
      },
    },
  } satisfies Prisma.HolidayInclude;

  private normalizeLocationIds(dto: { locationId?: string | null; locationIds?: string[] | null }) {
    return Array.from(
      new Set([
        ...(Array.isArray(dto.locationIds) ? dto.locationIds : []),
        ...(dto.locationId ? [dto.locationId] : []),
      ])
    );
  }

  private getLegacyLocationId(locationIds: string[]) {
    return locationIds.length === 1 ? locationIds[0] : null;
  }

  private getLocationFilter(locationId?: string): Prisma.HolidayWhereInput {
    if (!locationId) {
      return {};
    }

    return {
      OR: [
        { locationId },
        { locationHolidays: { some: { locationId } } },
        {
          locationId: null,
          locationHolidays: { none: {} },
        },
      ],
    };
  }

  private async assertCompanyLocations(companyId: string, locationIds: string[]) {
    if (locationIds.length === 0) {
      return;
    }

    const matchingLocations = await this.prisma.location.count({
      where: {
        companyId,
        id: { in: locationIds },
      },
    });

    if (matchingLocations !== locationIds.length) {
      throw new BadRequestException('One or more holiday locations are invalid for this company');
    }
  }

  private async replaceLocationCalendarLinks(
    holidayId: string,
    companyId: string,
    locationIds: string[]
  ) {
    await this.prisma.locationHoliday.deleteMany({ where: { holidayId } });

    if (locationIds.length === 0) {
      return;
    }

    await this.prisma.locationHoliday.createMany({
      data: locationIds.map(locationId => ({
        companyId,
        holidayId,
        locationId,
      })),
      skipDuplicates: true,
    });
  }

  async create(dto: CreateHolidayDto) {
    const locationIds = this.normalizeLocationIds(dto);
    await this.assertCompanyLocations(dto.companyId, locationIds);

    const holiday = await this.prisma.holiday.create({
      data: {
        name: dto.name,
        date: new Date(dto.date),
        type: dto.type ?? 'PUBLIC',
        description: dto.description,
        isOptional: dto.isOptional ?? false,
        optionalLimit: dto.optionalLimit,
        maxOptionalSelectionsPerEmployee: dto.maxOptionalSelectionsPerEmployee,
        compensationType: dto.compensationType ?? 'NONE',
        defaultCompOffValidityDays: dto.defaultCompOffValidityDays,
        requiresHolidayWorkApproval: dto.requiresHolidayWorkApproval ?? true,
        companyId: dto.companyId,
        locationId: this.getLegacyLocationId(locationIds),
      },
    });

    await this.replaceLocationCalendarLinks(holiday.id, dto.companyId, locationIds);

    return this.prisma.holiday.findUnique({
      where: { id: holiday.id },
      include: this.holidayInclude,
    });
  }

  async findAll(companyId: string, year?: number, locationId?: string) {
    const startDate = year ? new Date(`${year}-01-01`) : undefined;
    const endDate = year ? new Date(`${year}-12-31`) : undefined;

    return this.prisma.holiday.findMany({
      where: {
        companyId,
        isActive: true,
        ...(startDate && endDate ? { date: { gte: startDate, lte: endDate } } : {}),
        ...this.getLocationFilter(locationId),
      },
      include: this.holidayInclude,
      orderBy: { date: 'asc' },
    });
  }

  async findById(id: string) {
    const holiday = await this.prisma.holiday.findUnique({
      where: { id },
      include: this.holidayInclude,
    });
    if (!holiday) {
      throw new NotFoundException('Holiday not found');
    }
    return holiday;
  }

  async findUpcoming(companyId: string, locationId?: string, limit: number = 5) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return this.prisma.holiday.findMany({
      where: {
        companyId,
        isActive: true,
        date: { gte: today },
        ...this.getLocationFilter(locationId),
      },
      include: this.holidayInclude,
      orderBy: { date: 'asc' },
      take: limit,
    });
  }

  async update(id: string, dto: UpdateHolidayDto) {
    const existing = await this.findById(id);
    const shouldReplaceLocations = dto.locationIds !== undefined || dto.locationId !== undefined;
    const nextLocationIds = shouldReplaceLocations ? this.normalizeLocationIds(dto) : [];
    if (shouldReplaceLocations) {
      await this.assertCompanyLocations(existing.companyId, nextLocationIds);
    }

    const updateData: Prisma.HolidayUncheckedUpdateInput = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.date !== undefined && { date: new Date(dto.date) }),
      ...(dto.type !== undefined && { type: dto.type }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.isOptional !== undefined && { isOptional: dto.isOptional }),
      ...(dto.optionalLimit !== undefined && { optionalLimit: dto.optionalLimit }),
      ...(dto.maxOptionalSelectionsPerEmployee !== undefined && {
        maxOptionalSelectionsPerEmployee: dto.maxOptionalSelectionsPerEmployee,
      }),
      ...(dto.compensationType !== undefined && { compensationType: dto.compensationType }),
      ...(dto.defaultCompOffValidityDays !== undefined && {
        defaultCompOffValidityDays: dto.defaultCompOffValidityDays,
      }),
      ...(dto.requiresHolidayWorkApproval !== undefined && {
        requiresHolidayWorkApproval: dto.requiresHolidayWorkApproval,
      }),
      ...(shouldReplaceLocations && { locationId: this.getLegacyLocationId(nextLocationIds) }),
    };

    const updated = await this.prisma.holiday.update({
      where: { id },
      data: updateData,
    });

    if (shouldReplaceLocations) {
      await this.replaceLocationCalendarLinks(id, updated.companyId, nextLocationIds);
    }

    return this.prisma.holiday.findUnique({
      where: { id },
      include: this.holidayInclude,
    });
  }

  async delete(id: string) {
    await this.findById(id);
    return this.prisma.holiday.update({
      where: { id },
      data: { isActive: false },
    });
  }

  async bulkCreate(holidays: CreateHolidayDto[]) {
    if (!Array.isArray(holidays) || holidays.length === 0) {
      return [];
    }

    // Hard cap to bound the fan-out / DoS surface even when the payload does
    // not arrive through a DTO carrying @ArrayMaxSize (e.g. the raw-array
    // `POST /holidays/bulk` body).
    if (holidays.length > MAX_BULK_HOLIDAYS) {
      throw new BadRequestException(
        `A maximum of ${MAX_BULK_HOLIDAYS} holidays can be created in a single request`
      );
    }

    // Validate every referenced location ONCE per company instead of running an
    // assertCompanyLocations count per row.
    const normalized = holidays.map(dto => ({
      dto,
      locationIds: this.normalizeLocationIds(dto),
    }));

    const locationIdsByCompany = new Map<string, Set<string>>();
    for (const { dto, locationIds } of normalized) {
      if (locationIds.length === 0) {
        continue;
      }
      const set = locationIdsByCompany.get(dto.companyId) ?? new Set<string>();
      for (const locationId of locationIds) {
        set.add(locationId);
      }
      locationIdsByCompany.set(dto.companyId, set);
    }

    for (const [companyId, locationIdSet] of locationIdsByCompany) {
      await this.assertCompanyLocations(companyId, Array.from(locationIdSet));
    }

    // Insert all holidays + their location-calendar links in a single
    // transaction using bulk createMany operations rather than ~4-5 queries
    // per row.
    const createdIds = await this.prisma.$transaction(async tx => {
      const ids: string[] = [];
      const locationLinks: Prisma.LocationHolidayCreateManyInput[] = [];

      for (const { dto, locationIds } of normalized) {
        const created = await tx.holiday.create({
          data: {
            name: dto.name,
            date: new Date(dto.date),
            type: dto.type ?? 'PUBLIC',
            description: dto.description,
            isOptional: dto.isOptional ?? false,
            optionalLimit: dto.optionalLimit,
            maxOptionalSelectionsPerEmployee: dto.maxOptionalSelectionsPerEmployee,
            compensationType: dto.compensationType ?? 'NONE',
            defaultCompOffValidityDays: dto.defaultCompOffValidityDays,
            requiresHolidayWorkApproval: dto.requiresHolidayWorkApproval ?? true,
            companyId: dto.companyId,
            locationId: this.getLegacyLocationId(locationIds),
          },
          select: { id: true },
        });
        ids.push(created.id);

        for (const locationId of locationIds) {
          locationLinks.push({
            companyId: dto.companyId,
            holidayId: created.id,
            locationId,
          });
        }
      }

      if (locationLinks.length > 0) {
        await tx.locationHoliday.createMany({
          data: locationLinks,
          skipDuplicates: true,
        });
      }

      return ids;
    });

    if (createdIds.length === 0) {
      return [];
    }

    // Single read to hydrate the created rows with their relations, preserving
    // the original input order.
    const created = await this.prisma.holiday.findMany({
      where: { id: { in: createdIds } },
      include: this.holidayInclude,
    });
    const byId = new Map(created.map(holiday => [holiday.id, holiday]));
    return createdIds.map(id => byId.get(id)).filter((holiday): holiday is (typeof created)[number] => Boolean(holiday));
  }

  async importHolidays(dto: ImportHolidaysDto) {
    const rows: CreateHolidayDto[] = dto.holidays.map(holiday => ({
      ...holiday,
      companyId: dto.companyId,
      locationId: dto.locationId,
      locationIds: holiday.locationIds ?? dto.locationIds,
    }));
    const imported = await this.bulkCreate(rows);
    return {
      year: dto.year,
      importedCount: imported.length,
      imported,
    };
  }

  async getEmployeeOptionalSelections(employeeId: string, companyId: string, year?: number) {
    const targetYear = year ?? new Date().getFullYear();
    const selections = await this.prisma.optionalHolidaySelection.findMany({
      where: {
        employeeId,
        year: targetYear,
        holiday: {
          companyId,
          isOptional: true,
          isActive: true,
        },
      },
      include: {
        holiday: {
          select: {
            id: true,
            name: true,
            date: true,
          },
        },
      },
      orderBy: {
        holiday: {
          date: 'asc',
        },
      },
    });

    return {
      year: targetYear,
      selectedHolidayIds: selections.map(selection => selection.holidayId),
      selections,
    };
  }

  async selectOptionalHoliday(holidayId: string, employeeId: string) {
    const holiday = await this.prisma.holiday.findUnique({
      where: { id: holidayId },
    });
    if (!holiday) {
      throw new NotFoundException('Holiday not found');
    }
    if (!holiday.isOptional) {
      throw new BadRequestException('This holiday is not optional.');
    }

    // `date` is @db.Date, hydrated at UTC midnight; local getFullYear() would file a
    // Jan-1 holiday under the previous year on any server west of UTC.
    const holidayYear = holiday.date.getUTCFullYear();
    const existingSelection = await this.prisma.optionalHolidaySelection.findUnique({
      where: {
        holidayId_employeeId: {
          holidayId,
          employeeId,
        },
      },
    });
    if (existingSelection) {
      return existingSelection;
    }

    const optionalCount = await this.prisma.optionalHolidaySelection.count({
      where: {
        employeeId,
        year: holidayYear,
        holiday: {
          companyId: holiday.companyId,
          isOptional: true,
        },
      },
    });

    const optionalLimit = holiday.maxOptionalSelectionsPerEmployee ?? holiday.optionalLimit ?? 0;
    if (optionalLimit > 0 && optionalCount >= optionalLimit) {
      throw new BadRequestException(
        `Optional holiday limit reached (${optionalLimit}) for year ${holidayYear}.`
      );
    }

    return this.prisma.optionalHolidaySelection.create({
      data: {
        holidayId,
        employeeId,
        year: holidayYear,
      },
    });
  }

  async deselectOptionalHoliday(holidayId: string, employeeId: string) {
    const existingSelection = await this.prisma.optionalHolidaySelection.findUnique({
      where: {
        holidayId_employeeId: {
          holidayId,
          employeeId,
        },
      },
    });
    if (!existingSelection) {
      throw new NotFoundException('No optional holiday selection found to remove.');
    }

    await this.prisma.optionalHolidaySelection.delete({
      where: {
        holidayId_employeeId: {
          holidayId,
          employeeId,
        },
      },
    });

    return { holidayId, employeeId, removed: true };
  }
}
