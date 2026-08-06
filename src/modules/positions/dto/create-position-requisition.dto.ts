import { ApiPropertyOptional } from '@nestjs/swagger';
import { Priority, RequisitionType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreatePositionRequisitionDto {
  @ApiPropertyOptional({ description: 'Override requisition title' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  title?: string;

  @ApiPropertyOptional({ description: 'Override requisition description' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: RequisitionType })
  @IsOptional()
  @IsEnum(RequisitionType)
  requisitionType?: RequisitionType;

  @ApiPropertyOptional({ enum: Priority })
  @IsOptional()
  @IsEnum(Priority)
  priority?: Priority;

  @ApiPropertyOptional({ description: 'Required skills' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredSkills?: string[];

  @ApiPropertyOptional({ description: 'Qualifications' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  qualifications?: string[];

  @ApiPropertyOptional({ description: 'Minimum experience (years)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(50)
  minExperience?: number;

  @ApiPropertyOptional({ description: 'Maximum experience (years)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(50)
  maxExperience?: number;

  @ApiPropertyOptional({ description: 'Minimum salary override' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minSalary?: number;

  @ApiPropertyOptional({ description: 'Maximum salary override' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxSalary?: number;

  @ApiPropertyOptional({ description: 'Number of requisition positions override' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  positions?: number;

  @ApiPropertyOptional({ description: 'Target join date (ISO date)' })
  @IsOptional()
  @IsDateString()
  targetJoinDate?: string;
}
