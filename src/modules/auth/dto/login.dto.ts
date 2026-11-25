import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  Matches,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LoginDto {
  @ApiProperty({ example: 'admin@hrms.com', description: 'User email address' })
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty({
    required: false,
    example: 'ACME',
    description: 'Company code for tenant-scoped login when the email exists in multiple tenants',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: 'Company code must not exceed 64 characters' })
  companyCode?: string;

  @ApiProperty({
    example: 'SecurePass@123',
    description: 'User password',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(1, { message: 'Password is required' })
  @MaxLength(128, { message: 'Password must not exceed 128 characters' })
  password: string;

  @ApiProperty({
    required: false,
    example: '123456',
    description:
      'MFA code: a 6-digit authenticator (TOTP) code, an 8-character email OTP, or an XXXX-XXXX recovery code',
  })
  @IsOptional()
  @IsString()
  @Matches(/^(?:\d{6}|[A-Za-z0-9]{8}|[A-Za-z0-9]{4}-?[A-Za-z0-9]{4})$/, {
    message:
      'MFA code must be a 6-digit authenticator code, an 8-character one-time code, or an XXXX-XXXX recovery code',
  })
  mfaCode?: string;

  @ApiPropertyOptional({ example: true, description: 'Keep the user signed in longer' })
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true' || value === 'on' || value === '1' || value === 1,
  )
  @IsBoolean()
  rememberMe?: boolean;
}