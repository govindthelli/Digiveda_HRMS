import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { CandidateSource, JobPostingStatus } from '@prisma/client';

export class CreateJobPostingDto {
  @IsUUID()
  requisitionId: string;

  @IsUUID()
  companyId: string;

  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  careerPortalEnabled?: boolean;

  @IsString()
  @IsOptional()
  seoTitle?: string;

  @IsString()
  @IsOptional()
  seoDescription?: string;

  @IsObject()
  @IsOptional()
  applicationFormSchema?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  branding?: Record<string, unknown>;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  sourceChannels?: string[];
}

export class UpdateJobPostingDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  careerPortalEnabled?: boolean;

  @IsString()
  @IsOptional()
  seoTitle?: string;

  @IsString()
  @IsOptional()
  seoDescription?: string;

  @IsObject()
  @IsOptional()
  applicationFormSchema?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  branding?: Record<string, unknown>;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  sourceChannels?: string[];

  @IsEnum(JobPostingStatus)
  @IsOptional()
  status?: JobPostingStatus;
}

export class FilterJobPostingsDto {
  @IsUUID()
  @IsOptional()
  companyId?: string;

  @IsUUID()
  @IsOptional()
  requisitionId?: string;

  @IsEnum(JobPostingStatus)
  @IsOptional()
  status?: JobPostingStatus;
}

export class SyncJobBoardDto {
  @IsString()
  boardName: string;

  @IsUUID()
  @IsOptional()
  integrationId?: string;

  @IsString()
  @IsOptional()
  endpoint?: string;

  @IsObject()
  @IsOptional()
  extraPayload?: Record<string, unknown>;
}

export class CareerPortalApplicationDto {
  @IsString()
  firstName: string;

  @IsString()
  lastName: string;

  @IsEmail()
  email: string;

  @IsString()
  @IsOptional()
  phone?: string;

  // Submitted by anonymous applicants and persisted on the global Candidate, then
  // surfaced to recruiters. Reject non-http(s) URLs (e.g. javascript:/data: URIs,
  // which would be stored XSS if rendered) by enforcing an absolute http(s) URL.
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @IsOptional()
  resumeUrl?: string;

  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @IsOptional()
  portfolioUrl?: string;

  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @IsOptional()
  linkedInUrl?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  skills?: string[];

  @IsEnum(CandidateSource)
  @IsOptional()
  source?: CandidateSource;

  @IsObject()
  @IsOptional()
  screeningResponses?: Record<string, unknown>;

  @IsDateString()
  @IsOptional()
  availabilityDate?: string;

  @IsString()
  @IsOptional()
  captchaToken?: string;
}

export class BulkBoardSyncDto {
  // Bound the number of caller-controlled outbound board syncs per request: each
  // entry triggers a separate credential-bearing outbound fetch (same SSRF surface
  // as syncToBoard), so an unbounded array would let one request enqueue an
  // arbitrarily large number of outbound calls.
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SyncJobBoardDto)
  boards: SyncJobBoardDto[];
}

export class SocialShareDto {
  @IsArray()
  @IsString({ each: true })
  platforms: string[];

  @IsString()
  @IsOptional()
  message?: string;
}

export class SourceIntakeApplicationDto extends CareerPortalApplicationDto {
  @IsEnum(CandidateSource)
  source: CandidateSource;
}

export class TalentPoolSearchDto {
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

  @IsOptional()
  @Type(() => Number)
  minExperience?: number;

  @IsOptional()
  @Type(() => Number)
  maxExperience?: number;

  @IsOptional()
  @Type(() => Number)
  limit?: number;
}
