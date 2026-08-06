import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiEnvironmentDto } from './create-api-key.dto';

export class IssueOauthTokenDto {
  @ApiProperty({
    description: 'OAuth grant type',
    example: 'client_credentials',
    default: 'client_credentials',
  })
  @IsString()
  @IsIn(['client_credentials'])
  grantType: 'client_credentials';

  @ApiProperty({
    description:
      'Raw HRMS API key (issued from /api-platform/keys). Used as OAuth client credential.',
  })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  apiKey: string;

  @ApiPropertyOptional({
    description: 'Space-separated scopes to request. Defaults to all API key scopes.',
    example: 'employees:read attendance:read',
  })
  @IsOptional()
  @IsString()
  scope?: string;

  @ApiPropertyOptional({
    enum: ApiEnvironmentDto,
    description: 'Token environment. Defaults to PRODUCTION.',
    default: ApiEnvironmentDto.PRODUCTION,
  })
  @IsOptional()
  @IsIn([ApiEnvironmentDto.SANDBOX, ApiEnvironmentDto.PRODUCTION])
  environment?: ApiEnvironmentDto;
}

export class IntrospectOauthTokenDto {
  @ApiProperty({
    description: 'OAuth access token to introspect',
  })
  @IsString()
  @MinLength(16)
  token: string;
}

export class RevokeOauthTokenDto {
  @ApiProperty({
    description: 'OAuth access token to revoke',
  })
  @IsString()
  @MinLength(16)
  token: string;
}
