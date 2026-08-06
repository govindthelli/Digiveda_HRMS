import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrganizationUnitType } from '@prisma/client';

export class CreateOrganizationUnitDto {
  @ApiProperty({ enum: OrganizationUnitType, description: 'Organization unit type' })
  @IsEnum(OrganizationUnitType)
  unitType: OrganizationUnitType;

  @ApiProperty({ example: 'Engineering', description: 'Unit name' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: 'ENG', description: 'Unit code' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(40)
  code: string;

  @ApiPropertyOptional({ description: 'Description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4')
  @IsNotEmpty()
  companyId: string;

  @ApiPropertyOptional({ description: 'Parent unit ID' })
  @IsOptional()
  @IsUUID('4')
  parentId?: string;

  @ApiPropertyOptional({ description: 'Head employee ID' })
  @IsOptional()
  @IsUUID('4')
  headEmployeeId?: string;

  @ApiPropertyOptional({ description: 'Budget allocation for this unit' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  budgetAmount?: number;

  @ApiPropertyOptional({ description: 'Headcount limit for this unit' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  headcountLimit?: number;

  @ApiPropertyOptional({ description: 'Effective start date (ISO)' })
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @ApiPropertyOptional({ description: 'Effective end date (ISO)' })
  @IsOptional()
  @IsDateString()
  effectiveTo?: string;

  @ApiPropertyOptional({ description: 'Additional custom attributes (JSON)' })
  @IsOptional()
  @IsObject()
  customAttributes?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'External reference ID for source entity sync' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  referenceId?: string;
}
