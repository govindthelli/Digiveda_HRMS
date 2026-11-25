import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsOptional, IsString, IsUUID, ValidateIf } from 'class-validator';

export class SaveRosterDayDto {
  @ApiProperty()
  @IsUUID('4')
  employeeId: string;

  @ApiProperty({ example: '2026-11-16' })
  @IsDateString()
  date: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsUUID('4')
  shiftId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  weeklyOff?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ClearRosterDayDto {
  @ApiProperty()
  @IsUUID('4')
  employeeId: string;

  @ApiProperty({ example: '2026-11-16' })
  @IsDateString()
  date: string;
}
