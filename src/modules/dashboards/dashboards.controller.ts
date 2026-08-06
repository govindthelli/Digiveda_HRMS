import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DashboardsService } from './dashboards.service';
import {
  CreateDashboardDto,
  UpdateDashboardDto,
  CreateWidgetDto,
  UpdateWidgetDto,
  UpdateWidgetPositionsDto,
} from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AnalyticsAccessGuard } from '../../common/guards/analytics-access.guard';
import { AnalyticsFeatureAccess } from '../../common/decorators/analytics-feature.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Dashboards')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, AnalyticsAccessGuard)
@AnalyticsFeatureAccess('dashboards')
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN', 'FINANCE_ADMIN')
@Controller('dashboards')
export class DashboardsController {
  constructor(private readonly dashboardsService: DashboardsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a custom dashboard' })
  create(@Body() dto: CreateDashboardDto, @CurrentUser() user: AuthenticatedUser) {
    return this.dashboardsService.create(dto, this.toActorContext(user));
  }

  @Get()
  @ApiOperation({ summary: 'Get all dashboards for the company' })
  findAll(
    @Query('companyId') companyId: string,
    @Query('includeAllCompany') includeAllCompany: string | boolean | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.dashboardsService.findAll(
      companyId,
      this.toActorContext(user),
      this.parseBoolean(includeAllCompany)
    );
  }

  @Get('widget-catalog')
  @ApiOperation({ summary: 'Get available widget types and data sources' })
  getWidgetCatalog() {
    return this.dashboardsService.getWidgetCatalog();
  }

  @Get('widget-data')
  @ApiOperation({ summary: 'Resolve a widget data source to real, company-scoped values' })
  getWidgetData(
    @Query('dataSource') dataSource: string,
    @Query('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.dashboardsService.resolveWidgetData(
      dataSource,
      this.toActorContext(user),
      companyId
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get dashboard by ID with widgets' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.dashboardsService.findOne(id, this.toActorContext(user));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update a dashboard' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateDashboardDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.dashboardsService.update(id, dto, this.toActorContext(user));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a dashboard' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.dashboardsService.remove(id, this.toActorContext(user));
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: 'Duplicate a dashboard' })
  duplicate(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.dashboardsService.duplicate(id, this.toActorContext(user));
  }

  @Post('widgets')
  @ApiOperation({ summary: 'Add a widget to a dashboard' })
  addWidget(@Body() dto: CreateWidgetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.dashboardsService.addWidget(dto, this.toActorContext(user));
  }

  @Put('widgets/:widgetId')
  @ApiOperation({ summary: 'Update a widget' })
  updateWidget(
    @Param('widgetId') widgetId: string,
    @Body() dto: UpdateWidgetDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.dashboardsService.updateWidget(widgetId, dto, this.toActorContext(user));
  }

  @Delete('widgets/:widgetId')
  @ApiOperation({ summary: 'Remove a widget' })
  removeWidget(@Param('widgetId') widgetId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.dashboardsService.removeWidget(widgetId, this.toActorContext(user));
  }

  @Put(':id/widget-positions')
  @ApiOperation({ summary: 'Update widget positions in a dashboard' })
  updatePositions(
    @Param('id') dashboardId: string,
    @Body() body: UpdateWidgetPositionsDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.dashboardsService.updateWidgetPositions(
      dashboardId,
      body.positions,
      this.toActorContext(user)
    );
  }

  private toActorContext(user: AuthenticatedUser) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for dashboard operations');
    }

    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for dashboard operations');
    }

    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId,
      companyId,
      roleCode: role?.code ?? role?.name ?? null,
    };
  }

  private parseBoolean(value: string | boolean | undefined) {
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value !== 'string') {
      return false;
    }
    return ['true', '1', 'yes'].includes(value.trim().toLowerCase());
  }
}
