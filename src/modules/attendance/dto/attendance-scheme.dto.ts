import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class SchemeEmployeeFilterDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  departmentIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  locationIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  gradeIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  employeeIds?: string[];
}

export class UpsertAttendanceSchemeDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  webSignIn?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  manualMobile?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  geofence?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  geoMark?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  selfie?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  gpsTracking?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateNested()
  @Type(() => SchemeEmployeeFilterDto)
  employeeFilter?: SchemeEmployeeFilterDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string;
}
