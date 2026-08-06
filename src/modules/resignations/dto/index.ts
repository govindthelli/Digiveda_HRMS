import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsBoolean,
  IsInt,
  IsDateString,
  IsUUID,
  IsNumber,
  IsObject,
  IsEnum,
  Min,
  Max,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ClearanceDepartment, OffboardingTaskStatus } from '@prisma/client';

export class SubmitResignationDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @IsDateString()
  submissionDate: string;

  @ApiProperty()
  @IsString()
  reason: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reasonCategory?: string;

  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  noticePeriodDays?: number;

  @ApiProperty()
  @IsDateString()
  requestedLWD: string;
}

// `employeeId` is intentionally omitted: the employee link is immutable post
// submission. Accepting it on update would let a privileged actor reassign a
// resignation (incl. cross-tenant) to an arbitrary employee via mass-assignment.
export class UpdateResignationDto extends PartialType(
  OmitType(SubmitResignationDto, ['employeeId'] as const)
) {}

export class ProcessResignationDto {
  @ApiProperty()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  approved: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  approvedLWD?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isNoticeBuyout?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  noticeBuyoutAmount?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isNoticeWaived?: boolean;
}

export class UpsertKnowledgeTransferPlanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  summary?: string;

  @ApiPropertyOptional({ description: 'Structured handover/knowledge transfer details as JSON' })
  @IsOptional()
  @IsObject()
  planDetails?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ enum: OffboardingTaskStatus })
  @IsOptional()
  @IsEnum(OffboardingTaskStatus)
  status?: OffboardingTaskStatus;
}

export class CreateHandoverTaskDto {
  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: ClearanceDepartment })
  @IsOptional()
  @IsEnum(ClearanceDepartment)
  department?: ClearanceDepartment;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  displayOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;
}

export class UpdateHandoverTaskDto extends PartialType(CreateHandoverTaskDto) {
  @ApiPropertyOptional({ enum: OffboardingTaskStatus })
  @IsOptional()
  @IsEnum(OffboardingTaskStatus)
  status?: OffboardingTaskStatus;
}

export class SubmitExitSurveyDto {
  @ApiPropertyOptional({ description: 'Structured exit survey responses as JSON' })
  @IsOptional()
  @IsObject()
  responses?: Record<string, unknown>;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  overallSatisfaction?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  wouldRecommendCompany?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  additionalComments?: string;
}
