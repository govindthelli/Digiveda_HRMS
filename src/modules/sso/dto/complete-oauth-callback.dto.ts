import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CompleteOauthCallbackDto {
  @ApiProperty({
    description: 'Authorization code returned by OAuth provider.',
  })
  @IsString()
  @IsNotEmpty()
  code: string;

  @ApiProperty({
    description: 'Opaque SSO state returned by initiate flow.',
  })
  @IsString()
  @IsNotEmpty()
  state: string;

  @ApiPropertyOptional({
    description: 'Source IP address for session tracking.',
  })
  @IsOptional()
  @IsString()
  ipAddress?: string;

  @ApiPropertyOptional({
    description: 'Client user-agent for session tracking.',
  })
  @IsOptional()
  @IsString()
  userAgent?: string;
}

export class ExchangeOauthTokenDto {
  @ApiProperty({
    description: 'Integration ID for OAuth provider.',
  })
  @IsString()
  @IsNotEmpty()
  integrationId: string;

  @ApiProperty({
    description: 'Authorization code returned by provider.',
  })
  @IsString()
  @IsNotEmpty()
  code: string;

  @ApiPropertyOptional({
    description: 'Optional callback URL override for code exchange.',
  })
  @IsOptional()
  @IsString()
  callbackUrl?: string;
}
