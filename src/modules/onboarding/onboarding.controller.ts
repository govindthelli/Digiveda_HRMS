import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  Req,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import type { Request } from 'express';
import { OnboardingActorContext, OnboardingService } from './onboarding.service';
import {
  StartOnboardingDto,
  UpdateOnboardingDto,
  UpdateJoiningDto,
  UpdateOnboardingTaskDto,
  SubmitDocumentDto,
  VerifyDocumentDto,
  AssignBuddyDto,
  AcknowledgePolicyDto,
  SubmitOnboardingFormDto,
  ApproveOnboardingFormDto,
  SendReminderDto,
  EscalateOverdueDto,
  UpsertOnboardingMilestoneDto,
  SubmitOnboardingFeedbackDto,
  CreatePreBoardingPortalTokenDto,
  UpsertNdaWorkflowDto,
  AcceptNdaWorkflowDto,
  CreateSafetyTrainingDto,
  CompleteSafetyTrainingDto,
  CreateWelcomeKitDto,
  UpdateWelcomeKitStatusDto,
  CreateProvisioningRequestDto,
  UpdateProvisioningRequestStatusDto,
  RunProvisioningAutomationDto,
  CreateOfficeTourDto,
  UpdateOfficeTourDto,
  CompleteOfficeTourDto,
  CreateLearningModuleDto,
  UpdateLearningModuleDto,
  CompleteLearningModuleDto,
  CreateMeetGreetDto,
  UpdateMeetGreetDto,
  CompleteMeetGreetDto,
} from './dto';
import { OnboardingStatus } from '@prisma/client';
import { CurrentUser, Public, RequirePermission, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Onboarding')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Post()
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Start onboarding for an employee' })
  start(@Body() dto: StartOnboardingDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.onboardingService.startOnboarding(dto, this.toActorContext(user));
  }

  @Get()
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all onboarding records' })
  findAll(
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('status') status?: OnboardingStatus,
    @Query('search') search?: string,
    @Query('companyId') requestedCompanyId?: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.findAll({
      skip: this.readSkip(skip),
      take: this.readTake(take),
      status,
      search,
      companyId: this.resolveCompanyId(requestedCompanyId, user ?? null),
    });
  }

  @Get('dashboard/stats')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get onboarding dashboard statistics' })
  getDashboardStats(
    @Query('companyId') requestedCompanyId: string | undefined,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getDashboardStats(
      this.resolveCompanyId(requestedCompanyId, user ?? null)
    );
  }

  @Post(':id/preboarding-token')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a tokenized public pre-boarding portal link' })
  createPreBoardingPortalToken(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePreBoardingPortalTokenDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.createPreBoardingPortalToken(
      id,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Get('preboarding/:token')
  @Public()
  @ApiOperation({ summary: 'Get public pre-boarding portal by token' })
  getPublicPreBoardingPortal(@Param('token') token: string) {
    return this.onboardingService.getPublicPreBoardingPortal(token);
  }

  @Post('preboarding/:token/documents')
  @Public()
  @ApiOperation({ summary: 'Submit a pre-boarding document through the public portal' })
  submitPublicPreBoardingDocument(@Param('token') token: string, @Body() dto: SubmitDocumentDto) {
    return this.onboardingService.submitPublicPreBoardingDocument(token, dto);
  }

  @Post('preboarding/:token/policies/acknowledge')
  @Public()
  @ApiOperation({ summary: 'Acknowledge a pre-boarding policy through the public portal' })
  acknowledgePublicPreBoardingPolicy(
    @Param('token') token: string,
    @Body() dto: AcknowledgePolicyDto
  ) {
    return this.onboardingService.acknowledgePublicPreBoardingPolicy(token, dto);
  }

  @Post('preboarding/:token/forms')
  @Public()
  @ApiOperation({ summary: 'Submit a pre-boarding form through the public portal' })
  submitPublicPreBoardingForm(@Param('token') token: string, @Body() dto: SubmitOnboardingFormDto) {
    return this.onboardingService.submitPublicPreBoardingForm(token, dto);
  }

  @Patch('preboarding/:token/nda/accept')
  @Public()
  @ApiOperation({ summary: 'Accept or decline the NDA through the public pre-boarding portal' })
  acceptPublicNdaWorkflow(
    @Param('token') token: string,
    @Body() dto: AcceptNdaWorkflowDto,
    @Req() request: Request
  ) {
    return this.onboardingService.acceptPublicNdaWorkflow(
      token,
      dto,
      this.toPublicPortalRequestMeta(request)
    );
  }

  @Patch('preboarding/:token/safety-trainings/:trainingId/complete')
  @Public()
  @ApiOperation({ summary: 'Complete a safety training item through the public portal' })
  completePublicSafetyTraining(
    @Param('token') token: string,
    @Param('trainingId', ParseUUIDPipe) trainingId: string,
    @Body() dto: CompleteSafetyTrainingDto
  ) {
    return this.onboardingService.completePublicSafetyTraining(token, trainingId, dto);
  }

  @Patch('preboarding/:token/welcome-kits/:kitId/acknowledge')
  @Public()
  @ApiOperation({ summary: 'Acknowledge welcome kit receipt through the public portal' })
  acknowledgePublicWelcomeKit(
    @Param('token') token: string,
    @Param('kitId', ParseUUIDPipe) kitId: string,
    @Body() dto: UpdateWelcomeKitStatusDto
  ) {
    return this.onboardingService.acknowledgePublicWelcomeKit(token, kitId, dto);
  }

  @Get('employee/:employeeId')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get onboarding by employee ID' })
  findByEmployee(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.findByEmployee(employeeId, this.toActorContext(user ?? null));
  }

  @Get(':id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get onboarding by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user?: AuthenticatedUser | null) {
    return this.onboardingService.findOne(id, this.toActorContext(user ?? null));
  }

  @Put(':id')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update onboarding' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOnboardingDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.update(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/joining')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('onboarding.task.assign')
  @ApiOperation({ summary: 'Change the joining date or mark no-show / stopped' })
  updateJoining(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateJoiningDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.updateJoining(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/complete')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark onboarding as complete' })
  complete(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user?: AuthenticatedUser | null) {
    return this.onboardingService.complete(id, this.toActorContext(user ?? null));
  }

  @Get(':id/day-one')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get NDA, safety training, welcome kit, and provisioning checklist' })
  getDayOneChecklist(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getDayOneChecklist(id, this.toActorContext(user ?? null));
  }

  @Put(':id/nda')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update onboarding NDA workflow' })
  upsertNdaWorkflow(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertNdaWorkflowDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.upsertNdaWorkflow(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/nda/accept')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Accept or decline onboarding NDA workflow' })
  acceptNdaWorkflow(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptNdaWorkflowDto,
    @Req() request: Request,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.acceptNdaWorkflow(
      id,
      dto,
      this.toActorContext(user ?? null),
      this.toPublicPortalRequestMeta(request)
    );
  }

  @Post(':id/safety-trainings')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update a required safety training item' })
  createSafetyTraining(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSafetyTrainingDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.createSafetyTraining(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/safety-trainings/:trainingId/complete')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Complete a safety training item' })
  completeSafetyTraining(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('trainingId', ParseUUIDPipe) trainingId: string,
    @Body() dto: CompleteSafetyTrainingDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.completeSafetyTraining(
      id,
      trainingId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Post(':id/welcome-kits')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update welcome kit tracking' })
  createWelcomeKit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateWelcomeKitDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.createWelcomeKit(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/welcome-kits/:kitId/status')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update welcome kit delivery or acknowledgement status' })
  updateWelcomeKitStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kitId', ParseUUIDPipe) kitId: string,
    @Body() dto: UpdateWelcomeKitStatusDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.updateWelcomeKitStatus(
      id,
      kitId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Post(':id/provisioning')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update a system access provisioning request' })
  createProvisioningRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateProvisioningRequestDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.createProvisioningRequest(
      id,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Post(':id/provisioning/run')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({
    summary: 'Record system access provisioning requests as IN_PROGRESS (manual tracking)',
    description:
      'Records provisioning requests and marks them IN_PROGRESS for manual tracking. ' +
      'This does not dispatch to an external provisioning system; operators must resolve ' +
      'each request via the status endpoint. Automated worker integration is pending.',
  })
  runProvisioningAutomation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RunProvisioningAutomationDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.runProvisioningAutomation(
      id,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Patch(':id/provisioning/:requestId/status')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a system access provisioning request status' })
  updateProvisioningRequestStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: UpdateProvisioningRequestStatusDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.updateProvisioningRequestStatus(
      id,
      requestId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Post(':id/office-tours')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create an office tour for an onboarding journey' })
  createOfficeTour(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateOfficeTourDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.createOfficeTour(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/office-tours/:tourId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update or schedule an office tour' })
  updateOfficeTour(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tourId', ParseUUIDPipe) tourId: string,
    @Body() dto: UpdateOfficeTourDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.updateOfficeTour(
      id,
      tourId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Patch(':id/office-tours/:tourId/complete')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark an office tour as completed' })
  completeOfficeTour(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tourId', ParseUUIDPipe) tourId: string,
    @Body() dto: CompleteOfficeTourDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.completeOfficeTour(
      id,
      tourId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Post(':id/learning-modules')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update a learning module for an onboarding journey' })
  createLearningModule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateLearningModuleDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.createLearningModule(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/learning-modules/:moduleId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a learning module' })
  updateLearningModule(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('moduleId', ParseUUIDPipe) moduleId: string,
    @Body() dto: UpdateLearningModuleDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.updateLearningModule(
      id,
      moduleId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Patch(':id/learning-modules/:moduleId/complete')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark a learning module as completed' })
  completeLearningModule(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('moduleId', ParseUUIDPipe) moduleId: string,
    @Body() dto: CompleteLearningModuleDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.completeLearningModule(
      id,
      moduleId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Post(':id/meet-greets')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a meet & greet session for an onboarding journey' })
  createMeetGreet(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateMeetGreetDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.createMeetGreet(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/meet-greets/:meetGreetId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update or schedule a meet & greet session' })
  updateMeetGreet(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('meetGreetId', ParseUUIDPipe) meetGreetId: string,
    @Body() dto: UpdateMeetGreetDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.updateMeetGreet(
      id,
      meetGreetId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Patch(':id/meet-greets/:meetGreetId/complete')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark a meet & greet session as completed' })
  completeMeetGreet(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('meetGreetId', ParseUUIDPipe) meetGreetId: string,
    @Body() dto: CompleteMeetGreetDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.completeMeetGreet(
      id,
      meetGreetId,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Put(':id/tasks/:taskId')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update an onboarding task' })
  updateTask(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: UpdateOnboardingTaskDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.updateTask(id, taskId, dto, this.toActorContext(user ?? null));
  }

  @Post(':id/documents')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit a document' })
  submitDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitDocumentDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.submitDocument(id, dto, this.toActorContext(user ?? null));
  }

  @Patch(':id/documents/:documentId/verify')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Verify a document' })
  verifyDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: VerifyDocumentDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.onboardingService.verifyDocument(
      id,
      documentId,
      dto.verified,
      dto.remarks,
      this.actorEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get(':id/tasks/overdue')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get overdue onboarding tasks' })
  getOverdueTasks(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getOverdueTasks(id, this.toActorContext(user ?? null));
  }

  @Post(':id/reminders/pending-documents')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Send reminders for pending document submission/verification' })
  sendPendingDocumentReminders(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendReminderDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.sendPendingDocumentReminders(
      id,
      dto,
      this.toActorContext(user ?? null)
    );
  }

  @Post(':id/welcome-message')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Send day-one/pre-boarding welcome message' })
  sendWelcomeMessage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendReminderDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.sendWelcomeMessage(id, dto, this.toActorContext(user ?? null));
  }

  @Post(':id/escalations/overdue')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Escalate overdue onboarding tasks' })
  escalateOverdueTasks(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EscalateOverdueDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.escalateOverdueTasks(id, dto, this.toActorContext(user ?? null));
  }

  @Get(':id/escalations')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get onboarding escalations' })
  getEscalations(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getEscalations(id, this.toActorContext(user ?? null));
  }

  @Patch('escalations/:escalationId/resolve')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Resolve an onboarding escalation' })
  resolveEscalation(
    @Param('escalationId', ParseUUIDPipe) escalationId: string,
    @Body() payload: { resolutionNotes?: string },
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.resolveEscalation(
      escalationId,
      payload?.resolutionNotes,
      this.toActorContext(user ?? null)
    );
  }

  @Post(':id/policies/acknowledge')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Acknowledge onboarding policy' })
  acknowledgePolicy(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcknowledgePolicyDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.onboardingService.acknowledgePolicy(
      id,
      dto,
      this.actorEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get(':id/policies')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get onboarding policy acknowledgments' })
  getPolicyAcknowledgments(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getPolicyAcknowledgments(id, this.toActorContext(user ?? null));
  }

  @Post(':id/forms')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit pre-joining form' })
  submitForm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitOnboardingFormDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.onboardingService.submitForm(
      id,
      dto,
      this.actorEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get(':id/forms')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get pre-joining forms' })
  getForms(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user?: AuthenticatedUser | null) {
    return this.onboardingService.getForms(id, this.toActorContext(user ?? null));
  }

  @Patch(':id/forms/:formId/approve')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve or reject submitted onboarding form' })
  approveForm(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('formId', ParseUUIDPipe) formId: string,
    @Body() dto: ApproveOnboardingFormDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.onboardingService.approveForm(
      id,
      formId,
      dto,
      this.actorEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Put(':id/milestones')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update 30-60-90 milestone' })
  upsertMilestone(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertOnboardingMilestoneDto,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.upsertMilestone(id, dto, this.toActorContext(user ?? null));
  }

  @Get(':id/milestones')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get 30-60-90 onboarding milestones' })
  getMilestones(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getMilestones(id, this.toActorContext(user ?? null));
  }

  @Post(':id/feedback')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit onboarding feedback' })
  submitFeedback(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitOnboardingFeedbackDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.onboardingService.submitFeedback(
      id,
      dto,
      this.actorEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get(':id/feedback')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get onboarding feedback entries' })
  getFeedback(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getFeedback(id, this.toActorContext(user ?? null));
  }

  // Buddy Assignment Endpoints
  @Post('buddy/assign')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('onboarding.task.assign')
  @ApiOperation({ summary: 'Assign a buddy to an employee' })
  assignBuddy(@Body() dto: AssignBuddyDto, @CurrentUser() user?: AuthenticatedUser | null) {
    return this.onboardingService.assignBuddy(
      dto.employeeId,
      dto.buddyId,
      dto.notes,
      this.toActorContext(user ?? null)
    );
  }

  @Get('buddy/employee/:employeeId')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get buddy assignment for an employee' })
  getBuddyAssignment(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getBuddyAssignment(employeeId, this.toActorContext(user ?? null));
  }

  @Patch('buddy/:id/end')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'End a buddy assignment' })
  endBuddyAssignment(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.endBuddyAssignment(id, this.toActorContext(user ?? null));
  }

  @Get('buddy/my-buddies/:buddyId')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get employees assigned to a buddy' })
  getMyBuddies(
    @Param('buddyId', ParseUUIDPipe) buddyId: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.onboardingService.getMyBuddies(buddyId, this.toActorContext(user ?? null));
  }

  private resolveCompanyId(
    explicitCompanyId: string | undefined,
    user: AuthenticatedUser | null
  ): string {
    const requestedCompanyId = String(explicitCompanyId || '').trim();
    const actorCompanyId = String(user?.employee?.companyId || user?.companyId || '').trim();

    // Platform-global only (tenant-unbound). A tenant-bound SUPER_ADMIN must NOT widen scope
    // to a caller-supplied companyId — it is pinned to its own tenant below (cross-tenant
    // hardening, consistent with jwt.strategy/admin-config). user.isSuperAdmin is gated on
    // companyId===null. This does not affect the actor-context isSuperAdmin passed to services.
    if (user?.isSuperAdmin === true) {
      if (requestedCompanyId) {
        return requestedCompanyId;
      }
      if (actorCompanyId) {
        return actorCompanyId;
      }
      throw new BadRequestException('companyId is required');
    }

    if (!actorCompanyId) {
      throw new BadRequestException('Company context is required for this operation');
    }

    if (requestedCompanyId && requestedCompanyId !== actorCompanyId) {
      throw new BadRequestException('companyId does not match your company context');
    }

    return actorCompanyId;
  }

  private actorEmployeeId(user?: AuthenticatedUser | null): string | undefined {
    const employeeId = String(user?.employee?.id || '').trim();
    return employeeId || undefined;
  }

  private roleCodeFor(user?: AuthenticatedUser | null): string | null {
    const roleCode = String(user?.role?.code || user?.role?.name || '')
      .trim()
      .toUpperCase();
    return roleCode || null;
  }

  private isSuperAdmin(user?: AuthenticatedUser | null): boolean {
    return user?.isSuperAdmin === true || this.roleCodeFor(user) === 'SUPER_ADMIN';
  }

  private toPublicPortalRequestMeta(request: Request) {
    const forwardedFor = request.headers['x-forwarded-for'];
    const ipAddress =
      typeof forwardedFor === 'string'
        ? forwardedFor.split(',')[0]?.trim()
        : Array.isArray(forwardedFor)
          ? forwardedFor[0]?.split(',')[0]?.trim()
          : request.ip;
    const userAgentHeader = request.headers['user-agent'];
    const userAgent = Array.isArray(userAgentHeader) ? userAgentHeader[0] : userAgentHeader;

    return {
      ipAddress: ipAddress || undefined,
      userAgent: userAgent || undefined,
    };
  }

  private toActorContext(user?: AuthenticatedUser | null): OnboardingActorContext {
    return {
      companyId: String(user?.employee?.companyId || user?.companyId || '').trim() || undefined,
      employeeId: this.actorEmployeeId(user),
      roleCode: this.roleCodeFor(user),
      isSuperAdmin: this.isSuperAdmin(user),
    };
  }

  private readTake(value: number | string | undefined): number {
    const parsed = Math.floor(Number(value));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return 20;
    }
    return Math.min(parsed, 100);
  }

  private readSkip(value: number | string | undefined): number {
    const parsed = Math.floor(Number(value));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return 0;
    }
    return parsed;
  }
}
