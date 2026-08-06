import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsUUID } from 'class-validator';

export class EntitySwitchDto {
  @ApiProperty({ description: 'Employee ID requesting company context switch' })
  @IsUUID()
  @IsNotEmpty()
  employeeId: string;

  @ApiProperty({ description: 'Target company/entity ID for switch' })
  @IsUUID()
  @IsNotEmpty()
  targetCompanyId: string;
}
