import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const SCHEDULED_REPORT_RUN_STATUSES = [
  'PREPARING',
  'DELIVERING',
  'COMPLETED',
  'COMPLETED_WITH_FAILURES',
  'FAILED',
  'CANCELLED',
] as const;

export const SCHEDULED_REPORT_DELIVERY_STATUSES = [
  'PENDING',
  'SENDING',
  'SENT',
  'RETRYABLE',
  'FAILED',
  'UNCERTAIN',
  'CANCELLED',
] as const;

const COMPANY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * Platform administrators (tenant-unbound isSuperAdmin) must name the company they act on.
 * Everyone else may omit it; a value other than their own company is refused with 403.
 */
export class ScheduledDeliveryCompanyQueryDto {
  @ApiPropertyOptional({ description: 'Required for platform administrators only' })
  @IsOptional()
  @IsString()
  @Matches(COMPANY_ID_PATTERN)
  companyId?: string;
}

export class ListScheduledReportRunsQueryDto extends ScheduledDeliveryCompanyQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  scheduleId?: string;

  @ApiPropertyOptional({ enum: SCHEDULED_REPORT_RUN_STATUSES })
  @IsOptional()
  @IsIn(SCHEDULED_REPORT_RUN_STATUSES as unknown as string[])
  status?: (typeof SCHEDULED_REPORT_RUN_STATUSES)[number];

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ListScheduledReportDeliveriesQueryDto extends ScheduledDeliveryCompanyQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  runId?: string;

  @ApiPropertyOptional({ enum: SCHEDULED_REPORT_DELIVERY_STATUSES })
  @IsOptional()
  @IsIn(SCHEDULED_REPORT_DELIVERY_STATUSES as unknown as string[])
  status?: (typeof SCHEDULED_REPORT_DELIVERY_STATUSES)[number];

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ResendScheduledReportDeliveryDto extends ScheduledDeliveryCompanyQueryDto {
  @ApiProperty({ minLength: 10, maxLength: 500, description: 'Why the report is being sent again' })
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

export class UpdateScheduledDeliverySettingsDto extends ScheduledDeliveryCompanyQueryDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;
}
