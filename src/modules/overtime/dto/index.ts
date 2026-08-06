import {
  IsString,
  IsUUID,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';

/**
 * Validated year/month query params for monthly/report endpoints. Standalone
 * @Query() scalars bypass the global validation pipe, so they are grouped here
 * with explicit @IsInt/@Min/@Max bounds (rejects NaN/out-of-range input).
 */
export class MonthlyReportQueryDto {
  @ApiProperty({ example: 2026 })
  @Type(() => Number)
  @IsInt()
  @Min(1970)
  @Max(2200)
  year: number;

  @ApiProperty({ example: 3, minimum: 1, maximum: 12 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month: number;
}

/**
 * Company overtime report query. companyId travels in the query string for this endpoint,
 * so it must be declared on the DTO — otherwise the global ValidationPipe
 * (whitelist + forbidNonWhitelisted) rejects it with 400 "property companyId should not
 * exist", making the endpoint permanently unreachable. Optional: a scoped HR actor's own
 * company is used when omitted; a super-admin may target a specific company.
 */
export class CompanyMonthlyReportQueryDto extends MonthlyReportQueryDto {
  @ApiPropertyOptional({ description: "Target company id (defaults to the actor's company)" })
  @IsOptional()
  @IsUUID()
  companyId?: string;
}

/** Optional year/month/pagination for list endpoints. */
export class OvertimeListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1970)
  @Max(2200)
  year?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class CreateOvertimeDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ example: '2024-01-15' })
  @IsDateString()
  date: string;

  @ApiProperty({ example: 3.5, description: 'Planned overtime hours' })
  @IsNumber()
  @Type(() => Number)
  @Min(0.01)
  @Max(24)
  plannedHours: number;

  @ApiProperty({ example: 'Critical project deadline' })
  @IsString()
  reason: string;

  @ApiPropertyOptional({ example: 'PROJ-001' })
  @IsOptional()
  @IsString()
  projectCode?: string;

  @ApiPropertyOptional({ default: true, description: 'Is this a pre-approval request?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPreApproval?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Request comp-off instead of payment?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  compOffRequested?: boolean;

  @ApiPropertyOptional({
    description: 'Overtime calculation method',
    enum: ['SHIFT_BASED', 'ACTUAL_HOURS', 'PROJECT_BASED'],
  })
  @IsOptional()
  @IsIn(['SHIFT_BASED', 'ACTUAL_HOURS', 'PROJECT_BASED'])
  calculationMethod?: 'SHIFT_BASED' | 'ACTUAL_HOURS' | 'PROJECT_BASED';

  @ApiPropertyOptional({ description: 'Custom rate multiplier for this request', example: 1.5 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  rateMultiplier?: number;
}

export class UpdateOvertimeDto {
  @ApiPropertyOptional({ example: 4.0, description: 'Actual overtime hours worked' })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(24)
  actualHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectCode?: string;
}

export class ApprovalDto {
  @ApiProperty()
  @IsUUID()
  approverId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}

export class HrApprovalDto {
  @ApiProperty()
  @IsUUID()
  hrApproverId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}

export class ProcessPayoutDto {
  @ApiProperty({ description: 'Employee (HR/Finance) processing the payout' })
  @IsUUID()
  processedById: string;

  @ApiProperty({ description: 'Payroll/Finance payout reference number' })
  @IsString()
  payoutReference: string;

  @ApiPropertyOptional({
    description:
      'Optional payout amount override. If not provided, amount is derived from approved overtime hours.',
    example: 1800,
  })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  payoutAmount?: number;

  @ApiPropertyOptional({ description: 'Currency for payout amount', example: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: 'Optional notes from payroll processing' })
  @IsOptional()
  @IsString()
  comments?: string;
}
