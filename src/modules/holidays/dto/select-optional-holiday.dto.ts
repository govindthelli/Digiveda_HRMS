import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class SelectOptionalHolidayDto {
  @ApiPropertyOptional({ description: 'Reason for selecting optional holiday' })
  @IsOptional()
  @IsString()
  reason?: string;
}
