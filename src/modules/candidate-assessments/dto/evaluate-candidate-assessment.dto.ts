import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { AssessmentStatus } from '@prisma/client';
import { IsEnum, IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';

export class EvaluateCandidateAssessmentDto {
  @ApiPropertyOptional({ description: 'Evaluator score override' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  score?: number;

  @ApiPropertyOptional({ description: 'Evaluator comments' })
  @IsOptional()
  @IsString()
  resultNotes?: string;

  @ApiPropertyOptional({ enum: AssessmentStatus, default: AssessmentStatus.EVALUATED })
  @IsOptional()
  @IsEnum(AssessmentStatus)
  status?: AssessmentStatus;

  @ApiPropertyOptional({ description: 'Detailed evaluator output' })
  @IsOptional()
  @IsObject()
  resultDetail?: Record<string, unknown>;
}
