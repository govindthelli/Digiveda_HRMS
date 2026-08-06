import { IsArray, IsIn, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BulkApproveLeaveItemDto {
  @ApiProperty({ description: 'Leave request ID' })
  @IsUUID('4')
  leaveRequestId: string;

  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}

export class BulkApproveLeaveDto {
  @ApiProperty({ type: [BulkApproveLeaveItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BulkApproveLeaveItemDto)
  requests: BulkApproveLeaveItemDto[];

  @ApiPropertyOptional({ description: 'Optional batch identifier' })
  @IsOptional()
  @IsString()
  batchReference?: string;
}
