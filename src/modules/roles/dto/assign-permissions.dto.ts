import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const ACCESS_SCOPES = ['OWN', 'TEAM', 'DEPARTMENT', 'LOCATION', 'COMPANY'] as const;

export class PermissionGrantInputDto {
  @ApiProperty({ description: 'Permission ID' })
  @IsUUID('4')
  permissionId: string;

  @ApiPropertyOptional({ enum: ACCESS_SCOPES, default: 'COMPANY' })
  @IsOptional()
  @IsIn(ACCESS_SCOPES)
  scope?: (typeof ACCESS_SCOPES)[number];
}

export class AssignPermissionsDto {
  @ApiProperty({
    description: 'Array of permission IDs to assign',
    type: [String],
    example: ['uuid1', 'uuid2'],
  })
  @IsArray({ message: 'Permission IDs must be an array' })
  @IsNotEmpty({ message: 'Permission IDs array cannot be empty' })
  @ArrayMinSize(1, { message: 'At least one permission ID must be provided' })
  @IsUUID('4', { each: true, message: 'Each permission ID must be a valid UUID' })
  permissionIds: string[];

  @ApiPropertyOptional({
    description: 'Optional per-permission access scope. Defaults to COMPANY.',
    type: [PermissionGrantInputDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PermissionGrantInputDto)
  grants?: PermissionGrantInputDto[];

  @ApiPropertyOptional({
    description: 'Map of permissionId -> AccessScope (OWN|TEAM|DEPARTMENT|LOCATION|COMPANY)',
  })
  @IsOptional()
  @IsObject()
  permissionScopes?: Record<string, (typeof ACCESS_SCOPES)[number]>;
}
