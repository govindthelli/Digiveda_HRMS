import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AnnouncementType, NewsletterStatus } from '@prisma/client';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  AcknowledgeAnnouncementDto,
  ArchiveAnnouncementDto,
  CreateAnnouncementDto,
  CreateNewsletterDto,
  CreateNewsletterTemplateDto,
  CreateThreadDto,
  CreateThreadMessageDto,
  MarkNewsletterOpenDto,
  UpdateAnnouncementDto,
  UpdateNewsletterDto,
  UpdateNewsletterTemplateDto,
} from './dto';
import { CommunicationHubService } from './communication-hub.service';

function parseOptionalBoolean(value?: string): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value === 'true';
}

function parseOptionalInteger(value?: string): number | undefined {
  if (value === undefined || value === '') {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
}

@ApiTags('Communication Hub')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('communication')
export class CommunicationHubController {
  constructor(private readonly service: CommunicationHubService) {}

  @Post('announcements')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create announcement' })
  createAnnouncement(@Body() dto: CreateAnnouncementDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createAnnouncement(
      {
        ...dto,
        companyId,
        createdByEmployeeId: this.actorEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('announcements')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List announcements with audience/search filters' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'type', required: false, enum: AnnouncementType })
  @ApiQuery({ name: 'isPublished', required: false })
  @ApiQuery({ name: 'isArchived', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'boardCategory', required: false })
  findAnnouncements(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('type') type: AnnouncementType | undefined,
    @Query('isPublished') isPublished: string | undefined,
    @Query('isArchived') isArchived: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @Query('departmentId') departmentId: string | undefined,
    @Query('locationId') locationId: string | undefined,
    @Query('search') search: string | undefined,
    @Query('boardCategory') boardCategory: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findAnnouncements(
      companyId,
      {
        type,
        isPublished: parseOptionalBoolean(isPublished),
        isArchived: parseOptionalBoolean(isArchived),
        employeeId,
        departmentId,
        locationId,
        search,
        boardCategory,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('announcements/notice-board')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Digital notice board with archive/search filters' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'type', required: false, enum: AnnouncementType })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'boardCategory', required: false })
  @ApiQuery({ name: 'includeArchived', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiQuery({ name: 'locationId', required: false })
  findNoticeBoard(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('type') type: AnnouncementType | undefined,
    @Query('search') search: string | undefined,
    @Query('boardCategory') boardCategory: string | undefined,
    @Query('includeArchived') includeArchived: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @Query('departmentId') departmentId: string | undefined,
    @Query('locationId') locationId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findNoticeBoard(
      companyId,
      {
        type,
        search,
        boardCategory,
        includeArchived: parseOptionalBoolean(includeArchived),
        employeeId,
        departmentId,
        locationId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Post('announcements/publish-due')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Publish all due scheduled announcements now' })
  publishDueAnnouncements() {
    return this.service.publishDueAnnouncements();
  }

  @Patch('announcements/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update announcement' })
  updateAnnouncement(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAnnouncementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateAnnouncement(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Patch('announcements/:id/archive')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Archive or unarchive announcement' })
  archiveAnnouncement(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ArchiveAnnouncementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.setAnnouncementArchiveState(
      id,
      dto.isArchived,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Post('announcements/:id/read')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Record announcement read receipt' })
  markAnnouncementRead(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.markAnnouncementRead(
      id,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Post('announcements/:id/acknowledge')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Acknowledge announcement' })
  acknowledgeAnnouncement(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcknowledgeAnnouncementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.acknowledgeAnnouncement(
      id,
      dto,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Get('announcements/:id/stats')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get announcement read/acknowledgement stats' })
  getAnnouncementStats(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getAnnouncementStats(
      id,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Post('newsletter-templates')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create newsletter template' })
  createNewsletterTemplate(
    @Body() dto: CreateNewsletterTemplateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createNewsletterTemplate(
      {
        ...dto,
        companyId,
        createdByEmployeeId: this.actorEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('newsletter-templates')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List newsletter templates' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'search', required: false })
  findNewsletterTemplates(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('isActive') isActive: string | undefined,
    @Query('search') search: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findNewsletterTemplates(
      companyId,
      parseOptionalBoolean(isActive),
      search,
      this.toActorContext(user, companyId)
    );
  }

  @Patch('newsletter-templates/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update newsletter template' })
  updateNewsletterTemplate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateNewsletterTemplateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateNewsletterTemplate(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Post('newsletters')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create newsletter' })
  createNewsletter(@Body() dto: CreateNewsletterDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createNewsletter(
      {
        ...dto,
        companyId,
        createdByEmployeeId: this.actorEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('newsletters')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List newsletters' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: NewsletterStatus })
  @ApiQuery({ name: 'search', required: false })
  findNewsletters(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('status') status: NewsletterStatus | undefined,
    @Query('search') search: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findNewsletters(
      companyId,
      status,
      search,
      this.toActorContext(user, companyId)
    );
  }

  @Post('newsletters/distribute-due')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Distribute due scheduled newsletters now' })
  distributeDueNewsletters() {
    return this.service.distributeDueNewsletters();
  }

  @Patch('newsletters/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update newsletter' })
  updateNewsletter(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateNewsletterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateNewsletter(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Post('newsletters/:id/distribute')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Distribute newsletter immediately via email' })
  @ApiQuery({ name: 'resend', required: false })
  distributeNewsletter(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('resend') resend: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.distributeNewsletter(
      id,
      this.toActorContext(user, this.resolveCompanyId(undefined, user)),
      { resend: parseOptionalBoolean(resend) === true }
    );
  }

  @Post('newsletters/:id/open')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Record newsletter open event' })
  markNewsletterOpened(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkNewsletterOpenDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.markNewsletterOpened(
      id,
      dto,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Get('newsletters/:id/analytics')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get newsletter analytics' })
  getNewsletterAnalytics(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getNewsletterAnalytics(
      id,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Post('threads')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create direct/group/channel thread' })
  createThread(@Body() dto: CreateThreadDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createThread(
      {
        ...dto,
        companyId,
        createdByEmployeeId: this.requireEmployeeId(user),
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('threads')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List communication threads' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'participantEmployeeId', required: false })
  @ApiQuery({ name: 'search', required: false })
  findThreads(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('participantEmployeeId') participantEmployeeId: string | undefined,
    @Query('search') search: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findThreads(
      companyId,
      this.toActorContext(user, companyId),
      search,
      participantEmployeeId
    );
  }

  @Get('threads/search')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Search threads by subject/message text' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'query', required: true })
  @ApiQuery({ name: 'participantEmployeeId', required: false })
  searchThreads(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('query') query: string,
    @Query('participantEmployeeId') participantEmployeeId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.searchThreads(
      companyId,
      query,
      this.toActorContext(user, companyId),
      participantEmployeeId
    );
  }

  @Post('threads/:threadId/messages')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Add message with optional file attachments' })
  addMessage(
    @Param('threadId', ParseUUIDPipe) threadId: string,
    @Body() dto: CreateThreadMessageDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.addMessage(
      threadId,
      dto,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Get('threads/:threadId/messages')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List thread messages' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'offset', required: false })
  findThreadMessages(
    @Param('threadId', ParseUUIDPipe) threadId: string,
    @Query('search') search: string | undefined,
    @Query('limit') limit: string | undefined,
    @Query('offset') offset: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.findThreadMessages(
      threadId,
      this.toActorContext(user, this.resolveCompanyId(undefined, user)),
      search,
      {
        limit: parseOptionalInteger(limit),
        offset: parseOptionalInteger(offset),
      }
    );
  }

  @Get('messages/search')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Search messages by text' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'query', required: true })
  @ApiQuery({ name: 'threadId', required: false })
  @ApiQuery({ name: 'participantEmployeeId', required: false })
  searchMessages(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('query') query: string,
    @Query('threadId') threadId: string | undefined,
    @Query('participantEmployeeId') participantEmployeeId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.searchMessages(
      companyId,
      query,
      this.toActorContext(user, companyId),
      threadId,
      participantEmployeeId
    );
  }

  @Get('dashboard')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Communication hub dashboard summary' })
  @ApiQuery({ name: 'companyId', required: false })
  getDashboard(
    @Query('companyId') requestedCompanyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getDashboard(companyId, this.toActorContext(user, companyId));
  }

  private resolveCompanyId(explicitCompanyId: string | undefined, user: AuthenticatedUser): string {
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
      throw new ForbiddenException('companyId does not match your company context');
    }

    return actorCompanyId;
  }

  private requireEmployeeId(user: AuthenticatedUser): string {
    const employeeId = this.actorEmployeeId(user);
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private actorEmployeeId(user?: AuthenticatedUser): string | undefined {
    const employeeId = String(user?.employee?.id || '').trim();
    return employeeId || undefined;
  }

  private isSuperAdmin(user?: AuthenticatedUser): boolean {
    const roleCode = String(user?.role?.code || user?.role?.name || '')
      .trim()
      .toUpperCase();
    return user?.isSuperAdmin === true || roleCode === 'SUPER_ADMIN';
  }

  private toActorContext(user: AuthenticatedUser, companyId: string) {
    const employee = (user?.employee || {}) as Record<string, unknown>;
    const roleCode =
      String(user?.role?.code || user?.role?.name || '')
        .trim()
        .toUpperCase() || null;

    return {
      companyId,
      employeeId: this.actorEmployeeId(user),
      roleCode,
      departmentId: typeof employee.departmentId === 'string' ? employee.departmentId : undefined,
      locationId: typeof employee.locationId === 'string' ? employee.locationId : undefined,
      isSuperAdmin: this.isSuperAdmin(user),
    };
  }
}
