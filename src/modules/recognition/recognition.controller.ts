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
import { RecognitionService } from './recognition.service';
import {
  CreateRecognitionDto,
  AddReactionDto,
  AddRecognitionCommentDto,
  CreateRewardCatalogItemDto,
  UpdateRewardCatalogItemDto,
  RedeemRewardDto,
  UpdateRedemptionDto,
} from './dto';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const RECOGNITION_ACCESS_ROLES = [
  'EMPLOYEE',
  'MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
] as const;
const RECOGNITION_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const RECOGNITION_PRIVILEGED_ROLES = new Set(RECOGNITION_ADMIN_ROLES);

@ApiTags('Recognition')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...RECOGNITION_ACCESS_ROLES)
@Controller('recognition')
export class RecognitionController {
  constructor(private readonly recognitionService: RecognitionService) {}

  // ===== Recognitions =====
  @Post()
  @ApiOperation({ summary: 'Create a new recognition' })
  @ApiResponse({ status: 201, description: 'Recognition created successfully' })
  create(@Body() dto: CreateRecognitionDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.recognitionService.createRecognition(
      {
        ...dto,
        giverId: this.resolveEmployeeScope(user, dto.giverId),
      },
      { actorIsPrivileged: this.isPrivileged(user) }
    );
  }

  @Get('wall')
  @ApiOperation({ summary: 'Get recognition wall (paginated)' })
  @ApiResponse({ status: 200, description: 'List of recognitions' })
  getWall(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('skip', new DefaultValuePipe(0), ParseIntPipe) skip?: number,
    @Query('take', new DefaultValuePipe(20), ParseIntPipe) take?: number,
    @Query('type') type?: string
  ) {
    return this.recognitionService.getRecognitionWall(
      { skip, take, type },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('leaderboard')
  @ApiOperation({ summary: 'Get recognition leaderboard' })
  @ApiResponse({ status: 200, description: 'Leaderboard data' })
  getLeaderboard(@CurrentUser() user: AuthenticatedUser | null, @Query('period') period?: string) {
    return this.recognitionService.getLeaderboard(
      period,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('dashboard')
  @Roles(...RECOGNITION_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get recognition dashboard stats' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user: AuthenticatedUser | null) {
    return this.recognitionService.getDashboardStats(
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('received/:employeeId')
  @ApiOperation({ summary: 'Get recognitions received by an employee' })
  @ApiResponse({ status: 200, description: 'List of recognitions received' })
  getReceived(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.recognitionService.getRecognitionsReceived(
      this.resolveEmployeeScope(user, employeeId)
    );
  }

  @Get('given/:employeeId')
  @ApiOperation({ summary: 'Get recognitions given by an employee' })
  @ApiResponse({ status: 200, description: 'List of recognitions given' })
  getGiven(@Param('employeeId') employeeId: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.recognitionService.getRecognitionsGiven(
      this.resolveEmployeeScope(user, employeeId)
    );
  }

  // ===== Reactions & Comments =====
  @Post('reactions')
  @ApiOperation({ summary: 'Add a reaction to a recognition' })
  @ApiResponse({ status: 201, description: 'Reaction added' })
  addReaction(@Body() dto: AddReactionDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.recognitionService.addReaction(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Delete('reactions/:recognitionId/:employeeId')
  @ApiOperation({ summary: 'Remove a reaction from a recognition' })
  @ApiResponse({ status: 200, description: 'Reaction removed' })
  removeReaction(
    @Param('recognitionId') recognitionId: string,
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.recognitionService.removeReaction(
      recognitionId,
      this.resolveEmployeeScope(user, employeeId),
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Post('comments')
  @ApiOperation({ summary: 'Add a comment to a recognition' })
  @ApiResponse({ status: 201, description: 'Comment added' })
  addComment(@Body() dto: AddRecognitionCommentDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.recognitionService.addComment(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // ===== Reward Catalog =====
  @Post('catalog')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create a reward catalog item' })
  @ApiResponse({ status: 201, description: 'Catalog item created' })
  createCatalogItem(
    @Body() dto: CreateRewardCatalogItemDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.recognitionService.createCatalogItem(
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('catalog')
  @ApiOperation({ summary: 'Get reward catalog items' })
  @ApiResponse({ status: 200, description: 'List of catalog items' })
  getCatalog(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('category') category?: string,
    @Query('search') search?: string
  ) {
    return this.recognitionService.findAllCatalogItems(
      { category, search },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('catalog/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update a reward catalog item' })
  @ApiResponse({ status: 200, description: 'Catalog item updated' })
  updateCatalogItem(
    @Param('id') id: string,
    @Body() dto: UpdateRewardCatalogItemDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.recognitionService.updateCatalogItem(
      id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  // ===== Redemptions & Points =====
  @Post('redeem')
  @ApiOperation({ summary: 'Redeem a reward' })
  @ApiResponse({ status: 201, description: 'Reward redeemed successfully' })
  redeemReward(@Body() dto: RedeemRewardDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.recognitionService.redeemReward(
      {
        ...dto,
        employeeId: this.resolveEmployeeScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('points/:employeeId')
  @ApiOperation({ summary: 'Get reward point balance for an employee' })
  @ApiResponse({ status: 200, description: 'Point balance' })
  getPointBalance(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.recognitionService.getPointBalance(this.resolveEmployeeScope(user, employeeId));
  }

  @Get('point-history/:employeeId')
  @ApiOperation({ summary: 'Get reward point history for an employee' })
  @ApiResponse({ status: 200, description: 'Point history' })
  getPointHistory(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.recognitionService.getPointHistory(this.resolveEmployeeScope(user, employeeId));
  }

  @Get('redemptions/:employeeId')
  @ApiOperation({ summary: 'Get redemptions for an employee' })
  @ApiResponse({ status: 200, description: 'List of redemptions' })
  getMyRedemptions(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.recognitionService.getMyRedemptions(this.resolveEmployeeScope(user, employeeId));
  }

  @Patch('redemptions/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update a redemption status' })
  @ApiResponse({ status: 200, description: 'Redemption updated' })
  updateRedemption(
    @Param('id') id: string,
    @Body() dto: UpdateRedemptionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.recognitionService.updateRedemption(
      id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a recognition by ID' })
  @ApiResponse({ status: 200, description: 'Recognition details' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.recognitionService.findOneRecognition(
      id,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  private isPrivileged(user: AuthenticatedUser | null): boolean {
    const roleCode = String(user?.role?.code || user?.roleCode || '')
      .trim()
      .toUpperCase();
    return RECOGNITION_PRIVILEGED_ROLES.has(roleCode as (typeof RECOGNITION_ADMIN_ROLES)[number]);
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

    if (RECOGNITION_PRIVILEGED_ROLES.has(roleCode as (typeof RECOGNITION_ADMIN_ROLES)[number])) {
      return requested || actorEmployeeId;
    }

    if (!actorEmployeeId) {
      throw new ForbiddenException('Authenticated employee profile is required');
    }
    if (requested && requested !== actorEmployeeId) {
      throw new ForbiddenException('You can only access your own recognition data');
    }
    return actorEmployeeId;
  }
}
