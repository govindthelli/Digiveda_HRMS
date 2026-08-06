import { BadRequestException, Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AnomalyDetectionDto,
  InterviewSchedulingAssistantDto,
  ResumeScreeningDto,
  SentimentAnalysisDto,
  SmartDocumentParsingDto,
  WritingAssistanceDto,
} from './dto';
import { AiAssistantsService } from './ai-assistants.service';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('AI Assistants')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
@Controller('ai-assistants')
export class AiAssistantsController {
  constructor(private readonly service: AiAssistantsService) {}

  @Post('document-parsing')
  @ApiOperation({ summary: 'Smart document parsing assistant' })
  parseDocument(@Body() dto: SmartDocumentParsingDto) {
    return this.service.smartDocumentParsing(dto);
  }

  @Post('resume-screening')
  @ApiOperation({ summary: 'AI assisted resume screening against requisition/JD' })
  resumeScreening(@Body() dto: ResumeScreeningDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.resumeScreening(dto, this.toActorContext(user));
  }

  @Post('interview-scheduling')
  @ApiOperation({ summary: 'Interview scheduling assistant with slot recommendations' })
  interviewScheduling(
    @Body() dto: InterviewSchedulingAssistantDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.interviewSchedulingAssistant(dto, this.toActorContext(user));
  }

  @Post('writing-assistance')
  @ApiOperation({ summary: 'Writing assistance for letters and job descriptions' })
  writingAssistance(@Body() dto: WritingAssistanceDto) {
    return this.service.writingAssistance(dto);
  }

  @Post('sentiment-analysis')
  @ApiOperation({ summary: 'Sentiment analysis assistant for HR narratives' })
  sentimentAnalysis(@Body() dto: SentimentAnalysisDto) {
    return this.service.sentimentAnalysis(dto);
  }

  @Post('anomaly-detection')
  @ApiOperation({ summary: 'Anomaly detection assistant for attendance behavior' })
  anomalyDetection(@Body() dto: AnomalyDetectionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.anomalyDetection(dto, this.toActorContext(user));
  }

  private toActorContext(user: AuthenticatedUser) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for AI assistant operations');
    }

    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for AI assistant operations');
    }

    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId,
      companyId,
      roleCode: role?.code ?? role?.name ?? null,
    };
  }
}
