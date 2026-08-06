import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ExitClearancesService } from './exit-clearances.service';
import { UpdateClearanceDto, AddClearanceItemDto, UpdateClearanceItemDto } from './dto';
import { ClearanceStatus, ClearanceDepartment } from '@prisma/client';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@ApiTags('Exit Clearances')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('exit-clearances')
export class ExitClearancesController {
  constructor(private readonly clearancesService: ExitClearancesService) {}

  @Get()
  @ApiOperation({ summary: 'Get all exit clearances' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('status') status?: ClearanceStatus,
    @Query('department') department?: ClearanceDepartment,
    @Query('resignationId') resignationId?: string
  ) {
    return this.clearancesService.findAll({
      skip: skip ? Number(skip) : undefined,
      take: take ? Number(take) : undefined,
      status,
      department,
      resignationId,
      companyId: resolveTenantScopeCompanyId(user),
    });
  }

  @Get('resignation/:resignationId')
  @ApiOperation({ summary: 'Get clearances for a resignation' })
  findByResignation(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.clearancesService.findByResignation(
      resignationId,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Get('resignation/:resignationId/summary')
  @ApiOperation({ summary: 'Get clearance summary for a resignation' })
  getClearanceSummary(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.clearancesService.getClearanceSummary(
      resignationId,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Get('department/:department/pending')
  @ApiOperation({ summary: 'Get pending clearances for a department' })
  getPendingClearancesForDepartment(
    @Param('department') department: ClearanceDepartment,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.clearancesService.getPendingClearancesForDepartment(
      department,
      resolveTenantScopeCompanyId(user),
      user?.role?.code
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get clearance by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.clearancesService.findOne(id, resolveTenantScopeCompanyId(user));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update clearance status' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClearanceDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.clearancesService.updateStatus(
      id,
      dto,
      user?.id ?? '',
      resolveTenantScopeCompanyId(user),
      user?.role?.code
    );
  }

  @Get(':id/items')
  @ApiOperation({ summary: 'Get structured items for a clearance' })
  getClearanceItems(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.clearancesService.getClearanceItems(id, resolveTenantScopeCompanyId(user));
  }

  @Post(':id/items')
  @ApiOperation({ summary: 'Add a structured item to a clearance' })
  addClearanceItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddClearanceItemDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.clearancesService.addClearanceItem(id, dto, resolveTenantScopeCompanyId(user));
  }

  @Put(':id/items/:itemId')
  @ApiOperation({ summary: 'Update a structured clearance item' })
  updateClearanceItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: UpdateClearanceItemDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.clearancesService.updateClearanceItem(
      id,
      itemId,
      dto,
      // Derive the completer from the authenticated user; never trust dto.completedById.
      user?.id,
      resolveTenantScopeCompanyId(user)
    );
  }
}
