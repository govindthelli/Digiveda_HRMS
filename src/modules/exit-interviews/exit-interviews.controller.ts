import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { ExitInterviewsService, ExitInterviewActor } from './exit-interviews.service';
import {
  ScheduleExitInterviewDto,
  UpdateExitInterviewDto,
  ConductExitInterviewDto,
  CreateExitInterviewQuestionTemplateDto,
  UpdateExitInterviewQuestionTemplateDto,
} from './dto';

@ApiTags('Exit Interviews')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('exit-interviews')
export class ExitInterviewsController {
  constructor(private readonly interviewsService: ExitInterviewsService) {}

  /**
   * Build the actor context used by the service to restrict conduct/re-assign
   * actions to the assigned interviewer or an HR admin (the controller role gate
   * is the coarse first layer; this is the per-record second layer).
   */
  private toActor(user: AuthenticatedUser): ExitInterviewActor {
    return {
      employeeId: user?.employee?.id ?? null,
      userId: user?.id ?? null,
      roleCode: user?.role?.code ?? null,
      isSuperAdmin: user?.isSuperAdmin === true,
    };
  }

  @Post()
  @ApiOperation({ summary: 'Schedule an exit interview' })
  schedule(@Body() dto: ScheduleExitInterviewDto, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.schedule(dto, resolveTenantScopeCompanyId(user));
  }

  @Get()
  @ApiOperation({ summary: 'Get all exit interviews' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('conducted') conducted?: string
  ) {
    return this.interviewsService.findAll({
      skip: skip ? Number(skip) : undefined,
      take: take ? Number(take) : undefined,
      conducted: conducted !== undefined ? conducted === 'true' : undefined,
      companyId: resolveTenantScopeCompanyId(user),
    });
  }

  @Get('upcoming')
  @ApiOperation({ summary: 'Get upcoming exit interviews' })
  getUpcoming(@CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.getUpcoming(resolveTenantScopeCompanyId(user));
  }

  @Get('pending/count')
  @ApiOperation({ summary: 'Get count of pending exit interviews' })
  getPendingCount(@CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.getPendingCount(resolveTenantScopeCompanyId(user));
  }

  @Get('analytics')
  @ApiOperation({ summary: 'Get exit interview analytics' })
  getAnalytics(@CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.getAnalytics(resolveTenantScopeCompanyId(user));
  }

  // --- Question Templates ---
  // Declared before GET /:id so static prefix does not get shadowed by the param route.

  @Post('question-templates')
  @ApiOperation({ summary: 'Create an exit interview question template' })
  createQuestionTemplate(
    @Body() dto: CreateExitInterviewQuestionTemplateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    // companyId is resolved from the authenticated user, never trusted from the body.
    return this.interviewsService.createQuestionTemplate(dto, resolveTenantScopeCompanyId(user));
  }

  @Get('question-templates')
  @ApiOperation({ summary: 'List exit interview question templates' })
  listQuestionTemplates(
    @CurrentUser() user: AuthenticatedUser,
    @Query('includeInactive') includeInactive?: string
  ) {
    return this.interviewsService.listQuestionTemplates(
      resolveTenantScopeCompanyId(user),
      includeInactive === 'true'
    );
  }

  @Get('question-templates/default')
  @ApiOperation({ summary: 'Get default exit interview question template for a company' })
  getDefaultQuestionTemplate(@CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.getDefaultQuestionTemplate(resolveTenantScopeCompanyId(user));
  }

  @Get('question-templates/:templateId')
  @ApiOperation({ summary: 'Get an exit interview question template by ID' })
  getQuestionTemplate(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.getQuestionTemplate(
      templateId,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Put('question-templates/:templateId')
  @ApiOperation({ summary: 'Update an exit interview question template' })
  updateQuestionTemplate(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body() dto: UpdateExitInterviewQuestionTemplateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.updateQuestionTemplate(
      templateId,
      dto,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Get('resignation/:resignationId')
  @ApiOperation({ summary: 'Get exit interview by resignation ID' })
  findByResignation(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.findByResignation(
      resignationId,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get exit interview by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.interviewsService.findOne(id, resolveTenantScopeCompanyId(user));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update exit interview schedule' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExitInterviewDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.update(
      id,
      dto,
      resolveTenantScopeCompanyId(user),
      this.toActor(user)
    );
  }

  @Post(':id/conduct')
  @ApiOperation({ summary: 'Conduct exit interview and record feedback' })
  conduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConductExitInterviewDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.interviewsService.conduct(
      id,
      dto,
      resolveTenantScopeCompanyId(user),
      this.toActor(user)
    );
  }
}
