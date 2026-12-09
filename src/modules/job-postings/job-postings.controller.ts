import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import type { Request as ExpressRequest } from 'express';
import { CurrentUser, RequirePermission, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Public } from '../../common/decorators/public.decorator';
import { getRequestIpAddress } from '../../common/utils/request-ip.util';
import { JobPostingsService } from './job-postings.service';
import {
  AutoCloseJobPostingsDto,
  RunAutoCloseDto,
  BulkBoardSyncDto,
  BulkDeleteJobPostingsDto,
  CareerPortalApplicationDto,
  CreateJobPostingDto,
  FilterJobPostingsDto,
  SocialShareDto,
  SourceIntakeApplicationDto,
  SyncJobBoardDto,
  TalentPoolSearchDto,
  UpdateJobPostingDto,
} from './dto';

@ApiTags('Job Posting & Sourcing')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('job-postings')
export class JobPostingsController {
  constructor(private readonly jobPostingsService: JobPostingsService) {}

  private canReadConfidential(user: AuthenticatedUser | null | undefined) {
    if (!user) return false;
    if (user.isSuperAdmin === true) return true;
    const permissions = (user as { permissions?: unknown }).permissions;
    return (
      Array.isArray(permissions) && permissions.includes('recruitment.job_posting.read_confidential')
    );
  }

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

  private toActorContext(
    user: AuthenticatedUser | null,
    requestedCompanyId?: string
  ): Parameters<JobPostingsService['findAll']>[1] {
    const role = user?.role as { code?: string; name?: string } | undefined;

    return {
      employeeId: user?.employee?.id as string | undefined,
      userId: user?.id,
      companyId: this.resolveCompanyId(requestedCompanyId, user),
      isSuperAdmin: this.isSuperAdmin(user),
      roleCode: role?.code ?? role?.name ?? null,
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

  @Post()
  @RequirePermission('recruitment.job.read')
  @ApiOperation({ summary: 'Create job posting from approved requisition' })
  create(@Body() dto: CreateJobPostingDto, @CurrentUser() user: AuthenticatedUser | null) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.jobPostingsService.create(
      user?.employee?.id as string | undefined,
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get()
  @RequirePermission('recruitment.job.read')
  @ApiOperation({ summary: 'List job postings' })
  findAll(@Query() filters: FilterJobPostingsDto, @CurrentUser() user: AuthenticatedUser | null) {
    const companyId = this.resolveCompanyId(filters.companyId, user);
    return this.jobPostingsService.findAll(
      {
        ...filters,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('auto-close')
  @RequirePermission('recruitment.job.read')
  @ApiOperation({ summary: 'Read the company auto-close setting. Default is off.' })
  getAutoClose(@CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.getAutoClose(this.toActorContext(user));
  }

  @Patch('auto-close')
  @RequirePermission('admin-config:update')
  @ApiOperation({ summary: 'Turn auto-close on due date on or off for this company' })
  setAutoClose(@Body() dto: AutoCloseJobPostingsDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.setAutoClose(this.toActorContext(user), dto.enabled);
  }

  @Post('auto-close/run')
  @RequirePermission('admin-config:update')
  @ApiOperation({ summary: 'Dev runner. Requires ENABLE_DEV_RUNNERS=true and admin-config:update.' })
  runAutoClose(@Body() dto: RunAutoCloseDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.runDevAutoClose(this.toActorContext(user), dto.now);
  }

  @Post('bulk-delete')
  @RequirePermission('recruitment.job_posting.delete')
  @ApiOperation({ summary: 'Soft-delete job postings. Applications stay on the requisition.' })
  bulkDelete(@Body() dto: BulkDeleteJobPostingsDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.softDeleteMany(dto.ids, this.toActorContext(user));
  }

  @Get('internal')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN')
  @RequirePermission('recruitment.job.internal.read')
  @ApiOperation({ summary: 'Published jobs open to employees' })
  listInternal(@CurrentUser() user: AuthenticatedUser | null) {
    const companyId = this.resolveCompanyId(undefined, user);
    return this.jobPostingsService.listInternal(companyId, this.canReadConfidential(user));
  }

  @Get('public/listings')
  @Public()
  @ApiOperation({ summary: 'Public career portal listings' })
  @ApiResponse({ status: 200, description: 'Published career listings' })
  getPublicListings(
    @Query('companyId') companyId?: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.getPublicListings(
      companyId,
      {
        take: this.parsePaginationParam(take),
        skip: this.parsePaginationParam(skip),
      },
      this.canReadConfidential(user)
    );
  }

  private parsePaginationParam(value: string | undefined): number | undefined {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }

  @Get('public/:slug')
  @Public()
  @ApiOperation({ summary: 'Public career portal job detail by slug' })
  getPublicListingBySlug(
    @Param('slug') slug: string,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.getPublicListingBySlug(slug, this.canReadConfidential(user));
  }

  @Post('public/:slug/apply')
  @Public()
  // NOTE: @Throttle metadata is NOT enforced — no ThrottlerGuard/ThrottlerModule is
  // registered in this app; the only active limiter is the custom
  // DistributedRateLimitGuard (APP_GUARD) which resolves policy by URL substring and
  // ignores @Throttle. The inert decorator was removed to avoid a false sense of
  // protection. Enforcing a strict per-route limit here requires adding a named policy
  // (e.g. match '/job-postings/public/' + '/apply', limit 5) in
  // DistributedRateLimitGuard.resolvePolicy() — a SHARED guard outside this module.
  @ApiOperation({ summary: 'Submit candidate application from career portal' })
  applyFromCareerPortal(
    @Param('slug') slug: string,
    @Body() dto: CareerPortalApplicationDto,
    @Request() request: ExpressRequest,
    @CurrentUser() user?: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.applyFromCareerPortal(
      slug,
      dto,
      {
        ipAddress: getRequestIpAddress(request),
        userAgent:
          typeof request.headers['user-agent'] === 'string'
            ? request.headers['user-agent']
            : undefined,
      },
      this.canReadConfidential(user)
    );
  }

  @Get('public/applications/verify')
  @Public()
  // NOTE: see the apply route above — @Throttle is inert in this app (no ThrottlerGuard
  // registered). Removed to avoid misleading protection; a strict per-route limit must
  // be added as a named policy in the shared DistributedRateLimitGuard.resolvePolicy().
  @ApiOperation({
    summary: 'Verify a public career application email and finalize the application',
  })
  verifyCareerPortalApplication(@Query('token') token: string) {
    return this.jobPostingsService.confirmCareerPortalApplication(token);
  }

  @Post(':id/source-intake')
  @ApiOperation({
    summary:
      'Create application from non-portal sources (internal, referral, walk-in, campus, vendor)',
  })
  sourceIntake(
    @Param('id') id: string,
    @Body() dto: SourceIntakeApplicationDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.sourceIntakeApplication(id, dto, this.toActorContext(user));
  }

  @Post(':id/talent-pool-search')
  @ApiOperation({ summary: 'Search internal talent database for matching candidates' })
  searchTalentPool(
    @Param('id') id: string,
    @Body() dto: TalentPoolSearchDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.searchTalentPool(id, dto, this.toActorContext(user));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get job posting detail' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.findOne(id, this.toActorContext(user));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update job posting metadata, schema, and sourcing configuration' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateJobPostingDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.update(id, dto, this.toActorContext(user));
  }

  @Post(':id/publish')
  @ApiOperation({ summary: 'Publish posting to career portal' })
  publish(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.publish(id, this.toActorContext(user));
  }

  @Post(':id/unpublish')
  @ApiOperation({ summary: 'Unpublish posting from career portal' })
  unpublish(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.unpublish(id, this.toActorContext(user));
  }

  @Post(':id/archive')
  @ApiOperation({ summary: 'Archive job posting' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.archive(id, this.toActorContext(user));
  }

  @Post(':id/close')
  @RequirePermission('recruitment.job.read')
  @ApiOperation({ summary: 'Close a posting, hide it from careers and Open jobs, and queue portal CLOSE for sent rows' })
  close(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.close(id, this.toActorContext(user));
  }

  @Post(':id/duplicate')
  @RequirePermission('recruitment.job.read')
  @ApiOperation({ summary: 'Copy a closed posting into a new draft. Portal selections are not copied.' })
  duplicate(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.duplicate(id, this.toActorContext(user));
  }

  @Delete(':id')
  @RequirePermission('recruitment.job_posting.delete')
  @ApiOperation({ summary: 'Soft-delete a job posting after it is closed' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.softDelete(id, this.toActorContext(user));
  }

  @Get(':id/activity')
  @RequirePermission('recruitment.job.read')
  @ApiOperation({ summary: 'Audit trail and portal events for a posting' })
  activity(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.jobPostingsService.activity(id, this.toActorContext(user));
  }

  @Get(':id/description.pdf')
  @RequirePermission('recruitment.job.read')
  @Header('Content-Type', 'application/pdf')
  @ApiOperation({ summary: 'Download the job description as a PDF' })
  async descriptionPdf(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    const file = await this.jobPostingsService.renderDescriptionPdf(
      id,
      this.toActorContext(user),
      this.canReadConfidential(user)
    );
    return new StreamableFile(file.buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  @Post(':id/sync-board')
  @ApiOperation({
    summary: 'Sync posting to a specific external job board via integration endpoint',
  })
  syncToBoard(
    @Param('id') id: string,
    @Body() dto: SyncJobBoardDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.syncToBoard(id, dto, this.toActorContext(user));
  }

  @Post(':id/sync-boards')
  @ApiOperation({ summary: 'Bulk sync posting to multiple job boards' })
  bulkSyncToBoards(
    @Param('id') id: string,
    @Body() dto: BulkBoardSyncDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.bulkSyncToBoards(id, dto, this.toActorContext(user));
  }

  @Post(':id/share-social')
  @ApiOperation({
    summary:
      'Share job posting to social channels (LinkedIn, Facebook, Twitter, custom integrations)',
  })
  shareToSocial(
    @Param('id') id: string,
    @Body() dto: SocialShareDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.jobPostingsService.shareToSocial(id, dto, this.toActorContext(user));
  }
}
