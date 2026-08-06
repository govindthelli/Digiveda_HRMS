import { IsString, IsEnum, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RequestStatus } from '@prisma/client';

export class ApproveRegularizationDto {
  @ApiProperty({ enum: RequestStatus, description: 'Approval status (APPROVED or REJECTED)' })
  @IsEnum(RequestStatus)
  status: RequestStatus;

  @ApiPropertyOptional({ description: 'Approver comments' })
  @IsOptional()
  @IsString()
  approverComments?: string;
}
