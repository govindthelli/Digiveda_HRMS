import { IsString, IsNumber, IsEnum, IsOptional, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ExpenseStatus } from '@prisma/client';

export class ApproveExpenseDto {
  @ApiProperty({ enum: ExpenseStatus, description: 'Approval status' })
  @IsEnum(ExpenseStatus)
  status: ExpenseStatus;

  @ApiPropertyOptional({ description: 'Approved amount (if different from requested)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  approvedAmount?: number;

  @ApiPropertyOptional({ description: 'Approver comments' })
  @IsOptional()
  @IsString()
  approverComments?: string;
}
