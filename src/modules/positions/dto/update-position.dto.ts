import { OmitType, PartialType } from '@nestjs/swagger';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { Transform } from 'class-transformer';
import { CreatePositionDto } from './create-position.dto';

export class UpdatePositionDto extends PartialType(
  OmitType(CreatePositionDto, ['companyId'] as const)
) {
  @ApiPropertyOptional({ description: 'Position active status' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}
