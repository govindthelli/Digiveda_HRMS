import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { ATTENDANCE_PLAN_FEATURES } from '../feature-entitlements.service';

export class SetFeatureDto {
  @IsUUID()
  companyId: string;

  @IsIn(ATTENDANCE_PLAN_FEATURES)
  featureKey: (typeof ATTENDANCE_PLAN_FEATURES)[number];

  @IsBoolean()
  enabled: boolean;
}

export class ReprocessDayDto {
  @IsUUID()
  employeeId: string;

  @IsString()
  date: string;
}

export class MonthLockDto {
  @IsInt()
  @Min(2000)
  @Max(2100)
  @Type(() => Number)
  year: number;

  @IsInt()
  @Min(1)
  @Max(12)
  @Type(() => Number)
  month: number;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class TrackingPointDto {
  @IsString()
  recordedAt: string;

  @IsNumber()
  @Type(() => Number)
  latitude: number;

  @IsNumber()
  @Type(() => Number)
  longitude: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  accuracyMeters?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  batteryPercent?: number;

  @IsOptional()
  @IsString()
  source?: string;
}

export class IngestTrackingDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => TrackingPointDto)
  points: TrackingPointDto[];
}

export class RegisterKioskDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;
}

export class StoreLopDto {
  @IsUUID()
  employeeId: string;

  @IsInt()
  @Type(() => Number)
  year: number;

  @IsInt()
  @Type(() => Number)
  month: number;
}
