import { ApiPropertyOptional } from '@nestjs/swagger';
import { PositionApprovalStepStatus, PositionStatus, PositionWorkflowStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
  IsArray,
} from 'class-validator';

export class PositionApprovalStepInputDto {
  @ApiPropertyOptional({ example: 1, description: 'Sequential approval step order' })
  @IsInt()
  @Min(1)
  @Type(() => Number)
  stepOrder: number;

  @ApiPropertyOptional({ description: 'Approver employee ID' })
  @IsOptional()
  @IsUUID('4')
  approverEmployeeId?: string;

  @ApiPropertyOptional({ description: 'Approver role code when employee approver is not fixed' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  approverRoleCode?: string;
}

export class ReviewPositionApprovalStepDto {
  @ApiPropertyOptional({
    enum: [PositionApprovalStepStatus.APPROVED, PositionApprovalStepStatus.REJECTED],
    description: 'Approval decision',
  })
  @IsIn([PositionApprovalStepStatus.APPROVED, PositionApprovalStepStatus.REJECTED])
  decision: PositionApprovalStepStatus;

  @ApiPropertyOptional({ description: 'Review remarks' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class UpdatePositionWorkflowDto {
  @ApiPropertyOptional({ enum: PositionWorkflowStatus, description: 'Workflow status transition' })
  @IsOptional()
  @IsEnum(PositionWorkflowStatus)
  workflowStatus?: PositionWorkflowStatus;

  @ApiPropertyOptional({
    enum: PositionStatus,
    description: 'Operational position status transition',
  })
  @IsOptional()
  @IsEnum(PositionStatus)
  status?: PositionStatus;

  @ApiPropertyOptional({ description: 'Workflow remarks/notes' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;

  @ApiPropertyOptional({
    type: [PositionApprovalStepInputDto],
    description: 'Approval chain required when moving a position to pending approval',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PositionApprovalStepInputDto)
  approvalSteps?: PositionApprovalStepInputDto[];
}
