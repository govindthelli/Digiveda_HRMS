import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class ConsumeSamlAssertionDto {
  @ApiPropertyOptional({
    description: 'Integration ID. Optional when relayState from initiate flow is provided.',
  })
  @IsOptional()
  @IsUUID()
  integrationId?: string;

  @ApiProperty({
    description: 'Base64-encoded SAMLResponse assertion XML.',
  })
  @IsString()
  @IsNotEmpty()
  samlResponse: string;

  @ApiPropertyOptional({
    description: 'RelayState value from initiate SAML flow.',
  })
  @IsOptional()
  @IsString()
  relayState?: string;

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
