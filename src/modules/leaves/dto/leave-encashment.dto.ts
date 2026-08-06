import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Min } from 'class-validator';

export class RequestLeaveEncashmentDto {
  @ApiProperty({ description: 'Leave type ID' })
  @IsUUID('4')
  leaveTypeId: string;

  @ApiProperty({ description: 'Number of leave days to encash', example: 3 })
  @Type(() => Number)
  @IsNumber()
  @Min(0.25)
  days: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}

export class ApproveLeaveEncashmentDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}

export class PayLeaveEncashmentDto {
  @ApiPropertyOptional({ example: '2026-03-31T10:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  paidAt?: string;

  @ApiPropertyOptional({ description: 'External payout reference / transaction id' })
  @IsOptional()
  @IsString()
  payoutReference?: string;
}
