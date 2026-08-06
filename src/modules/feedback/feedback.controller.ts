import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { FeedbackService } from './feedback.service';
import {
  CreateFeedbackAttachmentDto,
  CreateFeedbackDto,
  CreateFeedbackTagDto,
  FeedbackSuggestionDto,
  RequestFeedbackDto,
  UpdateFeedbackTagDto,
} from './dto';
import { FeedbackType } from '@prisma/client';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const FEEDBACK_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const FEEDBACK_ACCESS_ROLES = ['EMPLOYEE', ...FEEDBACK_ADMIN_ROLES] as const;
// HR roles permitted to de-anonymize feedback (managers are intentionally excluded).
const FEEDBACK_HR_ADMIN_ROLES = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'];

@ApiTags('Feedback')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...FEEDBACK_ACCESS_ROLES)
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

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
    return roleCodes.some(code => FEEDBACK_HR_ADMIN_ROLES.includes(code));
  }

  private viewerIsFeedbackAdmin(user: AuthenticatedUser | null) {
    const roleCode = String(
      user?.role?.code || (user as { roleCode?: string } | null)?.roleCode || ''
    )
      .trim()
      .toUpperCase();
    return FEEDBACK_ADMIN_ROLES.includes(roleCode as (typeof FEEDBACK_ADMIN_ROLES)[number]);
  }

  private assertOwnOrAdminFeedbackScope(
    requestedEmployeeId: string,
    user: AuthenticatedUser | null
  ) {
    if (this.viewerIsFeedbackAdmin(user)) {
      return;
    }

    const actorEmployeeId = this.resolveEmployeeActorId(user);
    if (requestedEmployeeId !== actorEmployeeId) {
      throw new ForbiddenException('You can only access your own feedback');
    }
  }

  @Post()
  @ApiOperation({ summary: 'Create new feedback' })
  @ApiResponse({ status: 201, description: 'Feedback created successfully' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  create(@Body() dto: CreateFeedbackDto, @CurrentUser() user: AuthenticatedUser | null) {
    const fromEmployeeId = this.resolveEmployeeActorId(user, dto.fromEmployeeId);
    return this.feedbackService.create(
      fromEmployeeId,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post('request')
  @ApiOperation({ summary: 'Request feedback from another employee' })
  @ApiResponse({ status: 201, description: 'Feedback request created successfully' })
  requestFeedback(@Body() dto: RequestFeedbackDto, @CurrentUser() user: AuthenticatedUser | null) {
    const requestedByEmployeeId = this.resolveEmployeeActorId(user);
    return this.feedbackService.requestFeedback(requestedByEmployeeId, dto);
  }

  @Get('tags')
  @ApiOperation({ summary: 'List managed feedback tags' })
  @ApiResponse({ status: 200, description: 'Feedback tags retrieved successfully' })
  getTags(@Query('activeOnly') activeOnly?: string) {
    return this.feedbackService.listTags(activeOnly === 'true');
  }

  @Post('tags')
  @Roles(...FEEDBACK_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create or reactivate a managed feedback tag' })
  @ApiResponse({ status: 201, description: 'Feedback tag created successfully' })
  createTag(@Body() dto: CreateFeedbackTagDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.feedbackService.createTag(user?.employee?.id, dto);
  }

  @Patch('tags/:id')
  @Roles(...FEEDBACK_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a managed feedback tag' })
  @ApiResponse({ status: 200, description: 'Feedback tag updated successfully' })
  updateTag(@Param('id') id: string, @Body() dto: UpdateFeedbackTagDto) {
    return this.feedbackService.updateTag(id, dto);
  }

  @Get()
  @Roles(...FEEDBACK_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get all feedback with optional filters' })
  @ApiResponse({ status: 200, description: 'Feedback list retrieved successfully' })
  findAll(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @Query('type') type?: FeedbackType,
    @Query('toEmployeeId') toEmployeeId?: string,
    @Query('fromEmployeeId') fromEmployeeId?: string
  ) {
    return this.feedbackService.findAll({
      skip: skip ? parseInt(skip) : undefined,
      take: take ? parseInt(take) : undefined,
      type,
      toEmployeeId,
      fromEmployeeId,
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
      viewerIsHrAdmin: this.viewerIsHrAdmin(user),
    });
  }

  @Get('wall')
  @ApiOperation({ summary: 'Get authenticated employee feedback wall' })
  @ApiResponse({ status: 200, description: 'Feedback wall retrieved successfully' })
  getMyFeedbackWall(@CurrentUser() user: AuthenticatedUser | null) {
    const employeeId = this.resolveEmployeeActorId(user);
    return this.feedbackService.getFeedbackWall(
      employeeId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('wall/:employeeId')
  @Roles(...FEEDBACK_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get feedback wall for a specific employee' })
  @ApiResponse({ status: 200, description: 'Feedback wall retrieved successfully' })
  getFeedbackWall(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.feedbackService.getFeedbackWall(
      employeeId,
      resolveTenantScopeCompanyId(user ?? undefined),
      {
        employeeId: (user?.employee?.id as string | undefined) ?? null,
        isHrAdmin: this.viewerIsHrAdmin(user),
      }
    );
  }

  @Get('suggestions')
  @ApiOperation({ summary: 'Get AI-powered feedback writing suggestions' })
  @ApiResponse({ status: 200, description: 'Feedback suggestions retrieved successfully' })
  getSuggestions(
    @Query() query: FeedbackSuggestionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const employeeId = this.resolveEmployeeActorId(user);
    return this.feedbackService.getAiSuggestions(employeeId, query);
  }

  @Get('received/:employeeId')
  @Roles(...FEEDBACK_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get feedback received by an employee' })
  @ApiResponse({ status: 200, description: 'Received feedback retrieved successfully' })
  getReceived(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    this.assertOwnOrAdminFeedbackScope(employeeId, user);
    return this.feedbackService.getReceived(
      employeeId,
      this.viewerIsHrAdmin(user),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('given/:employeeId')
  @Roles(...FEEDBACK_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get feedback given by an employee' })
  @ApiResponse({ status: 200, description: 'Given feedback retrieved successfully' })
  getGiven(@Param('employeeId') employeeId: string, @CurrentUser() user: AuthenticatedUser | null) {
    this.assertOwnOrAdminFeedbackScope(employeeId, user);
    return this.feedbackService.getGiven(
      employeeId,
      this.viewerIsHrAdmin(user),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('stats/:employeeId')
  @Roles(...FEEDBACK_ACCESS_ROLES)
  @ApiOperation({ summary: 'Get feedback statistics for an employee' })
  @ApiResponse({ status: 200, description: 'Feedback stats retrieved successfully' })
  getStats(@Param('employeeId') employeeId: string, @CurrentUser() user: AuthenticatedUser | null) {
    this.assertOwnOrAdminFeedbackScope(employeeId, user);
    return this.feedbackService.getFeedbackStats(
      employeeId,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get(':id')
  @Roles(...FEEDBACK_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get feedback by ID' })
  @ApiResponse({ status: 200, description: 'Feedback retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Feedback not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.feedbackService.findOne(id, {
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
      viewerIsHrAdmin: this.viewerIsHrAdmin(user),
    });
  }

  @Post(':id/attachments')
  @Roles(...FEEDBACK_ADMIN_ROLES)
  @ApiOperation({ summary: 'Attach evidence/file metadata to feedback' })
  @ApiResponse({ status: 201, description: 'Feedback attachment created successfully' })
  addAttachment(
    @Param('id') id: string,
    @Body() dto: CreateFeedbackAttachmentDto,
    @Body('uploadedById') uploadedById: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const resolvedUploadedById = this.resolveEmployeeActorId(user, uploadedById);
    return this.feedbackService.addAttachment(id, resolvedUploadedById, dto, {
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
      viewerIsHrAdmin: this.viewerIsHrAdmin(user),
    });
  }

  @Get(':id/attachments')
  @Roles(...FEEDBACK_ADMIN_ROLES)
  @ApiOperation({ summary: 'List feedback attachments' })
  @ApiResponse({ status: 200, description: 'Feedback attachments retrieved successfully' })
  getAttachments(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.feedbackService.getAttachments(id, {
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
      viewerIsHrAdmin: this.viewerIsHrAdmin(user),
    });
  }
}
