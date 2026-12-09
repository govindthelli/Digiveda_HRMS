import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { RequisitionType, Priority, RequisitionStatus } from '@prisma/client';

export class CreateJobRequisitionDto {
  @IsString()
  title: string;

  @IsString()
  description: string;

  @IsString()
  @IsOptional()
  hiringReason?: string;

  @IsUUID()
  @IsOptional()
  recruiterId?: string;

  @IsUUID()
  @IsOptional()
  replacementEmployeeId?: string;

  @IsUUID()
  companyId: string;

  @IsUUID()
  departmentId: string;

  @IsUUID()
  locationId: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  requiredSkills?: string[];

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  minExperience?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  maxExperience?: number;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  qualifications?: string[];

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minSalary: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxSalary: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  expectedCost?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  positions?: number;

  @IsEnum(RequisitionType)
  requisitionType: RequisitionType;

  @IsEnum(Priority)
  @IsOptional()
  priority?: Priority;

  @IsDateString()
  @IsOptional()
  targetJoinDate?: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  internalPostingEnabled?: boolean;
}

export class UpdateJobRequisitionDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsString()
  @IsOptional()
  hiringReason?: string;

  @IsUUID()
  @IsOptional()
  recruiterId?: string;

  @IsUUID()
  @IsOptional()
  replacementEmployeeId?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  requiredSkills?: string[];

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  minExperience?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  maxExperience?: number;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  qualifications?: string[];

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  minSalary?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  maxSalary?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  expectedCost?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  positions?: number;

  @IsEnum(Priority)
  @IsOptional()
  priority?: Priority;

  @IsDateString()
  @IsOptional()
  targetJoinDate?: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  internalPostingEnabled?: boolean;
}

export class ApproveRequisitionDto {
  @IsString()
  @IsIn(['MANAGER', 'HR', 'FINANCE', 'FINAL'])
  @IsOptional()
  stepType?: 'MANAGER' | 'HR' | 'FINANCE' | 'FINAL';

  @IsString()
  @IsOptional()
  remarks?: string;
}

export class RejectRequisitionDto {
  @IsString()
  @IsIn(['MANAGER', 'HR', 'FINANCE', 'FINAL'])
  @IsOptional()
  stepType?: 'MANAGER' | 'HR' | 'FINANCE' | 'FINAL';

  @IsString()
  reason: string;
}

export class FilterJobRequisitionsDto {
  @IsUUID()
  @IsOptional()
  companyId?: string;

  @IsUUID()
  @IsOptional()
  departmentId?: string;

  @IsEnum(RequisitionStatus)
  @IsOptional()
  status?: RequisitionStatus;

  @IsEnum(Priority)
  @IsOptional()
  priority?: Priority;

  @IsUUID()
  @IsOptional()
  requesterId?: string;

  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  limit?: number;
}
