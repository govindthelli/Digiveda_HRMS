import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  CompensationApprovalStatus,
  CompensationCycleStatus,
  CompensationPlanningType,
  CompensationRecommendationStatus,
  CompensationWhatIfStatus,
  MarketDataProviderType,
} from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class CreateCompensationCycleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  cycleYear: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  budget: number;

  @ApiPropertyOptional({ enum: CompensationPlanningType, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(CompensationPlanningType, { each: true })
  planningTypes?: CompensationPlanningType[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  meritBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  promotionBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  bonusBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  equityBudget?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  configuration?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: CompensationCycleStatus })
  @IsOptional()
  @IsEnum(CompensationCycleStatus)
  status?: CompensationCycleStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class UpdateCompensationCycleDto extends PartialType(CreateCompensationCycleDto) {}

export class CreateCompensationBenchmarkDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  role: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  location: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  level?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marketMedian?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marketP25?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marketP75?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marketP90?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  externalJobCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  externalJobTitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  providerId?: string;

  @ApiPropertyOptional({ enum: MarketDataProviderType })
  @IsOptional()
  @IsEnum(MarketDataProviderType)
  sourceType?: MarketDataProviderType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  source?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiProperty({ description: 'Effective date (YYYY-MM-DD)' })
  @IsDateString()
  effectiveDate: string;
}

export class UpdateCompensationBenchmarkDto extends PartialType(CreateCompensationBenchmarkDto) {}

export class CreateCompensationBudgetAllocationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty({ enum: CompensationPlanningType })
  @IsEnum(CompensationPlanningType)
  planType: CompensationPlanningType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  allocatedAmount: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  utilizedAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  allocationNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class UpdateCompensationBudgetAllocationDto extends PartialType(
  CreateCompensationBudgetAllocationDto
) {}

export class CreateCompensationRecommendationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  managerEmployeeId?: string;

  @ApiProperty({ enum: CompensationPlanningType })
  @IsEnum(CompensationPlanningType)
  planType: CompensationPlanningType;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  currentAnnualCtc?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  recommendedAnnualCtc?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(200)
  recommendedIncreasePercent?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  recommendedIncreaseAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  recommendedBonusAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  recommendedEquityValue?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  rationale?: string;

  @ApiPropertyOptional({ enum: CompensationRecommendationStatus })
  @IsOptional()
  @IsEnum(CompensationRecommendationStatus)
  status?: CompensationRecommendationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateCompensationRecommendationDto extends PartialType(
  CreateCompensationRecommendationDto
) {}

export class CreateCompensationCalibrationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  calibratedByEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  calibratedAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  calibratedBonusAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  calibratedEquityValue?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string;
}

export class CreateCompensationApprovalStepDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  approvalLevel: number;

  @ApiProperty()
  @IsUUID()
  approverEmployeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  delegatedFromEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMandatory?: boolean;

  @ApiPropertyOptional({ enum: CompensationApprovalStatus })
  @IsOptional()
  @IsEnum(CompensationApprovalStatus)
  status?: CompensationApprovalStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  comments?: string;
}

export class UpdateCompensationApprovalStepDto extends PartialType(
  CreateCompensationApprovalStepDto
) {}

export class CreateCompensationWhatIfScenarioDto {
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
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional({ enum: CompensationWhatIfStatus })
  @IsOptional()
  @IsEnum(CompensationWhatIfStatus)
  status?: CompensationWhatIfStatus;

  @ApiProperty()
  @IsObject()
  assumptions: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class UpdateCompensationWhatIfScenarioDto extends PartialType(
  CreateCompensationWhatIfScenarioDto
) {}

export class CreateCompensationMarketDataProviderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty({ enum: MarketDataProviderType })
  @IsEnum(MarketDataProviderType)
  providerType: MarketDataProviderType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  apiEndpoint?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  authConfig?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  mappingConfig?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class UpdateCompensationMarketDataProviderDto extends PartialType(
  CreateCompensationMarketDataProviderDto
) {}

export class MarketBenchmarkSyncRowDto {
  @ApiProperty()
  @IsString()
  role: string;

  @ApiProperty()
  @IsString()
  location: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  level?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marketMedian?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marketP25?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marketP75?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  marketP90?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  externalJobCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  externalJobTitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class RunCompensationMarketDataSyncDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional({ type: [MarketBenchmarkSyncRowDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MarketBenchmarkSyncRowDto)
  benchmarks?: MarketBenchmarkSyncRowDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  source?: string;
}

export class CreateCompensationJobMatchDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  benchmarkId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  designationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  gradeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  internalRole: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  externalRole: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  matchScore?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class UpdateCompensationJobMatchDto extends PartialType(CreateCompensationJobMatchDto) {}
