import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateGradeChangeRequestDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4')
  @IsNotEmpty()
  companyId: string;

  @ApiProperty({ description: 'Employee ID' })
  @IsUUID('4')
  @IsNotEmpty()
  employeeId: string;

  @ApiPropertyOptional({ description: 'Current grade ID (optional override)' })
  @IsOptional()
  @IsUUID('4')
  currentGradeId?: string;

  @ApiProperty({ description: 'Requested grade ID' })
  @IsUUID('4')
  @IsNotEmpty()
  requestedGradeId: string;

  @ApiPropertyOptional({ description: 'Reason for grade change' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ description: 'Effective date for approved change (ISO)' })
  @IsOptional()
  @Type(() => String)
  @IsDateString()
  effectiveDate?: string;
}
