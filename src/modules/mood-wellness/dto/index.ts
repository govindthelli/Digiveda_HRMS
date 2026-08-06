import {
  IsString,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsInt,
  IsDateString,
  Min,
  Max,
  IsIn,
  IsArray,
  IsObject,
  IsUrl,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { MoodLevel } from '@prisma/client';

const HTTP_URL_OPTIONS = { require_protocol: true, protocols: ['http', 'https'] };

export const WELLNESS_PROGRAM_CATEGORIES = [
  'FITNESS',
  'MENTAL_HEALTH',
  'NUTRITION',
  'CHALLENGE',
] as const;
export type WellnessProgramCategory = (typeof WELLNESS_PROGRAM_CATEGORIES)[number];

export const WELLNESS_ENROLLMENT_STATUSES = [
  'ENROLLED',
  'IN_PROGRESS',
  'COMPLETED',
  'DROPPED',
] as const;
export type WellnessEnrollmentStatus = (typeof WELLNESS_ENROLLMENT_STATUSES)[number];

// ===== Mood =====

export class CreateMoodCheckInDto {
  @IsString()
  employeeId: string;

  @IsEnum(MoodLevel)
  mood: MoodLevel;

  @IsOptional()
  @IsString()
  comment?: string;
}

// ===== Wellness Programs =====

export class CreateWellnessProgramDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsIn(WELLNESS_PROGRAM_CATEGORIES)
  category: WellnessProgramCategory;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsUrl(HTTP_URL_OPTIONS)
  imageUrl?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  targetValue?: number;

  @IsOptional()
  @IsString()
  targetUnit?: string;
}

export class UpdateWellnessProgramDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(WELLNESS_PROGRAM_CATEGORIES)
  category?: WellnessProgramCategory;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}

export class EnrollWellnessDto {
  @IsString()
  programId: string;

  @IsString()
  employeeId: string;
}

export class UpdateWellnessEnrollmentDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number;

  @IsOptional()
  @IsString()
  @IsIn(WELLNESS_ENROLLMENT_STATUSES)
  status?: WellnessEnrollmentStatus;
}

export class SyncHealthIntegrationDto {
  @IsString()
  employeeId: string;

  @IsString()
  provider: string;

  @IsArray()
  @IsObject({ each: true })
  metrics: Array<Record<string, unknown>>;
}
