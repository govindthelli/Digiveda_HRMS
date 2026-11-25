import {
  IsArray,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateRoleDto {
  @ApiProperty({ example: 'HR Manager', description: 'Role name' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2, { message: 'Role name must be at least 2 characters long' })
  @MaxLength(100, { message: 'Role name must not exceed 100 characters' })
  name: string;

  @ApiProperty({ example: 'HR_MANAGER', description: 'Role code (uppercase, underscores)' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2, { message: 'Role code must be at least 2 characters long' })
  @MaxLength(50, { message: 'Role code must not exceed 50 characters' })
  @Matches(/^[A-Z][A-Z0-9_]*$/, {
    message: 'Role code must be uppercase with underscores only (e.g., HR_MANAGER)',
  })
  code: string;

  @ApiPropertyOptional({ description: 'Role description' })
  @IsString()
  @IsOptional()
  @MaxLength(500, { message: 'Description must not exceed 500 characters' })
  description?: string;

  @ApiPropertyOptional({ type: [String], description: 'Permission IDs to assign to the role' })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  permissionIds?: string[];

  @ApiPropertyOptional({ description: 'Map of permissionId to AccessScope' })
  @IsOptional()
  @IsObject()
  permissionScopes?: Record<string, 'OWN' | 'TEAM' | 'DEPARTMENT' | 'LOCATION' | 'COMPANY'>;
}
