import { IsString, IsNumber, IsBoolean, IsOptional, IsDateString, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

export class UpdateOvertimeDto {
  @ApiPropertyOptional({ description: 'Date of overtime work' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ description: 'Planned overtime hours', example: 3.5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  plannedHours?: number;

  @ApiPropertyOptional({ description: 'Actual overtime hours worked', example: 4.0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  actualHours?: number;

  @ApiPropertyOptional({ description: 'Reason for overtime' })
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({ description: 'Project code (if applicable)' })
  @IsOptional()
  @IsString()
  projectCode?: string;

  @ApiPropertyOptional({ description: 'Is this a pre-approval request?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPreApproval?: boolean;

  @ApiPropertyOptional({ description: 'Is comp-off requested instead of payment?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  compOffRequested?: boolean;

  @ApiPropertyOptional({ description: 'Date for comp-off (if requested)' })
  @IsOptional()
  @IsDateString()
  compOffDate?: string;
}
