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
import { OneOnOnesService } from './one-on-ones.service';
import {
  AddTalkingPointDto,
  CreateActionItemDto,
  CreateAgendaTemplateDto,
  CreateMeetingDto,
  LinkFeedbackDiscussionDto,
  UpdateMeetingDto,
  UpdateTalkingPointDto,
} from './dto';
import { CurrentUser, RequirePermission } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const ONE_ON_ONE_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const ONE_ON_ONE_ACCESS_ROLES = ['EMPLOYEE', ...ONE_ON_ONE_ADMIN_ROLES] as const;
// HR roles allowed to read/manage any meeting in the tenant. A plain MANAGER is
// limited to meetings they participate in (as manager or as the employee).
const ONE_ON_ONE_HR_ADMIN_ROLES = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'];

@ApiTags('One on Ones')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...ONE_ON_ONE_ADMIN_ROLES)
@Controller('one-on-ones')
export class OneOnOnesController {
  constructor(private readonly oneOnOnesService: OneOnOnesService) {}

  private resolveEmployeeActorId(user: AuthenticatedUser | null) {
    const resolved = user?.employee?.id as string | undefined;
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
    return roleCodes.some(code => ONE_ON_ONE_HR_ADMIN_ROLES.includes(code));
  }

  private buildActor(user: AuthenticatedUser | null) {
    return {
      employeeId: (user?.employee?.id as string | undefined) ?? null,
      isHrAdmin: this.viewerIsHrAdmin(user),
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
    };
  }

  @Post()
  @RequirePermission('performance.one_on_one.create')
  @ApiOperation({ summary: 'Create a new one-on-one meeting' })
  @ApiResponse({ status: 201, description: 'Meeting created successfully' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  create(@Body() dto: CreateMeetingDto, @CurrentUser() user: AuthenticatedUser | null) {
    // The meeting's manager is always the authenticated actor: a body `managerId`
    // could never reach here anyway (the global whitelisting ValidationPipe rejects
    // any property CreateMeetingDto does not declare with a 400).
    return this.oneOnOnesService.create(this.resolveEmployeeActorId(user), dto);
  }

  @Get()
  @Roles(...ONE_ON_ONE_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get all one-on-one meetings with optional filters' })
  @ApiResponse({ status: 200, description: 'Meetings retrieved successfully' })
  findAll(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @Query('managerId') managerId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('upcoming') upcoming?: string
  ) {
    return this.oneOnOnesService.findAll(
      {
        skip: skip ? parseInt(skip) : undefined,
        take: take ? parseInt(take) : undefined,
        managerId,
        employeeId,
        upcoming: upcoming === 'true',
        companyId: resolveTenantScopeCompanyId(user ?? undefined),
      },
      this.buildActor(user)
    );
  }

  @Get('upcoming')
  @Roles(...ONE_ON_ONE_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get upcoming meetings for authenticated manager' })
  @ApiResponse({ status: 200, description: 'Upcoming meetings retrieved successfully' })
  getAuthenticatedUpcoming(@CurrentUser() user: AuthenticatedUser | null) {
    const managerId = this.resolveEmployeeActorId(user);
    return this.oneOnOnesService.getUpcoming(
      managerId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('upcoming/:managerId')
  @ApiOperation({ summary: 'Get upcoming meetings for a manager' })
  @ApiResponse({ status: 200, description: 'Upcoming meetings retrieved successfully' })
  getUpcoming(
    @Param('managerId') managerId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.getUpcoming(
      managerId,
      resolveTenantScopeCompanyId(user ?? undefined),
      this.buildActor(user)
    );
  }

  @Get('follow-ups')
  @ApiOperation({ summary: 'Get pending follow-up action items for authenticated manager' })
  @ApiResponse({ status: 200, description: 'Follow-up items retrieved successfully' })
  getMyFollowUps(@CurrentUser() user: AuthenticatedUser | null) {
    const managerId = this.resolveEmployeeActorId(user);
    return this.oneOnOnesService.getFollowUpItems(
      managerId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('agenda-templates')
  @ApiOperation({ summary: 'List one-on-one agenda templates' })
  @ApiResponse({ status: 200, description: 'Agenda templates retrieved successfully' })
  getAgendaTemplates(@Query('activeOnly') activeOnly?: string) {
    return this.oneOnOnesService.getAgendaTemplates(activeOnly !== 'false');
  }

  @Post('agenda-templates')
  @ApiOperation({ summary: 'Create a one-on-one agenda template' })
  @ApiResponse({ status: 201, description: 'Agenda template created successfully' })
  createAgendaTemplate(
    @Body() dto: CreateAgendaTemplateDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.createAgendaTemplate(user?.employee?.id, dto);
  }

  @Get('follow-ups/:managerId')
  @ApiOperation({ summary: 'Get pending follow-up action items for a manager' })
  @ApiResponse({ status: 200, description: 'Follow-up items retrieved successfully' })
  getFollowUps(
    @Param('managerId') managerId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.getFollowUpItems(
      managerId,
      resolveTenantScopeCompanyId(user ?? undefined),
      this.buildActor(user)
    );
  }

  @Get(':id/calendar-event')
  @Roles(...ONE_ON_ONE_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get calendar integration payload for a meeting' })
  @ApiResponse({ status: 200, description: 'Calendar payload retrieved successfully' })
  getCalendarEvent(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.oneOnOnesService.getCalendarEvent(
      id,
      resolveTenantScopeCompanyId(user ?? undefined),
      this.buildActor(user)
    );
  }

  @Get(':id')
  @Roles(...ONE_ON_ONE_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get a one-on-one meeting by ID' })
  @ApiResponse({ status: 200, description: 'Meeting retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Meeting not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.oneOnOnesService.findOne(
      id,
      resolveTenantScopeCompanyId(user ?? undefined),
      this.buildActor(user)
    );
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a one-on-one meeting' })
  @ApiResponse({ status: 200, description: 'Meeting updated successfully' })
  @ApiResponse({ status: 404, description: 'Meeting not found' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateMeetingDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.update(
      id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined),
      this.buildActor(user)
    );
  }

  @Post(':id/action-items')
  @ApiOperation({ summary: 'Add an action item to a meeting' })
  @ApiResponse({ status: 201, description: 'Action item added successfully' })
  @ApiResponse({ status: 404, description: 'Meeting not found' })
  addActionItem(
    @Param('id') id: string,
    @Body() dto: CreateActionItemDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.addActionItem(
      id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get(':id/talking-points')
  @Roles(...ONE_ON_ONE_ACCESS_ROLES)
  @ApiOperation({ summary: 'List structured talking points for a meeting' })
  @ApiResponse({ status: 200, description: 'Talking points retrieved successfully' })
  getTalkingPoints(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.oneOnOnesService.getTalkingPoints(
      id,
      resolveTenantScopeCompanyId(user ?? undefined),
      this.buildActor(user)
    );
  }

  @Post(':id/talking-points')
  @ApiOperation({ summary: 'Add a structured talking point to a meeting' })
  @ApiResponse({ status: 201, description: 'Talking point added successfully' })
  addTalkingPoint(
    @Param('id') id: string,
    @Body() dto: AddTalkingPointDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.addTalkingPoint(
      id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('talking-points/:pointId')
  @ApiOperation({ summary: 'Update a structured talking point' })
  @ApiResponse({ status: 200, description: 'Talking point updated successfully' })
  updateTalkingPoint(
    @Param('pointId') pointId: string,
    @Body() dto: UpdateTalkingPointDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.updateTalkingPoint(
      pointId,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get(':id/feedback-discussions')
  @Roles(...ONE_ON_ONE_ACCESS_ROLES)
  @ApiOperation({ summary: 'List feedback items discussed in a meeting' })
  @ApiResponse({ status: 200, description: 'Feedback discussions retrieved successfully' })
  getFeedbackDiscussions(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.oneOnOnesService.getFeedbackDiscussions(
      id,
      resolveTenantScopeCompanyId(user ?? undefined),
      this.buildActor(user)
    );
  }

  @Post(':id/feedback-discussions')
  @ApiOperation({ summary: 'Link feedback discussed in a one-on-one meeting' })
  @ApiResponse({ status: 201, description: 'Feedback discussion linked successfully' })
  linkFeedbackDiscussion(
    @Param('id') id: string,
    @Body() dto: LinkFeedbackDiscussionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.linkFeedbackDiscussion(
      id,
      user?.employee?.id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('action-items/:itemId')
  @ApiOperation({ summary: 'Update an action item completion status' })
  @ApiResponse({ status: 200, description: 'Action item updated successfully' })
  @ApiResponse({ status: 404, description: 'Action item not found' })
  updateActionItem(
    @Param('itemId') itemId: string,
    @Body('isCompleted') isCompleted: boolean,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.oneOnOnesService.updateActionItem(
      itemId,
      isCompleted,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }
}
