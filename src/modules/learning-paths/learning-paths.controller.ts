import {
  Body,
  Controller,
  Delete,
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
import { LearningPathsService } from './learning-paths.service';
import { CreateLearningPathDto, UpdateLearningPathDto, AddPathCourseDto } from './dto';

const LEARNING_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN'];
const LEARNER_ROLES = ['EMPLOYEE', ...LEARNING_ADMIN_ROLES];

@ApiTags('Learning Paths')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('learning-paths')
export class LearningPathsController {
  constructor(private readonly learningPathsService: LearningPathsService) {}

  @Post()
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create a new learning path' })
  @ApiResponse({ status: 201, description: 'Learning path created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Body() dto: CreateLearningPathDto) {
    return this.learningPathsService.create(dto);
  }

  @Get()
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get all learning paths with optional filters' })
  @ApiResponse({ status: 200, description: 'Learning paths retrieved successfully' })
  findAll(
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('pathType') pathType?: any,
    @Query('search') search?: string
  ) {
    return this.learningPathsService.findAll({ skip, take, pathType, search });
  }

  @Get('recommendations/:employeeId')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get learning path recommendations for an employee' })
  @ApiResponse({ status: 200, description: 'Recommendations retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  getRecommendations(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.ensureSelfOrLearningAdmin(user, employeeId);
    return this.learningPathsService.getRecommendations(employeeId);
  }

  @Get(':id/analytics')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get learning path analytics' })
  @ApiResponse({ status: 200, description: 'Learning path analytics retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Learning path not found' })
  getAnalytics(@Param('id') id: string) {
    return this.learningPathsService.getPathAnalytics(id);
  }

  @Get(':id')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get a learning path by ID' })
  @ApiResponse({ status: 200, description: 'Learning path retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Learning path not found' })
  findOne(@Param('id') id: string) {
    return this.learningPathsService.findOne(id);
  }

  @Patch(':id')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a learning path by ID' })
  @ApiResponse({ status: 200, description: 'Learning path updated successfully' })
  @ApiResponse({ status: 404, description: 'Learning path not found' })
  update(@Param('id') id: string, @Body() dto: UpdateLearningPathDto) {
    return this.learningPathsService.update(id, dto);
  }

  @Post(':id/courses')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Add a course to a learning path' })
  @ApiResponse({ status: 201, description: 'Course added to learning path successfully' })
  @ApiResponse({ status: 404, description: 'Learning path not found' })
  addCourse(@Param('id') pathId: string, @Body() dto: AddPathCourseDto) {
    return this.learningPathsService.addCourse(pathId, dto);
  }

  @Delete('path-courses/:pathCourseId')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Remove a course from a learning path' })
  @ApiResponse({ status: 200, description: 'Course removed from learning path successfully' })
  @ApiResponse({ status: 404, description: 'Path course not found' })
  removeCourse(@Param('pathCourseId') pathCourseId: string) {
    return this.learningPathsService.removeCourse(pathCourseId);
  }

  private isLearningAdmin(user: AuthenticatedUser | null | undefined) {
    const roleCode = String(user?.role?.code || '').toUpperCase();
    return LEARNING_ADMIN_ROLES.includes(roleCode);
  }

  private ensureSelfOrLearningAdmin(
    user: AuthenticatedUser | null | undefined,
    employeeId: string
  ) {
    if (this.isLearningAdmin(user)) return;
    if (!user?.employee?.id || user.employee.id !== employeeId) {
      throw new ForbiddenException('You can only access your own learning recommendations');
    }
  }
}
