import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IntegrationProvider } from '@prisma/client';
import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class InitiateSsoAuthDto {
  @ApiPropertyOptional({
    description: 'Integration ID. If provided, takes precedence over provider lookup.',
  })
  @IsOptional()
  @IsUUID()
  integrationId?: string;

  @ApiPropertyOptional({
    description:
      'Company ID used to resolve provider integration when integrationId is not provided.',
  })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional({
    enum: IntegrationProvider,
    description: 'SSO provider key, required when integrationId is not provided.',
  })
  @IsOptional()
  @IsEnum(IntegrationProvider)
  provider?: IntegrationProvider;

  @ApiPropertyOptional({
    description: 'Optional callback URL override for this login flow.',
  })
  @IsOptional()
  @IsString()
  callbackUrl?: string;

  @ApiPropertyOptional({
    description: 'Optional post-auth redirect used by client apps.',
  })
  @IsOptional()
  @IsString()
  redirectAfterLogin?: string;

  @ApiPropertyOptional({
    description: 'Optional OAuth scope override.',
    example: 'openid profile email',
  })
  @IsOptional()
  @IsString()
  scope?: string;

  @ApiPropertyOptional({
    description: 'Optional login hint for providers that support it.',
    example: 'user@company.com',
  })
  @IsOptional()
  @IsString()
  loginHint?: string;
}

export class SsoLoginQueryDto extends InitiateSsoAuthDto {
  @ApiProperty({
    enum: ['oauth', 'saml'],
    description: 'Requested SSO protocol route.',
  })
  @IsString()
  @IsNotEmpty()
  protocol: 'oauth' | 'saml';
}
