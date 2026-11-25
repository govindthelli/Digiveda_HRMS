import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, MinLength } from 'class-validator';

export const JOB_PORTAL_PROVIDERS = ['LINKEDIN', 'ZWAYAM_AMPLIFY'] as const;

export class CreateJobPortalConnectionDto {
  @IsIn(JOB_PORTAL_PROVIDERS)
  provider!: (typeof JOB_PORTAL_PROVIDERS)[number];

  @IsString()
  @MinLength(1)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsObject()
  config!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  companyId?: string;
}

export class UpdateJobPortalConnectionDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class JobPortalConnectionParamsDto {
  @IsString()
  @MinLength(1)
  @Type(() => String)
  id!: string;
}
