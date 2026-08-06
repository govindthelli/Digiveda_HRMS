import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class ProcessLeaveAccrualDto {
  @ApiPropertyOptional({ description: 'Company ID. If omitted, all companies are processed.' })
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(2000)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({
    example: 3,
    description: 'Month number (1-12) for monthly accrual execution',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(12)
  month?: number;
}

export class ProcessCarryForwardDto {
  @ApiPropertyOptional({ description: 'Company ID. If omitted, all companies are processed.' })
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @ApiPropertyOptional({ example: 2025, description: 'Source year for carry-forward' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(2000)
  @Max(2100)
  fromYear?: number;

  @ApiPropertyOptional({ example: 2026, description: 'Target year' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(2000)
  @Max(2100)
  toYear?: number;
}

export class ProcessLeaveLapseDto {
  @ApiPropertyOptional({ description: 'Company ID. If omitted, all companies are processed.' })
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @ApiPropertyOptional({
    example: '2026-06-30',
    description: 'Reference date used for expiry checks',
  })
  @IsOptional()
  @IsDateString()
  referenceDate?: string;
}
