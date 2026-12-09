import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  AccrualMethod,
  GenderApplicability,
  LeaveApprovalMode,
  MaritalStatus,
} from '@prisma/client';

export class CreateLeaveTypeDto {
  @ApiProperty({ example: 'Earned Leave' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'EL' })
  @IsString()
  @IsNotEmpty()
  code: string;

  @ApiPropertyOptional({ example: 'Annual earned leave quota' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPaid?: boolean;

  @ApiProperty({ example: 20, description: 'Annual quota in days' })
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  annualQuota: number;

  // Policy rules
  @ApiPropertyOptional({ example: 10, description: 'Maximum consecutive days allowed' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Type(() => Number)
  maxConsecutiveDays?: number;

  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Type(() => Number)
  minConsecutiveDays?: number;

  @ApiPropertyOptional({ example: 3, description: 'Days of advance notice required' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  minAdvanceNoticeDays?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresDocument?: boolean;

  @ApiPropertyOptional({ example: 3, description: 'Document required if leave >= X days' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Type(() => Number)
  documentRequiredDays?: number;

  // Accrual settings
  @ApiPropertyOptional({ enum: AccrualMethod, default: 'YEARLY' })
  @IsOptional()
  @IsEnum(AccrualMethod)
  accrualMethod?: AccrualMethod;

  @ApiPropertyOptional({ example: 20, description: 'Max accrual cap for this leave type' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  accrualCap?: number;

  @ApiPropertyOptional({
    isArray: true,
    type: Object,
    description: 'Tenure-based accrual rules [{ minMonths, accrualPerPeriod }]',
  })
  @IsOptional()
  tenureAccrualRules?: Array<{ minMonths: number; accrualPerPeriod: number }>;

  // Carry forward
  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowCarryForward?: boolean;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  maxCarryForwardDays?: number;

  @ApiPropertyOptional({ example: 3, description: 'Months after which carry forward expires' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  carryForwardExpiryMonths?: number;

  // Encashment
  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowEncashment?: boolean;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  maxEncashmentDays?: number;

  @ApiPropertyOptional({ example: 3, description: 'Minimum remaining balance after encashment' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  minBalanceAfterEncash?: number;

  @ApiPropertyOptional({ example: 2, description: 'Maximum encashment requests per year' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  maxEncashmentPerYear?: number;

  @ApiPropertyOptional({ example: 1500, description: 'Encashment payout rate per day' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  encashmentRatePerDay?: number;

  // Applicability
  @ApiPropertyOptional({ enum: GenderApplicability, default: 'ALL' })
  @IsOptional()
  @IsEnum(GenderApplicability)
  genderApplicability?: GenderApplicability;

  @ApiPropertyOptional({
    isArray: true,
    enum: MaritalStatus,
    description: 'Applicable marital statuses',
  })
  @IsOptional()
  @IsEnum(MaritalStatus, { each: true })
  maritalStatusApplicability?: MaritalStatus[];

  @ApiPropertyOptional({ example: 6, description: 'Minimum months of tenure required' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  tenureRequirementMonths?: number;

  @ApiPropertyOptional({ isArray: true, type: String, description: 'Applicable grade IDs' })
  @IsOptional()
  @IsString({ each: true })
  applicableGradeIds?: string[];

  @ApiPropertyOptional({ example: false, default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  proRataForJoiners?: boolean;

  @ApiPropertyOptional({ example: false, default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  proRataForExits?: boolean;

  // Leave units
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowHalfDay?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowQuarterDay?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowHourlyLeave?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowRecurring?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowOnBehalf?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresCoveringEmployee?: boolean;

  // Policy engine
  @ApiPropertyOptional({
    isArray: true,
    type: String,
    description: 'Leave types that cannot be clubbed with this leave',
  })
  @IsOptional()
  @IsString({ each: true })
  clubbingRestrictedWith?: string[];

  @ApiPropertyOptional({
    isArray: true,
    type: Object,
    description: 'Blackout periods [{ fromDate, toDate, reason }]',
  })
  @IsOptional()
  blackoutPeriods?: Array<{ fromDate: string; toDate: string; reason?: string }>;

  @ApiPropertyOptional({
    isArray: true,
    type: Object,
    description: 'Peak season periods [{ fromDate, toDate, reason }]',
  })
  @IsOptional()
  peakSeasonPeriods?: Array<{ fromDate: string; toDate: string; reason?: string }>;

  @ApiPropertyOptional({ isArray: true, type: String, description: 'Restricted department IDs' })
  @IsOptional()
  @IsString({ each: true })
  restrictedDepartmentIds?: string[];

  @ApiPropertyOptional({ example: 40, description: 'Minimum team availability percent' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  @Type(() => Number)
  minTeamAvailabilityPercent?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  blockHolidayAdjacency?: boolean;

  @ApiPropertyOptional({ example: false, description: 'Count the weekend between two leave days' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  sandwichRule?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'When true, Saturday and Sunday are not counted as leave',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  excludeWeeklyOff?: boolean;

  // Workflow settings
  @ApiPropertyOptional({ enum: LeaveApprovalMode, default: 'SINGLE_LEVEL' })
  @IsOptional()
  @IsEnum(LeaveApprovalMode)
  approvalMode?: LeaveApprovalMode;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  managerApprovalRequired?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  hrApprovalRequired?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  parallelApprovalEnabled?: boolean;

  @ApiPropertyOptional({ example: 1, description: 'Auto-approve up to X leave days' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  autoApproveUpToDays?: number;

  // Negative balance
  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowNegativeBalance?: boolean;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  maxNegativeDays?: number;

  @ApiProperty()
  @IsUUID()
  companyId: string;
}
