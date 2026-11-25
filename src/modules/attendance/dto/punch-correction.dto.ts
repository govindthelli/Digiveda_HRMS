import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export class PunchCorrectionDto {
  @ApiProperty()
  @IsUUID()
  attendanceId: string;

  @ApiPropertyOptional({ description: 'Replacement check-in time (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  checkInTime?: string;

  @ApiPropertyOptional({ description: 'Replacement check-out time (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  checkOutTime?: string;

  @ApiProperty({ description: 'Why the punch is being changed. Stored on the audit log.' })
  @IsString()
  @MinLength(10)
  reason: string;
}
