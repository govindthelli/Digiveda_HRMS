import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class AuthenticateLdapDto {
  @ApiPropertyOptional({
    description:
      'Integration ID for the LDAP SSO configuration. If omitted, companyId will be used to resolve the latest active LDAP integration.',
  })
  @IsOptional()
  @IsUUID()
  integrationId?: string;

  @ApiPropertyOptional({
    description:
      'Company ID used to resolve active LDAP integration when integrationId is not provided.',
  })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty({
    description: 'LDAP username or login identifier.',
    example: 'jane.doe',
  })
  @IsString()
  @IsNotEmpty()
  username: string;

  @ApiProperty({
    description: 'LDAP password.',
    example: 'StrongP@ssw0rd!',
  })
  @IsString()
  @IsNotEmpty()
  password: string;
}
