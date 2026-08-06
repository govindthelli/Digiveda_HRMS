import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class LeaveCalendarQueryDto {
  @ApiPropertyOptional({ description: 'Company ID (required for HR/org views)' })
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @ApiPropertyOptional({ description: 'Department filter' })
  @IsOptional()
  @IsUUID('4')
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Location filter' })
  @IsOptional()
  @IsUUID('4')
  locationId?: string;

  @ApiPropertyOptional({ description: 'Manager employee ID for team calendar scope' })
  @IsOptional()
  @IsUUID('4')
  managerEmployeeId?: string;

  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(1000)
  limit?: number;
}

export class LeaveCalendarExportDto extends LeaveCalendarQueryDto {
  @ApiPropertyOptional({ enum: ['ICAL', 'JSON'], default: 'ICAL' })
  @IsOptional()
  @IsIn(['ICAL', 'JSON'])
  format?: 'ICAL' | 'JSON';
}
