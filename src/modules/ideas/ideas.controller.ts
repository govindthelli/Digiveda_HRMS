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
import { IdeasService } from './ideas.service';
import { CreateIdeaDto, UpdateIdeaDto, EvaluateIdeaDto, IdeaCommentDto, VoteIdeaDto } from './dto';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const IDEA_ACCESS_ROLES = ['EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const IDEA_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const IDEA_PRIVILEGED_ROLES = new Set(IDEA_ADMIN_ROLES);

@ApiTags('Ideas & Innovation')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...IDEA_ACCESS_ROLES)
@Controller('ideas')
export class IdeasController {
  constructor(private readonly ideasService: IdeasService) {}

  @Post()
  @ApiOperation({ summary: 'Submit a new idea' })
  @ApiResponse({ status: 201, description: 'Idea submitted successfully' })
  create(@Body() dto: CreateIdeaDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.ideasService.create({
      ...dto,
      authorId: this.resolveEmployeeScope(user, dto.authorId),
    });
  }

  @Get()
  @ApiOperation({ summary: 'Get all ideas (paginated with filters)' })
  @ApiResponse({ status: 200, description: 'List of ideas' })
  findAll(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('skip', new DefaultValuePipe(0), ParseIntPipe) skip?: number,
    @Query('take', new DefaultValuePipe(20), ParseIntPipe) take?: number,
    @Query('category') category?: string,
    @Query('status') status?: string,
    @Query('search') search?: string
  ) {
    return this.ideasService.findAll(
      { skip, take, category, status, search },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('trending')
  @ApiOperation({ summary: 'Get trending ideas' })
  @ApiResponse({ status: 200, description: 'List of trending ideas' })
  getTrending(@CurrentUser() user: AuthenticatedUser | null, @Query('limit') limit?: number) {
    return this.ideasService.getTrending(
      limit ? Number(limit) : 10,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('dashboard')
  @Roles(...IDEA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get ideas dashboard stats' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user: AuthenticatedUser | null) {
    return this.ideasService.getDashboardStats(resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get('my/:authorId')
  @ApiOperation({ summary: 'Get ideas submitted by an employee' })
  @ApiResponse({ status: 200, description: 'List of own ideas' })
  getMyIdeas(@Param('authorId') authorId: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.ideasService.getMyIdeas(this.resolveEmployeeScope(user, authorId));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an idea by ID' })
  @ApiResponse({ status: 200, description: 'Idea details' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.ideasService.findOne(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch(':id')
  @Roles(...IDEA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update an idea' })
  @ApiResponse({ status: 200, description: 'Idea updated successfully' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateIdeaDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.ideasService.update(id, dto, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch(':id/evaluate')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Evaluate an idea (approve/reject)' })
  @ApiResponse({ status: 200, description: 'Idea evaluated' })
  evaluate(
    @Param('id') id: string,
    @Body() dto: EvaluateIdeaDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    // Bind the evaluator to the authenticated actor — never trust a client-supplied
    // evaluatorId, which would let a privileged user falsify who approved/rejected
    // an idea and who awarded the reward points.
    return this.ideasService.evaluate(
      id,
      { ...dto, evaluatorId: this.resolveActorEmployeeId(user) },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // ===== Voting =====
  @Post('vote')
  @ApiOperation({ summary: 'Vote on an idea' })
  @ApiResponse({ status: 201, description: 'Vote recorded' })
  vote(@Body() dto: VoteIdeaDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.ideasService.vote(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // ===== Comments =====
  @Post('comments')
  @ApiOperation({ summary: 'Add a comment to an idea' })
  @ApiResponse({ status: 201, description: 'Comment added' })
  addComment(@Body() dto: IdeaCommentDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.ideasService.addComment(
      {
        ...dto,
        authorId: this.resolveEmployeeScope(user, dto.authorId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Delete('comments/:id')
  @Roles(...IDEA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Delete an idea comment' })
  @ApiResponse({ status: 200, description: 'Comment deleted' })
  deleteComment(@Param('id') id: string) {
    return this.ideasService.deleteComment(id);
  }

  /**
   * Resolve the authenticated actor's own employee id for actions that must be
   * attributed to the caller (e.g. idea evaluation). Ignores any client-supplied
   * value so the audit trail (status transitions, reward-point minting) cannot be
   * forged.
   */
  private resolveActorEmployeeId(user: AuthenticatedUser | null): string {
    const actorEmployeeId = String(user?.employee?.id || '').trim();
    if (!actorEmployeeId) {
      throw new ForbiddenException('Authenticated employee profile is required');
    }
    return actorEmployeeId;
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

    if (IDEA_PRIVILEGED_ROLES.has(roleCode as (typeof IDEA_ADMIN_ROLES)[number])) {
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
