import { IsString, IsEnum, IsOptional, IsNotEmpty, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RequestStatus } from '@prisma/client';

export class ApproveLateRequestDto {
  @ApiProperty({ enum: RequestStatus, description: 'Approval status (APPROVED or REJECTED)' })
  @IsEnum(RequestStatus, {
    message: 'Status must be a valid request status (APPROVED or REJECTED)',
  })
  @IsNotEmpty({ message: 'Status is required' })
  status: RequestStatus;

  @ApiPropertyOptional({ description: 'Approver comments' })
  @IsOptional()
  @IsString({ message: 'Approver comments must be a string' })
  @MaxLength(1000, { message: 'Approver comments must not exceed 1000 characters' })
  approverComments?: string;
}
