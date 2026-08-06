import {
  IsString,
  IsNumber,
  IsOptional,
  IsDateString,
  IsNotEmpty,
  Min,
  Max,
  MinLength,
  MaxLength,
  Matches,
  IsArray,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

export class CreateLateRequestDto {
  @ApiProperty({ example: '2026-02-24', description: 'Date of late arrival (YYYY-MM-DD)' })
  @IsDateString({}, { message: 'Date must be a valid date string (YYYY-MM-DD)' })
  @IsNotEmpty({ message: 'Date is required' })
  date: string;

  @ApiProperty({ description: 'Expected arrival time (HH:MM format)', example: '09:00' })
  @IsString({ message: 'Expected time must be a string' })
  @IsNotEmpty({ message: 'Expected time is required' })
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, {
    message: 'Expected time must be in HH:MM format (e.g., 09:00)',
  })
  expectedTime: string;

  @ApiProperty({ description: 'Actual arrival time (HH:MM format)', example: '10:30' })
  @IsString({ message: 'Actual time must be a string' })
  @IsNotEmpty({ message: 'Actual time is required' })
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, {
    message: 'Actual time must be in HH:MM format (e.g., 10:30)',
  })
  actualTime: string;

  @ApiProperty({ description: 'Number of minutes late', example: 90, minimum: 1, maximum: 480 })
  @IsNumber({}, { message: 'Late minutes must be a number' })
  @Min(1, { message: 'Late minutes must be at least 1' })
  @Max(480, { message: 'Late minutes must not exceed 480 (8 hours)' })
  @Type(() => Number)
  lateMinutes: number;

  @ApiProperty({
    description:
      'Category of late arrival reason (supports system and policy-configured custom categories)',
    example: 'TRAFFIC',
  })
  @IsString({ message: 'Reason category must be a string' })
  @IsNotEmpty({ message: 'Reason category is required' })
  reasonCategory: string;

  @ApiProperty({ description: 'Detailed reason for late arrival' })
  @IsString({ message: 'Reason must be a string' })
  @IsNotEmpty({ message: 'Reason is required' })
  @MinLength(10, { message: 'Reason must be at least 10 characters long' })
  @MaxLength(1000, { message: 'Reason must not exceed 1000 characters' })
  reason: string;

  @ApiPropertyOptional({ description: 'Attachment URLs (JSON array)', type: [String] })
  @IsOptional()
  @IsArray({ message: 'Attachments must be an array' })
  attachments?: any;
}
