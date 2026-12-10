import { Controller, Get, Post, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { PerformanceReviewsService } from './performance-reviews.service';
import {
  AddReviewEvidenceAttachmentDto,
  CreateReviewFormTemplateDto,
  CreateReviewCycleDto,
  SubmitSelfAssessmentDto,
  SubmitManagerAssessmentDto,
  FinalizeReviewDto,
  CalibrateReviewDto,
  ReviewAssessmentDto,
  PublishReviewCycleDto,
} from './dto';
import { ReviewStatus } from '@prisma/client';

const PERFORMANCE_REVIEW_ADMIN_ROLES = [
  'MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
] as const;
const PERFORMANCE_REVIEW_ACCESS_ROLES = ['EMPLOYEE', ...PERFORMANCE_REVIEW_ADMIN_ROLES] as const;
// HR roles allowed to finalize/calibrate any review (managers are limited to their own).
const PERFORMANCE_REVIEW_HR_ADMIN_ROLES = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN'];

@ApiTags('Performance Reviews')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...PERFORMANCE_REVIEW_ADMIN_ROLES)
@Controller('performance-reviews')
export class PerformanceReviewsController {
  constructor(private readonly reviewsService: PerformanceReviewsService) {}

  private resolveEmployeeActorId(user: AuthenticatedUser | null, explicitEmployeeId?: string) {
    const resolved = (user?.employee?.id as string | undefined) || explicitEmployeeId;
    if (!resolved) {
      return undefined;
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
    return Boolean(user?.isSuperAdmin) || roleCodes.some(code => PERFORMANCE_REVIEW_HR_ADMIN_ROLES.includes(code));
  }

  @Get('form-templates')
  @ApiOperation({ summary: 'List performance review form templates' })
  @ApiResponse({ status: 200, description: 'Review form templates retrieved successfully' })
  getFormTemplates(@Query('activeOnly') activeOnly?: string) {
    return this.reviewsService.getReviewFormTemplates(activeOnly !== 'false');
  }

  @Post('form-templates')
  @ApiOperation({ summary: 'Create a performance review form template' })
  @ApiResponse({ status: 201, description: 'Review form template created successfully' })
  createFormTemplate(
    @Body() dto: CreateReviewFormTemplateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.createReviewFormTemplate(user?.employee?.id, dto);
  }

  // Cycles
  @Post('cycles')
  @ApiOperation({ summary: 'Create a new review cycle' })
  @ApiResponse({ status: 201, description: 'Review cycle created successfully' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  createCycle(@Body() dto: CreateReviewCycleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.createCycle(dto, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get('cycles')
  @ApiOperation({ summary: 'Get all review cycles' })
  @ApiResponse({ status: 200, description: 'Review cycles retrieved successfully' })
  findAllCycles(@CurrentUser() user: AuthenticatedUser, @Query('year') year?: string) {
    return this.reviewsService.findAllCycles(
      year ? parseInt(year) : undefined,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('cycles/:id')
  @ApiOperation({ summary: 'Get a review cycle by ID' })
  @ApiResponse({ status: 200, description: 'Review cycle retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Review cycle not found' })
  findCycle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.findCycle(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get('cycles/:id/forced-distribution')
  @ApiOperation({ summary: 'Get forced distribution breakdown for a cycle' })
  @ApiResponse({ status: 200, description: 'Forced distribution retrieved successfully' })
  getForcedDistribution(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.getForcedDistribution(
      id,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post('cycles/:id/initiate')
  @RequirePermission('performance.review.assign')
  @ApiOperation({ summary: 'Initiate reviews for employees in a cycle' })
  @ApiResponse({ status: 201, description: 'Reviews initiated successfully' })
  @ApiResponse({ status: 404, description: 'Review cycle not found' })
  initiateReviews(
    @Param('id') id: string,
    @Body('employeeIds') employeeIds: string[],
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.initiateReviews(
      id,
      employeeIds,
      resolveTenantScopeCompanyId(user ?? undefined),
      user
    );
  }

  @Post('cycles/:id/activate')
  @RequirePermission('performance.review.assign')
  @ApiOperation({ summary: 'Activate a review cycle' })
  activateCycle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.activateCycle(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch('cycles/:id/publish')
  @RequirePermission('performance.review.assign')
  @ApiOperation({ summary: 'Publish review results' })
  publishCycle(
    @Param('id') id: string,
    @Body() dto: PublishReviewCycleDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.publishCycle(id, dto, resolveTenantScopeCompanyId(user ?? undefined), {
      isHr: this.viewerIsHrAdmin(user),
      userId: user?.id,
      employeeId: user?.employee?.id,
    });
  }

  @Patch('cycles/:id/close')
  @ApiOperation({ summary: 'Close a review cycle (deactivate + mark completed)' })
  @ApiResponse({ status: 200, description: 'Review cycle closed successfully' })
  @ApiResponse({ status: 404, description: 'Review cycle not found' })
  closeCycle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.closeCycle(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch('cycles/:id/reopen')
  @ApiOperation({ summary: 'Reopen a previously closed review cycle' })
  @ApiResponse({ status: 200, description: 'Review cycle reopened successfully' })
  @ApiResponse({ status: 404, description: 'Review cycle not found' })
  reopenCycle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.reopenCycle(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  // Reviews
  @Get()
  @ApiOperation({ summary: 'Get all performance reviews with optional filters' })
  @ApiResponse({ status: 200, description: 'Reviews retrieved successfully' })
  findAllReviews(
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @Query('cycleId') cycleId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('managerId') managerId?: string,
    @Query('status') status?: ReviewStatus
  ) {
    return this.reviewsService.findAllReviews({
      skip: skip ? parseInt(skip) : undefined,
      take: take ? parseInt(take) : undefined,
      cycleId,
      employeeId,
      managerId,
      status,
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    });
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get performance reviews dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard stats retrieved successfully' })
  getDashboard(@CurrentUser() user: AuthenticatedUser, @Query('cycleId') cycleId?: string) {
    return this.reviewsService.getDashboardStats(
      cycleId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('my-reviews/:employeeId')
  @Roles(...PERFORMANCE_REVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get reviews for a specific employee' })
  @ApiResponse({ status: 200, description: 'Employee reviews retrieved successfully' })
  getMyReviews(@Param('employeeId') employeeId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.getMyReviews(employeeId, user?.employee?.id);
  }

  @Get(':id')
  @Roles(...PERFORMANCE_REVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get a performance review by ID' })
  @ApiResponse({ status: 200, description: 'Review retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Review not found' })
  findReview(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.findReview(id, resolveTenantScopeCompanyId(user ?? undefined), {
      employeeId: user?.employee?.id,
      isHrAdmin: this.viewerIsHrAdmin(user),
    });
  }

  @Get(':id/evidence-attachments')
  @Roles(...PERFORMANCE_REVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'List evidence attachments for a performance review' })
  @ApiResponse({ status: 200, description: 'Evidence attachments retrieved successfully' })
  getEvidenceAttachments(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.getEvidenceAttachments(
      id,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        employeeId: user?.employee?.id,
        isHrAdmin: this.viewerIsHrAdmin(user),
      }
    );
  }

  @Post(':id/evidence-attachments')
  @Roles(...PERFORMANCE_REVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Attach evidence metadata to a performance review' })
  @ApiResponse({ status: 201, description: 'Evidence attachment created successfully' })
  addEvidenceAttachment(
    @Param('id') id: string,
    @Body() dto: AddReviewEvidenceAttachmentDto,
    @Body('uploadedById') uploadedById: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const resolvedUploadedById = this.resolveEmployeeActorId(user, uploadedById);
    return this.reviewsService.addEvidenceAttachment(
      id,
      resolvedUploadedById || uploadedById,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        employeeId: user?.employee?.id,
        isHrAdmin: this.viewerIsHrAdmin(user),
      }
    );
  }

  @Post(':id/self-assessment')
  @Roles(...PERFORMANCE_REVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Submit self-assessment for a review' })
  @ApiResponse({ status: 201, description: 'Self-assessment submitted successfully' })
  @ApiResponse({ status: 404, description: 'Review not found' })
  submitSelfAssessment(
    @Param('id') id: string,
    @Body() dto: SubmitSelfAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.submitSelfAssessment(id, dto, user?.employee?.id, {
      isHr: this.viewerIsHrAdmin(user),
    });
  }

  @Post(':id/manager-assessment')
  @ApiOperation({ summary: 'Submit manager assessment for a review' })
  @ApiResponse({ status: 201, description: 'Manager assessment submitted successfully' })
  @ApiResponse({ status: 404, description: 'Review not found' })
  submitManagerAssessment(
    @Param('id') id: string,
    @Body() dto: SubmitManagerAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.submitManagerAssessment(id, dto, user?.employee?.id, {
      isHr: this.viewerIsHrAdmin(user),
    });
  }

  @Post(':id/peer-review')
  @ApiOperation({ summary: 'Submit peer review for a performance review' })
  @ApiResponse({ status: 201, description: 'Peer review submitted successfully' })
  submitPeerReview(
    @Param('id') id: string,
    @Body() dto: ReviewAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.submitPeerReview(id, dto, {
      employeeId: user?.employee?.id,
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    });
  }

  @Post(':id/skip-level-review')
  @ApiOperation({ summary: 'Submit skip-level review for a performance review' })
  @ApiResponse({ status: 201, description: 'Skip-level review submitted successfully' })
  submitSkipLevelReview(
    @Param('id') id: string,
    @Body() dto: ReviewAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.submitSkipLevelReview(id, dto, user?.employee?.id);
  }

  @Patch(':id/calibrate')
  @ApiOperation({ summary: 'Calibrate a performance review' })
  @ApiResponse({ status: 200, description: 'Review calibrated successfully' })
  calibrateReview(
    @Param('id') id: string,
    @Body() dto: CalibrateReviewDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.calibrateReview(id, dto, {
      employeeId: user?.employee?.id,
      isHrAdmin: this.viewerIsHrAdmin(user),
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    });
  }

  @Patch(':id/finalize')
  @ApiOperation({ summary: 'Finalize a performance review' })
  @ApiResponse({ status: 200, description: 'Review finalized successfully' })
  @ApiResponse({ status: 404, description: 'Review not found' })
  finalizeReview(
    @Param('id') id: string,
    @Body() dto: FinalizeReviewDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.reviewsService.finalizeReview(id, dto, {
      employeeId: user?.employee?.id,
      isHrAdmin: this.viewerIsHrAdmin(user),
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    });
  }

  @Patch(':id/acknowledge')
  @Roles(...PERFORMANCE_REVIEW_ACCESS_ROLES)
  @ApiOperation({ summary: 'Acknowledge a performance review' })
  @ApiResponse({ status: 200, description: 'Review acknowledged successfully' })
  @ApiResponse({ status: 404, description: 'Review not found' })
  acknowledgeReview(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.acknowledgeReview(id, user?.employee?.id);
  }
}
