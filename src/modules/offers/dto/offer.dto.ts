import {
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { OfferStatus } from '@prisma/client';

export class CreateOfferDto {
  @IsUUID()
  applicationId: string;

  @IsString()
  designation: string;

  @IsUUID()
  departmentId: string;

  @IsUUID()
  locationId: string;

  @IsDateString()
  joiningDate: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  ctc: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  basicSalary: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  variables?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  bonus?: number;

  @IsDateString()
  @IsOptional()
  validUntil?: string;

  @IsString()
  @IsOptional()
  templateId?: string;

  @IsObject()
  @IsOptional()
  templateVariables?: Record<string, unknown>;

  @IsString()
  @IsOptional()
  eSignatureProvider?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  documentsRequired?: string[];

  @IsUUID()
  @IsOptional()
  salaryStructureId?: string;
}

export class UpdateOfferDto {
  @IsString()
  @IsOptional()
  designation?: string;

  @IsDateString()
  @IsOptional()
  joiningDate?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  ctc?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  basicSalary?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  variables?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  bonus?: number;

  @IsDateString()
  @IsOptional()
  validUntil?: string;

  @IsObject()
  @IsOptional()
  templateVariables?: Record<string, unknown>;

  @IsString()
  @IsOptional()
  eSignatureProvider?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  documentsRequired?: string[];

  @IsUUID()
  @IsOptional()
  salaryStructureId?: string;
}

export class RejectOfferDto {
  @IsString()
  @IsIn(['MANAGER', 'HR', 'FINANCE', 'FINAL'])
  @IsOptional()
  stepType?: 'MANAGER' | 'HR' | 'FINANCE' | 'FINAL';

  @IsString()
  reason: string;
}

export class FilterOffersDto {
  @IsEnum(OfferStatus)
  @IsOptional()
  status?: OfferStatus;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number;
}

export class ApproveOfferStepDto {
  @IsString()
  @IsIn(['MANAGER', 'HR', 'FINANCE', 'FINAL'])
  @IsOptional()
  stepType?: 'MANAGER' | 'HR' | 'FINANCE' | 'FINAL';

  @IsString()
  @IsOptional()
  remarks?: string;
}

export class CounterOfferDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  ctc?: number;

  @IsDateString()
  @IsOptional()
  joiningDate?: string;

  @IsString()
  @IsOptional()
  remarks?: string;
}

export class RespondCounterOfferDto {
  @IsString()
  @IsIn(['ACCEPT', 'REJECT'])
  decision: 'ACCEPT' | 'REJECT';

  @IsString()
  @IsOptional()
  remarks?: string;
}

export class OfferDocumentDto {
  @IsString()
  documentType: string;

  @IsString()
  @IsOptional()
  url?: string;
}

export class OfferEsignDto {
  @IsString()
  status: string;

  @IsString()
  @IsOptional()
  envelopeId?: string;
}

export class WithdrawOfferDto {
  @IsString()
  @IsOptional()
  reason?: string;
}

export class ExpireOfferDto {
  @IsString()
  @IsOptional()
  reason?: string;
}

export class ConvertOfferDto {
  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsOptional()
  @IsUUID()
  designationId?: string;

  @IsOptional()
  @IsUUID()
  reportingManagerId?: string;

  @IsOptional()
  @IsUUID()
  templateId?: string;

  @IsOptional()
  @IsDateString()
  joiningDate?: string;

  @IsOptional()
  @IsUUID()
  useExistingEmployeeId?: string;
}

export class JoiningDateDto {
  @IsDateString()
  joiningDate: string;
}

export class RevokeHireDto {
  @IsString()
  reason: string;
}
