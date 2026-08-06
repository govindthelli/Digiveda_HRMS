import { IsString, IsBoolean, IsOptional, IsNumber, IsEnum, IsObject, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ServiceItemStatus } from '@prisma/client';

export class UpdateServiceDto {
  @ApiPropertyOptional({ description: 'Unique service code' })
  @IsOptional()
  @IsString()
  serviceCode?: string;

  @ApiPropertyOptional({ description: 'Service name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Service description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Service category (e.g., IT, HR, FACILITIES)' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'JSON schema for request form fields' })
  @IsOptional()
  @IsObject()
  requestFormSchema?: any;

  @ApiPropertyOptional({ description: 'Does this service require approval?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresApproval?: boolean;

  @ApiPropertyOptional({ description: 'SLA in hours', example: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  slaHours?: number;

  @ApiPropertyOptional({ enum: ServiceItemStatus, description: 'Service status' })
  @IsOptional()
  @IsEnum(ServiceItemStatus)
  status?: ServiceItemStatus;

  @ApiPropertyOptional({ description: 'Is service active?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Employee ID of service owner' })
  @IsOptional()
  @IsString()
  ownerId?: string;
}
