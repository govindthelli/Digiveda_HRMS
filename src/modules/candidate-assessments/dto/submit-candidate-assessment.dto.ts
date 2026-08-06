import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';

export class SubmitCandidateAssessmentDto {
  @ApiPropertyOptional({ description: 'Obtained score' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  score?: number;

  @ApiPropertyOptional({ description: 'Free text result notes from candidate/platform' })
  @IsOptional()
  @IsString()
  resultNotes?: string;

  @ApiPropertyOptional({ description: 'Raw provider payload/result' })
  @IsOptional()
  @IsObject()
  resultDetail?: Record<string, unknown>;
}
