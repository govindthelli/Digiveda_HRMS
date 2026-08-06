import { IsString, IsOptional, IsBoolean } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

export class ReindexDto {
  @ApiProperty({
    description: 'Index name (without prefix) to reindex, e.g. "employees"',
    example: 'employees',
  })
  @IsString()
  index: string;

  @ApiPropertyOptional({
    description: 'Whether to drop and recreate the index before reindexing',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  recreate?: boolean = false;
}
