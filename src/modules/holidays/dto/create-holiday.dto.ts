import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsUUID,
  IsEnum,
  IsDateString,
  IsNumber,
  IsArray,
  Min,
  Max,
  MinLength,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { HolidayType, HolidayCompensationType } from '@prisma/client';

export class CreateHolidayDto {
  @ApiProperty({ example: 'Republic Day', description: 'Holiday name' })
  @IsString({ message: 'Holiday name must be a string' })
  @IsNotEmpty({ message: 'Holiday name is required' })
  @MinLength(2, { message: 'Holiday name must be at least 2 characters long' })
  @MaxLength(100, { message: 'Holiday name must not exceed 100 characters' })
  name: string;

  @ApiProperty({ example: '2026-01-26', description: 'Holiday date (YYYY-MM-DD)' })
  @IsDateString({}, { message: 'Date must be a valid date string (YYYY-MM-DD)' })
  @IsNotEmpty({ message: 'Holiday date is required' })
  date: string;

  @ApiPropertyOptional({ enum: HolidayType, default: 'PUBLIC', description: 'Holiday type' })
  @IsOptional()
  @IsEnum(HolidayType, { message: 'Type must be a valid holiday type' })
  type?: HolidayType;

  @ApiPropertyOptional({
    example: 'National holiday celebrating the constitution',
    description: 'Holiday description',
  })
  @IsOptional()
  @IsString({ message: 'Description must be a string' })
  @MaxLength(500, { message: 'Description must not exceed 500 characters' })
  description?: string;

  @ApiPropertyOptional({ example: false, description: 'Whether holiday is optional' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Is optional must be a boolean' })
  isOptional?: boolean;

  @ApiPropertyOptional({
    example: 3,
    description: 'Max optional holidays allowed per employee',
    minimum: 1,
    maximum: 10,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Optional limit must be a number' })
  @Min(1, { message: 'Optional limit must be at least 1' })
  @Max(10, { message: 'Optional limit must not exceed 10' })
  @Type(() => Number)
  optionalLimit?: number;

  @ApiPropertyOptional({
    example: 2,
    description: 'Maximum optional selections an employee can make for this holiday',
    minimum: 1,
    maximum: 10,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Max optional selections must be a number' })
  @Min(1)
  @Max(10)
  @Type(() => Number)
  maxOptionalSelectionsPerEmployee?: number;

  @ApiPropertyOptional({
    enum: HolidayCompensationType,
    default: HolidayCompensationType.NONE,
    description: 'Compensation rule if employees work on this holiday',
  })
  @IsOptional()
  @IsEnum(HolidayCompensationType)
  compensationType?: HolidayCompensationType;

  @ApiPropertyOptional({
    example: 90,
    description: 'Default comp-off validity in days when compensation includes comp-off',
  })
  @IsOptional()
  @IsNumber({}, { message: 'Comp-off validity days must be a number' })
  @Min(1)
  @Max(365)
  @Type(() => Number)
  defaultCompOffValidityDays?: number;

  @ApiPropertyOptional({ example: true, description: 'Whether holiday work requires approval' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresHolidayWorkApproval?: boolean;

  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Company ID is required' })
  companyId: string;

  @ApiPropertyOptional({ description: 'Location ID for location-specific holidays' })
  @IsOptional()
  @IsUUID('4', { message: 'Location ID must be a valid UUID' })
  locationId?: string;

  @ApiPropertyOptional({
    description: 'Location IDs for per-location holiday calendars',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true, message: 'Each location ID must be a valid UUID' })
  locationIds?: string[];
}
