import { IsEnum, IsObject, IsOptional, IsString, IsUrl, IsUUID } from 'class-validator';
import { BGVResult, BGVStatus, VerificationType } from '@prisma/client';

export class CreateBGVDto {
  @IsUUID()
  candidateId: string;

  @IsEnum(VerificationType)
  verificationType: VerificationType;

  @IsString()
  @IsOptional()
  vendorName?: string;

  @IsString()
  @IsOptional()
  vendorReferenceId?: string;

  @IsObject()
  @IsOptional()
  verificationScope?: Record<string, unknown>;
}

export class UpdateBGVDto {
  @IsEnum(BGVStatus)
  @IsOptional()
  status?: BGVStatus;

  @IsEnum(BGVResult)
  @IsOptional()
  result?: BGVResult;

  @IsString()
  @IsOptional()
  reportUrl?: string;

  @IsString()
  @IsOptional()
  comments?: string;

  @IsString()
  @IsOptional()
  vendorName?: string;

  @IsString()
  @IsOptional()
  vendorReferenceId?: string;

  @IsObject()
  @IsOptional()
  reportData?: Record<string, unknown>;

  @IsString()
  @IsOptional()
  flagSeverity?: string;
}

export class FilterBGVDto {
  @IsUUID()
  @IsOptional()
  candidateId?: string;

  @IsEnum(VerificationType)
  @IsOptional()
  verificationType?: VerificationType;

  @IsEnum(BGVStatus)
  @IsOptional()
  status?: BGVStatus;

  @IsEnum(BGVResult)
  @IsOptional()
  result?: BGVResult;
}

export class CompleteBGVDto {
  @IsEnum(BGVResult)
  result: BGVResult;

  @IsString()
  @IsOptional()
  comments?: string;

  @IsString()
  @IsOptional()
  reportUrl?: string;

  @IsString()
  @IsOptional()
  flagSeverity?: string;

  @IsObject()
  @IsOptional()
  reportData?: Record<string, unknown>;
}

export class InitiateVendorSyncDto {
  @IsUUID()
  @IsOptional()
  companyId?: string;

  @IsUUID()
  @IsOptional()
  integrationId?: string;

  @IsUrl({ protocols: ['https'], require_protocol: true })
  @IsOptional()
  endpoint?: string;

  @IsObject()
  @IsOptional()
  payload?: Record<string, unknown>;
}

export class AdverseActionDto {
  @IsString()
  status: string;

  @IsObject()
  @IsOptional()
  details?: Record<string, unknown>;
}
