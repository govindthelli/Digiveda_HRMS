import { IsOptional, IsUUID, IsBoolean, IsEnum } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { PaginationDto } from '../../../common/dto';
import { ApiEnvironmentDto } from './create-api-key.dto';

export class FilterApiKeyDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Filter by company ID' })
  @IsUUID()
  @IsOptional()
  companyId?: string;

  @ApiPropertyOptional({ description: 'Filter by active status' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'Include expired keys in results (default false)',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeExpired?: boolean;

  @ApiPropertyOptional({
    enum: ApiEnvironmentDto,
    description: 'Filter by API key environment',
  })
  @IsEnum(ApiEnvironmentDto)
  @IsOptional()
  environment?: ApiEnvironmentDto;
}
