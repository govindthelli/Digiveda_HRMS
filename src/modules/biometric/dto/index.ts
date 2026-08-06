import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  IsDateString,
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Sync-log record counters must be internally consistent: a device (or HR caller)
 * cannot report more successful + failed records than were attempted in total.
 * Without this cross-field check a caller can persist nonsensical telemetry
 * (e.g. recordsSuccess=100 with recordsTotal=0) that corrupts health dashboards.
 * Applied to the always-present `status` field so the whole counter triplet is
 * validated together even when individual (optional) counters are omitted;
 * omitted counters default to 0, mirroring the service-layer defaults.
 */
export function RecordCountsConsistent(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'recordCountsConsistent',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(_value: unknown, args: ValidationArguments) {
          const dto = args.object as CreateBiometricSyncLogDto;
          const total = dto.recordsTotal ?? 0;
          const success = dto.recordsSuccess ?? 0;
          const failed = dto.recordsFailed ?? 0;
          return success + failed <= total;
        },
        defaultMessage() {
          return 'recordsSuccess + recordsFailed must not exceed recordsTotal';
        },
      },
    });
  };
}

export enum BiometricDeviceTypeDto {
  FINGERPRINT = 'FINGERPRINT',
  FACE_RECOGNITION = 'FACE_RECOGNITION',
  IRIS = 'IRIS',
  ACCESS_CARD = 'ACCESS_CARD',
  PALM_VEIN = 'PALM_VEIN',
}

export enum BiometricSyncModeDto {
  REAL_TIME = 'REAL_TIME',
  BATCH = 'BATCH',
}

export enum BiometricHealthStatusDto {
  ONLINE = 'ONLINE',
  OFFLINE = 'OFFLINE',
  DEGRADED = 'DEGRADED',
}

export enum BiometricEnrollmentTypeDto {
  FINGERPRINT = 'FINGERPRINT',
  FACE = 'FACE',
  IRIS = 'IRIS',
  CARD = 'CARD',
  PALM = 'PALM',
}

export enum BiometricSyncStatusDto {
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  PARTIAL = 'PARTIAL',
}

export enum BiometricProviderDto {
  ZKTECO = 'ZKTECO',
  BIOMAX = 'BIOMAX',
  HID_ACCESS = 'HID_ACCESS',
  CUSTOM_BIOMETRIC = 'CUSTOM_BIOMETRIC',
}

export class CreateBiometricDeviceDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty()
  @IsString()
  code: string;

  @ApiProperty({ enum: BiometricDeviceTypeDto })
  @IsEnum(BiometricDeviceTypeDto)
  deviceType: BiometricDeviceTypeDto;

  @ApiPropertyOptional({ enum: BiometricProviderDto })
  @IsOptional()
  @IsEnum(BiometricProviderDto)
  provider?: BiometricProviderDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: BiometricSyncModeDto, default: 'REAL_TIME' })
  @IsOptional()
  @IsEnum(BiometricSyncModeDto)
  syncMode?: BiometricSyncModeDto;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  fallbackMethods?: string[];
}

export class UpdateBiometricHealthDto {
  @ApiProperty({ enum: BiometricHealthStatusDto })
  @IsEnum(BiometricHealthStatusDto)
  healthStatus: BiometricHealthStatusDto;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class CreateBiometricSyncLogDto {
  @ApiProperty({ enum: BiometricSyncModeDto })
  @IsEnum(BiometricSyncModeDto)
  syncType: BiometricSyncModeDto;

  @ApiProperty({ enum: BiometricSyncStatusDto })
  @IsEnum(BiometricSyncStatusDto)
  @RecordCountsConsistent()
  status: BiometricSyncStatusDto;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  recordsTotal?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  recordsSuccess?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  recordsFailed?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  errorMessage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;
}

export class CreateBiometricEnrollmentDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  @ApiProperty({ enum: BiometricEnrollmentTypeDto })
  @IsEnum(BiometricEnrollmentTypeDto)
  enrollmentType: BiometricEnrollmentTypeDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  templateReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  privacyConsent?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Retention period in days', minimum: 1, maximum: 3650 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  retentionDays?: number;
}

export class UpdateBiometricEnrollmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  templateReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  privacyConsent?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class BiometricRetentionFilterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional({
    description: 'Evaluate retention candidates as of this date-time (ISO format)',
  })
  @IsOptional()
  @IsDateString()
  asOfDate?: string;
}

export class EnforceBiometricRetentionDto extends BiometricRetentionFilterDto {
  @ApiPropertyOptional({
    description: 'Run without applying data changes',
    default: true,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  dryRun?: boolean = true;

  @ApiPropertyOptional({
    description:
      'Employee performing retention enforcement (for audit log). Required when dryRun is false.',
  })
  @IsOptional()
  @IsUUID()
  processedByEmployeeId?: string;
}
