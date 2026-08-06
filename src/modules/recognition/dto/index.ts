import {
  IsString,
  IsOptional,
  IsEnum,
  IsInt,
  IsBoolean,
  IsArray,
  IsUrl,
  Min,
  Max,
  IsIn,
  IsNotEmpty,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { RecognitionType } from '@prisma/client';

// Only http(s) URLs are accepted for image fields rendered into the UI, to defend
// against javascript:/data: URI injection (stored XSS).
const HTTP_URL_OPTIONS = { require_protocol: true, protocols: ['http', 'https'] };

// Upper bound on a single reward-point award to keep the spendable balance well
// within safe integer range and prevent a single mint from inflating balances.
export const MAX_POINTS_AWARDED = 1_000_000;

export const REWARD_CATALOG_CATEGORIES = [
  'GIFT_CARD',
  'EXPERIENCE',
  'MERCHANDISE',
  'CHARITY',
] as const;
export type RewardCatalogCategory = (typeof REWARD_CATALOG_CATEGORIES)[number];

export const REDEMPTION_STATUSES = ['PENDING', 'APPROVED', 'FULFILLED', 'CANCELLED'] as const;
export type RedemptionStatus = (typeof REDEMPTION_STATUSES)[number];

export class CreateRecognitionDto {
  @IsString()
  receiverId: string;

  @IsString()
  giverId: string;

  @IsEnum(RecognitionType)
  type: RecognitionType;

  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsNotEmpty()
  message: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  badges?: string[];

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_POINTS_AWARDED)
  pointsAwarded?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  hashtags?: string[];
}

export class AddReactionDto {
  @IsString()
  recognitionId: string;

  @IsString()
  employeeId: string;

  @IsString()
  emoji: string;
}

export class AddRecognitionCommentDto {
  @IsString()
  recognitionId: string;

  @IsString()
  employeeId: string;

  @IsString()
  content: string;
}

export class CreateRewardCatalogItemDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsIn(REWARD_CATALOG_CATEGORIES)
  category: RewardCatalogCategory;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  pointsCost: number;

  @IsOptional()
  @IsUrl(HTTP_URL_OPTIONS)
  imageUrl?: string;

  @IsOptional()
  @IsString()
  vendor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quantity?: number;
}

export class UpdateRewardCatalogItemDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(REWARD_CATALOG_CATEGORIES)
  category?: RewardCatalogCategory;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pointsCost?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quantity?: number;
}

export class RedeemRewardDto {
  @IsString()
  employeeId: string;

  @IsString()
  catalogItemId: string;
}

export class UpdateRedemptionDto {
  @IsOptional()
  @IsIn(REDEMPTION_STATUSES)
  status?: RedemptionStatus;

  @IsOptional()
  @IsString()
  notes?: string;
}
