import { IsString, IsNumber, IsEnum, IsOptional, IsDateString, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { LateReasonCategory } from '@prisma/client';

export class UpdateLateRequestDto {
  @ApiPropertyOptional({ description: 'Date of late arrival' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ description: 'Expected arrival time (HH:MM format)', example: '09:00' })
  @IsOptional()
  @IsString()
  expectedTime?: string;

  @ApiPropertyOptional({ description: 'Actual arrival time (HH:MM format)', example: '10:30' })
  @IsOptional()
  @IsString()
  actualTime?: string;

  @ApiPropertyOptional({ description: 'Number of minutes late', example: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  lateMinutes?: number;

  @ApiPropertyOptional({ enum: LateReasonCategory, description: 'Category of late arrival reason' })
  @IsOptional()
  @IsEnum(LateReasonCategory)
  reasonCategory?: LateReasonCategory;

  @ApiPropertyOptional({ description: 'Detailed reason for late arrival' })
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({ description: 'Attachment URLs (JSON array)' })
  @IsOptional()
  attachments?: any;
}
