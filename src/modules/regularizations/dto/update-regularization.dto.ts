import { IsString, IsEnum, IsOptional, IsDateString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { RegularizationType, EvidenceType } from '@prisma/client';

export class UpdateRegularizationDto {
  @ApiPropertyOptional({ description: 'Date of attendance to regularize' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ enum: RegularizationType, description: 'Type of regularization' })
  @IsOptional()
  @IsEnum(RegularizationType)
  type?: RegularizationType;

  @ApiPropertyOptional({ description: 'Requested check-in time' })
  @IsOptional()
  @IsDateString()
  requestedCheckIn?: string;

  @ApiPropertyOptional({ description: 'Requested check-out time' })
  @IsOptional()
  @IsDateString()
  requestedCheckOut?: string;

  @ApiPropertyOptional({ description: 'Reason category' })
  @IsOptional()
  @IsString()
  reasonCategory?: string;

  @ApiPropertyOptional({ description: 'Detailed reason for regularization' })
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({ enum: EvidenceType, description: 'Type of evidence provided' })
  @IsOptional()
  @IsEnum(EvidenceType)
  evidenceType?: EvidenceType;

  @ApiPropertyOptional({ description: 'Evidence attachments (JSON array)' })
  @IsOptional()
  evidenceAttachments?: any;
}
