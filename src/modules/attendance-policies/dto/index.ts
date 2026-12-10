import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class UpsertAttendancePolicyDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional({ description: 'Department grace mapping: {departmentId: minutes}' })
  @IsOptional()
  @IsObject()
  departmentGraceMinutes?: Record<string, number>;

  @ApiPropertyOptional({ description: 'Grade grace mapping: {gradeId: minutes}' })
  @IsOptional()
  @IsObject()
  gradeGraceMinutes?: Record<string, number>;

  @ApiPropertyOptional({ description: 'Employee grace mapping: {employeeId: minutes}' })
  @IsOptional()
  @IsObject()
  employeeGraceMinutes?: Record<string, number>;

  @ApiPropertyOptional({ description: 'Late penalty rule config JSON' })
  @IsOptional()
  @IsObject()
  latePenaltyRules?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Allowed late reason categories (customizable)',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  lateReasonCategories?: string[];

  @ApiPropertyOptional({
    description:
      'Optional mapping from custom reason category to system category (e.g. { TRAFFIC_JAM: "TRAFFIC" })',
  })
  @IsOptional()
  @IsObject()
  lateReasonCategoryMappings?: Record<string, string>;

  @ApiPropertyOptional({
    description: 'Performance impact rules for late arrivals',
    example: {
      lateMinutesThreshold: 60,
      monthlyIncidentThreshold: 4,
      scorePerIncident: 1.5,
      highImpactThreshold: 6,
    },
  })
  @IsOptional()
  @IsObject()
  latePerformanceImpactRules?: Record<string, number>;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  autoDeductionEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  lateMonthlyLimit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  lateYearlyLimit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  regularizationMonthlyLimit?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  regularizationAutoRejectBeyondLimit?: boolean;

  @ApiPropertyOptional({ description: 'WFH eligibility rules JSON' })
  @IsOptional()
  @IsObject()
  wfhEligibilityRules?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxWfhDaysPerWeek?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxWfhDaysPerMonth?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  wfhAgreementUrl?: string;

  @ApiPropertyOptional({ description: 'Overtime eligibility rules JSON' })
  @IsOptional()
  @IsObject()
  overtimeEligibilityRules?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Auto escalation rules JSON' })
  @IsOptional()
  @IsObject()
  autoEscalationRules?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  overtimeMaxHoursPerDay?: number;

  @ApiPropertyOptional()
  @IsOptional()
  overtimeMaxHoursPerWeek?: number;

  @ApiPropertyOptional()
  @IsOptional()
  overtimeMaxHoursPerMonth?: number;

  @ApiPropertyOptional()
  @IsOptional()
  overtimeApprovalThresholdHours?: number;

  @ApiPropertyOptional({
    default: false,
    description: 'When true, GPS punches require a live selfie upload',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requireSelfieOnPunch?: boolean;
}

export class ResolveAttendanceAlertDto {
  @ApiPropertyOptional({
    description:
      'Deprecated/ignored: the resolver is derived from the authenticated user. Kept optional for backward compatibility.',
  })
  @IsOptional()
  @IsUUID()
  resolvedById?: string;
}

export class CreateAttendanceExportTemplateDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty()
  @IsString()
  code: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ description: 'Custom export template config JSON' })
  @IsObject()
  templateConfig: Record<string, unknown>;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPayrollFormat?: boolean;
}
