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
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CoursesService } from './courses.service';
import {
  CertificateDesignDto,
  CreateAssignmentDto,
  CreateCourseDto,
  CreateCourseModuleDto,
  CreateQuizDto,
  CreateQuizQuestionDto,
  EnrollCourseDto,
  FilterCoursesDto,
  GradeAssignmentSubmissionDto,
  ScormCommitDto,
  ScormSetValueDto,
  SubmitAssignmentDto,
  SubmitQuizAttemptDto,
  UpdateCourseDto,
  UpdateEnrollmentDto,
  UpdateModuleProgressDto,
} from './dto';

const LEARNING_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN'];
const LEARNER_ROLES = ['EMPLOYEE', ...LEARNING_ADMIN_ROLES];

@ApiTags('Courses')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('courses')
export class CoursesController {
  constructor(private readonly coursesService: CoursesService) {}

  // ---- Course CRUD ----
  @Post()
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create a new course' })
  @ApiResponse({ status: 201, description: 'Course created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Body() dto: CreateCourseDto) {
    return this.coursesService.create(dto);
  }

  @Get()
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get all courses with optional filters' })
  @ApiResponse({ status: 200, description: 'Courses retrieved successfully' })
  findAll(@Query() filters: FilterCoursesDto, @CurrentUser() user: AuthenticatedUser) {
    const learnerFilters = this.isLearningAdmin(user)
      ? filters
      : { ...filters, status: 'PUBLISHED' as any };
    return this.coursesService.findAll(learnerFilters);
  }

  @Get('dashboard')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get course dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics retrieved successfully' })
  getDashboard() {
    return this.coursesService.getDashboardStats();
  }

  @Get('my-learning/:employeeId')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get all enrollments for an employee' })
  @ApiResponse({ status: 200, description: 'Employee enrollments retrieved successfully' })
  getMyEnrollments(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.ensureSelfOrLearningAdmin(
      user,
      employeeId,
      'You can only access your own learning records'
    );
    return this.coursesService.getMyEnrollments(employeeId, user);
  }

  @Get('enrollments/:enrollmentId/modules/progress')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get per-module progress for an enrollment' })
  @ApiResponse({ status: 200, description: 'Module progress retrieved successfully' })
  async getModuleProgress(
    @Param('enrollmentId') enrollmentId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only access your own module progress'
    );
    return this.coursesService.getModuleProgress(enrollmentId);
  }

  @Patch('enrollments/:enrollmentId/modules/:moduleId/progress')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Update per-module learner progress' })
  @ApiResponse({ status: 200, description: 'Module progress updated successfully' })
  async updateModuleProgress(
    @Param('enrollmentId') enrollmentId: string,
    @Param('moduleId') moduleId: string,
    @Body() dto: UpdateModuleProgressDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only update your own module progress'
    );
    return this.coursesService.updateModuleProgress(enrollmentId, moduleId, dto);
  }

  // ---- SCORM Runtime Tracking (SCORM 1.2 / 2004 CMI Data Model) ----

  @Get('enrollments/:enrollmentId/modules/:moduleId/scorm/state')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get full SCORM CMI state for a learner module' })
  @ApiResponse({ status: 200, description: 'SCORM state retrieved successfully' })
  async getScormState(
    @Param('enrollmentId') enrollmentId: string,
    @Param('moduleId') moduleId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only access your own SCORM state'
    );
    return this.coursesService.getScormState(enrollmentId, moduleId);
  }

  @Get('enrollments/:enrollmentId/modules/:moduleId/scorm/value/:key')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'SCORM API GetValue — read a single CMI key' })
  async getScormValue(
    @Param('enrollmentId') enrollmentId: string,
    @Param('moduleId') moduleId: string,
    @Param('key') key: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only access your own SCORM data'
    );
    return this.coursesService.getScormValue(enrollmentId, moduleId, key);
  }

  @Post('enrollments/:enrollmentId/modules/:moduleId/scorm/value')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'SCORM API SetValue — write a single CMI key' })
  async setScormValue(
    @Param('enrollmentId') enrollmentId: string,
    @Param('moduleId') moduleId: string,
    @Body() dto: ScormSetValueDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only modify your own SCORM data'
    );
    return this.coursesService.setScormValue(enrollmentId, moduleId, dto);
  }

  @Post('enrollments/:enrollmentId/modules/:moduleId/scorm/commit')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({
    summary: 'SCORM API Commit — persist a batch of CMI values and accumulated session time',
  })
  async commitScormData(
    @Param('enrollmentId') enrollmentId: string,
    @Param('moduleId') moduleId: string,
    @Body() dto: ScormCommitDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only commit your own SCORM data'
    );
    return this.coursesService.commitScormData(enrollmentId, moduleId, dto);
  }

  @Post('enroll')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Enroll an employee in a course' })
  @ApiResponse({ status: 201, description: 'Enrollment created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid enrollment data' })
  enroll(@Body() dto: EnrollCourseDto, @CurrentUser() user: AuthenticatedUser) {
    return this.coursesService.enroll(this.normalizeEmployeePayload(user, dto), user);
  }

  @Patch('enrollments/:enrollmentId')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Update an enrollment (progress, status)' })
  @ApiResponse({ status: 200, description: 'Enrollment updated successfully' })
  @ApiResponse({ status: 404, description: 'Enrollment not found' })
  async updateEnrollment(
    @Param('enrollmentId') enrollmentId: string,
    @Body() dto: UpdateEnrollmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only update your own enrollment'
    );
    return this.coursesService.updateEnrollment(
      enrollmentId,
      this.normalizeEnrollmentUpdate(user, dto)
    );
  }

  @Post('enrollments/:enrollmentId/generate-certificate')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Issue a completion certificate for a completed enrollment' })
  @ApiResponse({ status: 200, description: 'Certificate issued successfully' })
  @ApiResponse({ status: 400, description: 'Course not yet completed' })
  @ApiResponse({ status: 404, description: 'Enrollment not found' })
  async generateCourseCertificate(
    @Param('enrollmentId') enrollmentId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only generate your own certificates'
    );
    return this.coursesService.generateCourseCertificate(enrollmentId);
  }

  @Get('certificate-files/:enrollmentId.pdf')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Download the completion certificate PDF for an enrollment' })
  @ApiResponse({ status: 200, description: 'Certificate PDF returned successfully' })
  @ApiResponse({ status: 404, description: 'Enrollment not found' })
  async downloadCourseCertificate(
    @Param('enrollmentId') enrollmentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response
  ) {
    const enrollment = await this.coursesService.getEnrollmentRecord(enrollmentId, user);
    this.ensureSelfOrLearningAdmin(
      user,
      enrollment.employeeId,
      'You can only download your own certificates'
    );
    const pdf = await this.coursesService.renderCourseCertificatePdf(enrollmentId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="course-certificate-${enrollmentId}.pdf"`
    );
    res.send(pdf);
  }

  @Get(':id/enrollments')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get all enrollments for a course' })
  @ApiResponse({ status: 200, description: 'Course enrollments retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Course not found' })
  getCourseEnrollments(@Param('id') courseId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.coursesService.getCourseEnrollments(courseId, user);
  }

  @Get(':id')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get a course by ID' })
  @ApiResponse({ status: 200, description: 'Course retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Course not found' })
  async findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const course = await this.coursesService.findOne(id);
    if (this.isLearningAdmin(user) || course.status === 'PUBLISHED') {
      return course;
    }

    const employeeId = this.requireEmployeeId(user);
    if (await this.coursesService.employeeHasCourseAccess(id, employeeId)) {
      return course;
    }

    throw new ForbiddenException('You can only view published or enrolled courses');
  }

  @Patch(':id')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a course by ID' })
  @ApiResponse({ status: 200, description: 'Course updated successfully' })
  @ApiResponse({ status: 404, description: 'Course not found' })
  update(@Param('id') id: string, @Body() dto: UpdateCourseDto) {
    return this.coursesService.update(id, dto);
  }

  // ---- Course Modules ----
  @Post(':id/modules')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Add a module to a course' })
  @ApiResponse({ status: 201, description: 'Module added successfully' })
  @ApiResponse({ status: 404, description: 'Course not found' })
  addModule(@Param('id') courseId: string, @Body() dto: CreateCourseModuleDto) {
    return this.coursesService.addModule(courseId, dto);
  }

  @Patch('modules/:moduleId')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a course module' })
  @ApiResponse({ status: 200, description: 'Module updated successfully' })
  @ApiResponse({ status: 404, description: 'Module not found' })
  updateModule(@Param('moduleId') moduleId: string, @Body() dto: CreateCourseModuleDto) {
    return this.coursesService.updateModule(moduleId, dto);
  }

  @Delete('modules/:moduleId')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Delete a course module' })
  @ApiResponse({ status: 200, description: 'Module deleted successfully' })
  @ApiResponse({ status: 404, description: 'Module not found' })
  deleteModule(@Param('moduleId') moduleId: string) {
    return this.coursesService.deleteModule(moduleId);
  }

  // ---- Assignment ----
  @Post(':id/assignments')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create an assignment for a course' })
  @ApiResponse({ status: 201, description: 'Assignment created successfully' })
  @ApiResponse({ status: 404, description: 'Course not found' })
  createAssignment(@Param('id') courseId: string, @Body() dto: CreateAssignmentDto) {
    return this.coursesService.createAssignment(courseId, dto);
  }

  @Get(':id/assignments')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get all assignments for a course' })
  @ApiResponse({ status: 200, description: 'Assignments retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Course not found' })
  getAssignments(@Param('id') courseId: string) {
    return this.coursesService.getAssignments(courseId);
  }

  @Get(':id/my-assignment-submissions/:employeeId')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get assignment submissions for an employee in a course' })
  getMyAssignmentSubmissions(
    @Param('id') courseId: string,
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.ensureSelfOrLearningAdmin(
      user,
      employeeId,
      'You can only access your own assignment submissions'
    );
    return this.coursesService.getMyAssignmentSubmissions(courseId, employeeId, user);
  }

  @Post('assignments/:assignmentModuleId/submissions')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Submit an assignment for grading' })
  submitAssignment(
    @Param('assignmentModuleId') assignmentModuleId: string,
    @Body() dto: SubmitAssignmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const employeeId = this.resolveEmployeeTarget(user, dto.employeeId);
    return this.coursesService.submitAssignment(assignmentModuleId, employeeId, dto);
  }

  @Get('assignments/:assignmentModuleId/submissions')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get submissions for an assignment' })
  getAssignmentSubmissions(
    @Param('assignmentModuleId') assignmentModuleId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.coursesService.getAssignmentSubmissions(assignmentModuleId, undefined, user);
  }

  @Patch('assignment-submissions/:submissionId/grade')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Grade an assignment submission' })
  gradeAssignmentSubmission(
    @Param('submissionId') submissionId: string,
    @Body() dto: GradeAssignmentSubmissionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.coursesService.gradeAssignmentSubmission(submissionId, dto, user?.employee?.id);
  }

  // ---- Certificate Design ----
  @Post(':id/certificate-design')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create or update certificate design for a course' })
  @ApiResponse({ status: 201, description: 'Certificate design saved successfully' })
  @ApiResponse({ status: 404, description: 'Course not found' })
  upsertCertificateDesign(@Param('id') courseId: string, @Body() dto: CertificateDesignDto) {
    return this.coursesService.upsertCertificateDesign(courseId, dto);
  }

  @Get(':id/certificate-design')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get certificate design for a course' })
  @ApiResponse({ status: 200, description: 'Certificate design retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Course not found' })
  getCertificateDesign(@Param('id') courseId: string) {
    return this.coursesService.getCertificateDesign(courseId);
  }

  // ---- Quizzes ----
  @Post('quizzes')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create a quiz for a course module' })
  @ApiResponse({ status: 201, description: 'Quiz created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid quiz data' })
  createQuiz(@Body() dto: CreateQuizDto) {
    return this.coursesService.createQuiz(dto);
  }

  @Post('quizzes/:quizId/questions')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Add a question to a quiz' })
  @ApiResponse({ status: 201, description: 'Question added successfully' })
  @ApiResponse({ status: 404, description: 'Quiz not found' })
  addQuizQuestion(@Param('quizId') quizId: string, @Body() dto: CreateQuizQuestionDto) {
    return this.coursesService.addQuizQuestion(quizId, dto);
  }

  @Get('quizzes/:quizId')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get a quiz with its questions' })
  @ApiResponse({ status: 200, description: 'Quiz retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Quiz not found' })
  getQuiz(@Param('quizId') quizId: string, @CurrentUser() user: AuthenticatedUser) {
    if (this.isLearningAdmin(user)) {
      return this.coursesService.getQuizWithQuestions(quizId);
    }

    return this.coursesService.getQuizForLearner(quizId, this.requireEmployeeId(user));
  }

  @Post('quizzes/:quizId/attempts')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Submit and persist a quiz attempt' })
  submitQuizAttempt(
    @Param('quizId') quizId: string,
    @Body() dto: SubmitQuizAttemptDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const employeeId = this.resolveEmployeeTarget(user, dto.employeeId);
    return this.coursesService.submitQuizAttempt(quizId, employeeId, dto);
  }

  @Get('quizzes/:quizId/attempts')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get persisted quiz attempts' })
  getQuizAttempts(
    @Param('quizId') quizId: string,
    @Query('employeeId') requestedEmployeeId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const employeeId = this.isLearningAdmin(user)
      ? requestedEmployeeId || undefined
      : this.requireEmployeeId(user);
    return this.coursesService.getQuizAttempts(quizId, employeeId, user);
  }

  private isLearningAdmin(user: AuthenticatedUser | null | undefined) {
    const roleCode = String(user?.role?.code || '').toUpperCase();
    return LEARNING_ADMIN_ROLES.includes(roleCode);
  }

  private requireEmployeeId(user: AuthenticatedUser | null | undefined) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new ForbiddenException('Employee profile is required for this learning action');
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

  private resolveEmployeeTarget(user: AuthenticatedUser, requestedEmployeeId?: string) {
    if (this.isLearningAdmin(user)) {
      return requestedEmployeeId || this.requireEmployeeId(user);
    }

    const actorEmployeeId = this.requireEmployeeId(user);
    if (requestedEmployeeId && requestedEmployeeId !== actorEmployeeId) {
      throw new ForbiddenException('You can only submit learning records for yourself');
    }
    return actorEmployeeId;
  }

  private normalizeEmployeePayload(user: AuthenticatedUser, dto: EnrollCourseDto): EnrollCourseDto {
    if (this.isLearningAdmin(user)) {
      return dto;
    }

    return {
      ...dto,
      employeeId: this.requireEmployeeId(user),
    };
  }

  private normalizeEnrollmentUpdate(
    user: AuthenticatedUser,
    dto: UpdateEnrollmentDto
  ): UpdateEnrollmentDto {
    if (this.isLearningAdmin(user)) {
      return dto;
    }

    return {
      progressPercent: dto.progressPercent,
      timeSpentMinutes: dto.timeSpentMinutes,
      rating: dto.rating,
      feedbackText: dto.feedbackText,
    };
  }
}
