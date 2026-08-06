import {
  IsString,
  IsUUID,
  IsEnum,
  IsOptional,
  IsArray,
  IsDateString,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Optional filter/pagination for regularization list endpoint. */
export class RegularizationListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export enum RegularizationTypeDto {
  MISSED_CHECK_IN = 'MISSED_CHECK_IN',
  MISSED_CHECK_OUT = 'MISSED_CHECK_OUT',
  MISSED_BOTH = 'MISSED_BOTH',
  WRONG_LOCATION = 'WRONG_LOCATION',
}

export enum EvidenceTypeDto {
  EMAIL_SCREENSHOT = 'EMAIL_SCREENSHOT',
  CALENDAR_INVITE = 'CALENDAR_INVITE',
  ACCESS_CARD_LOG = 'ACCESS_CARD_LOG',
  COLLEAGUE_CONFIRMATION = 'COLLEAGUE_CONFIRMATION',
  CLIENT_MEETING_PROOF = 'CLIENT_MEETING_PROOF',
  OTHER = 'OTHER',
}

export class CreateRegularizationDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ example: '2024-01-15' })
  @IsDateString()
  date: string;

  @ApiProperty({ enum: RegularizationTypeDto })
  @IsEnum(RegularizationTypeDto)
  type: RegularizationTypeDto;

  @ApiPropertyOptional({ example: '2024-01-15T09:00:00Z' })
  @IsOptional()
  @IsDateString()
  requestedCheckIn?: string;

  @ApiPropertyOptional({ example: '2024-01-15T18:00:00Z' })
  @IsOptional()
  @IsDateString()
  requestedCheckOut?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reasonCategory?: string;

  @ApiProperty({ example: 'Forgot to mark attendance due to urgent meeting' })
  @IsString()
  reason: string;

  @ApiPropertyOptional({ enum: EvidenceTypeDto })
  @IsOptional()
  @IsEnum(EvidenceTypeDto)
  evidenceType?: EvidenceTypeDto;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  evidenceAttachments?: string[];
}

export class ApprovalDto {
  @ApiProperty()
  @IsUUID()
  approverId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}

/**
 * Validated date-range query for the regularization report / abuse-detection
 * endpoints. Mirrors the convention used by other attendance report DTOs so a
 * missing/malformed date is rejected with a 400 instead of producing an
 * "Invalid Date" that Prisma rejects with an unhandled 500.
 */
export class RegularizationReportQueryDto {
  @ApiProperty({ example: '2024-01-01' })
  @IsDateString()
  startDate: string;

  @ApiProperty({ example: '2024-01-31' })
  @IsDateString()
  endDate: string;
}
