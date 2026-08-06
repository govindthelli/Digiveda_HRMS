import {
  IsString,
  IsOptional,
  IsEnum,
  IsNumber,
  IsArray,
  Min,
  Max,
  IsUUID,
  IsDateString,
  IsBoolean,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { TalentCalibrationStatus, TalentCategory, TalentExitPlanStatus } from '@prisma/client';

export class CreateTalentMatrixEntryDto {
  @IsOptional()
  @IsUUID()
  assessedById?: string;

  @IsUUID()
  employeeId: string;

  @Type(() => Number)
  @IsNumber()
  assessmentYear: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  assessmentQuarter?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(3)
  performanceScore: number; // 1-3

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(3)
  potentialScore: number; // 1-3

  @IsEnum(TalentCategory)
  category: TalentCategory;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  performanceRating?: number;

  @IsOptional()
  @IsUUID()
  reviewCycleId?: string;

  @IsOptional()
  @IsString()
  justification?: string;

  @IsOptional()
  @IsArray()
  developmentPlan?: any[];

  @IsOptional()
  @IsString()
  retentionRisk?: string;

  @IsOptional()
  @IsString()
  readinessLevel?: string;

  @IsOptional()
  @IsString()
  careerAspirations?: string;

  @IsOptional()
  @IsString()
  mobilityWillingness?: string;
}

export class UpdateTalentMatrixEntryDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(3)
  performanceScore?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(3)
  potentialScore?: number;

  @IsOptional()
  @IsEnum(TalentCategory)
  category?: TalentCategory;

  @IsOptional()
  @IsString()
  justification?: string;

  @IsOptional()
  @IsArray()
  developmentPlan?: any[];

  @IsOptional()
  @IsString()
  retentionRisk?: string;

  @IsOptional()
  @IsString()
  readinessLevel?: string;

  @IsOptional()
  @IsString()
  careerAspirations?: string;

  @IsOptional()
  @IsString()
  mobilityWillingness?: string;

  @IsOptional()
  @IsArray()
  successorFor?: string[];
}

export class AutoPopulateTalentMatrixDto {
  @Type(() => Number)
  @IsNumber()
  assessmentYear: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  assessmentQuarter?: number;

  @IsOptional()
  @IsUUID()
  reviewCycleId?: string;
}

export class CreateCalibrationSessionDto {
  @Type(() => Number)
  @IsNumber()
  assessmentYear: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  assessmentQuarter?: number;

  @IsOptional()
  @IsUUID()
  reviewCycleId?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class LockCalibrationSessionDto {
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateExitPlanDto {
  @IsString()
  reason: string;

  @IsArray()
  actions: Array<Record<string, unknown> | string>;

  @IsOptional()
  @IsDateString()
  targetExitDate?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  retentionAttempted?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateExitPlanDto {
  @IsOptional()
  @IsEnum(TalentExitPlanStatus)
  status?: TalentExitPlanStatus;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsArray()
  actions?: Array<Record<string, unknown> | string>;

  @IsOptional()
  @IsDateString()
  targetExitDate?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  retentionAttempted?: boolean;

  @IsOptional()
  @IsUUID()
  approvedById?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateCalibrationSessionStatusDto {
  @IsEnum(TalentCalibrationStatus)
  status: TalentCalibrationStatus;

  @IsOptional()
  @IsString()
  notes?: string;
}
