import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
  IsUUID,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateUserDto {
  @ApiProperty({ example: 'john.doe@company.com', description: 'User email address' })
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty({
    example: 'SecurePass@123',
    description: 'User password',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(128, { message: 'Password must not exceed 128 characters' })
  password: string;

  @ApiProperty({ description: 'Role ID to assign to the user' })
  @IsUUID()
  @IsNotEmpty()
  roleId: string;

  @ApiProperty({ description: 'Employee ID to link with the user account' })
  @IsUUID()
  @IsNotEmpty()
  employeeId: string;

  @ApiProperty({
    required: false,
    description: 'Company ID override for SUPER_ADMIN policy scoping',
  })
  @IsOptional()
  @IsUUID()
  companyId?: string;
}
