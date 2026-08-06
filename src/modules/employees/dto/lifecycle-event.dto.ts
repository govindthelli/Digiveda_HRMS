import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApprovalWorkflowStatus,
  CareerTrack,
  EmployeeLifecycleEventType,
  EmploymentStatus,
  EmploymentType,
  WorkMode,
} from '@prisma/client';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PaginationDto } from '../../../common/dto';

export class EmployeeLifecycleEmployeeUpdateDto {
  @ApiPropertyOptional({ description: 'Department to assign after lifecycle event' })
  @IsUUID()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Designation to assign after lifecycle event' })
  @IsUUID()
  @IsOptional()
  designationId?: string;

  @ApiPropertyOptional({ description: 'Grade to assign after lifecycle event' })
  @IsUUID()
  @IsOptional()
  gradeId?: string;

  @ApiPropertyOptional({ description: 'Location to assign after lifecycle event' })
  @IsUUID()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({ description: 'Division to assign after lifecycle event' })
  @IsUUID()
  @IsOptional()
  divisionId?: string;

  @ApiPropertyOptional({ description: 'Cost center to assign after lifecycle event' })
  @IsUUID()
  @IsOptional()
  costCenterId?: string;

  @ApiPropertyOptional({ description: 'Team to assign after lifecycle event' })
  @IsUUID()
  @IsOptional()
  teamId?: string;

  @ApiPropertyOptional({ description: 'Profit center to assign after lifecycle event' })
  @IsUUID()
  @IsOptional()
  profitCenterId?: string;

  @ApiPropertyOptional({ description: 'Primary reporting manager' })
  @IsUUID()
  @IsOptional()
  reportingManagerId?: string;

  @ApiPropertyOptional({ description: 'Secondary or dotted-line manager' })
  @IsUUID()
  @IsOptional()
  secondaryManagerId?: string;

  @ApiPropertyOptional({ description: 'HR business partner' })
  @IsUUID()
  @IsOptional()
  hrPartnerId?: string;

  @ApiPropertyOptional({ description: 'Skip-level manager' })
  @IsUUID()
  @IsOptional()
  skipLevelManagerId?: string;

  @ApiPropertyOptional({ description: 'Mentor assignment' })
  @IsUUID()
  @IsOptional()
  mentorId?: string;

  @ApiPropertyOptional({ enum: EmploymentType })
  @IsEnum(EmploymentType)
  @IsOptional()
  employmentType?: EmploymentType;

  @ApiPropertyOptional({ enum: EmploymentStatus })
  @IsEnum(EmploymentStatus)
  @IsOptional()
  employmentStatus?: EmploymentStatus;

  @ApiPropertyOptional({ enum: WorkMode })
  @IsEnum(WorkMode)
  @IsOptional()
  workMode?: WorkMode;

  @ApiPropertyOptional({ enum: CareerTrack })
  @IsEnum(CareerTrack)
  @IsOptional()
  careerTrack?: CareerTrack;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  payBand?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  subDepartment?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  businessUnit?: string;

  @ApiPropertyOptional({ description: 'BusinessUnit model ID' })
  @IsUUID()
  @IsOptional()
  businessUnitId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workstationNumber?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  dateOfJoining?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  confirmationDate?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  probationEndDate?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  contractStartDate?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  contractEndDate?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  lastPromotionDate?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  lastIncrementDate?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  noticePeriodStartDate?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  lastWorkingDate?: string;
}

export class CreateEmployeeLifecycleEventDto {
  @ApiProperty({ enum: EmployeeLifecycleEventType })
  @IsEnum(EmployeeLifecycleEventType)
  eventType: EmployeeLifecycleEventType;

  @ApiProperty({ description: 'Effective date for lifecycle event' })
  @IsDateString()
  effectiveDate: string;

  @ApiPropertyOptional({ description: 'Reason for this lifecycle event' })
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

  @ApiPropertyOptional({
    description: 'Optional letter template ID for generated lifecycle letter',
  })
  @IsUUID()
  @IsOptional()
  letterTemplateId?: string;

  @ApiPropertyOptional({ description: 'Optional pre-generated letter ID' })
  @IsUUID()
  @IsOptional()
  generatedLetterId?: string;

  @ApiPropertyOptional({ description: 'Notification recipients (emails/user IDs)', type: [String] })
  @IsArray()
  @IsOptional()
  notificationRecipients?: string[];

  @ApiPropertyOptional({
    description: 'Structured employee updates to apply when the event is approved',
    type: EmployeeLifecycleEmployeeUpdateDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeLifecycleEmployeeUpdateDto)
  employeeUpdate?: EmployeeLifecycleEmployeeUpdateDto;

  @ApiPropertyOptional({ description: 'Additional audit metadata', type: Object })
  @IsObject()
  @IsOptional()
  auditMetadata?: Record<string, unknown>;
}

export class ReviewEmployeeLifecycleEventDto {
  @ApiProperty({ enum: [ApprovalWorkflowStatus.APPROVED, ApprovalWorkflowStatus.REJECTED] })
  @IsEnum(ApprovalWorkflowStatus)
  decision: ApprovalWorkflowStatus;

  @ApiPropertyOptional({ description: 'Approver comments' })
  @IsString()
  @IsOptional()
  reviewComments?: string;

  @ApiPropertyOptional({ description: 'Rejection reason when rejected' })
  @IsString()
  @IsOptional()
  rejectionReason?: string;

  @ApiPropertyOptional({ description: 'Generated letter ID linked during approval' })
  @IsUUID()
  @IsOptional()
  generatedLetterId?: string;
}

export class EmployeeLifecycleEventFilterDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Filter by employee ID' })
  @IsUUID()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional({ description: 'Filter by company ID' })
  @IsUUID()
  @IsOptional()
  companyId?: string;

  @ApiPropertyOptional({ enum: EmployeeLifecycleEventType })
  @IsEnum(EmployeeLifecycleEventType)
  @IsOptional()
  eventType?: EmployeeLifecycleEventType;

  @ApiPropertyOptional({ enum: ApprovalWorkflowStatus })
  @IsEnum(ApprovalWorkflowStatus)
  @IsOptional()
  approvalStatus?: ApprovalWorkflowStatus;
}
