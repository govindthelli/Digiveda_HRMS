import {
  IsBoolean,
  IsEnum,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ReferralStatus } from '@prisma/client';

export class CreateReferralDto {
  @IsUUID()
  candidateId: string;

  @IsUUID()
  @IsOptional()
  requisitionId?: string;
}

export class UpdateReferralStatusDto {
  @IsEnum(ReferralStatus)
  status: ReferralStatus;

  @IsString()
  @IsOptional()
  remarks?: string;
}

export class ProcessRewardDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  bonusAmount?: number;
}

export class FilterReferralsDto {
  @IsUUID()
  @IsOptional()
  referrerId?: string;

  @IsUUID()
  @IsOptional()
  companyId?: string;

  @IsEnum(ReferralStatus)
  @IsOptional()
  status?: ReferralStatus;
}

export class UpsertReferralPolicyDto {
  @IsUUID()
  companyId: string;

  @IsString()
  name: string;

  @IsString()
  @IsOptional()
  description?: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsObject()
  @IsOptional()
  bonusPolicy?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  tierRules?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  milestoneRules?: Record<string, unknown>;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  leaderboardEnabled?: boolean;
}

export class UpdateReferralMilestoneDto {
  @IsString()
  milestone: string;

  @IsString()
  @IsOptional()
  remarks?: string;
}
