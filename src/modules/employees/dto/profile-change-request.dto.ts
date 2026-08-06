import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApprovalWorkflowStatus, EmployeeChangeRequestSection } from '@prisma/client';
import { IsArray, IsEnum, IsObject, IsOptional, IsString, IsUUID } from 'class-validator';
import { PaginationDto } from '../../../common/dto';

export class CreateEmployeeProfileChangeRequestDto {
  @ApiProperty({ enum: EmployeeChangeRequestSection })
  @IsEnum(EmployeeChangeRequestSection)
  section: EmployeeChangeRequestSection;

  @ApiProperty({ description: 'Requested updated values', type: Object })
  @IsObject()
  proposedData: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Reason for requested change' })
  @IsString()
  @IsOptional()
  reason?: string;

  @ApiPropertyOptional({ description: 'Additional comments' })
  @IsString()
  @IsOptional()
  comments?: string;

  @ApiPropertyOptional({ description: 'Supporting document file paths', type: [String] })
  @IsArray()
  @IsOptional()
  supportingDocuments?: string[];
}

export class ReviewEmployeeProfileChangeRequestDto {
  @ApiProperty({ enum: [ApprovalWorkflowStatus.APPROVED, ApprovalWorkflowStatus.REJECTED] })
  @IsEnum(ApprovalWorkflowStatus)
  decision: ApprovalWorkflowStatus;

  @ApiPropertyOptional({ description: 'Review comments by approver' })
  @IsString()
  @IsOptional()
  reviewComments?: string;
}

export class EmployeeProfileChangeRequestFilterDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Filter by employee ID' })
  @IsUUID()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional({ description: 'Filter by company ID' })
  @IsUUID()
  @IsOptional()
  companyId?: string;

  @ApiPropertyOptional({ enum: EmployeeChangeRequestSection })
  @IsEnum(EmployeeChangeRequestSection)
  @IsOptional()
  section?: EmployeeChangeRequestSection;

  @ApiPropertyOptional({ enum: ApprovalWorkflowStatus })
  @IsEnum(ApprovalWorkflowStatus)
  @IsOptional()
  status?: ApprovalWorkflowStatus;
}
