import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsString, IsOptional, IsObject, IsInt } from 'class-validator';

export class CreateWidgetDto {
  @ApiProperty()
  @IsString()
  dashboardId: string;

  @ApiProperty()
  @IsString()
  title: string;

  @ApiProperty()
  @IsString()
  widgetType: string;

  @ApiProperty()
  @IsString()
  dataSource: string;

  @ApiProperty()
  @IsObject()
  config: Record<string, unknown>;

  @ApiProperty()
  @IsObject()
  position: Record<string, unknown>;

  @ApiProperty()
  @IsObject()
  size: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  refreshInterval?: number;
}
