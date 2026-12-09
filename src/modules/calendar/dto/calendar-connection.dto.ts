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
  error?: string;
}
