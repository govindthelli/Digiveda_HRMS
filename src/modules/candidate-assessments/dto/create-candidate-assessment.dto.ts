import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { AssessmentStatus, AssessmentType } from '@prisma/client';

export class CreateCandidateAssessmentDto {
  @ApiProperty({ description: 'Job application id' })
  @IsUUID()
  @IsNotEmpty()
  applicationId: string;

  @ApiProperty({ description: 'Candidate id' })
  @IsUUID()
  @IsNotEmpty()
  candidateId: string;

  @ApiProperty({ enum: AssessmentType })
  @IsEnum(AssessmentType)
  assessmentType: AssessmentType;

  @ApiProperty({ description: 'Assessment title' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional({ description: 'Assessment provider (e.g. HackerRank)' })
  @IsOptional()
  @IsString()
  provider?: string;

  @ApiPropertyOptional({ description: 'External assessment id from provider' })
  @IsOptional()
  @IsString()
  externalId?: string;

  @ApiPropertyOptional({ description: 'Assessment instructions' })
  @IsOptional()
  @IsString()
  instructions?: string;

  @ApiPropertyOptional({ description: 'Maximum score' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxScore?: number;

  @ApiPropertyOptional({ description: 'Passing score' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  passingScore?: number;

  @ApiPropertyOptional({ enum: AssessmentStatus, default: AssessmentStatus.SCHEDULED })
  @IsOptional()
  @IsEnum(AssessmentStatus)
  status?: AssessmentStatus;

  @ApiPropertyOptional({ description: 'Scheduled datetime in ISO format' })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ description: 'Due datetime in ISO format' })
  @IsOptional()
  @IsDateString()
  dueAt?: string;
}
