import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsUUID,
  MaxLength,
  MinLength,
  IsInt,
  Min,
  IsNumber,
  IsObject,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { GradeApprovalArea } from '@prisma/client';

export class GradeLeaveEntitlementRuleDto {
  @ApiProperty({ description: 'Leave type ID for this grade entitlement' })
  @IsUUID('4', { message: 'Leave type ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Leave type ID is required' })
  leaveTypeId: string;

  @ApiProperty({ example: 24, description: 'Annual leave quota for this grade and leave type' })
  @IsNumber({}, { message: 'Annual quota must be a number' })
  @Min(0, { message: 'Annual quota must be at least 0' })
  @Type(() => Number)
  annualQuota: number;

  @ApiPropertyOptional({ example: 2, description: 'Optional monthly accrual override' })
  @IsOptional()
  @IsNumber({}, { message: 'Monthly accrual must be a number' })
  @Min(0, { message: 'Monthly accrual must be at least 0' })
  @Type(() => Number)
  monthlyAccrual?: number;

  @ApiPropertyOptional({ example: 12, description: 'Optional carry-forward limit override' })
  @IsOptional()
  @IsNumber({}, { message: 'Carry-forward limit must be a number' })
  @Min(0, { message: 'Carry-forward limit must be at least 0' })
  @Type(() => Number)
  carryForwardLimit?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class GradeApprovalLimitRuleDto {
  @ApiProperty({ enum: GradeApprovalArea, description: 'Approval policy area' })
  @IsEnum(GradeApprovalArea)
  approvalArea: GradeApprovalArea;

  @ApiPropertyOptional({ description: 'Custom area key when approvalArea is CUSTOM' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  customArea?: string;

  @ApiPropertyOptional({ example: 50000, description: 'Maximum approvable amount' })
  @IsOptional()
  @IsNumber({}, { message: 'Maximum amount must be a number' })
  @Min(0, { message: 'Maximum amount must be at least 0' })
  @Type(() => Number)
  maxAmount?: number;

  @ApiPropertyOptional({ example: 5, description: 'Maximum approvable leave/request days' })
  @IsOptional()
  @IsNumber({}, { message: 'Maximum days must be a number' })
  @Min(0, { message: 'Maximum days must be at least 0' })
  @Type(() => Number)
  maxDays?: number;

  @ApiPropertyOptional({ example: 'INR', description: 'Currency for amount limits' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class GradeBenefitEligibilityRuleDto {
  @ApiProperty({ description: 'Benefit plan ID' })
  @IsUUID('4', { message: 'Benefit plan ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Benefit plan ID is required' })
  benefitPlanId: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDefaultEligible?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresApproval?: boolean;

  @ApiPropertyOptional({ description: 'Eligibility start date' })
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @ApiPropertyOptional({ description: 'Eligibility end date' })
  @IsOptional()
  @IsDateString()
  effectiveTo?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class GradeCareerProgressionRuleDto {
  @ApiProperty({ description: 'Target grade ID for progression from this grade' })
  @IsUUID('4', { message: 'Target grade ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Target grade ID is required' })
  toGradeId: string;

  @ApiPropertyOptional({ example: 18, description: 'Minimum tenure in current grade' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  minTenureMonths?: number;

  @ApiPropertyOptional({ example: 4, description: 'Minimum final performance rating' })
  @IsOptional()
  @IsNumber({}, { message: 'Required performance rating must be a number' })
  @Min(0)
  @Type(() => Number)
  requiredPerformanceRating?: number;

  @ApiPropertyOptional({ example: ['PEOPLE_MANAGER'], description: 'Required skill tags' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredSkillTags?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class CreateGradeDto {
  @ApiProperty({ example: 'Grade A', description: 'Grade name' })
  @IsString({ message: 'Grade name must be a string' })
  @IsNotEmpty({ message: 'Grade name is required' })
  @MinLength(2, { message: 'Grade name must be at least 2 characters long' })
  @MaxLength(100, { message: 'Grade name must not exceed 100 characters' })
  name: string;

  @ApiProperty({ example: 'GA', description: 'Grade code' })
  @IsString({ message: 'Grade code must be a string' })
  @IsNotEmpty({ message: 'Grade code is required' })
  @MinLength(1, { message: 'Grade code must be at least 1 character long' })
  @MaxLength(20, { message: 'Grade code must not exceed 20 characters' })
  code: string;

  @ApiProperty({ example: 1, description: 'Level hierarchy (1 = highest)' })
  @IsInt({ message: 'Level must be an integer' })
  @Min(1, { message: 'Level must be at least 1' })
  @Type(() => Number)
  level: number;

  @ApiPropertyOptional({ description: 'Grade description' })
  @IsString({ message: 'Description must be a string' })
  @IsOptional()
  @MaxLength(500, { message: 'Description must not exceed 500 characters' })
  description?: string;

  @ApiPropertyOptional({ example: 500000, description: 'Minimum salary for this grade' })
  @IsNumber({}, { message: 'Minimum salary must be a number' })
  @IsOptional()
  @Min(0, { message: 'Minimum salary must be at least 0' })
  @Type(() => Number)
  minSalary?: number;

  @ApiPropertyOptional({ example: 1000000, description: 'Maximum salary for this grade' })
  @IsNumber({}, { message: 'Maximum salary must be a number' })
  @IsOptional()
  @Min(0, { message: 'Maximum salary must be at least 0' })
  @Type(() => Number)
  maxSalary?: number;

  @ApiPropertyOptional({
    description: 'Detailed salary bands for this grade',
    example: [
      { band: 'Lower', min: 600000, max: 800000 },
      { band: 'Mid', min: 800001, max: 1000000 },
    ],
  })
  @IsOptional()
  @IsArray({ message: 'Salary bands must be an array' })
  @IsObject({ each: true, message: 'Each salary band must be an object' })
  salaryBands?: Array<Record<string, unknown>>;

  @ApiPropertyOptional({
    description: 'Benefits mapped to this grade',
    example: { medicalInsurance: true, transportAllowance: 2500 },
  })
  @IsOptional()
  @IsObject()
  benefitsMapping?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Leave entitlements by leave type',
    example: { annualLeave: 24, sickLeave: 12, casualLeave: 6 },
  })
  @IsOptional()
  @IsObject()
  leaveEntitlements?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Approval limits by transaction type',
    example: { expenseClaim: 50000, travelRequest: 100000 },
  })
  @IsOptional()
  @IsObject()
  approvalLimits?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Career progression paths',
    example: [{ nextGradeCode: 'G6', criteria: '2 years + performance >=4' }],
  })
  @IsOptional()
  @IsArray({ message: 'Career progression paths must be an array' })
  @IsObject({ each: true, message: 'Each career progression path must be an object' })
  careerProgressionPaths?: Array<Record<string, unknown>>;

  @ApiPropertyOptional({
    type: [GradeLeaveEntitlementRuleDto],
    description: 'Structured grade-wise leave entitlements linked to LeaveType',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GradeLeaveEntitlementRuleDto)
  leaveEntitlementRules?: GradeLeaveEntitlementRuleDto[];

  @ApiPropertyOptional({
    type: [GradeApprovalLimitRuleDto],
    description: 'Structured grade-wise approval limits enforced by workflows',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GradeApprovalLimitRuleDto)
  approvalLimitRules?: GradeApprovalLimitRuleDto[];

  @ApiPropertyOptional({
    type: [GradeBenefitEligibilityRuleDto],
    description: 'Structured grade-wise benefit eligibility linked to BenefitPlan',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GradeBenefitEligibilityRuleDto)
  benefitEligibilityRules?: GradeBenefitEligibilityRuleDto[];

  @ApiPropertyOptional({
    type: [GradeCareerProgressionRuleDto],
    description: 'Structured career progression paths from this grade',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GradeCareerProgressionRuleDto)
  careerProgressionRules?: GradeCareerProgressionRuleDto[];

  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Company ID is required' })
  companyId: string;
}
