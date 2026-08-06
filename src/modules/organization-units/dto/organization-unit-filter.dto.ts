import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { PaginationDto } from '../../../common/dto';
import { OrganizationUnitType } from '@prisma/client';

export class OrganizationUnitFilterDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Company ID' })
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @ApiPropertyOptional({ enum: OrganizationUnitType, description: 'Filter by unit type' })
  @IsOptional()
  @IsEnum(OrganizationUnitType)
  unitType?: OrganizationUnitType;

  @ApiPropertyOptional({ description: 'Filter by parent unit ID' })
  @IsOptional()
  @IsUUID('4')
  parentId?: string;

  @ApiPropertyOptional({ description: 'Include inactive units', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeInactive?: boolean = false;
}
