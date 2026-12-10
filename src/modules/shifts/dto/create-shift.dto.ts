import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsNumber,
  IsUUID,
  Matches,
  Min,
  Max,
  MinLength,
  MaxLength,
  IsIn,
  IsObject,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

export class CreateShiftDto {
  @ApiProperty({ example: 'General Shift', description: 'Shift name' })
  @IsString({ message: 'Shift name must be a string' })
  @IsNotEmpty({ message: 'Shift name is required' })
  @MinLength(2, { message: 'Shift name must be at least 2 characters long' })
  @MaxLength(100, { message: 'Shift name must not exceed 100 characters' })
  name: string;

  @ApiProperty({ example: 'GEN', description: 'Shift code' })
  @IsString({ message: 'Shift code must be a string' })
  @IsNotEmpty({ message: 'Shift code is required' })
  @MinLength(2, { message: 'Shift code must be at least 2 characters long' })
  @MaxLength(20, { message: 'Shift code must not exceed 20 characters' })
  code: string;

  @ApiProperty({ example: '09:00', description: 'Start time in HH:MM format (24-hour)' })
  @IsString({ message: 'Start time must be a string' })
  @IsNotEmpty({ message: 'Start time is required' })
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, {
    message: 'Start time must be in HH:MM format (e.g., 09:00)',
  })
  startTime: string;

  @ApiProperty({ example: '18:00', description: 'End time in HH:MM format (24-hour)' })
  @IsString({ message: 'End time must be a string' })
  @IsNotEmpty({ message: 'End time is required' })
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, {
    message: 'End time must be in HH:MM format (e.g., 18:00)',
  })
  endTime: string;

  @ApiPropertyOptional({
    example: 15,
    description: 'Grace period in minutes',
    minimum: 0,
    maximum: 120,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Grace period must be a number' })
  @Min(0, { message: 'Grace period must be at least 0 minutes' })
  @Max(120, { message: 'Grace period must not exceed 120 minutes' })
  @Type(() => Number)
  gracePeriodMinutes?: number;

  @ApiPropertyOptional({
    example: 60,
    description: 'Break duration in minutes',
    minimum: 0,
    maximum: 480,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Break duration must be a number' })
  @Min(0, { message: 'Break duration must be at least 0 minutes' })
  @Max(480, { message: 'Break duration must not exceed 480 minutes (8 hours)' })
  @Type(() => Number)
  breakDurationMinutes?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isNightShift?: boolean;

  @ApiPropertyOptional({
    enum: ['FIXED', 'ROTATING', 'SPLIT', 'FLEXIBLE', 'NIGHT'],
    default: 'FIXED',
  })
  @IsOptional()
  @IsIn(['FIXED', 'ROTATING', 'SPLIT', 'FLEXIBLE', 'NIGHT'])
  shiftType?: 'FIXED' | 'ROTATING' | 'SPLIT' | 'FLEXIBLE' | 'NIGHT';

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isCrossDayShift?: boolean;

  @ApiPropertyOptional({ example: false, description: 'Flexible shift timing' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isFlexible?: boolean;

  @ApiPropertyOptional({ description: 'Split shift configuration JSON' })
  @IsOptional()
  @IsObject()
  splitShiftConfig?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Rotation pattern metadata JSON' })
  @IsOptional()
  @IsObject()
  rotationPattern?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: 8,
    description: 'Minimum working hours required',
    minimum: 1,
    maximum: 24,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Minimum working hours must be a number' })
  @Min(1, { message: 'Minimum working hours must be at least 1' })
  @Max(24, { message: 'Minimum working hours must not exceed 24' })
  @Type(() => Number)
  minimumWorkingHours?: number;

  @ApiPropertyOptional({ example: 4, description: 'Hours that count as a half day' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(12)
  @Type(() => Number)
  halfDayMinimumHours?: number;

  @ApiPropertyOptional({ example: true, description: 'Whether shift is eligible for overtime pay' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Overtime eligibility must be a boolean' })
  isOvertimeEligible?: boolean;

  @ApiPropertyOptional({
    example: 1.5,
    description: 'Overtime rate multiplier',
    minimum: 1,
    maximum: 5,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Overtime rate multiplier must be a number' })
  @Min(1, { message: 'Overtime rate multiplier must be at least 1' })
  @Max(5, { message: 'Overtime rate multiplier must not exceed 5' })
  @Type(() => Number)
  overtimeRateMultiplier?: number;

  @ApiPropertyOptional({ example: 500, description: 'Night shift allowance amount', minimum: 0 })
  @IsOptional()
  @IsNumber({}, { message: 'Night shift allowance must be a number' })
  @Min(0, { message: 'Night shift allowance must be at least 0' })
  @Type(() => Number)
  nightShiftAllowance?: number;

  @ApiPropertyOptional({ example: 200, description: 'General shift allowance amount', minimum: 0 })
  @IsOptional()
  @IsNumber({}, { message: 'Shift allowance must be a number' })
  @Min(0, { message: 'Shift allowance must be at least 0' })
  @Type(() => Number)
  shiftAllowance?: number;

  @ApiPropertyOptional({ example: 1.25, description: 'Shift differential pay multiplier' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  shiftDifferentialMultiplier?: number;

  @ApiPropertyOptional({ example: 2.0, description: 'Weekend premium multiplier' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  weekendPremiumMultiplier?: number;

  @ApiPropertyOptional({ example: 2.5, description: 'Holiday premium multiplier' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  holidayPremiumMultiplier?: number;

  @ApiPropertyOptional({ description: 'Weekend working rule metadata JSON' })
  @IsOptional()
  @IsObject()
  weekendRule?: Record<string, unknown>;

  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Company ID is required' })
  companyId: string;
}
