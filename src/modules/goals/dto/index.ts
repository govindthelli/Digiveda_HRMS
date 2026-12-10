import {
  IsString,
  IsOptional,
  IsEnum,
  IsNumber,
  IsDateString,
  IsUUID,
  Min,
  Max,
  IsPositive,
  IsIn,
} from 'class-validator';
import { Type } from 'class-transformer';
import { GoalType, GoalStatus, GoalPriority, GoalRevisionStatus } from '@prisma/client';

export class CreateGoalDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsEnum(GoalType)
  type: GoalType;

  @IsOptional()
  @IsEnum(GoalPriority)
  priority?: GoalPriority;

  @IsOptional()
  @IsString()
  metricType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  targetValue?: number;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(100)
  weight?: number;

  @IsDateString()
  startDate: string;

  @IsDateString()
  endDate: string;

  @IsOptional()
  @IsUUID()
  parentGoalId?: string;

  @IsOptional()
  @IsUUID()
  alignedCompanyGoalId?: string;

  @IsOptional()
  @IsUUID()
  reviewCycleId?: string;
}

export class VerifyGoalCompletionDto {
  @IsIn(['approve', 'changes'])
  decision: 'approve' | 'changes';

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateGoalDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(GoalStatus)
  status?: GoalStatus;

  @IsOptional()
  @IsEnum(GoalPriority)
  priority?: GoalPriority;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  targetValue?: number;

  @IsOptional()
  @IsString()
  metricType?: string;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(100)
  weight?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  currentValue?: number;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsUUID()
  parentGoalId?: string;

  @IsOptional()
  @IsUUID()
  alignedCompanyGoalId?: string;
}

export class AddProgressDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  newValue: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentComplete?: number;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class ApproveGoalDto {
  @IsOptional()
  @IsString()
  comments?: string;
}

export class RateGoalDto {
  // NOTE: selfRating is intentionally NOT exposed here. The manager-driven rating
  // endpoint must not be able to overwrite the employee's own self-rating
  // (mass-assignment / segregation of duties). Self-rating is set by the goal owner.
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  managerRating?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  finalRating?: number;
}

export class RequestGoalRevisionDto {
  @IsString()
  reason: string;

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(GoalPriority)
  priority?: GoalPriority;

  @IsOptional()
  @IsString()
  metricType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  targetValue?: number;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(100)
  weight?: number;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsUUID()
  parentGoalId?: string;

  @IsOptional()
  @IsUUID()
  alignedCompanyGoalId?: string;
}

export class DecideGoalRevisionDto {
  @IsEnum(GoalRevisionStatus)
  status: GoalRevisionStatus;

  @IsOptional()
  @IsString()
  decisionNotes?: string;
}
