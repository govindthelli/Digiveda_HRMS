import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsUUID,
  IsEnum,
  IsDateString,
  IsNumber,
  Min,
  Max,
  IsIn,
  IsArray,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { HalfDayPeriod, LeaveApprovalMode } from '@prisma/client';

export class ApplyLeaveDto {
  @ApiProperty()
  @IsUUID()
  leaveTypeId: string;

  @ApiProperty({ example: '2026-02-15', description: 'Start date of leave (YYYY-MM-DD)' })
  @IsDateString()
  fromDate: string;

  @ApiProperty({ example: '2026-02-17', description: 'End date of leave (YYYY-MM-DD)' })
  @IsDateString()
  toDate: string;

  @ApiPropertyOptional({ example: false, default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isHalfDay?: boolean;

  @ApiPropertyOptional({ enum: HalfDayPeriod })
  @IsOptional()
  @IsEnum(HalfDayPeriod)
  halfDayPeriod?: HalfDayPeriod;

  @ApiPropertyOptional({ example: false, default: false, description: 'Request quarter-day leave' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isQuarterDay?: boolean;

  @ApiPropertyOptional({
    example: 'FIRST_QUARTER',
    enum: ['FIRST_QUARTER', 'SECOND_QUARTER', 'THIRD_QUARTER', 'FOURTH_QUARTER'],
  })
  @IsOptional()
  @IsIn(['FIRST_QUARTER', 'SECOND_QUARTER', 'THIRD_QUARTER', 'FOURTH_QUARTER'])
  quarterDayPeriod?: 'FIRST_QUARTER' | 'SECOND_QUARTER' | 'THIRD_QUARTER' | 'FOURTH_QUARTER';

  @ApiPropertyOptional({ example: false, default: false, description: 'Request hourly leave' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isHourly?: boolean;

  @ApiPropertyOptional({ example: 2.5, description: 'Requested leave hours when isHourly=true' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  @Max(8)
  hours?: number;

  @ApiProperty({ example: 'Family function' })
  @IsString()
  @IsNotEmpty()
  reason: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  documentUrl?: string;

  @ApiPropertyOptional({ example: '+91-9876543210' })
  @IsOptional()
  @IsString()
  emergencyContact?: string;

  @ApiPropertyOptional({ description: 'Employee ID of covering person' })
  @IsOptional()
  @IsUUID()
  coveringEmployeeId?: string;

  @ApiPropertyOptional({
    enum: ['NONE', 'WEEKLY', 'MONTHLY'],
    example: 'WEEKLY',
    description: 'Recurring leave pattern',
  })
  @IsOptional()
  @IsIn(['NONE', 'WEEKLY', 'MONTHLY'])
  recurrencePattern?: 'NONE' | 'WEEKLY' | 'MONTHLY';

  @ApiPropertyOptional({
    example: 4,
    description: 'Number of recurring applications including the first instance',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(12)
  recurrenceCount?: number;

  @ApiPropertyOptional({
    enum: LeaveApprovalMode,
    description: 'Optional workflow override (if leave type allows)',
  })
  @IsOptional()
  @IsEnum(LeaveApprovalMode)
  approvalMode?: LeaveApprovalMode;

  @ApiPropertyOptional({
    type: [String],
    description: 'Additional approver employee IDs (used in parallel approvals)',
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  additionalApproverEmployeeIds?: string[];
}
