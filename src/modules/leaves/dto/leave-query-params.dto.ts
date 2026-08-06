import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * Bounded scalar query params for leave read endpoints. Without explicit bounds a
 * caller can pass an arbitrarily large `limit` (used directly as Prisma `take`) or
 * a junk `year` that coerces to NaN. Mirrors the @Type/@IsInt/@Min/@Max pattern
 * already used by the report/policy DTOs.
 */
export class LeaveBalanceYearQueryDto {
  @ApiPropertyOptional({ example: 2026, minimum: 2000, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class ApprovalHistoryQueryDto {
  @ApiPropertyOptional({
    example: 20,
    minimum: 1,
    maximum: 100,
    description: 'Maximum number of records to return (capped at 100).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
