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
import { SurveysService } from './surveys.service';
import {
  CreateSurveyDto,
  UpdateSurveyDto,
  CreateSurveyQuestionDto,
  UpdateSurveyQuestionDto,
  DuplicateSurveyDto,
  SubmitSurveyResponseDto,
  CreateQuestionBankItemDto,
  UpdateQuestionBankItemDto,
  AddQuestionFromBankDto,
} from './dto';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const SURVEY_RESPONSE_PRIVILEGED_ROLES = new Set([
  'MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
]);

@ApiTags('Surveys')
@ApiBearerAuth('JWT-auth')
@Controller('surveys')
export class SurveysController {
  constructor(private readonly surveysService: SurveysService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Create a new survey' })
  @ApiResponse({ status: 201, description: 'Survey created successfully' })
  create(@Body() dto: CreateSurveyDto, @CurrentUser() user: AuthenticatedUser | null) {
    // Bind the survey to the creating employee (mirrors duplicate()). Survey has no own
    // companyId column — tenant scope is derived from createdBy.companyId — so without this
    // the row persists with createdById=NULL and the entire post-create workflow
    // (questions/activate/respond/results) 404s for every tenant-bound caller, even the creator.
    return this.surveysService.create({
      ...dto,
      createdById: dto.createdById || String(user?.employee?.id || '').trim() || undefined,
    });
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Get all surveys (paginated with filters)' })
  @ApiResponse({ status: 200, description: 'List of surveys' })
  findAll(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('skip', new DefaultValuePipe(0), ParseIntPipe) skip?: number,
    @Query('take', new DefaultValuePipe(20), ParseIntPipe) take?: number,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('search') search?: string
  ) {
    return this.surveysService.findAll(
      { skip, take, type, status, search },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Get('templates')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Get survey templates' })
  @ApiResponse({ status: 200, description: 'List of survey templates' })
  getTemplates(@CurrentUser() user: AuthenticatedUser | null) {
    return this.surveysService.getTemplates(resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get('dashboard')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Get survey dashboard stats' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user: AuthenticatedUser | null) {
    return this.surveysService.getDashboardStats(resolveTenantScopeCompanyId(user ?? undefined));
  }

  // ===== Question Bank (static routes — declared before GET /:id) =====
  @Get('question-bank')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'List reusable survey question bank items' })
  @ApiResponse({ status: 200, description: 'List of question bank items' })
  listQuestionBank(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('companyId') companyId?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('includeInactive') includeInactive?: string
  ) {
    return this.surveysService.listQuestionBank({
      companyId: this.resolveCompanyScope(user, companyId),
      category,
      search,
      includeInactive: includeInactive === 'true',
    });
  }

  @Post('question-bank')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Create a reusable survey question bank item' })
  @ApiResponse({ status: 201, description: 'Question bank item created' })
  createQuestionBankItem(@Body() dto: CreateQuestionBankItemDto) {
    return this.surveysService.createQuestionBankItem(dto);
  }

  @Patch('question-bank/:itemId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Update a survey question bank item' })
  @ApiResponse({ status: 200, description: 'Question bank item updated' })
  updateQuestionBankItem(@Param('itemId') itemId: string, @Body() dto: UpdateQuestionBankItemDto) {
    return this.surveysService.updateQuestionBankItem(itemId, dto);
  }

  @Delete('question-bank/:itemId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Delete a survey question bank item' })
  @ApiResponse({ status: 200, description: 'Question bank item deleted' })
  deleteQuestionBankItem(@Param('itemId') itemId: string) {
    return this.surveysService.deleteQuestionBankItem(itemId);
  }

  @Post('duplicate/:templateId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Duplicate a survey from a template' })
  @ApiResponse({ status: 201, description: 'Survey duplicated successfully' })
  duplicate(
    @Param('templateId') templateId: string,
    @Body() dto: DuplicateSurveyDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.surveysService.duplicateFromTemplate(templateId, dto.title, {
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
      createdById: String(user?.employee?.id || '').trim() || undefined,
    });
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Get a survey by ID' })
  @ApiResponse({ status: 200, description: 'Survey details' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.surveysService.findOne(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Update a survey' })
  @ApiResponse({ status: 200, description: 'Survey updated successfully' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateSurveyDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.surveysService.update(id, dto, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get(':id/results')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Get survey results' })
  @ApiResponse({ status: 200, description: 'Survey results data' })
  getResults(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.surveysService.getSurveyResults(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Get(':id/enps')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Get eNPS score for a survey' })
  @ApiResponse({ status: 200, description: 'eNPS score data' })
  getENPS(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.surveysService.getENPSScore(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  // ===== Questions =====
  @Post('questions')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Add a question to a survey' })
  @ApiResponse({ status: 201, description: 'Question added' })
  addQuestion(@Body() dto: CreateSurveyQuestionDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.surveysService.addQuestion(dto, resolveTenantScopeCompanyId(user ?? undefined));
  }

  @Post(':surveyId/questions/from-bank')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Add a question to a survey from the question bank' })
  @ApiResponse({ status: 201, description: 'Question added from bank' })
  addQuestionFromBank(
    @Param('surveyId') surveyId: string,
    @Body() dto: AddQuestionFromBankDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.surveysService.addQuestionFromBank(
      surveyId,
      dto.bankItemId,
      dto.sortOrder,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Patch('questions/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Update a survey question' })
  @ApiResponse({ status: 200, description: 'Question updated' })
  updateQuestion(
    @Param('id') id: string,
    @Body() dto: UpdateSurveyQuestionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.surveysService.updateQuestion(
      id,
      dto,
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  @Delete('questions/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Delete a survey question' })
  @ApiResponse({ status: 200, description: 'Question deleted' })
  deleteQuestion(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    return this.surveysService.deleteQuestion(id, resolveTenantScopeCompanyId(user ?? undefined));
  }

  // ===== Responses =====
  @Post('respond')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Submit a survey response' })
  @ApiResponse({ status: 201, description: 'Response submitted successfully' })
  submitResponse(
    @Body() dto: SubmitSurveyResponseDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.surveysService.submitResponse(
      {
        ...dto,
        employeeId: this.resolveResponderScope(user, dto.employeeId),
      },
      resolveTenantScopeCompanyId(user ?? undefined)
    );
  }

  /**
   * Tenant-scope a question-bank listing. A non-super-admin caller is forced to
   * their own company; a super-admin may pass any companyId (or none for all).
   */
  private resolveCompanyScope(
    user: AuthenticatedUser | null,
    requestedCompanyId?: string
  ): string | undefined {
    const scopeCompanyId = resolveTenantScopeCompanyId(user ?? undefined);
    const requested = String(requestedCompanyId || '').trim();

    // Super-admin / unbound caller: honour the requested filter (may be empty = all).
    if (scopeCompanyId === null) {
      return requested || undefined;
    }
    if (requested && requested !== scopeCompanyId) {
      throw new ForbiddenException('You can only access your own company question bank');
    }
    return scopeCompanyId;
  }

  /**
   * Bind a non-anonymous survey response to the authenticated employee. Privileged
   * roles (HR/Manager) may submit on behalf of another employee (e.g. paper-form
   * data entry); a plain employee may only submit as themselves. The service nulls
   * employeeId for anonymous surveys regardless of what is passed here.
   */
  private resolveResponderScope(
    user: AuthenticatedUser | null,
    requestedEmployeeId?: string | null
  ): string | undefined {
    const actorEmployeeId = String(user?.employee?.id || '').trim();
    const requested = String(requestedEmployeeId || '').trim();
    const roleCode = String(user?.role?.code || user?.roleCode || '')
      .trim()
      .toUpperCase();

    if (SURVEY_RESPONSE_PRIVILEGED_ROLES.has(roleCode)) {
      return requested || actorEmployeeId || undefined;
    }

    // A non-privileged caller may never attribute a response to someone else. If the
    // caller has a bound employee profile, force the response to it; a mismatching
    // body value is rejected. If they have no profile, pass undefined and let the
    // service decide (anonymous surveys null it; non-anonymous reject as required).
    if (actorEmployeeId) {
      if (requested && requested !== actorEmployeeId) {
        throw new ForbiddenException('You can only submit a survey response as yourself');
      }
      return actorEmployeeId;
    }
    if (requested) {
      throw new ForbiddenException('You can only submit a survey response as yourself');
    }
    return undefined;
  }
}
