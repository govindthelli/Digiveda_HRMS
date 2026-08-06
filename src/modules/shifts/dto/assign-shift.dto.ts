import { IsUUID, IsNotEmpty, IsOptional, IsDateString, IsObject } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AssignShiftDto {
  @ApiProperty({ description: 'Shift ID to assign' })
  @IsUUID('4', { message: 'Shift ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Shift ID is required' })
  shiftId: string;

  @ApiProperty({ description: 'Employee ID to assign shift to' })
  @IsUUID('4', { message: 'Employee ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Employee ID is required' })
  employeeId: string;

  @ApiProperty({ example: '2026-03-01', description: 'Effective start date (YYYY-MM-DD)' })
  @IsDateString({}, { message: 'Effective from must be a valid date string (YYYY-MM-DD)' })
  @IsNotEmpty({ message: 'Effective from date is required' })
  effectiveFrom: Date;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'Effective end date (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString({}, { message: 'Effective to must be a valid date string (YYYY-MM-DD)' })
  effectiveTo?: Date;

  @ApiPropertyOptional({
    example: { week1: 'MORNING', week2: 'EVENING' },
    description: 'Shift rotation pattern',
  })
  @IsOptional()
  @IsObject({ message: 'Rotation pattern must be an object' })
  rotationPattern?: Record<string, string>;
}
