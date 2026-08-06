import { IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ForgotPasswordDto {
  @ApiProperty({ example: 'admin@hrms.com', description: 'User email address' })
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty({
    required: false,
    example: 'ACME',
    description:
      'Company code for tenant-scoped password reset when the email exists in multiple tenants',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: 'Company code must not exceed 64 characters' })
  companyCode?: string;
}
