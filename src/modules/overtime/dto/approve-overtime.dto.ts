import { IsString, IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { RequestStatus } from '@prisma/client';

export class ApproveOvertimeDto {
  @ApiProperty({ enum: RequestStatus, description: 'Approval status (APPROVED or REJECTED)' })
  @IsEnum(RequestStatus)
  status: RequestStatus;

  @ApiPropertyOptional({ description: 'Is comp-off granted?', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  compOffGranted?: boolean;

  @ApiPropertyOptional({ description: 'Approver comments' })
  @IsOptional()
  @IsString()
  approverComments?: string;
}
