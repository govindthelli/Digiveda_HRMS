import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateDepartmentDto } from './create-department.dto';
import { Transform } from 'class-transformer';
import { IsOptional, IsBoolean } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateDepartmentDto extends PartialType(
  OmitType(CreateDepartmentDto, ['companyId'] as const)
) {
  @ApiPropertyOptional({ description: 'Department active status' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}
