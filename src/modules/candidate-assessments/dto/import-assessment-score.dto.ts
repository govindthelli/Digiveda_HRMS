import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, IsObject, IsOptional, IsString, Min } from 'class-validator';

export class ImportAssessmentScoreDto {
  @ApiPropertyOptional({ description: 'Imported score from provider' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  score?: number;

  @ApiPropertyOptional({ description: 'Imported max score from provider' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxScore?: number;

  @ApiPropertyOptional({ description: 'Imported passing score from provider' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  passingScore?: number;

  @ApiPropertyOptional({ description: 'Provider benchmark score' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  benchmarkScore?: number;

  @ApiPropertyOptional({ description: 'Provider benchmark percentile' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  benchmarkPercentile?: number;

  @ApiPropertyOptional({ description: 'Proctoring status from provider' })
  @IsOptional()
  @IsString()
  proctoringStatus?: string;

  @ApiPropertyOptional({ description: 'Raw provider payload/result' })
  @IsOptional()
  @IsObject()
  providerResponse?: Record<string, unknown>;
}
