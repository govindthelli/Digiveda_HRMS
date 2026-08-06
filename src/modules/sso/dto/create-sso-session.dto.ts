import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreateSsoSessionDto {
  @ApiProperty({ description: 'Internal user ID' })
  @IsUUID()
  @IsNotEmpty()
  userId: string;

  @ApiProperty({ description: 'Integration config ID with SSO enabled' })
  @IsUUID()
  @IsNotEmpty()
  integrationId: string;

  @ApiProperty({ description: 'Provider user identifier from IdP' })
  @IsString()
  @IsNotEmpty()
  externalId: string;

  @ApiPropertyOptional({ description: 'SSO access token' })
  @IsString()
  @IsOptional()
  accessToken?: string;

  @ApiPropertyOptional({ description: 'SSO refresh token' })
  @IsString()
  @IsOptional()
  refreshToken?: string;

  @ApiPropertyOptional({ description: 'Access token expiry timestamp (ISO)' })
  @IsDateString()
  @IsOptional()
  tokenExpiry?: string;

  @ApiPropertyOptional({ description: 'Source IP address' })
  @IsString()
  @IsOptional()
  ipAddress?: string;

  @ApiPropertyOptional({ description: 'Client user-agent string' })
  @IsString()
  @IsOptional()
  userAgent?: string;
}
