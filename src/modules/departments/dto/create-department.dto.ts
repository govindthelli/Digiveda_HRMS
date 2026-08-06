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
import { Type } from 'class-transformer';

export class CreateDepartmentDto {
  @ApiProperty({ example: 'Engineering', description: 'Department name' })
  @IsString({ message: 'Department name must be a string' })
  @IsNotEmpty({ message: 'Department name is required' })
  @MinLength(2, { message: 'Department name must be at least 2 characters long' })
  @MaxLength(100, { message: 'Department name must not exceed 100 characters' })
  name: string;

  @ApiProperty({ example: 'ENG', description: 'Department code' })
  @IsString({ message: 'Department code must be a string' })
  @IsNotEmpty({ message: 'Department code is required' })
  @MinLength(2, { message: 'Department code must be at least 2 characters long' })
  @MaxLength(20, { message: 'Department code must not exceed 20 characters' })
  code: string;

  @ApiPropertyOptional({ description: 'Department description' })
  @IsString({ message: 'Description must be a string' })
  @IsOptional()
  @MaxLength(500, { message: 'Description must not exceed 500 characters' })
  description?: string;

  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Company ID is required' })
  companyId: string;

  @ApiPropertyOptional({ description: 'Parent department ID' })
  @IsUUID('4', { message: 'Parent ID must be a valid UUID' })
  @IsOptional()
  parentId?: string;

  @ApiPropertyOptional({ description: 'Department head employee ID' })
  @IsUUID('4', { message: 'Head ID must be a valid UUID' })
  @IsOptional()
  headId?: string;

  @ApiPropertyOptional({ description: 'Department budget allocation' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Budget amount must be a number' })
  @Min(0, { message: 'Budget amount must be at least 0' })
  budgetAmount?: number;

  @ApiPropertyOptional({ description: 'Department headcount limit' })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Headcount limit must be an integer' })
  @Min(0, { message: 'Headcount limit must be at least 0' })
  headcountLimit?: number;

  @ApiPropertyOptional({ description: 'Effective start date' })
  @IsOptional()
  @IsDateString({}, { message: 'Effective from must be a valid ISO date string' })
  effectiveFrom?: string;

  @ApiPropertyOptional({ description: 'Effective end date' })
  @IsOptional()
  @IsDateString({}, { message: 'Effective to must be a valid ISO date string' })
  effectiveTo?: string;

  @ApiPropertyOptional({ description: 'Department custom attributes' })
  @IsOptional()
  @IsObject({ message: 'Custom attributes must be an object' })
  customAttributes?: Record<string, unknown>;
}
