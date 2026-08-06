import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { LettersService } from './letters.service';
import {
  CreateLetterTemplateDto,
  UpdateLetterTemplateDto,
  GenerateLetterDto,
  BulkGenerateLetterDto,
  CreateFormSubmissionDto,
  CreateFormTemplateDto,
  DeliverLetterDto,
  SignLetterDto,
  DraftLetterTemplateDto,
  DraftFormSchemaDto,
  ReviewFormSubmissionDto,
  UpdateFormTemplateDto,
} from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

const LETTER_ACCESS_ROLES = [
  'EMPLOYEE',
  'MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
  'ADMIN',
] as const;

@ApiTags('Letters')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...LETTER_ACCESS_ROLES)
@Controller('letters')
export class LettersController {
  constructor(private readonly lettersService: LettersService) {}

  // ===== Templates =====

  @Post('templates')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create a new letter template' })
  @ApiResponse({ status: 201, description: 'Letter template created successfully' })
  createTemplate(@Body() dto: CreateLetterTemplateDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lettersService.createTemplate(dto, this.requireCompanyId(user));
  }

  @Get('metadata')
  @ApiOperation({ summary: 'Get letter module metadata' })
  getMetadata(@CurrentUser() user?: AuthenticatedUser) {
    return this.lettersService.getMetadata(this.toActorContext(user));
  }

  @Post('templates/draft')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Draft a letter template using the configured local AI model' })
  draftTemplate(@Body() dto: DraftLetterTemplateDto) {
    return this.lettersService.draftTemplateWithAi(dto);
  }

  @Post('forms/draft')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Draft a structured form schema using the configured local AI model' })
  draftForm(@Body() dto: DraftFormSchemaDto) {
    return this.lettersService.draftFormWithAi(dto);
  }

  @Post('forms')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create a persisted form template' })
  createFormTemplate(@Body() dto: CreateFormTemplateDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lettersService.createFormTemplate(
      dto,
      this.requireEmployeeId(user),
      this.requireCompanyId(user)
    );
  }

  @Get('forms')
  @ApiOperation({ summary: 'List persisted form templates' })
  findAllFormTemplates(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('language') language?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.lettersService.findAllFormTemplates(
      { search, status, language, skip, take },
      this.toActorContext(user)
    );
  }

  @Get('forms/submissions')
  @ApiOperation({ summary: 'List form submissions' })
  findFormSubmissions(
    @Query('templateId') templateId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.lettersService.findFormSubmissions(
      { templateId, employeeId, status, skip, take },
      this.toActorContext(user)
    );
  }

  @Get('forms/submissions/:id')
  @ApiOperation({ summary: 'Get a form submission by ID' })
  findOneFormSubmission(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.lettersService.findOneFormSubmission(id, this.toActorContext(user));
  }

  @Get('forms/submissions/:id/download')
  @ApiOperation({ summary: 'Get secure download payload for a form submission artifact' })
  getFormDownloadDetails(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.lettersService.getFormDownloadDetails(id, this.toActorContext(user));
  }

  @Patch('forms/submissions/:id/review')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Review or reject a form submission' })
  reviewFormSubmission(
    @Param('id') id: string,
    @Body() dto: ReviewFormSubmissionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.lettersService.reviewFormSubmission(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get('forms/:id')
  @ApiOperation({ summary: 'Get a form template by ID' })
  findOneFormTemplate(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.lettersService.findOneFormTemplate(id, this.toActorContext(user));
  }

  @Patch('forms/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update a form template' })
  updateFormTemplate(
    @Param('id') id: string,
    @Body() dto: UpdateFormTemplateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.lettersService.updateFormTemplate(id, dto, this.toActorContext(user));
  }

  @Patch('forms/:id/publish')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Publish a form template' })
  publishFormTemplate(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.lettersService.publishFormTemplate(
      id,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Delete('forms/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Delete a form template' })
  deleteFormTemplate(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.lettersService.deleteFormTemplate(id, this.toActorContext(user));
  }

  @Post('forms/:id/submissions')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Submit a persisted form template' })
  createFormSubmission(
    @Param('id') id: string,
    @Body() dto: CreateFormSubmissionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.lettersService.createFormSubmission(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get('templates')
  @ApiOperation({ summary: 'List all letter templates' })
  @ApiResponse({ status: 200, description: 'List of letter templates' })
  findAllTemplates(
    @Query('letterType') letterType?: string,
    @Query('search') search?: string,
    @Query('language') language?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.lettersService.findAllTemplates(
      { letterType, search, language },
      this.toActorContext(user)
    );
  }

  @Get('templates/:id')
  @ApiOperation({ summary: 'Get a letter template by ID with preview' })
  @ApiResponse({ status: 200, description: 'Letter template details' })
  findOneTemplate(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.lettersService.findOneTemplate(id, this.toActorContext(user));
  }

  @Patch('templates/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update a letter template' })
  @ApiResponse({ status: 200, description: 'Letter template updated successfully' })
  updateTemplate(
    @Param('id') id: string,
    @Body() dto: UpdateLetterTemplateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.lettersService.updateTemplate(id, dto, this.toActorContext(user));
  }

  @Delete('templates/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Delete a letter template' })
  @ApiResponse({ status: 200, description: 'Letter template deleted successfully' })
  deleteTemplate(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.lettersService.deleteTemplate(id, this.toActorContext(user));
  }

  // ===== Letter Generation =====

  @Post('generate')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Generate a letter for an employee' })
  @ApiResponse({ status: 201, description: 'Letter generated successfully' })
  generateLetter(@Body() dto: GenerateLetterDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lettersService.generateLetter(
      {
        ...dto,
        generatedById: this.requireEmployeeId(user),
      },
      this.toActorContext(user)
    );
  }

  @Post('generate-bulk')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Generate letters for multiple employees' })
  @ApiResponse({ status: 201, description: 'Bulk letters generated' })
  generateBulkLetters(@Body() dto: BulkGenerateLetterDto, @CurrentUser() user: AuthenticatedUser) {
    return this.lettersService.generateBulkLetters(
      {
        ...dto,
        generatedById: this.requireEmployeeId(user),
      },
      this.toActorContext(user)
    );
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get letters dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user?: AuthenticatedUser) {
    return this.lettersService.getDashboardStats(this.toActorContext(user));
  }

  @Get('my/:employeeId')
  @ApiOperation({ summary: 'Get all letters for a specific employee' })
  @ApiResponse({ status: 200, description: 'List of employee letters' })
  getEmployeeLetters(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.lettersService.findEmployeeLetters(employeeId, this.toActorContext(user));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a generated letter by ID' })
  @ApiResponse({ status: 200, description: 'Generated letter details' })
  findOneLetter(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.lettersService.findOneLetter(id, this.toActorContext(user));
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Get secure download payload for a generated letter PDF' })
  getDownloadDetails(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.lettersService.getDownloadDetails(id, this.toActorContext(user));
  }

  @Get()
  @ApiOperation({ summary: 'List all generated letters with filters' })
  @ApiResponse({ status: 200, description: 'List of generated letters' })
  findAllLetters(
    @Query('employeeId') employeeId?: string,
    @Query('letterType') letterType?: string,
    @Query('language') language?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.lettersService.findAllLetters(
      { employeeId, letterType, language, skip, take },
      this.toActorContext(user)
    );
  }

  @Patch(':id/deliver')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Mark a letter as delivered' })
  @ApiResponse({ status: 200, description: 'Letter marked as delivered' })
  markAsDelivered(
    @Param('id') id: string,
    @Body() dto: DeliverLetterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.lettersService.markAsDelivered(id, dto, this.toActorContext(user));
  }

  @Patch(':id/sign')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Mark a letter as signed' })
  @ApiResponse({ status: 200, description: 'Letter marked as signed' })
  markAsSigned(
    @Param('id') id: string,
    @Body() dto: SignLetterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.lettersService.markAsSigned(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  private requireEmployeeId(user: AuthenticatedUser): string {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private requireCompanyId(user: AuthenticatedUser): string {
    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for this operation');
    }
    return companyId;
  }

  private toActorContext(user?: AuthenticatedUser): {
    userId?: string;
    employeeId?: string;
    roleCode?: string;
    companyId?: string;
    sessionId?: string;
  } {
    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      userId: typeof user?.id === 'string' ? user.id : undefined,
      employeeId: user?.employee?.id,
      roleCode: role?.code ?? role?.name,
      companyId:
        (typeof user?.activeCompanyId === 'string' ? user.activeCompanyId : undefined) ??
        user?.employee?.companyId ??
        user?.companyId,
      sessionId: typeof user?.sessionId === 'string' ? user.sessionId : undefined,
    };
  }
}
