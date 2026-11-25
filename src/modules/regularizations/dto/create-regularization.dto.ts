import {
  IsString,
  IsEnum,
  IsOptional,
  IsDateString,
  IsNotEmpty,
  IsUUID,
  MinLength,
  MaxLength,
  IsArray,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RegularizationType, EvidenceType } from '@prisma/client';

export class CreateRegularizationDto {
  @ApiProperty({
    example: '2026-02-24',
    description: 'Date of attendance to regularize (YYYY-MM-DD)',
  })
  @IsDateString({}, { message: 'Date must be a valid date string (YYYY-MM-DD)' })
  @IsNotEmpty({ message: 'Date is required' })
  date: string;

  @ApiPropertyOptional({
    description: 'Employee this request is for. HR and managers may pass someone in scope.',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiProperty({ enum: RegularizationType, description: 'Type of regularization' })
  @IsEnum(RegularizationType, { message: 'Type must be a valid regularization type' })
  @IsNotEmpty({ message: 'Regularization type is required' })
  type: RegularizationType;

  @ApiPropertyOptional({
    example: '2026-02-24T09:00:00Z',
    description: 'Requested check-in time (ISO 8601)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'Requested check-in must be a valid date string' })
  requestedCheckIn?: string;

  @ApiPropertyOptional({
    example: '2026-02-24T18:00:00Z',
    description: 'Requested check-out time (ISO 8601)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'Requested check-out must be a valid date string' })
  requestedCheckOut?: string;

  @ApiPropertyOptional({ description: 'Reason category' })
  @IsOptional()
  @IsString({ message: 'Reason category must be a string' })
  @MaxLength(100, { message: 'Reason category must not exceed 100 characters' })
  reasonCategory?: string;

  @ApiProperty({ description: 'Detailed reason for regularization' })
  @IsString({ message: 'Reason must be a string' })
  @IsNotEmpty({ message: 'Reason is required' })
  @MinLength(10, { message: 'Reason must be at least 10 characters long' })
  @MaxLength(1000, { message: 'Reason must not exceed 1000 characters' })
  reason: string;

  @ApiPropertyOptional({ enum: EvidenceType, description: 'Type of evidence provided' })
  @IsOptional()
  @IsEnum(EvidenceType, { message: 'Evidence type must be a valid evidence type' })
  evidenceType?: EvidenceType;

  @ApiPropertyOptional({ description: 'Evidence attachments (JSON array)', type: [String] })
  @IsOptional()
  @IsArray({ message: 'Evidence attachments must be an array' })
  evidenceAttachments?: any;
}
