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
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  CreateCareerInterestDto,
  CreateCareerJobFamilyDto,
  CreateCareerLevelDto,
  CreateCareerLevelSkillRequirementDto,
  CreateCareerPathPlanDto,
  CreateCareerTrackDto,
  CreateSuccessionNominationDto,
  CreateSuccessionPlanDto,
  UpdateCareerInterestDto,
  UpdateCareerJobFamilyDto,
  UpdateCareerLevelDto,
  UpdateCareerLevelSkillRequirementDto,
  UpdateCareerPathPlanDto,
  UpdateCareerTrackDto,
  UpdateSuccessionNominationDto,
  UpdateSuccessionPlanDto,
} from './dto';
import { SuccessionService } from './succession.service';

function parseOptionalBoolean(value?: string): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value === 'true';
}

function parsePagination(page?: string, limit?: string): { page?: number; limit?: number } {
  const parsedPage = Number(page);
  const parsedLimit = Number(limit);
  return {
    page: Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : undefined,
    limit: Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.floor(parsedLimit) : undefined,
  };
}

@ApiTags('Succession Planning')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('succession')
export class SuccessionController {
  constructor(private readonly service: SuccessionService) {}

  @Post('plans')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create succession plan' })
  createPlan(@Body() dto: CreateSuccessionPlanDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createSuccessionPlan(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('plans')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List succession plans' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findPlans(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('isActive') isActive: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    const pagination = parsePagination(page, limit);
    return this.service.findSuccessionPlans(
      {
        companyId,
        isActive: parseOptionalBoolean(isActive),
        page: pagination.page,
        limit: pagination.limit,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('plans/:id')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get succession plan by ID' })
  findPlanById(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.findSuccessionPlanById(
      id,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Patch('plans/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update succession plan' })
  updatePlan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSuccessionPlanDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateSuccessionPlan(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(dto.companyId, user))
    );
  }

  @Post('plans/:id/successors')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create or update successor nomination' })
  createNomination(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSuccessionNominationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createSuccessionNomination(
      id,
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('plans/:id/successors')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List successor nominations for a plan' })
  findNominations(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.findSuccessionNominations(
      id,
      this.toActorContext(user, this.resolveCompanyId(undefined, user))
    );
  }

  @Patch('plans/:id/successors/:nominationId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update successor nomination' })
  updateNomination(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('nominationId', ParseUUIDPipe) nominationId: string,
    @Body() dto: UpdateSuccessionNominationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateSuccessionNomination(
      id,
      nominationId,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(dto.companyId, user))
    );
  }

  @Get('pipeline')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Succession pipeline view with risk and bench metrics' })
  @ApiQuery({ name: 'companyId', required: false })
  getPipeline(
    @Query('companyId') requestedCompanyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getPipeline(companyId, this.toActorContext(user, companyId));
  }

  @Post('career-paths')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create employee career path plan' })
  createCareerPath(@Body() dto: CreateCareerPathPlanDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createCareerPath(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('career-paths')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List career path plans' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findCareerPaths(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findCareerPaths(
      companyId,
      employeeId,
      this.toActorContext(user, companyId),
      parsePagination(page, limit)
    );
  }

  @Patch('career-paths/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update career path plan' })
  updateCareerPath(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerPathPlanDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateCareerPath(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(dto.companyId, user))
    );
  }

  @Post('job-families')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create career job family' })
  createCareerJobFamily(
    @Body() dto: CreateCareerJobFamilyDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createCareerJobFamily(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('job-families')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List career job families' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findCareerJobFamilies(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('isActive') isActive: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findCareerJobFamilies(
      companyId,
      parseOptionalBoolean(isActive),
      this.toActorContext(user, companyId),
      parsePagination(page, limit)
    );
  }

  @Patch('job-families/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update career job family' })
  updateCareerJobFamily(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerJobFamilyDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateCareerJobFamily(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(dto.companyId, user))
    );
  }

  @Post('career-tracks')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create career track' })
  createCareerTrack(@Body() dto: CreateCareerTrackDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createCareerTrack(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('career-tracks')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List career tracks' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'jobFamilyId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findCareerTracks(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('jobFamilyId') jobFamilyId: string | undefined,
    @Query('isActive') isActive: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findCareerTracks(
      companyId,
      jobFamilyId,
      parseOptionalBoolean(isActive),
      this.toActorContext(user, companyId),
      parsePagination(page, limit)
    );
  }

  @Patch('career-tracks/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update career track' })
  updateCareerTrack(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerTrackDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateCareerTrack(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(dto.companyId, user))
    );
  }

  @Post('career-levels')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create career level definition' })
  createCareerLevel(@Body() dto: CreateCareerLevelDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createCareerLevel(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('career-levels')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List career level definitions' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'trackId', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findCareerLevels(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('trackId') trackId: string | undefined,
    @Query('isActive') isActive: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findCareerLevels(
      companyId,
      trackId,
      parseOptionalBoolean(isActive),
      this.toActorContext(user, companyId),
      parsePagination(page, limit)
    );
  }

  @Patch('career-levels/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update career level definition' })
  updateCareerLevel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerLevelDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateCareerLevel(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(dto.companyId, user))
    );
  }

  @Post('career-level-skill-requirements')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create career level skill requirement' })
  createCareerLevelSkillRequirement(
    @Body() dto: CreateCareerLevelSkillRequirementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createCareerLevelSkillRequirement(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('career-level-skill-requirements')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List career level skill requirements' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'levelId', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findCareerLevelSkillRequirements(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('levelId') levelId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findCareerLevelSkillRequirements(
      companyId,
      levelId,
      this.toActorContext(user, companyId),
      parsePagination(page, limit)
    );
  }

  @Patch('career-level-skill-requirements/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update career level skill requirement' })
  updateCareerLevelSkillRequirement(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerLevelSkillRequirementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateCareerLevelSkillRequirement(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(dto.companyId, user))
    );
  }

  @Post('career-interests')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create employee career interest' })
  createCareerInterest(
    @Body() dto: CreateCareerInterestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.service.createCareerInterest(
      {
        ...dto,
        companyId,
      },
      this.toActorContext(user, companyId)
    );
  }

  @Get('career-interests')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List employee career interests' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findCareerInterests(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.findCareerInterests(
      companyId,
      employeeId,
      this.toActorContext(user, companyId),
      parsePagination(page, limit)
    );
  }

  @Patch('career-interests/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update employee career interest' })
  updateCareerInterest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerInterestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateCareerInterest(
      id,
      {
        ...dto,
        companyId: dto.companyId ? this.resolveCompanyId(dto.companyId, user) : undefined,
      },
      this.toActorContext(user, this.resolveCompanyId(dto.companyId, user))
    );
  }

  @Get('career-exploration')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Career exploration for an employee' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  getCareerExploration(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getCareerExploration(
      companyId,
      employeeId,
      this.toActorContext(user, companyId)
    );
  }

  @Get('path-recommendations')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Career path recommendations with gap analysis' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  getPathRecommendations(
    @Query('companyId') requestedCompanyId: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(requestedCompanyId, user);
    return this.service.getCareerPathRecommendations(
      companyId,
      employeeId,
      this.toActorContext(user, companyId)
    );
  }

  @Get('dashboard')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Succession dashboard summary' })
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
    return {
      companyId,
      employeeId: this.actorEmployeeId(user),
      roleCode:
        String(user?.role?.code || user?.role?.name || '')
          .trim()
          .toUpperCase() || null,
      isSuperAdmin: this.isSuperAdmin(user),
    };
  }
}
