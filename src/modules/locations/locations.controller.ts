import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { LocationsService } from './locations.service';
import { CreateLocationDto, UpdateLocationDto } from './dto';
import { CompanyPaginationDto } from '../../common/dto';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

const ORGANIZATION_READ_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'L&D_MANAGER',
];

@ApiTags('Locations')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'HR_ADMIN')
@Controller('locations')
export class LocationsController {
  constructor(private readonly locationsService: LocationsService) {}

  private resolveCompanyId(
    requestedCompanyId: string | undefined,
    user: AuthenticatedUser | null
  ): string {
    const companyIdFromUser =
      this.normalizeString((user as { activeCompanyId?: string } | null)?.activeCompanyId) ||
      this.normalizeString((user as { homeCompanyId?: string } | null)?.homeCompanyId) ||
      this.normalizeString(
        (user?.employee as { activeCompanyId?: string; companyId?: string } | undefined)
          ?.activeCompanyId
      ) ||
      this.normalizeString(user?.employee?.companyId as string | undefined) ||
      this.normalizeString(user?.companyId);
    const normalizedRequestedCompanyId = this.normalizeString(requestedCompanyId);

    // Platform-global only (tenant-unbound). A tenant-bound SUPER_ADMIN must NOT widen scope
    // to a caller-supplied companyId — it is pinned to its own tenant below (cross-tenant
    // hardening, consistent with jwt.strategy/admin-config). user.isSuperAdmin is gated on
    // companyId===null. This does not affect the actor-context isSuperAdmin passed to services.
    if (user?.isSuperAdmin === true) {
      const resolvedCompanyId = normalizedRequestedCompanyId || companyIdFromUser;
      if (!resolvedCompanyId) {
        throw new BadRequestException('companyId is required');
      }
      return resolvedCompanyId;
    }

    if (!companyIdFromUser) {
      throw new BadRequestException('Company context is required');
    }

    if (normalizedRequestedCompanyId && normalizedRequestedCompanyId !== companyIdFromUser) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }

    return companyIdFromUser;
  }

  private toAccessContext(user: AuthenticatedUser | null) {
    return {
      companyId: this.resolveCompanyId(undefined, user),
    };
  }

  private isSuperAdmin(user: AuthenticatedUser | null): boolean {
    const role = user?.role as { code?: string; name?: string } | undefined;
    const roleCode = this.normalizeString(role?.code || role?.name);
    return user?.isSuperAdmin === true || roleCode?.toUpperCase() === 'SUPER_ADMIN';
  }

  private normalizeString(value: string | undefined | null): string | undefined {
    const normalized = String(value || '').trim();
    return normalized || undefined;
  }

  @Post(':id/assign-department')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Assign this location to employees in one department' })
  assignDepartment(
    @Param('id') id: string,
    @Body() body: { departmentId?: string },
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const departmentId = String(body?.departmentId || '').trim();
    if (!departmentId) throw new BadRequestException('Department is required');
    return this.locationsService.assignByDepartment(
      id,
      this.resolveCompanyId(undefined, user),
      departmentId
    );
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Create location' })
  create(
    @Body() createLocationDto: CreateLocationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.locationsService.create({
      ...createLocationDto,
      companyId: this.resolveCompanyId(createLocationDto.companyId, user),
    });
  }

  @Get()
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get all locations' })
  @ApiQuery({ name: 'companyId', required: false })
  findAll(@Query() query: CompanyPaginationDto, @CurrentUser() user: AuthenticatedUser | null) {
    const { companyId, page, limit, search, sortBy, sortOrder } = query;
    return this.locationsService.findAll(this.resolveCompanyId(companyId, user), {
      page,
      limit,
      search,
      sortBy,
      sortOrder,
    });
  }

  @Get(':id')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get location by ID' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.locationsService.findOne(id, this.toAccessContext(user));
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update location' })
  update(
    @Param('id') id: string,
    @Body() updateLocationDto: UpdateLocationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.locationsService.update(id, updateLocationDto, this.toAccessContext(user));
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete location' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.locationsService.remove(id, this.toAccessContext(user));
  }
}
