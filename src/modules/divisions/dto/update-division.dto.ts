import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateDivisionDto } from './create-division.dto';
import { Transform } from 'class-transformer';
import { IsOptional, IsBoolean } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateDivisionDto extends PartialType(
  OmitType(CreateDivisionDto, ['companyId'] as const)
) {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}
