import { IsArray, IsUUID, ArrayMinSize, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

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
}
