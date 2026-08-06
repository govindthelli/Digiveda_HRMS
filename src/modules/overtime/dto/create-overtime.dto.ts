import {
  IsString,
  IsNumber,
  IsBoolean,
  IsOptional,
  IsDateString,
  IsNotEmpty,
  Min,
  Max,
  MinLength,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

export class CreateOvertimeDto {
  @ApiProperty({ example: '2026-02-24', description: 'Date of overtime work (YYYY-MM-DD)' })
  @IsDateString({}, { message: 'Date must be a valid date string (YYYY-MM-DD)' })
  @IsNotEmpty({ message: 'Date is required' })
  date: string;

  @ApiProperty({ description: 'Planned overtime hours', example: 3.5, minimum: 0.1, maximum: 24 })
  @IsNumber({}, { message: 'Planned hours must be a number' })
  @Min(0.1, { message: 'Planned hours must be at least 0.1' })
  @Max(24, { message: 'Planned hours must not exceed 24' })
  @Type(() => Number)
  plannedHours: number;

  @ApiPropertyOptional({
    description: 'Actual overtime hours worked',
    example: 4.0,
    minimum: 0,
    maximum: 24,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Actual hours must be a number' })
  @Min(0, { message: 'Actual hours must be at least 0' })
  @Max(24, { message: 'Actual hours must not exceed 24' })
  @Type(() => Number)
  actualHours?: number;

  @ApiProperty({ description: 'Reason for overtime' })
  @IsString({ message: 'Reason must be a string' })
  @IsNotEmpty({ message: 'Reason is required' })
  @MinLength(10, { message: 'Reason must be at least 10 characters long' })
  @MaxLength(1000, { message: 'Reason must not exceed 1000 characters' })
  reason: string;

  @ApiPropertyOptional({ description: 'Project code (if applicable)' })
  @IsOptional()
  @IsString({ message: 'Project code must be a string' })
  @MaxLength(50, { message: 'Project code must not exceed 50 characters' })
  projectCode?: string;

  @ApiPropertyOptional({ description: 'Is this a pre-approval request?', default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Is pre-approval must be a boolean' })
  isPreApproval?: boolean;

  @ApiPropertyOptional({ description: 'Is comp-off requested instead of payment?', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Comp-off requested must be a boolean' })
  compOffRequested?: boolean;

  @ApiPropertyOptional({
    example: '2026-03-01',
    description: 'Date for comp-off (if requested, YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'Comp-off date must be a valid date string (YYYY-MM-DD)' })
  compOffDate?: string;
}
