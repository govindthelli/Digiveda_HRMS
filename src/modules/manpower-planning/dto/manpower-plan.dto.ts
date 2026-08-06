import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ManpowerPlanStatus } from '@prisma/client';

export class ManpowerPlanDepartmentInputDto {
  @IsUUID()
  departmentId: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  plannedHeadcount: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  approvedHeadcount?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  allocatedBudget?: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @IsOptional()
  forecastedAttrition?: number;

  @IsString()
  @IsOptional()
  notes?: string;
}

export class CreateManpowerPlanDto {
  @IsUUID()
  companyId: string;

  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  fiscalYear: number;

  @IsString()
  title: string;

  @IsString()
  @IsOptional()
  description?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  totalBudget?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ManpowerPlanDepartmentInputDto)
  departments: ManpowerPlanDepartmentInputDto[];
}

export class UpdateManpowerPlanDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  totalBudget?: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ManpowerPlanDepartmentInputDto)
  @IsOptional()
  departments?: ManpowerPlanDepartmentInputDto[];
}

export class FilterManpowerPlansDto {
  @IsUUID()
  @IsOptional()
  companyId?: string;

  @Type(() => Number)
  @IsInt()
  @IsOptional()
  fiscalYear?: number;

  @IsEnum(ManpowerPlanStatus)
  @IsOptional()
  status?: ManpowerPlanStatus;
}

export class ApproveManpowerPlanDto {
  @IsString()
  @IsOptional()
  remarks?: string;
}

export class RejectManpowerPlanDto {
  @IsString()
  reason: string;
}

export class ValidateRequisitionAgainstPlanDto {
  @IsUUID()
  companyId: string;

  @IsUUID()
  departmentId: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  positions: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxSalary: number;

  @IsDateString()
  @IsOptional()
  targetJoinDate?: string;
}
