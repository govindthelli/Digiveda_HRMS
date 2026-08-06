import {
  IsString,
  IsBoolean,
  IsOptional,
  IsNumber,
  IsEnum,
  IsObject,
  IsNotEmpty,
  IsUUID,
  Min,
  Max,
  MinLength,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ServiceItemStatus } from '@prisma/client';

export class CreateServiceDto {
  @ApiProperty({ example: 'IT-LAPTOP-REQ', description: 'Unique service code' })
  @IsString({ message: 'Service code must be a string' })
  @IsNotEmpty({ message: 'Service code is required' })
  @MinLength(2, { message: 'Service code must be at least 2 characters long' })
  @MaxLength(50, { message: 'Service code must not exceed 50 characters' })
  serviceCode: string;

  @ApiProperty({ example: 'Laptop Request', description: 'Service name' })
  @IsString({ message: 'Service name must be a string' })
  @IsNotEmpty({ message: 'Service name is required' })
  @MinLength(2, { message: 'Service name must be at least 2 characters long' })
  @MaxLength(200, { message: 'Service name must not exceed 200 characters' })
  name: string;

  @ApiPropertyOptional({ description: 'Service description' })
  @IsOptional()
  @IsString({ message: 'Description must be a string' })
  @MaxLength(1000, { message: 'Description must not exceed 1000 characters' })
  description?: string;

  @ApiProperty({ example: 'IT', description: 'Service category (e.g., IT, HR, FACILITIES)' })
  @IsString({ message: 'Category must be a string' })
  @IsNotEmpty({ message: 'Category is required' })
  @MinLength(2, { message: 'Category must be at least 2 characters long' })
  @MaxLength(50, { message: 'Category must not exceed 50 characters' })
  category: string;

  @ApiPropertyOptional({ description: 'JSON schema for request form fields' })
  @IsOptional()
  @IsObject({ message: 'Request form schema must be an object' })
  requestFormSchema?: any;

  @ApiPropertyOptional({ description: 'Does this service require approval?', default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Requires approval must be a boolean' })
  requiresApproval?: boolean;

  @ApiPropertyOptional({ description: 'SLA in hours', example: 24, minimum: 0, maximum: 8760 })
  @IsOptional()
  @IsNumber({}, { message: 'SLA hours must be a number' })
  @Min(0, { message: 'SLA hours must be at least 0' })
  @Max(8760, { message: 'SLA hours must not exceed 8760 (1 year)' })
  @Type(() => Number)
  slaHours?: number;

  @ApiPropertyOptional({
    enum: ServiceItemStatus,
    description: 'Service status',
    default: 'ACTIVE',
  })
  @IsOptional()
  @IsEnum(ServiceItemStatus, { message: 'Status must be a valid service item status' })
  status?: ServiceItemStatus;

  @ApiPropertyOptional({ description: 'Is service active?', default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Is active must be a boolean' })
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Employee ID of service owner' })
  @IsOptional()
  @IsUUID('4', { message: 'Owner ID must be a valid UUID' })
  ownerId?: string;
}
