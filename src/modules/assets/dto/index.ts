import {
  IsString,
  IsOptional,
  IsEnum,
  IsInt,
  IsBoolean,
  IsDateString,
  IsNumber,
  IsObject,
  IsUUID,
  Min,
  Max,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  AssetType,
  AssetStatus,
  AssetCondition,
  AssetRequestStatus,
  AssetRequestUrgency,
  AssetMaintenanceStatus,
  AssetMaintenancePriority,
  DepreciationMethod,
  Prisma,
} from '@prisma/client';

// ===== Asset Master DTOs =====

export class CreateAssetDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsEnum(AssetType)
  assetType: AssetType;

  @IsOptional()
  @IsEnum(AssetStatus)
  status?: AssetStatus;

  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  serialNumber?: string;

  @IsOptional()
  @IsObject()
  specifications?: Prisma.InputJsonValue;

  @IsOptional()
  @IsDateString()
  purchaseDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  purchasePrice?: number;

  @IsOptional()
  @IsString()
  vendor?: string;

  @IsOptional()
  @IsString()
  invoiceNumber?: string;

  @IsOptional()
  @IsString()
  invoiceUrl?: string;

  @IsOptional()
  @IsDateString()
  warrantyExpiry?: string;

  @IsOptional()
  @IsString()
  warrantyVendor?: string;

  @IsOptional()
  @IsDateString()
  amcExpiry?: string;

  @IsOptional()
  @IsString()
  amcVendor?: string;

  @IsOptional()
  @IsString()
  locationId?: string;

  @IsOptional()
  @IsString()
  currentLocation?: string;

  @IsOptional()
  @IsString()
  licenseKey?: string;

  @IsOptional()
  @IsDateString()
  licenseExpiry?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  licensedSeats?: number;

  @IsOptional()
  @IsEnum(DepreciationMethod)
  depreciationMethod?: DepreciationMethod;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  depreciationRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  salvageValue?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  usefulLifeMonths?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  currentValue?: number;

  @IsOptional()
  @IsDateString()
  depreciationStartDate?: string;

  @IsOptional()
  @IsEnum(AssetCondition)
  condition?: AssetCondition;

  @IsOptional()
  @IsString()
  conditionNotes?: string;
}

export class UpdateAssetDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(AssetType)
  assetType?: AssetType;

  @IsOptional()
  @IsEnum(AssetStatus)
  status?: AssetStatus;

  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  serialNumber?: string;

  @IsOptional()
  @IsObject()
  specifications?: Prisma.InputJsonValue;

  @IsOptional()
  @IsDateString()
  purchaseDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  purchasePrice?: number;

  @IsOptional()
  @IsString()
  vendor?: string;

  @IsOptional()
  @IsString()
  invoiceNumber?: string;

  @IsOptional()
  @IsString()
  invoiceUrl?: string;

  @IsOptional()
  @IsDateString()
  warrantyExpiry?: string;

  @IsOptional()
  @IsString()
  warrantyVendor?: string;

  @IsOptional()
  @IsDateString()
  amcExpiry?: string;

  @IsOptional()
  @IsString()
  amcVendor?: string;

  @IsOptional()
  @IsString()
  locationId?: string;

  @IsOptional()
  @IsString()
  currentLocation?: string;

  @IsOptional()
  @IsString()
  licenseKey?: string;

  @IsOptional()
  @IsDateString()
  licenseExpiry?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  licensedSeats?: number;

  @IsOptional()
  @IsEnum(DepreciationMethod)
  depreciationMethod?: DepreciationMethod;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  depreciationRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  salvageValue?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  usefulLifeMonths?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  currentValue?: number;

  @IsOptional()
  @IsDateString()
  depreciationStartDate?: string;

  @IsOptional()
  @IsEnum(AssetCondition)
  condition?: AssetCondition;

  @IsOptional()
  @IsString()
  conditionNotes?: string;
}

// ===== Depreciation DTOs =====

export class RunDepreciationDto {
  @ApiPropertyOptional({
    description: 'Run depreciation up to this date (defaults to today)',
    example: '2026-03-31',
  })
  @IsOptional()
  @IsDateString()
  upToDate?: string;

  @ApiPropertyOptional({ description: 'Run for a specific asset only' })
  @IsOptional()
  @IsUUID()
  assetId?: string;
}

export class DepreciationReportQueryDto {
  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ enum: DepreciationMethod })
  @IsOptional()
  @IsEnum(DepreciationMethod)
  method?: DepreciationMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEnum(AssetType)
  assetType?: AssetType;

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;
}

// ===== Allocation DTOs =====

export class AllocateAssetDto {
  @IsString()
  assetId: string;

  @IsString()
  employeeId: string;

  @IsOptional()
  @IsString()
  allocatedById?: string;

  @IsOptional()
  @IsDateString()
  allocatedDate?: string;

  @IsOptional()
  @IsDateString()
  expectedReturn?: string;

  @IsOptional()
  @IsString()
  handoverNotes?: string;
}

export class AcknowledgeAllocationDto {
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  acknowledgement: boolean;
}

export class ReturnAssetDto {
  @IsOptional()
  @IsString()
  returnAcceptedById?: string;

  @IsOptional()
  @IsEnum(AssetCondition)
  returnCondition?: AssetCondition;

  @IsOptional()
  @IsString()
  returnNotes?: string;
}

// ===== Asset Request DTOs =====

export class CreateAssetRequestDto {
  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsEnum(AssetType)
  assetType: AssetType;

  @IsString()
  justification: string;

  @IsOptional()
  @IsEnum(AssetRequestUrgency)
  urgency?: AssetRequestUrgency;

  @IsOptional()
  @IsString()
  specifications?: string;
}

export class ApproveAssetRequestDto {
  @IsEnum(AssetRequestStatus)
  status: AssetRequestStatus;

  @IsOptional()
  @IsString()
  approverId?: string;

  @IsOptional()
  @IsString()
  approverComments?: string;
}

export class FulfillAssetRequestDto {
  @IsString()
  fulfilledAssetId: string;

  @IsOptional()
  @IsDateString()
  expectedReturn?: string;

  @IsOptional()
  @IsString()
  handoverNotes?: string;
}

// ===== Maintenance DTOs =====

export class CreateAssetMaintenanceRequestDto {
  @IsString()
  assetId: string;

  @IsOptional()
  @IsEnum(AssetMaintenancePriority)
  priority?: AssetMaintenancePriority;

  @IsOptional()
  @IsString()
  issueType?: string;

  @IsString()
  description: string;

  @IsOptional()
  @IsDateString()
  scheduledDate?: string;

  @IsOptional()
  @IsString()
  vendorName?: string;

  @IsOptional()
  @IsObject()
  metadata?: Prisma.InputJsonValue;
}

export class UpdateAssetMaintenanceRequestStatusDto {
  @IsEnum(AssetMaintenanceStatus)
  status: AssetMaintenanceStatus;

  @IsOptional()
  @IsDateString()
  scheduledDate?: string;

  @IsOptional()
  @IsString()
  rejectReason?: string;

  @IsOptional()
  @IsString()
  resolutionNotes?: string;

  @IsOptional()
  @IsString()
  vendorName?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maintenanceCost?: number;

  @IsOptional()
  @IsEnum(AssetCondition)
  conditionAfter?: AssetCondition;

  @IsOptional()
  @IsEnum(AssetStatus)
  resultingAssetStatus?: AssetStatus;

  @IsOptional()
  @IsObject()
  metadata?: Prisma.InputJsonValue;
}
