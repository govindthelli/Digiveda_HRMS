import {
  IsString,
  IsOptional,
  IsInt,
  Min,
  Max,
  IsObject,
  IsArray,
  IsBoolean,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

export class SearchQueryDto {
  @ApiProperty({ description: 'Full-text search query string' })
  @IsString()
  query: string;

  @ApiPropertyOptional({
    description: 'Elasticsearch index name (without prefix)',
    example: 'employees',
  })
  @IsOptional()
  @IsString()
  index?: string;

  @ApiPropertyOptional({ description: 'Page number (1-based)', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Results per page', default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({
    description: 'Fields to search in. If omitted, searches all text fields.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  fields?: string[];

  @ApiPropertyOptional({
    description: 'Key-value filter terms applied as exact-match (keyword) filters',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  filters?: Record<string, string | string[]>;

  @ApiPropertyOptional({ description: 'Enable fuzzy matching', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  fuzzy?: boolean = false;

  @ApiPropertyOptional({ description: 'Enable search result highlighting', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  highlight?: boolean = false;

  @ApiPropertyOptional({
    description: 'Sort field and order (e.g. { "field": "updatedAt", "order": "desc" })',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  sort?: { field: string; order?: 'asc' | 'desc' };

  @ApiPropertyOptional({ description: 'Company ID filter for multi-tenant isolation' })
  @IsOptional()
  @IsString()
  companyId?: string;
}
