import { Controller, Get, Post, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { JobApplicationsService } from './job-applications.service';
import {
  BulkUpdateApplicationStageDto,
  CreateJobApplicationDto,
  RejectApplicationDto,
  ScoreApplicationDto,
  FilterApplicationsDto,
  UpdateApplicationStageDto,
  UpsertRecruitmentStageConfigDto,
  UpsertScreeningQuestionsDto,
} from './dto';

@ApiTags('Job Applications')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('job-applications')
export class JobApplicationsController {
  constructor(private readonly jobApplicationsService: JobApplicationsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new job application' })
  @ApiResponse({ status: 201, description: 'Job application created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Body() dto: CreateJobApplicationDto) {
    return this.jobApplicationsService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all job applications' })
  @ApiResponse({ status: 200, description: 'List of job applications returned successfully' })
  findAll(@Query() filters: FilterApplicationsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.jobApplicationsService.findAll(filters, user);
  }

  @Get('calendar')
  @ApiOperation({ summary: 'Get application interview calendar view' })
  getCalendar(
    @CurrentUser() user: AuthenticatedUser,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('requisitionId') requisitionId?: string
  ) {
    return this.jobApplicationsService.getCalendarView(fromDate, toDate, requisitionId, user);
  }

  @Get('requisition/:requisitionId/kanban')
  @ApiOperation({ summary: 'Get applications for a requisition grouped by stage (kanban view)' })
  @ApiResponse({ status: 200, description: 'Kanban view of applications returned successfully' })
  findByRequisitionKanban(
    @Param('requisitionId') requisitionId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.jobApplicationsService.findByRequisitionGroupedByStage(requisitionId, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a job application by ID' })
  @ApiResponse({ status: 200, description: 'Job application returned successfully' })
  @ApiResponse({ status: 404, description: 'Job application not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.jobApplicationsService.findOne(id, user);
  }

  @Patch(':id/stage')
  @ApiOperation({ summary: 'Update the stage of a job application' })
  @ApiResponse({ status: 200, description: 'Application stage updated successfully' })
  @ApiResponse({ status: 404, description: 'Job application not found' })
  updateStage(
    @Param('id') id: string,
    @Body() dto: UpdateApplicationStageDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.jobApplicationsService.updateStage(id, dto, user);
  }

  @Patch('bulk-stage')
  @ApiOperation({ summary: 'Bulk update stage for multiple applications' })
  bulkUpdateStage(
    @Body() dto: BulkUpdateApplicationStageDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.jobApplicationsService.bulkUpdateStage(dto, user);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject a job application' })
  @ApiResponse({ status: 200, description: 'Job application rejected successfully' })
  @ApiResponse({ status: 404, description: 'Job application not found' })
  reject(
    @Param('id') id: string,
    @Body() dto: RejectApplicationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.jobApplicationsService.reject(id, dto.reason, user);
  }

  @Post(':id/withdraw')
  @ApiOperation({ summary: 'Withdraw a job application' })
  @ApiResponse({ status: 200, description: 'Job application withdrawn successfully' })
  @ApiResponse({ status: 404, description: 'Job application not found' })
  withdraw(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.jobApplicationsService.withdraw(id, user);
  }

  @Patch(':id/score')
  @ApiOperation({ summary: 'Update the screening score of a job application' })
  @ApiResponse({ status: 200, description: 'Application screening score updated successfully' })
  @ApiResponse({ status: 404, description: 'Job application not found' })
  updateScore(
    @Param('id') id: string,
    @Body() dto: ScoreApplicationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.jobApplicationsService.updateScore(id, dto.screeningScore, user);
  }

  @Get('requisition/:requisitionId/screening-questions')
  @ApiOperation({ summary: 'Get screening/knockout questions for requisition' })
  getScreeningQuestions(@Param('requisitionId') requisitionId: string) {
    return this.jobApplicationsService.getScreeningQuestions(requisitionId);
  }

  @Post('requisition/:requisitionId/screening-questions')
  @ApiOperation({ summary: 'Configure screening/knockout questions for requisition' })
  upsertScreeningQuestions(
    @Param('requisitionId') requisitionId: string,
    @Body() dto: UpsertScreeningQuestionsDto
  ) {
    return this.jobApplicationsService.upsertScreeningQuestions(requisitionId, dto.questions);
  }

  @Get('stage-config/:companyId')
  @ApiOperation({ summary: 'Get recruitment pipeline stage configuration for company' })
  getStageConfig(@Param('companyId') companyId: string) {
    return this.jobApplicationsService.getStageConfig(companyId);
  }

  @Post('stage-config')
  @ApiOperation({ summary: 'Upsert recruitment pipeline stage configuration for company' })
  upsertStageConfig(@Body() dto: UpsertRecruitmentStageConfigDto) {
    return this.jobApplicationsService.upsertStageConfig(dto);
  }
}
