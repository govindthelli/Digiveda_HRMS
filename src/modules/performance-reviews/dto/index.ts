import {
  IsString,
  IsOptional,
  IsEnum,
  IsDateString,
  IsBoolean,
  IsNumber,
  IsArray,
  IsObject,
  IsUUID,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ReviewCycleType, ReviewEvidenceStage } from '@prisma/client';

export class CreateReviewCycleDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsEnum(ReviewCycleType)
  type: ReviewCycleType;

  @Type(() => Number)
  @IsNumber()
  year: number;

  @IsDateString()
  periodStart: string;

  @IsDateString()
  periodEnd: string;

  @IsOptional()
  @IsDateString()
  selfAssessmentStart?: string;

  @IsOptional()
  @IsDateString()
  selfAssessmentEnd?: string;

  @IsOptional()
  @IsDateString()
  managerAssessmentStart?: string;

  @IsOptional()
  @IsDateString()
  managerAssessmentEnd?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeSelfAssessment?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeManagerAssessment?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includePeerReview?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  include360Feedback?: boolean;

  @IsOptional()
  @IsDateString()
  calibrationStart?: string;

  @IsOptional()
  @IsDateString()
  calibrationEnd?: string;

  @IsOptional()
  @IsArray()
  competencies?: any[];

  @IsOptional()
  @IsObject()
  ratingScale?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  weightageConfiguration?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  forcedDistribution?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  reviewFormTemplate?: Record<string, unknown>;

  @IsOptional()
  @IsUUID()
  reviewFormTemplateId?: string;

  @IsOptional()
  @IsUUID()
  threeSixtyCycleId?: string;

  @IsOptional()
  @IsDateString()
  goalSubmissionDeadline?: string;

  @IsOptional()
  @IsDateString()
  resultsPublicationDate?: string;
}

export class SubmitSelfAssessmentDto {
  @IsOptional()
  @IsString()
  selfAssessment?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  selfRating?: number;

  @IsOptional()
  @IsArray()
  selfCompetencyRatings?: any[];

  @IsOptional()
  @IsArray()
  evidenceAttachments?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsBoolean()
  override?: boolean;

  @IsOptional()
  @IsString()
  overrideReason?: string;
}

export class SubmitManagerAssessmentDto {
  @IsOptional()
  @IsString()
  managerAssessment?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  managerRating?: number;

  @IsOptional()
  @IsArray()
  managerCompetencyRatings?: any[];

  @IsOptional()
  @IsArray()
  developmentAreas?: string[];

  @IsOptional()
  @IsArray()
  strengths?: string[];

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  promotionRecommendation?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  salaryIncreaseRecommendation?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  pipRecommendation?: boolean;

  @IsOptional()
  @IsArray()
  goalsReviewed?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsArray()
  evidenceAttachments?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsArray()
  peerReviewFeedback?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsArray()
  skipLevelFeedback?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsBoolean()
  override?: boolean;

  @IsOptional()
  @IsString()
  overrideReason?: string;
}

export class PublishReviewCycleDto {
  @IsOptional()
  @IsBoolean()
  override?: boolean;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class FinalizeReviewDto {
  @Type(() => Number)
  @IsNumber()
  finalRating: number;

  @IsOptional()
  @IsString()
  overallComments?: string;

  @IsOptional()
  @IsString()
  careerDiscussion?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  compensationRecommendation?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  promotionRecommendation?: boolean;

  @IsOptional()
  @IsString()
  signOffComment?: string;
}

export class CalibrateReviewDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  calibratedRating?: number;

  @IsOptional()
  @IsString()
  calibrationNotes?: string;

  @IsOptional()
  @IsBoolean()
  override?: boolean;

  @IsOptional()
  @IsString()
  overrideReason?: string;
}

export class ReviewAssessmentDto {
  @IsOptional()
  @IsArray()
  competencyRatings?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsString()
  comments?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  rating?: number;
}

export class CreateReviewFormTemplateDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsArray()
  sections: Array<Record<string, unknown> | string>;

  @IsOptional()
  @IsObject()
  ratingScale?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  competencies?: Array<Record<string, unknown> | string>;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class AddReviewEvidenceAttachmentDto {
  @IsEnum(ReviewEvidenceStage)
  stage: ReviewEvidenceStage;

  @IsString()
  fileName: string;

  @IsString()
  fileUrl: string;

  @IsOptional()
  @IsString()
  fileType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  fileSize?: number;

  @IsOptional()
  @IsString()
  notes?: string;
}
