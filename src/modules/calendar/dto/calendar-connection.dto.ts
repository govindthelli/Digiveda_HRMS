import { IsIn, IsOptional, IsString, IsUUID } from 'class-validator';

export class StartCalendarOauthDto {
  @IsIn(['GOOGLE', 'MICROSOFT'])
  provider: 'GOOGLE' | 'MICROSOFT';

  @IsUUID()
  @IsOptional()
  companyId?: string;

  @IsString()
  @IsOptional()
  redirectUri?: string;
}

export class CalendarOauthCallbackQueryDto {
  @IsString()
  @IsOptional()
  code?: string;

  @IsString()
  @IsOptional()
  state?: string;

  @IsString()
  @IsOptional()
  scope?: string;

  @IsString()
  @IsOptional()
  iss?: string;

  @IsString()
  @IsOptional()
  authuser?: string;

  @IsString()
  @IsOptional()
  prompt?: string;

  @IsString()
  @IsOptional()
  error?: string;

  @IsString()
  @IsOptional()
  error_description?: string;
}
