import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateDesignationDto } from './create-designation.dto';
import { Transform } from 'class-transformer';
import { IsOptional, IsBoolean } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateDesignationDto extends PartialType(
  OmitType(CreateDesignationDto, ['companyId'] as const)
) {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}
