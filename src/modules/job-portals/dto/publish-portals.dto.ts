import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';

const BOARD_CODES = ['NAUKRI', 'HIRIST', 'IIMJOBS', 'NONE'] as const;

export class PortalPublishConnectionDto {
  @IsUUID()
  integrationConfigId!: string;

  @IsOptional()
  @IsIn(BOARD_CODES)
  boardCode?: (typeof BOARD_CODES)[number];

  @IsOptional()
  @IsObject()
  portalOptions?: Record<string, unknown>;
}

export class PublishPortalsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PortalPublishConnectionDto)
  connections!: PortalPublishConnectionDto[];
}
