import {
  Controller,
  Post,
  Get,
  Body,
  HttpCode,
  HttpStatus,
  Logger,
  BadRequestException,
  ForbiddenException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { SearchService } from './search.service';
import { SearchQueryDto, ReindexDto } from './dto';
import { INDEX_NAMES, type IndexName } from './search.constants';

@ApiTags('Search')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
@Controller('search')
export class SearchController {
  private readonly logger = new Logger(SearchController.name);

  constructor(private readonly searchService: SearchService) {}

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

  private isSuperAdmin(user: AuthenticatedUser | null): boolean {
    const role = user?.role as { code?: string; name?: string } | undefined;
    const roleCode = this.normalizeString(role?.code || role?.name);
    return user?.isSuperAdmin === true || roleCode?.toUpperCase() === 'SUPER_ADMIN';
  }

  private normalizeString(value: string | undefined | null): string | undefined {
    const normalized = String(value || '').trim();
    return normalized || undefined;
  }

  // ---------------------------------------------------------------------------
  // Global search endpoint
  // ---------------------------------------------------------------------------

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Full-text search across HRMS indices' })
  async search(@Body() dto: SearchQueryDto, @CurrentUser() user: AuthenticatedUser | null) {
    if (!this.searchService.isAvailable()) {
      return {
        message: 'Elasticsearch is not available. Use standard API list/filter endpoints instead.',
        total: 0,
        hits: [],
      };
    }

    const validIndices = Object.values(INDEX_NAMES) as string[];
    let targetIndex: IndexName | IndexName[];

    if (dto.index) {
      if (!validIndices.includes(dto.index)) {
        throw new BadRequestException(
          `Invalid index "${dto.index}". Valid indices: ${validIndices.join(', ')}`
        );
      }
      targetIndex = dto.index as IndexName;
    } else {
      targetIndex = Object.values(INDEX_NAMES);
    }

    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const from = (page - 1) * limit;
    const companyId = this.resolveCompanyId(dto.companyId, user);

    const result = await this.searchService.search({
      index: targetIndex,
      query: dto.query,
      fields: dto.fields,
      filters: dto.filters,
      fuzzy: dto.fuzzy,
      highlight: dto.highlight,
      sort: dto.sort,
      from,
      size: limit,
      companyId,
    });

    return {
      total: result.total,
      page,
      limit,
      hits: result.hits,
      aggregations: result.aggregations,
      took: result.took,
    };
  }

  // ---------------------------------------------------------------------------
  // Admin: reindex
  // ---------------------------------------------------------------------------

  @Post('reindex')
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Trigger reindex for a specific index (admin)' })
  async reindex(@Body() dto: ReindexDto) {
    if (!this.searchService.isAvailable()) {
      throw new BadRequestException(
        'Elasticsearch is not available. Enable it via ELASTICSEARCH_ENABLED=true.'
      );
    }

    const validIndices = Object.values(INDEX_NAMES) as string[];
    if (!validIndices.includes(dto.index)) {
      throw new BadRequestException(
        `Invalid index "${dto.index}". Valid indices: ${validIndices.join(', ')}`
      );
    }

    const indexSuffix = dto.index as IndexName;

    // The actual document-fetching callback is deliberately empty here.
    // Other modules (employees, candidates, etc.) must register their own
    // reindex data providers via the SearchService.reindex() method.
    // This endpoint recreates the index structure when recreate=true.
    if (dto.recreate) {
      await this.searchService.deleteIndex(indexSuffix);
      await this.searchService.createIndex(indexSuffix);
      this.logger.log(`Recreated index "${dto.index}".`);
    }

    return {
      message: `Index "${dto.index}" ${dto.recreate ? 'recreated' : 'ready'}. Use module-specific reindex triggers to populate data.`,
      index: dto.index,
      recreated: dto.recreate ?? false,
    };
  }

  // ---------------------------------------------------------------------------
  // Admin: health
  // ---------------------------------------------------------------------------

  @Get('health')
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN')
  @ApiOperation({ summary: 'Elasticsearch cluster health (admin)' })
  async health() {
    const snapshot = await this.searchService.getHealthSnapshot();
    return snapshot;
  }
}
