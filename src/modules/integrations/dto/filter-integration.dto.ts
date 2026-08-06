import { IsUUID, IsOptional, IsBoolean, IsEnum } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IntegrationProviderDto, IntegrationCategoryDto } from './create-integration.dto';
import { IntegrationStatusDto } from './update-integration.dto';

export class FilterIntegrationDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional({ enum: IntegrationProviderDto, description: 'Filter by provider' })
  @IsOptional()
  @IsEnum(IntegrationProviderDto)
  provider?: IntegrationProviderDto;

  @ApiPropertyOptional({ enum: IntegrationCategoryDto, description: 'Filter by category' })
  @IsOptional()
  @IsEnum(IntegrationCategoryDto)
  category?: IntegrationCategoryDto;

  @ApiPropertyOptional({ enum: IntegrationStatusDto, description: 'Filter by status' })
  @IsOptional()
  @IsEnum(IntegrationStatusDto)
  status?: IntegrationStatusDto;

  @ApiPropertyOptional({ description: 'Filter by active state' })
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === 'true' || value === true)
  isActive?: boolean;
}
