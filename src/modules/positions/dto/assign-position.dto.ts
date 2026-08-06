import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class AssignPositionDto {
  @ApiPropertyOptional({ description: 'Employee ID to assign. Pass null/empty to unassign.' })
  @IsOptional()
  @IsUUID('4')
  employeeId?: string;
}
