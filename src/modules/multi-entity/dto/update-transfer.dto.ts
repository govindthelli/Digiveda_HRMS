import { PartialType } from '@nestjs/swagger';
import { CreateTransferDto } from './create-transfer.dto';
import { IsEnum, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export enum TransferStatusEnum {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export class UpdateTransferDto extends PartialType(CreateTransferDto) {
  @ApiPropertyOptional({
    description: 'Transfer status',
    enum: TransferStatusEnum,
    example: TransferStatusEnum.PENDING_APPROVAL,
  })
  @IsEnum(TransferStatusEnum)
  @IsOptional()
  status?: TransferStatusEnum;
}
