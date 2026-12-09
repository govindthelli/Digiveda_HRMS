import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { SkillsService } from './skills.service';
import {
  CreateSkillCategoryDto,
  UpdateSkillCategoryDto,
  CreateSkillDto,
  UpdateSkillDto,
  AssessSkillDto,
  UpdateEmployeeSkillDto,
} from './dto';

@ApiTags('Skills')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('skills')
export class SkillsController {
  constructor(private readonly skillsService: SkillsService) {}

  // ---- Categories ----
  @Post('categories')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Create a new skill category' })
  @ApiResponse({ status: 201, description: 'Skill category created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  createCategory(@Body() dto: CreateSkillCategoryDto) {
    return this.skillsService.createCategory(dto);
  }

  @Get('categories')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get all skill categories' })
  @ApiResponse({ status: 200, description: 'Skill categories retrieved successfully' })
  findAllCategories() {
    return this.skillsService.findAllCategories();
  }

  @Patch('categories/:id')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Update a skill category by ID' })
  @ApiResponse({ status: 200, description: 'Skill category updated successfully' })
  @ApiResponse({ status: 404, description: 'Skill category not found' })
  updateCategory(@Param('id') id: string, @Body() dto: UpdateSkillCategoryDto) {
    return this.skillsService.updateCategory(id, dto);
  }

  // ---- Skills ----
  @Post()
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Create a new skill' })
  @ApiResponse({ status: 201, description: 'Skill created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  createSkill(@Body() dto: CreateSkillDto) {
    return this.skillsService.createSkill(dto);
  }

  @Get()
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get all skills with optional filters' })
  @ApiResponse({ status: 200, description: 'Skills retrieved successfully' })
  findAllSkills(
    @Query('categoryId') categoryId?: string,
    @Query('search') search?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number
  ) {
    return this.skillsService.findAllSkills({ categoryId, search, skip, take });
  }

  @Get(':id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get a skill by ID' })
  @ApiResponse({ status: 200, description: 'Skill retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Skill not found' })
  findOneSkill(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.skillsService.findOneSkill(id, user);
  }

  @Patch(':id')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Update a skill by ID' })
  @ApiResponse({ status: 200, description: 'Skill updated successfully' })
  @ApiResponse({ status: 404, description: 'Skill not found' })
  updateSkill(@Param('id') id: string, @Body() dto: UpdateSkillDto) {
    return this.skillsService.updateSkill(id, dto);
  }

  // ---- Employee Skills / Assessment ----
  @Post('assess')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Assess an employee skill' })
  @ApiResponse({ status: 201, description: 'Skill assessment recorded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid assessment data' })
  async assessSkill(@Body() dto: AssessSkillDto, @CurrentUser() user: AuthenticatedUser) {
    return this.skillsService.assessSkill(await this.normalizeAssessmentPayload(dto, user), user);
  }

  @Patch('employee-skills/:id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Update an employee skill record' })
  @ApiResponse({ status: 200, description: 'Employee skill updated successfully' })
  @ApiResponse({ status: 404, description: 'Employee skill not found' })
  async updateEmployeeSkill(
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeSkillDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.skillsService.updateEmployeeSkill(
      id,
      await this.normalizeEmployeeSkillUpdate(id, dto, user),
      user
    );
  }

  @Get('employee/:employeeId')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get all skills for an employee' })
  @ApiResponse({ status: 200, description: 'Employee skills retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  getEmployeeSkills(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.ensureSelfOrPrivileged(user, employeeId);
    return this.skillsService.getEmployeeSkills(employeeId, user);
  }

  @Get('gap-analysis/:employeeId')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get skill gap analysis for an employee' })
  @ApiResponse({ status: 200, description: 'Skill gap analysis retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  getSkillGapAnalysis(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.ensureSelfOrPrivileged(user, employeeId);
    return this.skillsService.getSkillGapAnalysis(employeeId, user);
  }

  @Get('gap-report/:employeeId')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get skill gap report for an employee' })
  @ApiResponse({ status: 200, description: 'Skill gap report retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  getGapReport(@Param('employeeId') employeeId: string, @CurrentUser() user: AuthenticatedUser) {
    this.ensureSelfOrPrivileged(user, employeeId);
    return this.skillsService.getGapReport(employeeId, user);
  }

  @Get('recommendations/:employeeId')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get learning recommendations based on skill gaps' })
  @ApiResponse({ status: 200, description: 'Learning recommendations retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  getRecommendations(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.ensureSelfOrPrivileged(user, employeeId);
    return this.skillsService.getLearningRecommendations(employeeId, user);
  }

  @Get('team-matrix/:managerId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get team skill matrix for a manager' })
  @ApiResponse({ status: 200, description: 'Team skill matrix retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Manager not found' })
  getTeamSkillMatrix(
    @Param('managerId') managerId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.skillsService.getTeamSkillMatrix(managerId, user);
  }

  private isPrivilegedRole(user: AuthenticatedUser) {
    const roleCode = String(user?.role?.code || '').toUpperCase();
    return ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(roleCode);
  }

  private isManagerRole(user: AuthenticatedUser) {
    return String(user?.role?.code || '').toUpperCase() === 'MANAGER';
  }

  private ensureSelfOrPrivileged(user: AuthenticatedUser, employeeId: string) {
    if (this.isPrivilegedRole(user)) {
      return;
    }

    const actorEmployeeId = user?.employee?.id;
    if (!actorEmployeeId || actorEmployeeId !== employeeId) {
      throw new ForbiddenException('You can only access your own employee skills');
    }
  }

  private async normalizeAssessmentPayload(
    dto: AssessSkillDto,
    user: AuthenticatedUser
  ): Promise<AssessSkillDto> {
    if (this.isPrivilegedRole(user)) {
      return dto;
    }

    const actorEmployeeId = user?.employee?.id;

    // A line MANAGER may perform a manager-assessment of a direct report (spec 9.4):
    // they may set managerRating for an employee whose reportingManagerId is the
    // manager, with the assessor recorded server-side. They cannot set selfRating
    // for someone else.
    if (this.isManagerRole(user) && actorEmployeeId && dto.employeeId !== actorEmployeeId) {
      if (!(await this.skillsService.isDirectReport(dto.employeeId, actorEmployeeId))) {
        throw new ForbiddenException('You can only assess skills of your own direct reports');
      }

      return {
        employeeId: dto.employeeId,
        skillId: dto.skillId,
        managerRating: dto.managerRating,
        assessedById: actorEmployeeId,
        targetProficiency: dto.targetProficiency,
        testScore: dto.testScore,
        certificationId: dto.certificationId,
        notes: dto.notes,
      };
    }

    if (!actorEmployeeId || actorEmployeeId !== dto.employeeId) {
      throw new ForbiddenException('You can only assess your own employee skills');
    }

    return {
      employeeId: actorEmployeeId,
      skillId: dto.skillId,
      selfRating: dto.selfRating,
      targetProficiency: dto.targetProficiency,
      testScore: dto.testScore,
      certificationId: dto.certificationId,
      notes: dto.notes,
    };
  }

  private async normalizeEmployeeSkillUpdate(
    employeeSkillId: string,
    dto: UpdateEmployeeSkillDto,
    user: AuthenticatedUser
  ) {
    if (this.isPrivilegedRole(user)) {
      return dto;
    }

    const actorEmployeeId = user?.employee?.id;
    if (!actorEmployeeId) {
      throw new ForbiddenException('Employee profile is required to update skills');
    }

    const employeeSkill = await this.skillsService.getEmployeeSkillRecord(employeeSkillId, user);

    // A line MANAGER may manager-assess a direct report's existing skill record:
    // they may set managerRating (assessor recorded server-side) but not selfRating.
    if (this.isManagerRole(user) && employeeSkill.employeeId !== actorEmployeeId) {
      if (!(await this.skillsService.isDirectReport(employeeSkill.employeeId, actorEmployeeId))) {
        throw new ForbiddenException('You can only update skills of your own direct reports');
      }

      return {
        managerRating: dto.managerRating,
        assessedById: actorEmployeeId,
        targetProficiency: dto.targetProficiency,
        testScore: dto.testScore,
        certificationId: dto.certificationId,
        notes: dto.notes,
      };
    }

    if (employeeSkill.employeeId !== actorEmployeeId) {
      throw new ForbiddenException('You can only update your own employee skills');
    }

    return {
      selfRating: dto.selfRating,
      targetProficiency: dto.targetProficiency,
      testScore: dto.testScore,
      certificationId: dto.certificationId,
      notes: dto.notes,
    };
  }
}
