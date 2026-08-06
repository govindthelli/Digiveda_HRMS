import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  Max,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApplicationStage, ApplicationStatus } from '@prisma/client';

export class CreateJobApplicationDto {
  @IsUUID()
  candidateId: string;

  @IsUUID()
  requisitionId: string;

  @IsString()
  @IsOptional()
  remarks?: string;

  @IsObject()
  @IsOptional()
  screeningResponses?: Record<string, unknown>;
}

export class UpdateApplicationStageDto {
  @IsEnum(ApplicationStage)
  stage: ApplicationStage;

  @IsString()
  @IsOptional()
  remarks?: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  automated?: boolean;
}

export class RejectApplicationDto {
  @IsString()
  reason: string;
}

export class ScoreApplicationDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  screeningScore: number;
}

export class BulkUpdateApplicationStageDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID(undefined, { each: true })
  applicationIds: string[];

  @IsEnum(ApplicationStage)
  stage: ApplicationStage;

  @IsString()
  @IsOptional()
  remarks?: string;
}

export class ScreeningQuestionDto {
  @IsString()
  id: string;

  @IsString()
  question: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  knockout?: boolean;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  weight?: number;

  @IsString()
  @IsOptional()
  expectedAnswer?: string;
}

export class UpsertScreeningQuestionsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScreeningQuestionDto)
  questions: ScreeningQuestionDto[];
}

export class RecruitmentStageConfigItemDto {
  @IsString()
  stageCode: string;

  @IsString()
  stageLabel: string;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  sequence: number;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsObject()
  @IsOptional()
  automationRules?: Record<string, unknown>;
}

export class UpsertRecruitmentStageConfigDto {
  @IsUUID()
  companyId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RecruitmentStageConfigItemDto)
  stages: RecruitmentStageConfigItemDto[];
}

export class FilterApplicationsDto {
  @IsUUID()
  @IsOptional()
  requisitionId?: string;

  @IsUUID()
  @IsOptional()
  candidateId?: string;

  @IsEnum(ApplicationStage)
  @IsOptional()
  stage?: ApplicationStage;

  @IsEnum(ApplicationStatus)
  @IsOptional()
  status?: ApplicationStatus;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number;
}
