import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  MaxLength,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class SmartDocumentParsingDto {
  @ApiProperty({ description: 'Raw document content/text to parse' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50000)
  content: string;

  @ApiPropertyOptional({
    enum: ['GENERAL', 'RESUME', 'POLICY', 'LETTER', 'CONTRACT'],
    default: 'GENERAL',
  })
  @IsOptional()
  @IsIn(['GENERAL', 'RESUME', 'POLICY', 'LETTER', 'CONTRACT'])
  documentType?: 'GENERAL' | 'RESUME' | 'POLICY' | 'LETTER' | 'CONTRACT';

  @ApiPropertyOptional({ description: 'Optional company context for domain prompting' })
  @IsOptional()
  @IsString()
  companyId?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  useAi?: boolean;
}

export class ResumeScreeningDto {
  @ApiProperty({ description: 'Resume text/candidate profile content' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50000)
  resumeText: string;

  @ApiPropertyOptional({ description: 'Existing requisition ID for requirement extraction' })
  @IsOptional()
  @IsString()
  requisitionId?: string;

  @ApiPropertyOptional({
    description: 'Fallback requirement list when requisitionId is not supplied',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredSkills?: string[];

  @ApiPropertyOptional({ description: 'Fallback minimum years of experience' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minExperience?: number;

  @ApiPropertyOptional({ description: 'Fallback job description text' })
  @IsOptional()
  @IsString()
  @MaxLength(50000)
  jobDescription?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  useAi?: boolean;
}

export class InterviewSchedulingAssistantDto {
  @ApiProperty({ description: 'Interviewer employee ID' })
  @IsString()
  @IsNotEmpty()
  interviewerId: string;

  @ApiPropertyOptional({ description: 'Optional application ID for context in scheduling' })
  @IsOptional()
  @IsString()
  applicationId?: string;

  @ApiPropertyOptional({ default: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(180)
  durationMinutes?: number;

  @ApiPropertyOptional({ description: 'Start date in ISO format' })
  @IsOptional()
  @IsString()
  dateFrom?: string;

  @ApiPropertyOptional({ description: 'End date in ISO format' })
  @IsOptional()
  @IsString()
  dateTo?: string;

  @ApiPropertyOptional({ default: 'Asia/Kolkata' })
  @IsOptional()
  @IsString()
  timezone?: string;
}

export class WritingAssistanceDto {
  @ApiProperty({ enum: ['LETTER', 'JOB_DESCRIPTION'] })
  @IsString()
  @IsIn(['LETTER', 'JOB_DESCRIPTION'])
  type: 'LETTER' | 'JOB_DESCRIPTION';

  @ApiPropertyOptional({ default: 'professional' })
  @IsOptional()
  @IsString()
  tone?: string;

  @ApiPropertyOptional({ description: 'Primary context/objective' })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  context?: string;

  @ApiPropertyOptional({ type: [String], description: 'Structured key points to include' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  keyPoints?: string[];

  @ApiPropertyOptional({ default: 'en' })
  @IsOptional()
  @IsString()
  language?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  useAi?: boolean;
}

export class SentimentAnalysisDto {
  @ApiProperty({ description: 'Free text to analyze sentiment' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  text: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  useAi?: boolean;
}

export class AnomalyDetectionDto {
  @ApiPropertyOptional({ description: 'Company ID to detect anomalies in employee patterns' })
  @IsOptional()
  @IsString()
  companyId?: string;

  @ApiPropertyOptional({ description: 'Employee ID to run individual anomaly checks' })
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(180)
  lookbackDays?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  useAi?: boolean;
}
