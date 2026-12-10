import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { Public } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { InterviewsService } from './interviews.service';
import {
  CreateInterviewDto,
  FilterInterviewsDto,
  RescheduleInterviewDto,
  SelfScheduleInterviewDto,
  SendInterviewTestEmailDto,
  SetTrainingStatusDto,
  SubmitFeedbackDto,
  UpdateInterviewDto,
} from './dto';

const INTERVIEW_ADMIN_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER'] as const;
const INTERVIEW_ACCESS_ROLES = [...INTERVIEW_ADMIN_ROLES, 'EMPLOYEE'] as const;

@ApiTags('Interviews')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('interviews')
export class InterviewsController {
  constructor(private readonly interviewsService: InterviewsService) {}

  @Post()
  @Roles(...INTERVIEW_ADMIN_ROLES)
  @ApiOperation({ summary: 'Schedule a new interview' })
  @ApiResponse({ status: 201, description: 'Interview scheduled successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Body() dto: CreateInterviewDto, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.create(dto, user);
  }

  @Post('test-email')
  @Roles(...INTERVIEW_ADMIN_ROLES)
  @ApiOperation({
    summary: 'Send a sample interview notification email (SMTP / template smoke test)',
  })
  sendTestEmail(@Body() dto: SendInterviewTestEmailDto, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.sendTestInterviewEmail(dto, user);
  }

  @Get()
  @Roles(...INTERVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get interviews in the actor scope' })
  @ApiResponse({ status: 200, description: 'List of interviews returned successfully' })
  findAll(@Query() filters: FilterInterviewsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.findAll(filters, user);
  }

  @Get('self-schedule/:token/availability')
  @Public()
  @ApiOperation({ summary: 'List open interview slots for a self-schedule token' })
  getPublicSelfScheduleAvailability(@Param('token') token: string) {
    return this.interviewsService.getPublicSelfScheduleAvailability(token);
  }

  @Get('self-schedule/:token')
  @Public()
  @ApiOperation({ summary: 'Validate a candidate self-schedule token' })
  getPublicSelfSchedule(@Param('token') token: string) {
    return this.interviewsService.getPublicSelfSchedule(token);
  }

  @Get(':id')
  @Roles(...INTERVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get an interview by ID' })
  @ApiResponse({ status: 200, description: 'Interview returned successfully' })
  @ApiResponse({ status: 404, description: 'Interview not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.findOne(id, user);
  }

  @Patch(':id')
  @Roles(...INTERVIEW_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update an interview' })
  @ApiResponse({ status: 200, description: 'Interview updated successfully' })
  @ApiResponse({ status: 404, description: 'Interview not found' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateInterviewDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.update(id, dto, user);
  }

  @Post(':id/feedback')
  @Roles(...INTERVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Submit feedback for an interview' })
  @ApiResponse({ status: 200, description: 'Interview feedback submitted successfully' })
  @ApiResponse({ status: 404, description: 'Interview not found' })
  submitFeedback(
    @Param('id') id: string,
    @Body() dto: SubmitFeedbackDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.submitFeedback(id, dto, user);
  }

  @Post(':id/cancel')
  @Roles(...INTERVIEW_ADMIN_ROLES)
  @ApiOperation({ summary: 'Cancel an interview' })
  @ApiResponse({ status: 200, description: 'Interview cancelled successfully' })
  @ApiResponse({ status: 404, description: 'Interview not found' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.cancel(id, user);
  }

  @Post(':id/no-show')
  @Roles(...INTERVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Mark an interview as no-show' })
  @ApiResponse({ status: 200, description: 'Interview marked as no-show successfully' })
  @ApiResponse({ status: 404, description: 'Interview not found' })
  markNoShow(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.markNoShow(id, user);
  }

  @Post(':id/reschedule')
  @Roles(...INTERVIEW_ADMIN_ROLES)
  @ApiOperation({ summary: 'Reschedule an interview' })
  @ApiResponse({ status: 200, description: 'Interview rescheduled successfully' })
  @ApiResponse({ status: 404, description: 'Interview not found' })
  reschedule(
    @Param('id') id: string,
    @Body() dto: RescheduleInterviewDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.reschedule(id, dto.scheduledAt, dto.remarks, user);
  }

  @Post(':id/reminder')
  @Roles(...INTERVIEW_ADMIN_ROLES)
  @ApiOperation({ summary: 'Send reminder notifications for interview' })
  @ApiResponse({ status: 200, description: 'Interview reminders sent successfully' })
  sendReminder(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.sendReminder(id, user);
  }

  @Post('self-schedule')
  @Public()
  @ApiOperation({ summary: 'Candidate self-scheduling endpoint using secure token' })
  @ApiResponse({ status: 200, description: 'Interview self-scheduled successfully' })
  selfSchedule(@Body() dto: SelfScheduleInterviewDto) {
    return this.interviewsService.selfSchedule(dto);
  }

  @Get('availability/:interviewerId')
  @Roles(...INTERVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get interviewer availability and busy slots' })
  getInterviewerAvailability(
    @Param('interviewerId') interviewerId: string,
    @Query('fromDate') fromDate: string | undefined,
    @Query('toDate') toDate: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.getInterviewerAvailability(interviewerId, fromDate, toDate, user);
  }

  @Get('panel/stats')
  @Roles(...INTERVIEW_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get panel workload and interview statistics' })
  getPanelStats(
    @Query('companyId') companyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.getPanelStatistics(companyId, user);
  }

  @Post(':id/training-status')
  @Roles(...INTERVIEW_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update interviewer training verification for panel quality tracking' })
  setTrainingStatus(
    @Param('id') id: string,
    @Body() dto: SetTrainingStatusDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.setInterviewerTrainingVerified(id, Boolean(dto.verified), user);
  }
}
