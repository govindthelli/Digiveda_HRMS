import {
  IsNotEmpty,
  IsUUID,
  IsOptional,
  IsDateString,
  IsString,
  IsNumber,
  Min,
  IsEnum,
  IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CompOffStatus } from '@prisma/client';

export class CreateCompOffDto {
  @ApiProperty({ description: 'Employee ID who earned the comp-off' })
  @IsNotEmpty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ description: 'Date when the comp-off was earned (worked on holiday/weekend)' })
  @IsNotEmpty()
  @IsDateString()
  earnedDate: string;

  @ApiProperty({ description: 'Reason for working (e.g., project deadline, holiday work)' })
  @IsNotEmpty()
  @IsString()
  workReason: string;

  @ApiPropertyOptional({ description: 'Hours worked (optional)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  hoursWorked?: number;

  @ApiPropertyOptional({
    description:
      'Expiry date until which the comp-off can be used. If omitted, system policy/holiday validity is applied.',
  })
  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @ApiPropertyOptional({ description: 'Approver ID (manager who approves)' })
  @IsOptional()
  @IsUUID()
  approvedById?: string;

  @ApiPropertyOptional({ description: 'Holiday ID if earned on a holiday date' })
  @IsOptional()
  @IsUUID()
  earnedOnHolidayId?: string;

  @ApiPropertyOptional({ description: 'Initial approval comments when pre-approved by manager/HR' })
  @IsOptional()
  @IsString()
  approvalComments?: string;
}

export class UpdateCompOffDto {
  @ApiPropertyOptional({ description: 'Work reason' })
  @IsOptional()
  @IsString()
  workReason?: string;

  @ApiPropertyOptional({ description: 'Hours worked' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  hoursWorked?: number;

  @ApiPropertyOptional({ description: 'New expiry date' })
  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @ApiPropertyOptional({ description: 'Status update', enum: CompOffStatus })
  @IsOptional()
  @IsEnum(CompOffStatus)
  status?: CompOffStatus;

  @ApiPropertyOptional({ description: 'Approval comments' })
  @IsOptional()
  @IsString()
  approvalComments?: string;
}

export class ApproveCompOffDto {
  // Strictly a boolean: `@IsBoolean()` rejects strings such as 'false'/'true'.
  // We deliberately do NOT use `@Type(() => Boolean)` because the `Boolean`
  // constructor coerces the non-empty string 'false' to `true`, which would
  // turn an intended rejection into an approval (the exact bypass we fix).
  @ApiProperty({ description: 'Whether to approve (true) or reject (false)' })
  @IsNotEmpty()
  @IsBoolean()
  approved: boolean;

  @ApiPropertyOptional({ description: 'Comments from approver' })
  @IsOptional()
  @IsString()
  comments?: string;
}

export class UtilizeCompOffDto {
  @ApiProperty({ description: 'Leave request ID where this comp-off is being used' })
  @IsNotEmpty()
  @IsUUID()
  leaveRequestId: string;
}

export class ProcessCompOffExpiryAlertsDto {
  @ApiPropertyOptional({ description: 'Company ID scope for alerts' })
  @IsOptional()
  @IsUUID()
  companyId?: string;
}
