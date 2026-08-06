import {
  IsString,
  IsOptional,
  IsEnum,
  IsNumber,
  IsBoolean,
  IsArray,
  IsInt,
  IsObject,
  Min,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { LearningPathType } from '@prisma/client';

export class CompletionCriteriaDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  minCourses?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minCredits?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mandatoryCourseIds?: string[];
}

export class CreateLearningPathDto {
  @IsString()
  title: string;

  @IsString()
  code: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsEnum(LearningPathType)
  pathType: LearningPathType;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isSequential?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  totalCredits?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  estimatedDays?: number;

  @IsOptional()
  @IsString()
  thumbnail?: string;

  @IsOptional()
  @IsObject()
  completionCriteria?: CompletionCriteriaDto;
}

export class UpdateLearningPathDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(LearningPathType)
  pathType?: LearningPathType;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isSequential?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  totalCredits?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  estimatedDays?: number;

  @IsOptional()
  @IsString()
  thumbnail?: string;

  @IsOptional()
  @IsObject()
  completionCriteria?: CompletionCriteriaDto;
}

export class AddPathCourseDto {
  @IsString()
  courseId: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  sortOrder?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMandatory?: boolean;
}
