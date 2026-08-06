import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { Prisma, ServiceItemStatus, ServiceRequestStatus } from '@prisma/client';

export class CreateServiceCatalogItemDto {
  @IsOptional()
  @IsString()
  serviceCode?: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsString()
  category: string;

  @IsOptional()
  @IsObject()
  requestFormSchema?: Prisma.InputJsonValue;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresApproval?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  slaHours?: number;

  @IsOptional()
  @IsString()
  ownerId?: string;

  @IsOptional()
  @IsEnum(ServiceItemStatus)
  status?: ServiceItemStatus;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateServiceCatalogItemDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsObject()
  requestFormSchema?: Prisma.InputJsonValue;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresApproval?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  slaHours?: number;

  @IsOptional()
  @IsString()
  ownerId?: string;

  @IsOptional()
  @IsEnum(ServiceItemStatus)
  status?: ServiceItemStatus;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class CreateServiceRequestDto {
  @IsOptional()
  @IsObject()
  formData?: Prisma.InputJsonValue;
}

export class ApproveServiceRequestDto {
  @IsEnum(ServiceRequestStatus)
  status: ServiceRequestStatus;

  @IsOptional()
  @IsString()
  approverComments?: string;
}

export class AssignServiceRequestDto {
  @IsString()
  assignedToId: string;
}

export class FulfillServiceRequestDto {
  @IsOptional()
  @IsString()
  resolutionNotes?: string;
}

export class CloseServiceRequestDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  satisfactionRating?: number;

  @IsOptional()
  @IsString()
  satisfactionFeedback?: string;
}

export class UpdateServiceRequestStatusDto {
  @IsEnum(ServiceRequestStatus)
  status: ServiceRequestStatus;
}

export class BulkServiceItemToggleDto {
  @IsArray()
  @IsString({ each: true })
  ids: string[];

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive: boolean;
}
