import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsObject, IsArray } from 'class-validator';

export class RunReportDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  runtimeFilters?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  exportFormat?: string;

  @ApiPropertyOptional({
    description: 'Optional recipients for immediate email delivery of the generated report',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  recipientEmails?: string[];
}
