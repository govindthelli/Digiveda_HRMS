import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { CurrentUser, RequirePermission, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PublishPortalsDto } from './dto/publish-portals.dto';
import { JobPortalPostingsService } from './job-portal-postings.service';

const READ_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER'] as const;
const QUEUE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'] as const;

@ApiTags('Job portals')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('job-postings')
export class JobPostingPortalsController {
  constructor(private readonly postings: JobPortalPostingsService) {}

  @Post(':id/portals/publish')
  @Roles(...QUEUE_ROLES)
  @RequirePermission('recruitment.job_portal.publish')
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: PublishPortalsDto
  ) {
    return this.postings.publishToPortals(id, dto, user);
  }

  @Get(':id/portals')
  @Roles(...READ_ROLES)
  @RequirePermission('recruitment.job_portal.read')
  list(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.postings.listPostingsForJob(id, user);
  }
}
