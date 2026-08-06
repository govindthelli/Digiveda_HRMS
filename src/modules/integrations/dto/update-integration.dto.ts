import { PartialType } from '@nestjs/swagger';
import { IsOptional, IsEnum } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { CreateIntegrationDto } from './create-integration.dto';

export enum IntegrationStatusDto {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
  ERROR = 'ERROR',
  PENDING_SETUP = 'PENDING_SETUP',
  EXPIRED = 'EXPIRED',
}

export class UpdateIntegrationDto extends PartialType(CreateIntegrationDto) {
  @ApiPropertyOptional({ enum: IntegrationStatusDto, description: 'Integration status' })
  @IsOptional()
  @IsEnum(IntegrationStatusDto)
  status?: IntegrationStatusDto;
}
