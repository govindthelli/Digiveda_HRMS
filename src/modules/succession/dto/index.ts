import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { SkillProficiency, SuccessionReadiness } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export const SUCCESSION_RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export const CAREER_PATH_STATUSES = ['ACTIVE', 'ON_TRACK', 'ON_HOLD', 'COMPLETED'] as const;

export class CreateSuccessionPlanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  position: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  incumbentEmployeeId?: string;

  @ApiPropertyOptional({ enum: SuccessionReadiness })
  @IsOptional()
  @IsEnum(SuccessionReadiness)
  readiness?: SuccessionReadiness;

  @ApiPropertyOptional({ enum: SUCCESSION_RISK_LEVELS })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @IsIn(SUCCESSION_RISK_LEVELS)
  riskLevel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  impactScore?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  impactAssessment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isCritical?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateSuccessionPlanDto extends PartialType(CreateSuccessionPlanDto) {}

export class CreateSuccessionNominationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  successorEmployeeId: string;

  @ApiPropertyOptional({ enum: SuccessionReadiness })
  @IsOptional()
  @IsEnum(SuccessionReadiness)
  readiness?: SuccessionReadiness;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  readinessScore?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPrimary?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  developmentPlan?: Record<string, unknown> | Record<string, unknown>[];

  @ApiPropertyOptional()
  @IsOptional()
  gapAnalysis?: Record<string, unknown> | Record<string, unknown>[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  nominationNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  nominatedByEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateSuccessionNominationDto extends PartialType(CreateSuccessionNominationDto) {}

export class CreateCareerPathPlanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  currentRole: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  targetRole: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  jobFamilyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  trackId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  targetLevelId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  milestones?: Record<string, unknown>[];

  @ApiPropertyOptional()
  @IsOptional()
  gapAnalysis?: Record<string, unknown> | Record<string, unknown>[];

  @ApiPropertyOptional()
  @IsOptional()
  developmentSuggestions?: Record<string, unknown> | Record<string, unknown>[];

  @ApiPropertyOptional()
  @IsOptional()
  pathRecommendations?: Record<string, unknown> | Record<string, unknown>[];

  @ApiPropertyOptional({ enum: CAREER_PATH_STATUSES })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @IsIn(CAREER_PATH_STATUSES)
  status?: string;
}

export class UpdateCareerPathPlanDto extends PartialType(CreateCareerPathPlanDto) {}

export class CreateCareerJobFamilyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCareerJobFamilyDto extends PartialType(CreateCareerJobFamilyDto) {}

export class CreateCareerTrackDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  jobFamilyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCareerTrackDto extends PartialType(CreateCareerTrackDto) {}

export class CreateCareerLevelDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  trackId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  levelOrder: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isTerminal?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCareerLevelDto extends PartialType(CreateCareerLevelDto) {}

export class CreateCareerLevelSkillRequirementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  levelId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  skillId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  skillName: string;

  @ApiPropertyOptional({ enum: SkillProficiency })
  @IsOptional()
  @IsEnum(SkillProficiency)
  requiredProficiency?: SkillProficiency;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMandatory?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  weight?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class UpdateCareerLevelSkillRequirementDto extends PartialType(
  CreateCareerLevelSkillRequirementDto
) {}

export class CreateCareerInterestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  jobFamilyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  trackId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  targetLevelId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  preferredRoles?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  interestAreas?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  priority?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCareerInterestDto extends PartialType(CreateCareerInterestDto) {}

export class SuccessionFiltersDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}
