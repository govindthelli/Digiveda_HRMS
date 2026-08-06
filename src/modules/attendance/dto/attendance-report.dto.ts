import {
  IsString,
  IsUUID,
  IsOptional,
  IsNumber,
  IsDateString,
  IsIn,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

export const ATTENDANCE_REPORT_TYPES = [
  'DAILY_ATTENDANCE',
  'MONTHLY_SUMMARY',
  'LATE_ARRIVAL',
  'EARLY_DEPARTURE',
  'ABSENTEEISM',
  'OVERTIME',
  'WFH',
  'CLIENT_VISIT',
] as const;

export type AttendanceReportType = (typeof ATTENDANCE_REPORT_TYPES)[number];

export const ATTENDANCE_EXPORT_FORMATS = ['JSON', 'CSV', 'EXCEL', 'PDF', 'PAYROLL'] as const;

export type AttendanceExportFormat = (typeof ATTENDANCE_EXPORT_FORMATS)[number];

/**
 * Body for POST /attendance/verify-location. Inline body literals bypass the
 * global ValidationPipe (it only validates decorated classes), so coordinates
 * and locationId were previously unvalidated/untyped at runtime.
 */
export class VerifyLocationDto {
  @ApiProperty({ example: 28.6139 })
  @Type(() => Number)
  @IsNumber()
  latitude: number;

  @ApiProperty({ example: 77.209 })
  @Type(() => Number)
  @IsNumber()
  longitude: number;

  @ApiProperty()
  @IsUUID()
  locationId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  floorZoneName?: string;
}

/** Body for POST /attendance/break/start and /attendance/break/end. */
export class BreakDto {
  @ApiPropertyOptional({
    description: 'Optional for privileged users. Ignored for employee self-service requests.',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional({ example: '2026-03-13' })
  @IsOptional()
  @IsDateString()
  date?: string;
}

/** Body for POST /attendance/export/company/:companyId. */
export class ExportReportDto {
  @ApiProperty({ enum: ATTENDANCE_REPORT_TYPES })
  @IsIn(ATTENDANCE_REPORT_TYPES as unknown as string[])
  reportType: AttendanceReportType;

  @ApiProperty({ example: '2026-03-01' })
  @IsDateString()
  startDate: string;

  @ApiProperty({ example: '2026-03-31' })
  @IsDateString()
  endDate: string;

  @ApiProperty({ enum: ATTENDANCE_EXPORT_FORMATS })
  @IsIn(ATTENDANCE_EXPORT_FORMATS as unknown as string[])
  exportFormat: AttendanceExportFormat;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  templateCode?: string;
}

/** Body for POST /attendance/auto-checkout-reminders/company/:companyId. */
export class AutoCheckoutDto {
  @ApiPropertyOptional({ example: '2026-03-01' })
  @IsOptional()
  @IsDateString()
  date?: string;
}

/** Query params for GET /attendance/standard-report and analytics endpoints. */
export class StandardReportQueryDto {
  @ApiProperty({ enum: ATTENDANCE_REPORT_TYPES })
  @IsIn(ATTENDANCE_REPORT_TYPES as unknown as string[])
  reportType: AttendanceReportType;

  @ApiProperty({ example: '2026-03-01' })
  @IsDateString()
  startDate: string;

  @ApiProperty({ example: '2026-03-31' })
  @IsDateString()
  endDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;
}

/** Query params for GET /attendance/analytics-detailed. */
export class DetailedAnalyticsQueryDto {
  @ApiProperty({ example: '2026-03-01' })
  @IsDateString()
  startDate: string;

  @ApiProperty({ example: '2026-03-31' })
  @IsDateString()
  endDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;
}

/** Query params for GET /attendance/report (single-day company report). */
export class DailyReportQueryDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty({ example: '2026-03-01' })
  @IsDateString()
  date: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;
}
