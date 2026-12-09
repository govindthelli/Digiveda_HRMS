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
import { TrainingService } from './training.service';
import {
  CreateTrainingLocationDto,
  CreateTrainingSessionDto,
  CreateTrainingTrainerDto,
  MarkTrainingAttendanceDto,
  NominateEmployeeDto,
  UpdateNominationDto,
  UpdateTrainingLocationDto,
  UpdateTrainingSessionDto,
  UpdateTrainingTrainerDto,
} from './dto';

const LEARNING_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN'];
const LEARNER_ROLES = ['EMPLOYEE', ...LEARNING_ADMIN_ROLES];

@ApiTags('Training')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('training')
export class TrainingController {
  constructor(private readonly trainingService: TrainingService) {}

  @Post('locations')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create a managed training location' })
  @ApiResponse({ status: 201, description: 'Training location created successfully' })
  createLocation(@Body() dto: CreateTrainingLocationDto) {
    return this.trainingService.createLocation(dto);
  }

  @Get('locations')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get managed training locations' })
  @ApiResponse({ status: 200, description: 'Training locations retrieved successfully' })
  findAllLocations(
    @Query('search') search?: string,
    @Query('includeInactive') includeInactive?: string
  ) {
    return this.trainingService.findAllLocations({
      search,
      includeInactive: includeInactive === 'true',
    });
  }

  @Get('locations/:id')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get a managed training location by ID' })
  @ApiResponse({ status: 200, description: 'Training location retrieved successfully' })
  findOneLocation(@Param('id') id: string) {
    return this.trainingService.findOneLocation(id);
  }

  @Patch('locations/:id')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a managed training location' })
  @ApiResponse({ status: 200, description: 'Training location updated successfully' })
  updateLocation(@Param('id') id: string, @Body() dto: UpdateTrainingLocationDto) {
    return this.trainingService.updateLocation(id, dto);
  }

  @Post('trainers')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create a managed training trainer' })
  @ApiResponse({ status: 201, description: 'Training trainer created successfully' })
  createTrainer(@Body() dto: CreateTrainingTrainerDto) {
    return this.trainingService.createTrainer(dto);
  }

  @Get('trainers')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get managed training trainers' })
  @ApiResponse({ status: 200, description: 'Training trainers retrieved successfully' })
  findAllTrainers(
    @Query('search') search?: string,
    @Query('includeInactive') includeInactive?: string
  ) {
    return this.trainingService.findAllTrainers({
      search,
      includeInactive: includeInactive === 'true',
    });
  }

  @Get('trainers/:id')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get a managed training trainer by ID' })
  @ApiResponse({ status: 200, description: 'Training trainer retrieved successfully' })
  findOneTrainer(@Param('id') id: string) {
    return this.trainingService.findOneTrainer(id);
  }

  @Patch('trainers/:id')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a managed training trainer' })
  @ApiResponse({ status: 200, description: 'Training trainer updated successfully' })
  updateTrainer(@Param('id') id: string, @Body() dto: UpdateTrainingTrainerDto) {
    return this.trainingService.updateTrainer(id, dto);
  }

  @Post('sessions')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create a new training session' })
  @ApiResponse({ status: 201, description: 'Training session created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  createSession(@Body() dto: CreateTrainingSessionDto) {
    return this.trainingService.createSession(dto);
  }

  @Get('sessions')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get all training sessions with optional filters' })
  @ApiResponse({ status: 200, description: 'Training sessions retrieved successfully' })
  findAllSessions(
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('status') status?: any,
    @Query('search') search?: string
  ) {
    return this.trainingService.findAllSessions({ skip, take, status, search }, user);
  }

  @Get('dashboard')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get training dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics retrieved successfully' })
  getDashboard() {
    return this.trainingService.getDashboardStats();
  }

  @Get('calendar')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get training calendar for a given year and optional month' })
  @ApiResponse({ status: 200, description: 'Training calendar retrieved successfully' })
  getCalendar(
    @CurrentUser() user: AuthenticatedUser,
    @Query('year') year: number,
    @Query('month') month?: number
  ) {
    return this.trainingService.getCalendar(
      Number(year) || new Date().getFullYear(),
      month ? Number(month) : undefined,
      user
    );
  }

  @Get('my-nominations/:employeeId')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get all training nominations for an employee' })
  @ApiResponse({ status: 200, description: 'Employee nominations retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  getMyNominations(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.ensureSelfOrLearningAdmin(
      user,
      employeeId,
      'You can only access your own training nominations'
    );
    return this.trainingService.getMyNominations(employeeId, user);
  }

  @Get('sessions/:id')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get a training session by ID' })
  @ApiResponse({ status: 200, description: 'Training session retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Training session not found' })
  findOneSession(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.trainingService.findOneSession(id, user);
  }

  @Patch('sessions/:id')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a training session by ID' })
  @ApiResponse({ status: 200, description: 'Training session updated successfully' })
  @ApiResponse({ status: 404, description: 'Training session not found' })
  updateSession(
    @Param('id') id: string,
    @Body() dto: UpdateTrainingSessionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.trainingService.updateSession(id, dto, user);
  }

  @Get('sessions/:id/attendance')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get per-day attendance records for a training session' })
  getSessionAttendance(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.trainingService.getSessionAttendance(id, user);
  }

  @Post('nominate')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Nominate an employee for a training session' })
  @ApiResponse({ status: 201, description: 'Nomination created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid nomination data' })
  nominate(@Body() dto: NominateEmployeeDto, @CurrentUser() user: AuthenticatedUser) {
    const actorEmployeeId = this.requireEmployeeId(user);
    // nominatedById is derived from the JWT inside the service and any body value
    // is ignored — never trust a client-supplied nominator id.
    return this.trainingService.nominate(
      {
        ...dto,
        employeeId: this.isLearningAdmin(user) ? dto.employeeId : actorEmployeeId,
        nominatedById: undefined,
      },
      user
    );
  }

  @Patch('nominations/:id')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Update a training nomination status' })
  @ApiResponse({ status: 200, description: 'Nomination updated successfully' })
  @ApiResponse({ status: 404, description: 'Nomination not found' })
  async updateNomination(
    @Param('id') nominationId: string,
    @Body() dto: UpdateNominationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const nomination = await this.trainingService.getNominationRecord(nominationId);
    if (this.isLearningAdmin(user)) {
      // approvedById is derived from the JWT inside the service; the body value is
      // never trusted for attribution.
      return this.trainingService.updateNomination(
        nominationId,
        { ...dto, approvedById: undefined },
        user
      );
    }

    this.ensureSelfOrLearningAdmin(
      user,
      nomination.employeeId,
      'You can only update your own training feedback'
    );
    return this.trainingService.updateNomination(
      nominationId,
      {
        feedbackRating: dto.feedbackRating,
        feedbackText: dto.feedbackText,
        effectiveness: dto.effectiveness,
      },
      user
    );
  }

  @Patch('nominations/:id/attendance')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Record per-day attendance for a training nomination' })
  markAttendance(
    @Param('id') nominationId: string,
    @Body() dto: MarkTrainingAttendanceDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    // markedById is derived from the JWT inside the service; the body value is
    // never trusted.
    return this.trainingService.markAttendance(
      nominationId,
      { ...dto, markedById: undefined },
      user
    );
  }

  private isLearningAdmin(user: AuthenticatedUser | null | undefined) {
    const roleCode = String(user?.role?.code || '').toUpperCase();
    return LEARNING_ADMIN_ROLES.includes(roleCode);
  }

  private requireEmployeeId(user: AuthenticatedUser | null | undefined) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new ForbiddenException('Employee profile is required for this training action');
    }
    return employeeId;
  }

  private ensureSelfOrLearningAdmin(
    user: AuthenticatedUser | null | undefined,
    employeeId: string,
    message: string
  ) {
    if (this.isLearningAdmin(user)) return;
    if (this.requireEmployeeId(user) !== employeeId) {
      throw new ForbiddenException(message);
    }
  }
}
