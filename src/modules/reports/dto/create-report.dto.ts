import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, IsOptional, IsBoolean, IsObject, IsArray } from 'class-validator';

export class CreateReportDto {
  @ApiProperty()
  @IsString()
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty()
  @IsString()
  category: string;

  @ApiProperty()
  @IsString()
  module: string;

  @ApiProperty()
  @IsObject()
  queryConfig: Record<string, unknown>;

  @ApiProperty()
  @IsArray()
  columns: Array<Record<string, unknown>>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  sortConfig?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupBy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  aggregations?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  visualizations?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultFormat?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  exportFormats?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isSystem?: boolean;

  @ApiProperty()
  @IsString()
  companyId: string;
}
