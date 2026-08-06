import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CandidateSource, Gender } from '@prisma/client';

export class CreateCandidateDto {
  @IsString()
  firstName: string;

  @IsString()
  lastName: string;

  @IsEmail()
  email: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsEnum(Gender)
  @IsOptional()
  gender?: Gender;

  @IsArray()
  @IsEmail({}, { each: true })
  @IsOptional()
  additionalEmails?: string[];

  @IsUrl()
  @IsOptional()
  resumeUrl?: string;

  @IsUrl()
  @IsOptional()
  portfolioUrl?: string;

  @IsUrl()
  @IsOptional()
  linkedInUrl?: string;

  @IsObject()
  @IsOptional()
  socialProfiles?: Record<string, unknown>;

  @IsArray()
  @IsObject({ each: true })
  @IsOptional()
  resumes?: Array<Record<string, unknown>>;

  @IsArray()
  @IsObject({ each: true })
  @IsOptional()
  workSamples?: Array<Record<string, unknown>>;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  skills?: string[];

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  totalExperience?: number;

  @IsString()
  @IsOptional()
  currentCompany?: string;

  @IsString()
  @IsOptional()
  currentTitle?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  currentSalary?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  expectedSalary?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  noticePeriod?: number;

  @IsEnum(CandidateSource)
  @IsOptional()
  source?: CandidateSource;

  @IsString()
  @IsOptional()
  sourceDetail?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsString()
  @IsOptional()
  notes?: string;

  @IsDateString()
  @IsOptional()
  gdprRetentionUntil?: string;
}

export class UpdateCandidateDto {
  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsEnum(Gender)
  @IsOptional()
  gender?: Gender;

  @IsArray()
  @IsEmail({}, { each: true })
  @IsOptional()
  additionalEmails?: string[];

  @IsUrl()
  @IsOptional()
  resumeUrl?: string;

  @IsUrl()
  @IsOptional()
  portfolioUrl?: string;

  @IsUrl()
  @IsOptional()
  linkedInUrl?: string;

  @IsObject()
  @IsOptional()
  socialProfiles?: Record<string, unknown>;

  @IsArray()
  @IsObject({ each: true })
  @IsOptional()
  resumes?: Array<Record<string, unknown>>;

  @IsArray()
  @IsObject({ each: true })
  @IsOptional()
  workSamples?: Array<Record<string, unknown>>;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  skills?: string[];

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  totalExperience?: number;

  @IsString()
  @IsOptional()
  currentCompany?: string;

  @IsString()
  @IsOptional()
  currentTitle?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  currentSalary?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  expectedSalary?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  noticePeriod?: number;

  @IsEnum(CandidateSource)
  @IsOptional()
  source?: CandidateSource;

  @IsString()
  @IsOptional()
  sourceDetail?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsString()
  @IsOptional()
  notes?: string;

  @IsDateString()
  @IsOptional()
  gdprRetentionUntil?: string;
}

export class FilterCandidatesDto {
  @IsString()
  @IsOptional()
  search?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  skills?: string[];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsEnum(CandidateSource)
  @IsOptional()
  source?: CandidateSource;

  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  minExperience?: number;

  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  maxExperience?: number;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  includeAnonymized?: boolean;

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

export class DetectDuplicateCandidatesDto {
  @IsString()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;
}

export class MergeCandidatesDto {
  @IsUUID()
  primaryCandidateId: string;

  @IsArray()
  @IsUUID(undefined, { each: true })
  duplicateCandidateIds: string[];
}

export class AddCandidateActivityDto {
  @IsString()
  action: string;

  @IsString()
  @IsOptional()
  remarks?: string;

  @IsObject()
  @IsOptional()
  metadata?: Record<string, unknown>;
}

export class ParseResumeDto {
  @IsString()
  resumeText: string;

  @IsUUID()
  @IsOptional()
  integrationId?: string;

  @IsString()
  @IsOptional()
  endpoint?: string;
}

export class SaveCandidateSearchDto {
  @IsString()
  name: string;

  @IsObject()
  filters: Record<string, unknown>;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;
}

export class UpdateCandidateTagsDto {
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @IsOptional()
  tags?: string[];
}

export class AnonymizeCandidateDto {
  @IsString()
  @MaxLength(500)
  @IsOptional()
  reason?: string;
}

export class RunRetentionDto {
  @IsDateString()
  @IsOptional()
  referenceDate?: string;
}
