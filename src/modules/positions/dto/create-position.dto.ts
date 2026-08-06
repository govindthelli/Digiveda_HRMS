import { Type } from 'class-transformer';
import {
  IsDateString,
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

export class CreatePositionDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4')
  @IsNotEmpty()
  companyId: string;

  @ApiProperty({ example: 'POS-ENG-001', description: 'Unique position code' })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(50)
  code: string;

  @ApiProperty({ example: 'Senior Software Engineer', description: 'Position title' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(150)
  title: string;

  @ApiPropertyOptional({ description: 'Position description' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ description: 'Department ID' })
  @IsOptional()
  @IsUUID('4')
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Location ID' })
  @IsOptional()
  @IsUUID('4')
  locationId?: string;

  @ApiPropertyOptional({ description: 'Grade ID' })
  @IsOptional()
  @IsUUID('4')
  gradeId?: string;

  @ApiPropertyOptional({ description: 'Designation ID' })
  @IsOptional()
  @IsUUID('4')
  designationId?: string;

  @ApiPropertyOptional({ description: 'Reports-to Position ID' })
  @IsOptional()
  @IsUUID('4')
  reportsToPositionId?: string;

  @ApiPropertyOptional({ description: 'Current employee assigned to this position' })
  @IsOptional()
  @IsUUID('4')
  currentEmployeeId?: string;

  @ApiPropertyOptional({ description: 'Headcount for this position', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  headcount?: number;

  @ApiPropertyOptional({ description: 'Filled count', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  filledCount?: number;

  @ApiPropertyOptional({ description: 'Minimum budget salary' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  budgetMin?: number;

  @ApiPropertyOptional({ description: 'Maximum budget salary' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  budgetMax?: number;

  @ApiPropertyOptional({ description: 'Effective from date (ISO)' })
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @ApiPropertyOptional({ description: 'Effective to date (ISO)' })
  @IsOptional()
  @IsDateString()
  effectiveTo?: string;

  @ApiPropertyOptional({ description: 'Custom attributes (JSON)' })
  @IsOptional()
  @IsObject()
  customAttributes?: Record<string, unknown>;
}
