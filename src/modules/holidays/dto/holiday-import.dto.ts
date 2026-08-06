import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';

/** Hard upper bound on holidays accepted by a single bulk/import request. */
export const MAX_BULK_HOLIDAYS = 500;
import { HolidayCompensationType, HolidayType } from '@prisma/client';

class HolidayImportItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: '2026-08-15' })
  @IsDateString()
  date: string;

  @ApiPropertyOptional({ enum: HolidayType, default: HolidayType.PUBLIC })
  @IsOptional()
  @IsEnum(HolidayType)
  type?: HolidayType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isOptional?: boolean;

  @ApiPropertyOptional({ enum: HolidayCompensationType, default: HolidayCompensationType.NONE })
  @IsOptional()
  @IsEnum(HolidayCompensationType)
  compensationType?: HolidayCompensationType;

  @ApiPropertyOptional({ description: 'Location IDs for this imported holiday', type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  locationIds?: string[];
}

export class ImportHolidaysDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4')
  companyId: string;

  @ApiPropertyOptional({ description: 'Location ID' })
  @IsOptional()
  @IsUUID('4')
  locationId?: string;

  @ApiPropertyOptional({ description: 'Location IDs for the imported calendar', type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  locationIds?: string[];

  @ApiPropertyOptional({ description: 'Year label for import' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  year?: number;

  @ApiProperty({ type: [HolidayImportItemDto], maxItems: MAX_BULK_HOLIDAYS })
  @IsArray()
  @ArrayMinSize(1, { message: 'At least one holiday is required' })
  @ArrayMaxSize(MAX_BULK_HOLIDAYS, {
    message: `A maximum of ${MAX_BULK_HOLIDAYS} holidays can be imported in a single request`,
  })
  @ValidateNested({ each: true })
  @Type(() => HolidayImportItemDto)
  holidays: HolidayImportItemDto[];
}
