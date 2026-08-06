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
import { ReportsService } from './reports.service';
import {
  CreateReportDto,
  UpdateReportDto,
  CreateScheduleDto,
  FilterReportDto,
  RunReportDto,
} from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AnalyticsAccessGuard } from '../../common/guards/analytics-access.guard';
import { AnalyticsFeatureAccess } from '../../common/decorators/analytics-feature.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Reports')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, AnalyticsAccessGuard)
@AnalyticsFeatureAccess('reports')
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN', 'FINANCE_ADMIN')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a custom saved report' })
  create(@Body() dto: CreateReportDto, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.create(dto, this.toActorContext(user));
  }

  @Get()
  @ApiOperation({ summary: 'Get all reports with filters' })
  findAll(@Query() filters: FilterReportDto, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.findAll(filters, this.toActorContext(user));
  }

  @Get('pre-built')
  @ApiOperation({ summary: 'Get list of pre-built report templates' })
  getPreBuiltReports() {
    return this.reportsService.getPreBuiltReports();
  }

  @Get('categories')
  @ApiOperation({ summary: 'Get report categories' })
  getCategories() {
    return this.reportsService.getReportCategories();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get report by ID' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.findOne(id, this.toActorContext(user));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update a saved report' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateReportDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reportsService.update(id, dto, this.toActorContext(user));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a saved report' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.remove(id, this.toActorContext(user));
  }

  @Post(':id/run')
  @ApiOperation({ summary: 'Run a report and get results' })
  runReport(
    @Param('id') id: string,
    @Body() dto: RunReportDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reportsService.runReport(id, dto, this.toActorContext(user));
  }

  @Post(':id/favorite')
  @ApiOperation({ summary: 'Toggle report favorite status' })
  toggleFavorite(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.toggleFavorite(id, this.toActorContext(user));
  }

  @Post('schedules')
  @ApiOperation({ summary: 'Create a report schedule' })
  createSchedule(@Body() dto: CreateScheduleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.createSchedule(dto, this.toActorContext(user));
  }

  @Get(':id/schedules')
  @ApiOperation({ summary: 'Get schedules for a report' })
  getSchedules(@Param('id') reportId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.getSchedules(reportId, this.toActorContext(user));
  }

  @Post('schedules/:scheduleId/toggle')
  @ApiOperation({ summary: 'Toggle a schedule active/inactive' })
  toggleSchedule(@Param('scheduleId') scheduleId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.toggleSchedule(scheduleId, this.toActorContext(user));
  }

  @Delete('schedules/:scheduleId')
  @ApiOperation({ summary: 'Delete a report schedule' })
  deleteSchedule(@Param('scheduleId') scheduleId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.deleteSchedule(scheduleId, this.toActorContext(user));
  }

  private toActorContext(user: AuthenticatedUser) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for report operations');
    }

    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for report operations');
    }

    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId,
      companyId,
      roleCode: role?.code ?? role?.name ?? null,
    };
  }
}
