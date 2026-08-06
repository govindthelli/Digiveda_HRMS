import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  RawBodyRequest,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { CurrentUser, Public } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CandidateAssessmentsService } from './candidate-assessments.service';
import {
  CreateCandidateAssessmentDto,
  EvaluateCandidateAssessmentDto,
  FilterCandidateAssessmentDto,
  ImportAssessmentScoreDto,
  InviteCandidateAssessmentDto,
  SubmitCandidateAssessmentDto,
  UpdateCandidateAssessmentDto,
} from './dto';

const CANDIDATE_ASSESSMENT_ADMIN_ROLES = [
  'SUPER_ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
] as const;

@ApiTags('Candidate Assessments')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...CANDIDATE_ASSESSMENT_ADMIN_ROLES)
@Controller('candidate-assessments')
export class CandidateAssessmentsController {
  constructor(private readonly candidateAssessmentsService: CandidateAssessmentsService) {}

  @Post()
  @ApiOperation({ summary: 'Create assessment for a candidate application' })
  @ApiResponse({ status: 201, description: 'Assessment created successfully' })
  create(@Body() dto: CreateCandidateAssessmentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.candidateAssessmentsService.create(dto, user);
  }

  @Get()
  @ApiOperation({ summary: 'List candidate assessments' })
  findAll(@Query() filters: FilterCandidateAssessmentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.candidateAssessmentsService.findAll(filters, user);
  }

  @Get('benchmarks/summary')
  @ApiOperation({ summary: 'Get benchmark and proctoring summary by assessment type/provider' })
  getBenchmarkSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query('assessmentType') assessmentType?: string
  ) {
    return this.candidateAssessmentsService.getBenchmarkSummary(assessmentType, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get candidate assessment by id' })
  @ApiResponse({ status: 404, description: 'Assessment not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.candidateAssessmentsService.findOne(id, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update candidate assessment setup' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCandidateAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.candidateAssessmentsService.update(id, dto, user);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: 'Submit assessment output from candidate/provider' })
  submit(
    @Param('id') id: string,
    @Body() dto: SubmitCandidateAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.candidateAssessmentsService.submit(id, dto, user);
  }

  @Post(':id/evaluate')
  @ApiOperation({ summary: 'Evaluate submitted assessment and mark result' })
  evaluate(
    @Param('id') id: string,
    @Body() dto: EvaluateCandidateAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.candidateAssessmentsService.evaluate(id, dto, user);
  }

  @Post(':id/invite')
  @ApiOperation({ summary: 'Send assessment invite to candidate' })
  invite(
    @Param('id') id: string,
    @Body() dto: InviteCandidateAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.candidateAssessmentsService.invite(id, dto, user);
  }

  @Post(':id/import-score')
  @ApiOperation({ summary: 'Import assessment score/benchmark from external provider' })
  importScore(
    @Param('id') id: string,
    @Body() dto: ImportAssessmentScoreDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.candidateAssessmentsService.importScore(id, dto, user);
  }

  @Post(':id/sync-provider-score')
  @ApiOperation({ summary: 'Fetch score/proctoring result from configured assessment provider' })
  syncProviderScore(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.candidateAssessmentsService.syncProviderScore(id, user);
  }

  @Post('provider-webhooks/:integrationId')
  @Public()
  @ApiOperation({ summary: 'Receive assessment score/proctoring webhook from provider' })
  handleProviderWebhook(
    @Param('integrationId') integrationId: string,
    @Body() payload: Record<string, unknown>,
    @Headers() headers: Record<string, unknown>,
    @Req() req: RawBodyRequest<Request>
  ) {
    // Forward the raw request body (when the app is configured to capture it) so the
    // service can verify an HMAC-over-body signature rather than only a static secret.
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : undefined;
    return this.candidateAssessmentsService.handleProviderWebhook(
      integrationId,
      payload,
      headers,
      rawBody
    );
  }
}
