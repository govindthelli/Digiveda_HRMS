import { IsString, IsOptional, IsEnum, IsInt, IsArray, IsIn, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { IdeaStatus } from '@prisma/client';

// Upper bound on a single idea reward-point award; keeps the per-employee point
// balance within safe integer range and prevents a single mint from inflating it.
export const MAX_IDEA_POINTS_AWARDED = 1_000_000;

export const IDEA_CATEGORIES = [
  'PROCESS',
  'PRODUCT',
  'TECHNOLOGY',
  'CULTURE',
  'COST_SAVING',
] as const;
export type IdeaCategory = (typeof IDEA_CATEGORIES)[number];

export class CreateIdeaDto {
  @IsString()
  authorId: string;

  @IsString()
  title: string;

  @IsString()
  description: string;

  @IsOptional()
  @IsIn(IDEA_CATEGORIES)
  category?: IdeaCategory;

  @IsOptional()
  @IsArray()
  tags?: string[];
}

export class UpdateIdeaDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(IDEA_CATEGORIES)
  category?: IdeaCategory;

  @IsOptional()
  @IsArray()
  tags?: string[];
}

export class EvaluateIdeaDto {
  @IsEnum(IdeaStatus)
  status: IdeaStatus;

  @IsOptional()
  @IsString()
  evaluatorId?: string;

  @IsOptional()
  @IsString()
  evaluationNotes?: string;

  @IsOptional()
  @IsString()
  implementationPlan?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_IDEA_POINTS_AWARDED)
  pointsAwarded?: number;

  @IsOptional()
  @IsString()
  impactDescription?: string;
}

export class IdeaCommentDto {
  @IsString()
  ideaId: string;

  @IsString()
  authorId: string;

  @IsString()
  content: string;
}

export class VoteIdeaDto {
  @IsString()
  ideaId: string;

  @IsString()
  employeeId: string;

  @IsOptional()
  @IsIn([1, -1])
  value?: number; // 1 = upvote, -1 = downvote
}
