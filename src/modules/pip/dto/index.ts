import {
  IsString,
  IsOptional,
  IsDateString,
  IsArray,
  IsEnum,
  IsUUID,
  IsBoolean,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { PIPEscalationStatus, PIPMidReviewStatus, PIPStatus } from '@prisma/client';

/**
 * A single PIP improvement area with its optional success metric (spec 8.6:
 * "Improvement areas" + "Success metrics" are distinct required elements).
 */
export interface ImprovementAreaInput {
  title: string;
  successMetrics?: string;
}

export class CreatePIPDto {
  @IsOptional()
  @IsUUID()
  managerId?: string;

  @IsOptional()
  @IsUUID()
  hrPartnerId?: string;

  @IsUUID()
  employeeId: string;

  @IsString()
  reason: string;

  @IsOptional()
  @IsArray()
  performanceGaps?: any[];

  @IsArray()
  improvementAreas: ImprovementAreaInput[];

  @IsOptional()
  @IsString()
  supportPlan?: string;

  @IsOptional()
  @IsArray()
  resources?: any[];

  @IsDateString()
  startDate: string;

  @IsDateString()
  endDate: string;

  @IsOptional()
  @IsString()
  checkInFrequency?: string;

  @IsOptional()
  @IsString()
  reviewId?: string;
}

export class AddCheckInDto {
  @IsDateString()
  checkInDate: string;

  @IsString()
  progressNotes: string;

  @IsOptional()
  @IsArray()
  areasImproved?: string[];

  @IsOptional()
  @IsArray()
  areasNeedingWork?: string[];

  @IsOptional()
  @IsString()
  overallProgress?: string;

  @IsOptional()
  @IsString()
  nextSteps?: string;

  @IsOptional()
  @IsDateString()
  nextCheckInDate?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMidReview?: boolean;
}

export class UpdatePIPOutcomeDto {
  @IsEnum(PIPStatus)
  status: PIPStatus;

  @IsOptional()
  @IsString()
  outcome?: string;

  @IsOptional()
  @IsString()
  outcomeNotes?: string;
}

export class ExtendPIPDto {
  @IsDateString()
  newEndDate: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class CreatePIPMidReviewDto {
  @IsDateString()
  reviewDate: string;

  @IsOptional()
  @IsString()
  progressSummary?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CompletePIPMidReviewDto {
  @IsOptional()
  @IsString()
  progressSummary?: string;

  @IsOptional()
  @IsString()
  decision?: string;

  @IsOptional()
  @IsEnum(PIPMidReviewStatus)
  status?: PIPMidReviewStatus;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class EscalatePIPDto {
  @IsUUID()
  escalatedToHrId: string;

  @IsString()
  reason: string;
}

export class UpdatePIPEscalationDto {
  @IsEnum(PIPEscalationStatus)
  status: PIPEscalationStatus;

  @IsOptional()
  @IsString()
  resolutionNotes?: string;
}
