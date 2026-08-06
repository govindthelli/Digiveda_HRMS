import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

/**
 * Validated year/month query params for monthly attendance summary endpoints.
 * Standalone `@Query()` scalars bypass the global ValidationPipe, so these are
 * grouped here with explicit @IsInt/@Min/@Max bounds (rejects NaN/out-of-range).
 */
export class MonthlyReportQueryDto {
  @ApiProperty({ example: 2026 })
  @Type(() => Number)
  @IsInt()
  @Min(1970)
  @Max(2200)
  year: number;

  @ApiProperty({ example: 3, minimum: 1, maximum: 12 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month: number;
}
