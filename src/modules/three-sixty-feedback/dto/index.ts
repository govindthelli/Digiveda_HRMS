import {
  IsString,
  IsOptional,
  IsDateString,
  IsBoolean,
  IsNumber,
  IsArray,
  IsInt,
  IsUUID,
  IsIn,
  IsObject,
  Min,
  Max,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class CreateCycleDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @Type(() => Number)
  @IsInt()
  year: number;

  @IsDateString()
  startDate: string;

  @IsDateString()
  endDate: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isAnonymous?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  minResponses?: number;

  @IsOptional()
  @IsArray()
  questionnaire?: any[];

  @IsOptional()
  @IsArray()
  questionBank?: Array<Record<string, unknown>>;

  @IsOptional()
  competencyMap?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  questionBankItemIds?: string[];
}

export class CreateRequestDto {
  @IsUUID()
  subjectEmployeeId: string;

  @IsUUID()
  reviewerEmployeeId: string;

  @IsString()
  @IsIn(['SELF', 'MANAGER', 'PEER', 'DIRECT_REPORT', 'EXTERNAL'])
  reviewerType: string;

  @IsOptional()
  @IsUUID()
  nominatedById?: string;
}

export class SubmitResponseDto {
  @IsString()
  questionId: string;

  @IsString()
  questionText: string;

  // Bound the rating to the standard 1-5 scale so out-of-range values cannot skew
  // report averages, ratingsByType, or downstream gap analysis / talent-matrix.
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  rating?: number;

  @IsOptional()
  @IsString()
  comment?: string;

  @IsOptional()
  @IsString()
  competencyCode?: string;
}

export class EnrollSubjectsDto {
  @IsArray()
  @IsUUID(undefined, { each: true })
  subjectEmployeeIds: string[];

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeSelf?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeManager?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeDirectReports?: boolean;
}

export class NominateParticipantDto {
  @IsUUID()
  subjectEmployeeId: string;

  @IsUUID()
  reviewerEmployeeId: string;

  @IsString()
  @IsIn(['PEER', 'DIRECT_REPORT', 'EXTERNAL', 'MANAGER'])
  reviewerType: string;
}

export class ApproveParticipantDto {
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateQuestionBankItemDto {
  @IsString()
  questionText: string;

  @IsString()
  competencyCode: string;

  @IsOptional()
  @IsString()
  competencyName?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsObject()
  scale?: Record<string, unknown>;
}

export class UpdateQuestionBankItemDto {
  @IsOptional()
  @IsString()
  questionText?: string;

  @IsOptional()
  @IsString()
  competencyCode?: string;

  @IsOptional()
  @IsString()
  competencyName?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsObject()
  scale?: Record<string, unknown>;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class GenerateGapAnalysisDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  threshold?: number;
}
