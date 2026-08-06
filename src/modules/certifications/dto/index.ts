import { IsString, IsOptional, IsEnum, IsNumber, IsBoolean, IsDateString } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CertificationStatus } from '@prisma/client';

export class CreateCertificationDto {
  @IsString()
  name: string;

  @IsString()
  code: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  issuingBody?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isInternal?: boolean;

  @IsOptional()
  @IsString()
  assessmentCriteria?: string;

  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  validityMonths?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  renewalRequired?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  renewalPeriodMonths?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  cost?: number;
}

export class UpdateCertificationDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  issuingBody?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isInternal?: boolean;

  @IsOptional()
  @IsString()
  assessmentCriteria?: string;

  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  validityMonths?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  renewalRequired?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  renewalPeriodMonths?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  cost?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class AssignCertificationDto {
  @IsString()
  employeeId: string;

  @IsString()
  certificationId: string;

  @IsOptional()
  @IsString()
  certificationNumber?: string;

  @IsDateString()
  issueDate: string;

  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @IsOptional()
  @IsString()
  proofUrl?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  costIncurred?: number;
}

export class UpdateEmployeeCertificationDto {
  @IsOptional()
  @IsEnum(CertificationStatus)
  status?: CertificationStatus;

  @IsOptional()
  @IsString()
  proofUrl?: string;

  @IsOptional()
  @IsString()
  certificateUrl?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  reimbursed?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;
}
