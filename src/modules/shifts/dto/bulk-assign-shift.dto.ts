import {
  IsUUID,
  IsNotEmpty,
  IsArray,
  ArrayNotEmpty,
  ArrayMaxSize,
  IsDateString,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class BulkAssignShiftDto {
  @ApiProperty({
    description: 'Employee IDs to assign the shift to',
    type: [String],
    maxItems: 500,
  })
  @IsArray({ message: 'Employee IDs must be an array' })
  @ArrayNotEmpty({ message: 'At least one employee ID is required' })
  @ArrayMaxSize(500, { message: 'A maximum of 500 employees can be assigned at once' })
  @IsUUID('4', { each: true, message: 'Each employee ID must be a valid UUID' })
  employeeIds: string[];

  @ApiProperty({ example: '2026-03-01', description: 'Effective start date (YYYY-MM-DD)' })
  @IsDateString({}, { message: 'Effective from must be a valid date string (YYYY-MM-DD)' })
  @IsNotEmpty({ message: 'Effective from date is required' })
  effectiveFrom: Date;
}
