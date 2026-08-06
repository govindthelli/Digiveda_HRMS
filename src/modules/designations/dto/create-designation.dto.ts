import { IsNotEmpty, IsString, IsOptional, IsUUID, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateDesignationDto {
  @ApiProperty({ example: 'Senior Developer', description: 'Designation name' })
  @IsString({ message: 'Designation name must be a string' })
  @IsNotEmpty({ message: 'Designation name is required' })
  @MinLength(2, { message: 'Designation name must be at least 2 characters long' })
  @MaxLength(100, { message: 'Designation name must not exceed 100 characters' })
  name: string;

  @ApiProperty({ example: 'SR_DEV', description: 'Designation code' })
  @IsString({ message: 'Designation code must be a string' })
  @IsNotEmpty({ message: 'Designation code is required' })
  @MinLength(2, { message: 'Designation code must be at least 2 characters long' })
  @MaxLength(20, { message: 'Designation code must not exceed 20 characters' })
  code: string;

  @ApiPropertyOptional({ description: 'Designation description' })
  @IsString({ message: 'Description must be a string' })
  @IsOptional()
  @MaxLength(500, { message: 'Description must not exceed 500 characters' })
  description?: string;

  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Company ID is required' })
  companyId: string;

  @ApiPropertyOptional({ description: 'Grade ID' })
  @IsUUID('4', { message: 'Grade ID must be a valid UUID' })
  @IsOptional()
  gradeId?: string;
}
