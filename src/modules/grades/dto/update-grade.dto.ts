import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateGradeDto } from './create-grade.dto';
import { Transform } from 'class-transformer';
import { IsOptional, IsBoolean } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateGradeDto extends PartialType(OmitType(CreateGradeDto, ['companyId'] as const)) {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}
