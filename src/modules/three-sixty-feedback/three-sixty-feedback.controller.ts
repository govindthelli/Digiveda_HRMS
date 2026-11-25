import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ThreeSixtyFeedbackService } from './three-sixty-feedback.service';
import {
  ApproveParticipantDto,
  CreateCycleDto,
  CreateQuestionBankItemDto,
  CreateRequestDto,
  EnrollSubjectsDto,
  GenerateGapAnalysisDto,
  NominateParticipantDto,
  SubmitResponseDto,
  UpdateQuestionBankItemDto,
} from './dto';
import { CurrentUser, RequirePermission } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const FEEDBACK_360_ADMIN_ROLES = [
  'MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
  'ADMIN',
] as const;
const FEEDBACK_360_ACCESS_ROLES = ['EMPLOYEE', ...FEEDBACK_360_ADMIN_ROLES] as const;
// HR roles that may approve any participant regardless of reporting line.
const FEEDBACK_360_HR_ADMIN_ROLES = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN'];

@ApiTags('360 Feedback')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...FEEDBACK_360_ADMIN_ROLES)
@Controller('360-feedback')
export class ThreeSixtyFeedbackController {
  constructor(private readonly service: ThreeSixtyFeedbackService) {}

  private resolveEmployeeActorId(user: AuthenticatedUser | null, explicitEmployeeId?: string) {
    const resolved = (user?.employee?.id as string | undefined) || explicitEmployeeId;
    if (!resolved) {
      throw new BadRequestException('employeeId is required');
    }
    return resolved;
  }

  private viewerIsHrAdmin(user: AuthenticatedUser | null) {
    const roleCodes = [
      user?.role?.code,
      (user as { roleCode?: string } | null)?.roleCode,
      ...(Array.isArray((user as { roles?: Array<{ code?: string } | string> } | null)?.roles)
        ? ((user as { roles?: Array<{ code?: string } | string> }).roles || []).map(role =>
            typeof role === 'string' ? role : role.code
          )
        : []),
    ]
      .filter(Boolean)
      .map(role => String(role).trim().toUpperCase());
    return roleCodes.some(code => FEEDBACK_360_HR_ADMIN_ROLES.includes(code));
  }

  @Get('question-bank')
  @ApiOperation({ summary: 'List managed 360 feedback question bank items' })
  @ApiResponse({ status: 200, description: 'Question bank items retrieved successfully' })
  listQuestionBank(@Query('activeOnly') activeOnly?: string) {
    return this.service.listQuestionBank(activeOnly !== 'false');
  }

  @Post('question-bank')
  @ApiOperation({ summary: 'Create a managed 360 feedback question bank item' })
  @ApiResponse({ status: 201, description: 'Question bank item created successfully' })
  createQuestionBankItem(
    @Body() dto: CreateQuestionBankItemDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.createQuestionBankItem(user?.employee?.id, dto);
  }

  @Patch('question-bank/:id')
  @ApiOperation({ summary: 'Update a managed 360 feedback question bank item' })
  @ApiResponse({ status: 200, description: 'Question bank item updated successfully' })
  updateQuestionBankItem(@Param('id') id: string, @Body() dto: UpdateQuestionBankItemDto) {
    return this.service.updateQuestionBankItem(id, dto);
  }

  // Cycles
  @Post('cycles')
  @ApiOperation({ summary: 'Create a new 360 feedback cycle' })
  @ApiResponse({ status: 201, description: '360 feedback cycle created successfully' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  createCycle(@Body() dto: CreateCycleDto) {
    return this.service.createCycle(dto);
  }

  @Get('cycles')
  @ApiOperation({ summary: 'Get all 360 feedback cycles' })
  @ApiResponse({ status: 200, description: 'Cycles retrieved successfully' })
  findAllCycles(@CurrentUser() user: AuthenticatedUser | null, @Query('year') year?: string) {
    return this.service.findAllCycles(
      year ? parseInt(year) : undefined,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('cycles/:id')
  @ApiOperation({ summary: 'Get a 360 feedback cycle by ID' })
  @ApiResponse({ status: 200, description: 'Cycle retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Cycle not found' })
  findCycle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.service.findCycle(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch('cycles/:id/complete')
  @ApiOperation({ summary: 'Complete (close) a 360 feedback cycle' })
  @ApiResponse({ status: 200, description: 'Cycle completed successfully' })
  @ApiResponse({ status: 404, description: 'Cycle not found' })
  completeCycle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.service.completeCycle(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch('cycles/:id/reopen')
  @ApiOperation({ summary: 'Reopen a completed 360 feedback cycle' })
  @ApiResponse({ status: 200, description: 'Cycle reopened successfully' })
  @ApiResponse({ status: 404, description: 'Cycle not found' })
  reopenCycle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.service.reopenCycle(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get('cycles/:cycleId/question-bank')
  @Roles(...FEEDBACK_360_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get question bank for a 360 feedback cycle' })
  @ApiResponse({ status: 200, description: 'Question bank retrieved successfully' })
  getQuestionBank(@Param('cycleId') cycleId: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.service.getQuestionBank(cycleId, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get('cycles/:cycleId/gap-analysis/:employeeId')
  @Roles(...FEEDBACK_360_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get persisted 360 competency gap analysis for an employee' })
  @ApiResponse({ status: 200, description: 'Gap analysis retrieved successfully' })
  getGapAnalysis(
    @Param('cycleId') cycleId: string,
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.getStoredGapAnalysis(
      cycleId,
      employeeId,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        actorEmployeeId: user?.employee?.id as string | undefined,
        actorIsHrAdmin: this.viewerIsHrAdmin(user),
      }
    );
  }

  @Post('cycles/:cycleId/gap-analysis/:employeeId')
  @ApiOperation({ summary: 'Generate and persist 360 competency gap analysis for an employee' })
  @ApiResponse({ status: 201, description: 'Gap analysis generated successfully' })
  generateGapAnalysis(
    @Param('cycleId') cycleId: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: GenerateGapAnalysisDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.generateGapAnalysis(
      cycleId,
      employeeId,
      user?.employee?.id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        actorEmployeeId: user?.employee?.id as string | undefined,
        actorIsHrAdmin: this.viewerIsHrAdmin(user),
      }
    );
  }

  // Requests
  @Post('cycles/:cycleId/enroll')
  @ApiOperation({
    summary:
      'Enroll subjects in a 360 cycle and auto-assign self, manager, and optional direct reports',
  })
  @ApiResponse({ status: 201, description: 'Subjects enrolled successfully' })
  enrollSubjects(
    @Param('cycleId') cycleId: string,
    @Body() dto: EnrollSubjectsDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.enrollSubjects(
      cycleId,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post('cycles/:cycleId/requests')
  @RequirePermission('performance.360.request')
  @ApiOperation({ summary: 'Create a feedback request in a cycle' })
  @ApiResponse({ status: 201, description: 'Feedback request created successfully' })
  @ApiResponse({ status: 404, description: 'Cycle not found' })
  createRequest(
    @Param('cycleId') cycleId: string,
    @Body() dto: CreateRequestDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.createRequest(cycleId, dto, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Post('cycles/:cycleId/nominate')
  @Roles(...FEEDBACK_360_ACCESS_ROLES)
  @RequirePermission('performance.360.request')
  @ApiOperation({ summary: 'Nominate 360 feedback participants' })
  @ApiResponse({ status: 201, description: 'Participant nominated successfully' })
  nominateParticipant(
    @Param('cycleId') cycleId: string,
    @Body() dto: NominateParticipantDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const nominatedById = this.resolveEmployeeActorId(user);
    return this.service.nominateParticipant(
      cycleId,
      nominatedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined),
      { actorIsHrAdmin: this.viewerIsHrAdmin(user) }
    );
  }

  @Post('cycles/:cycleId/bulk-requests')
  @ApiOperation({ summary: 'Create bulk feedback requests in a cycle' })
  @ApiResponse({ status: 201, description: 'Bulk feedback requests created successfully' })
  @ApiResponse({ status: 404, description: 'Cycle not found' })
  createBulkRequests(
    @Param('cycleId') cycleId: string,
    @Body('requests') requests: CreateRequestDto[],
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.createBulkRequests(
      cycleId,
      requests,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('pending/:reviewerEmployeeId')
  @Roles(...FEEDBACK_360_HR_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get pending feedback requests for a reviewer' })
  @ApiResponse({ status: 200, description: 'Pending requests retrieved successfully' })
  getPendingRequests(
    @Param('reviewerEmployeeId') reviewerEmployeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    // SEC-024: HR-gated (class allows MANAGER, but a reviewer's queue is HR-only by id)
    // and tenant-scoped via the reviewer's company.
    return this.service.getPendingRequests(
      reviewerEmployeeId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('pending')
  @Roles(...FEEDBACK_360_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get pending feedback requests for authenticated reviewer' })
  @ApiResponse({ status: 200, description: 'Pending requests retrieved successfully' })
  getMyPendingRequests(@CurrentUser() user: AuthenticatedUser | null) {
    const reviewerEmployeeId = this.resolveEmployeeActorId(user);
    return this.service.getPendingRequests(
      reviewerEmployeeId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('my-participation')
  @Roles(...FEEDBACK_360_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get 360 cycles where the authenticated employee is the subject' })
  @ApiResponse({ status: 200, description: 'Participation retrieved successfully' })
  getMyParticipation(@CurrentUser() user: AuthenticatedUser | null) {
    const employeeId = this.resolveEmployeeActorId(user);
    return this.service.getMyParticipation(
      employeeId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // Responses
  @Post('requests/:requestId/respond')
  @Roles(...FEEDBACK_360_ACCESS_ROLES)
  @ApiOperation({ summary: 'Submit responses for a feedback request' })
  @ApiResponse({ status: 201, description: 'Responses submitted successfully' })
  @ApiResponse({ status: 404, description: 'Request not found' })
  submitResponses(
    @Param('requestId') requestId: string,
    @Body('responses') responses: SubmitResponseDto[],
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const reviewerEmployeeId = this.resolveEmployeeActorId(user);
    return this.service.submitResponses(requestId, responses, reviewerEmployeeId);
  }

  @Patch('requests/:requestId/decline')
  @Roles(...FEEDBACK_360_ACCESS_ROLES)
  @ApiOperation({ summary: 'Decline a feedback request' })
  @ApiResponse({ status: 200, description: 'Request declined successfully' })
  @ApiResponse({ status: 404, description: 'Request not found' })
  declineRequest(
    @Param('requestId') requestId: string,
    @Body('reason') reason: string | undefined,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const reviewerEmployeeId = this.resolveEmployeeActorId(user);
    return this.service.declineRequest(requestId, reason, reviewerEmployeeId);
  }

  @Patch('requests/:requestId/approve')
  @ApiOperation({ summary: 'Approve a nominated 360 feedback participant' })
  @ApiResponse({ status: 200, description: 'Request approved successfully' })
  approveParticipant(
    @Param('requestId') requestId: string,
    @Body() dto: ApproveParticipantDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const approvedById = this.resolveEmployeeActorId(user);
    return this.service.approveParticipant(requestId, approvedById, dto, {
      actorIsHrAdmin: this.viewerIsHrAdmin(user),
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    });
  }

  // Reports
  @Get('report/:cycleId/:employeeId')
  @Roles(...FEEDBACK_360_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get 360 feedback report for an employee in a cycle' })
  @ApiResponse({ status: 200, description: 'Report retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Report not found' })
  getReport(
    @Param('cycleId') cycleId: string,
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.getEmployeeReport(
      cycleId,
      employeeId,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        actorEmployeeId: user?.employee?.id as string | undefined,
        actorIsHrAdmin: this.viewerIsHrAdmin(user),
      }
    );
  }
}
