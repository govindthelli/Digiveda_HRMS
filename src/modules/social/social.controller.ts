import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  DefaultValuePipe,
  ParseIntPipe,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { SocialService } from './social.service';
import {
  CreateSocialPostDto,
  UpdateSocialPostDto,
  CreateSocialCommentDto,
  ToggleLikeDto,
  CreateSocialGroupDto,
  UpdateSocialGroupDto,
  JoinGroupDto,
  VotePollDto,
} from './dto';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const SOCIAL_ACCESS_ROLES = [
  'EMPLOYEE',
  'MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
] as const;
const SOCIAL_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const SOCIAL_PRIVILEGED_ROLES = new Set(SOCIAL_ADMIN_ROLES);

@ApiTags('Social Feed')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...SOCIAL_ACCESS_ROLES)
@Controller('social')
export class SocialController {
  constructor(private readonly socialService: SocialService) {}

  // ===== Posts =====
  @Post('posts')
  @ApiOperation({ summary: 'Create a social post' })
  @ApiResponse({ status: 201, description: 'Post created successfully' })
  createPost(@Body() dto: CreateSocialPostDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.createPost(
      {
        ...dto,
        authorId: this.resolveEmployeeScope(user, dto.authorId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('feed')
  @ApiOperation({ summary: 'Get activity feed (paginated)' })
  @ApiResponse({ status: 200, description: 'Activity feed' })
  getFeed(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('skip', new DefaultValuePipe(0), ParseIntPipe) skip?: number,
    @Query('take', new DefaultValuePipe(20), ParseIntPipe) take?: number,
    @Query('groupId') groupId?: string
  ) {
    return this.socialService.getActivityFeed(
      { skip, take, groupId },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('dashboard')
  @Roles(...SOCIAL_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get social feed dashboard stats' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.getDashboardStats(resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get('posts/:id')
  @ApiOperation({ summary: 'Get a post by ID' })
  @ApiResponse({ status: 200, description: 'Post details' })
  findOnePost(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.findOnePost(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch('posts/:id')
  @Roles(...SOCIAL_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a social post' })
  @ApiResponse({ status: 200, description: 'Post updated successfully' })
  updatePost(
    @Param('id') id: string,
    @Body() dto: UpdateSocialPostDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.socialService.updatePost(id, dto, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Delete('posts/:id')
  @Roles(...SOCIAL_ADMIN_ROLES)
  @ApiOperation({ summary: 'Delete a social post' })
  @ApiResponse({ status: 200, description: 'Post deleted successfully' })
  deletePost(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.deletePost(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  // ===== Comments =====
  @Post('comments')
  @ApiOperation({ summary: 'Add a comment to a post' })
  @ApiResponse({ status: 201, description: 'Comment added' })
  addComment(@Body() dto: CreateSocialCommentDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.addComment(
      {
        ...dto,
        authorId: this.resolveEmployeeScope(user, dto.authorId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Delete('comments/:id')
  @Roles(...SOCIAL_ADMIN_ROLES)
  @ApiOperation({ summary: 'Delete a comment' })
  @ApiResponse({ status: 200, description: 'Comment deleted' })
  deleteComment(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.deleteComment(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  // ===== Likes =====
  @Post('likes')
  @ApiOperation({ summary: 'Toggle like on a post' })
  @ApiResponse({ status: 200, description: 'Like toggled' })
  toggleLike(@Body() dto: ToggleLikeDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.toggleLike(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post('polls/vote')
  @ApiOperation({ summary: 'Cast or update a vote on a poll post' })
  @ApiResponse({ status: 200, description: 'Poll vote recorded' })
  votePoll(@Body() dto: VotePollDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.votePoll(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // ===== Groups =====
  @Post('groups')
  @ApiOperation({ summary: 'Create a social group' })
  @ApiResponse({ status: 201, description: 'Group created successfully' })
  createGroup(@Body() dto: CreateSocialGroupDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.createGroup(
      {
        ...dto,
        createdById: this.resolveEmployeeScope(user, dto.createdById),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('groups')
  @ApiOperation({ summary: 'Get all social groups' })
  @ApiResponse({ status: 200, description: 'List of groups' })
  findAllGroups(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('category') category?: string,
    @Query('search') search?: string
  ) {
    return this.socialService.findAllGroups(
      { category, search },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('groups/my/:employeeId')
  @ApiOperation({ summary: 'Get groups an employee belongs to' })
  @ApiResponse({ status: 200, description: 'List of joined groups' })
  getMyGroups(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.socialService.getMyGroups(
      this.resolveEmployeeScope(user, employeeId),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('groups/:id')
  @ApiOperation({ summary: 'Get a group by ID' })
  @ApiResponse({ status: 200, description: 'Group details' })
  findOneGroup(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.findOneGroup(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch('groups/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update a social group' })
  @ApiResponse({ status: 200, description: 'Group updated successfully' })
  updateGroup(
    @Param('id') id: string,
    @Body() dto: UpdateSocialGroupDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.socialService.updateGroup(id, dto, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Post('groups/join')
  @ApiOperation({ summary: 'Join a social group' })
  @ApiResponse({ status: 201, description: 'Joined group successfully' })
  joinGroup(@Body() dto: JoinGroupDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.socialService.joinGroup(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Delete('groups/:groupId/leave/:employeeId')
  @ApiOperation({ summary: 'Leave a social group' })
  @ApiResponse({ status: 200, description: 'Left group successfully' })
  leaveGroup(
    @Param('groupId') groupId: string,
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.socialService.leaveGroup(
      groupId,
      this.resolveEmployeeScope(user, employeeId),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  private resolveEmployeeScope(
    user: AuthenticatedUser | null,
    requestedEmployeeId?: string | null
  ): string {
    const actorEmployeeId = String(user?.employee?.id || '').trim();
    const requested = String(requestedEmployeeId || '').trim();
    const roleCode = String(user?.role?.code || user?.roleCode || '')
      .trim()
      .toUpperCase();

    if (SOCIAL_PRIVILEGED_ROLES.has(roleCode as (typeof SOCIAL_ADMIN_ROLES)[number])) {
      return requested || actorEmployeeId;
    }

    if (!actorEmployeeId) {
      throw new ForbiddenException('Authenticated employee profile is required');
    }
    if (requested && requested !== actorEmployeeId) {
      throw new ForbiddenException('You can only act as yourself');
    }
    return actorEmployeeId;
  }
}
