import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateEmployeeDto } from './create-employee.dto';
import { Transform } from 'class-transformer';
import { IsOptional, IsBoolean, IsDateString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateEmployeeDto extends PartialType(
  OmitType(CreateEmployeeDto, ['companyId', 'createUserAccount', 'password', 'roleId'] as const)
) {
  @ApiPropertyOptional({ description: 'Employee active status' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Last working date' })
  @IsDateString()
  @IsOptional()
  lastWorkingDate?: string;
}
