import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AdvanceStatus, AdvanceType } from '@prisma/client';

// Upper bound shared with the hardened create-advance.dto.ts limits.
const MAX_ADVANCE_AMOUNT = 1000000;

export class CreateAdvanceDto {
  @IsEnum(AdvanceType)
  type: AdvanceType;

  @IsString()
  @MinLength(10, { message: 'Purpose must be at least 10 characters long' })
  @MaxLength(500, { message: 'Purpose must not exceed 500 characters' })
  purpose: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  @Max(MAX_ADVANCE_AMOUNT, { message: 'Requested amount must not exceed 1000000' })
  requestedAmount: number;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, {
    message: 'Currency code must be uppercase 3-letter ISO code (e.g., USD, EUR)',
  })
  currency?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Travel request ID must be a valid UUID' })
  travelRequestId?: string;
}

export class ApproveAdvanceDto {
  @IsEnum(AdvanceStatus)
  status: AdvanceStatus;

  @IsOptional()
  @IsString()
  approverComments?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  approvedAmount?: number;
}

export class DisburseAdvanceDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  disbursedAmount: number;

  @IsOptional()
  @IsString()
  disbursementReference?: string;
}

export class SettleAdvanceDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  settledAmount: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  recoveredAmount?: number;

  @IsOptional()
  @IsString()
  settlementNotes?: string;
}

export class RecoverAdvanceDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  recoveredAmount: number;

  @IsOptional()
  @IsString()
  balanceRecoveryReference?: string;

  @IsOptional()
  @IsString()
  recoveryNotes?: string;
}
