import { Body, Controller, Get, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { CurrentUser, Public, RequirePermission, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { LinkedInFeedService } from './linkedin-feed.service';
import { CreateJobPortalConnectionDto, UpdateJobPortalConnectionDto } from './dto/job-portal.dto';
import { JobPortalPostingsService } from './job-portal-postings.service';
import { JobPortalsService } from './job-portals.service';

const READ_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER'] as const;
const MANAGE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN'] as const;
const QUEUE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'] as const;

@ApiTags('Job portals')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('job-portals')
export class JobPortalsController {
  constructor(
    private readonly jobPortalsService: JobPortalsService,
    private readonly postings: JobPortalPostingsService,
    private readonly linkedInFeed: LinkedInFeedService
  ) {}

  @Post('linkedin/feed-token')
  @Roles(...MANAGE_ROLES)
  @RequirePermission('recruitment.job_portal.manage')
  createFeedToken(@CurrentUser() user: AuthenticatedUser) {
    return this.linkedInFeed.createOrRotate(user);
  }

  @Get('linkedin/feed-token')
  @Roles(...MANAGE_ROLES)
  @RequirePermission('recruitment.job_portal.manage')
  describeFeedToken(@CurrentUser() user: AuthenticatedUser) {
    return this.linkedInFeed.describe(user);
  }

  @Get('linkedin/feed/:token')
  @Public()
  async linkedInFeedXml(@Param('token') token: string, @Res() res: Response) {
    const xml = await this.linkedInFeed.render(token);
    if (!xml) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    res.status(200).type('application/xml; charset=utf-8').send(xml);
  }

  @Get('connections')
  @Roles(...READ_ROLES)
  @RequirePermission('recruitment.job_portal.read')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.jobPortalsService.list(user);
  }

  @Get('connections/:id')
  @Roles(...READ_ROLES)
  @RequirePermission('recruitment.job_portal.read')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobPortalsService.get(id, user);
  }

  @Post('connections')
  @Roles(...MANAGE_ROLES)
  @RequirePermission('recruitment.job_portal.manage')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateJobPortalConnectionDto) {
    return this.jobPortalsService.create(dto, user);
  }

  @Patch('connections/:id')
  @Roles(...MANAGE_ROLES)
  @RequirePermission('recruitment.job_portal.manage')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateJobPortalConnectionDto
  ) {
    return this.jobPortalsService.update(id, dto, user);
  }

  @Post('connections/:id/validate')
  @Roles(...MANAGE_ROLES)
  @RequirePermission('recruitment.job_portal.manage')
  validate(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobPortalsService.validate(id, user);
  }

  @Get('postings/:id')
  @Roles(...READ_ROLES)
  @RequirePermission('recruitment.job_portal.read')
  getPosting(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.postings.getPosting(id, user);
  }

  @Post('postings/:id/retry')
  @Roles(...QUEUE_ROLES)
  @RequirePermission('recruitment.job_portal.retry')
  retryPosting(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.postings.requestRetry(id, user);
  }

  @Post('postings/:id/close')
  @Roles(...QUEUE_ROLES)
  @RequirePermission('recruitment.job_portal.close')
  closePosting(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.postings.requestClose(id, user);
  }

  /** Integrations already has delete. This disables the row instead of removing it. */
  @Post('connections/:id/disable')
  @Roles(...MANAGE_ROLES)
  @RequirePermission('recruitment.job_portal.manage')
  disable(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.jobPortalsService.disable(id, user);
  }
}
