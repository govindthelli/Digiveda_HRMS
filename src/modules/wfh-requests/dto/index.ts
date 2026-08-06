import {
  IsString,
  IsUUID,
  IsEnum,
  IsOptional,
  IsArray,
  IsDateString,
  IsBoolean,
  IsInt,
  IsNumber,
  Min,
  Max,
  MaxLength,
  IsObject,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

export enum WfhRequestTypeDto {
  PLANNED = 'PLANNED',
  AD_HOC = 'AD_HOC',
  RECURRING = 'RECURRING',
}

export class CreateWfhRequestDto {
  @ApiPropertyOptional({
    description:
      'Target employee (HR/admin acting on behalf only). Ignored for self-service; the request is bound to the authenticated employee.',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional({ enum: WfhRequestTypeDto, default: 'PLANNED' })
  @IsOptional()
  @IsEnum(WfhRequestTypeDto)
  requestType?: WfhRequestTypeDto = WfhRequestTypeDto.PLANNED;

  @ApiProperty({ example: '2024-01-15' })
  @IsDateString()
  fromDate: string;

  @ApiProperty({ example: '2024-01-19' })
  @IsDateString()
  toDate: string;

  @ApiProperty({ example: 'Working on a project that requires focused work' })
  @IsString()
  reason: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['MONDAY', 'FRIDAY'],
    description: 'For recurring WFH, specify which days of the week',
  })
  @IsOptional()
  @IsArray()
  recurringDays?: string[];

  @ApiPropertyOptional({
    description: 'Work from anywhere request (outside home city)',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  workFromAnywhere?: boolean;

  @ApiPropertyOptional({ description: 'International remote work flag', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isInternational?: boolean;

  @ApiPropertyOptional({ description: 'Destination country for international remote work' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  destinationCountry?: string;

  @ApiPropertyOptional({ description: 'Tax implication alert acknowledged', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  taxImplicationAlerted?: boolean;

  @ApiPropertyOptional({ description: 'Equipment requests payload', type: [String] })
  @IsOptional()
  @IsArray()
  equipmentRequests?: string[];

  @ApiPropertyOptional({ description: 'WFH agreement accepted', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  agreementAccepted?: boolean;

  @ApiPropertyOptional({ description: 'Periodic verification interval in minutes' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  periodicVerificationIntervalMinutes?: number;

  @ApiPropertyOptional({ description: 'Enable optional activity tracking', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  activityTrackingEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Activity tracking sample interval in minutes', default: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  activityTrackingIntervalMinutes?: number;
}

export class ApprovalDto {
  @ApiPropertyOptional({
    description: 'Deprecated/ignored: the approver is resolved from the authenticated user.',
  })
  @IsOptional()
  @IsUUID()
  approverId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}

export class WfhLocationVerificationDto {
  @ApiPropertyOptional({
    description: 'Deprecated/ignored: the acting employee is resolved from the authenticated user.',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiProperty()
  @IsDateString()
  date: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ipAddress?: string;
}

export class WfhActivitySampleDto {
  @ApiPropertyOptional({
    description: 'Deprecated/ignored: the acting employee is resolved from the authenticated user.',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiProperty()
  @IsDateString()
  date: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  sampledAt?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  activityScore?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  activeWindowSeconds?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  idleSeconds?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  keyboardEvents?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  mouseEvents?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  appFocusEvents?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  source?: string;

  @ApiPropertyOptional({ description: 'Additional tracker metadata' })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
