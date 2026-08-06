import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ProjectLifecycleStatus,
  ProjectMilestoneStatus,
  ProjectResourceStatus,
  ProjectTaskPriority,
  ProjectTaskStatus,
  TimesheetEntrySource,
  TimesheetEntryStatus,
  TimesheetEntryType,
} from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class CreateProjectDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentProjectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  managerEmployeeId?: string;

  @ApiPropertyOptional({ description: 'Planned project start date (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'Planned project end date (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ description: 'Actual project start date (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  actualStartDate?: string;

  @ApiPropertyOptional({ description: 'Actual project end date (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  actualEndDate?: string;

  @ApiPropertyOptional({ description: 'Project budget amount' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  budget?: number;

  @ApiPropertyOptional({ description: 'Planned effort in hours' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  plannedHours?: number;

  @ApiPropertyOptional({ enum: ProjectLifecycleStatus })
  @IsOptional()
  @IsEnum(ProjectLifecycleStatus)
  status?: ProjectLifecycleStatus;
}

export class UpdateProjectDto extends PartialType(CreateProjectDto) {}

export class CreateProjectTaskDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(160)
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentTaskId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assigneeEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  estimatedHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  progressPercent?: number;

  @ApiPropertyOptional({ enum: ProjectTaskStatus })
  @IsOptional()
  @IsEnum(ProjectTaskStatus)
  status?: ProjectTaskStatus;

  @ApiPropertyOptional({ enum: ProjectTaskPriority })
  @IsOptional()
  @IsEnum(ProjectTaskPriority)
  priority?: ProjectTaskPriority;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMilestone?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isBillable?: boolean;
}

export class UpdateProjectTaskDto extends PartialType(CreateProjectTaskDto) {}

export class CreateProjectMilestoneDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(160)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  targetDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  completedDate?: string;

  @ApiPropertyOptional({ enum: ProjectMilestoneStatus })
  @IsOptional()
  @IsEnum(ProjectMilestoneStatus)
  status?: ProjectMilestoneStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  progressPercent?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weight?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  notes?: string;
}

export class UpdateProjectMilestoneDto extends PartialType(CreateProjectMilestoneDto) {}

export class CreateProjectResourceAllocationDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  roleName?: string;

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  allocationPercent?: number;

  @ApiProperty()
  @IsDateString()
  startDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  plannedHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  hourlyRate?: number;

  @ApiPropertyOptional({ enum: ProjectResourceStatus })
  @IsOptional()
  @IsEnum(ProjectResourceStatus)
  status?: ProjectResourceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  notes?: string;
}

export class UpdateProjectResourceAllocationDto extends PartialType(
  CreateProjectResourceAllocationDto
) {}

export class CreateProjectBudgetAllocationDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  category: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  allocatedAmount: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  utilizedAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class UpdateProjectBudgetAllocationDto extends PartialType(
  CreateProjectBudgetAllocationDto
) {}

export class CreateTimesheetEntryDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  taskId?: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @IsDateString()
  workDate: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0.25)
  hours: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: TimesheetEntryType })
  @IsOptional()
  @IsEnum(TimesheetEntryType)
  entryType?: TimesheetEntryType;

  @ApiPropertyOptional({ enum: TimesheetEntrySource })
  @IsOptional()
  @IsEnum(TimesheetEntrySource)
  source?: TimesheetEntrySource;

  @ApiPropertyOptional({ description: 'Mark entry as billable time', default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isBillable?: boolean;

  @ApiPropertyOptional({ description: 'Convenience flag for non-project entries' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isNonProjectTime?: boolean;

  @ApiPropertyOptional({ description: 'Non-project time category', example: 'LEAVE' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nonProjectTimeType?: string;

  @ApiPropertyOptional({ description: 'Mark this entry as favorite template for future copy' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isFavorite?: boolean;

  @ApiPropertyOptional({ enum: TimesheetEntryStatus })
  @IsOptional()
  @IsEnum(TimesheetEntryStatus)
  status?: TimesheetEntryStatus;
}

export class UpdateTimesheetEntryDto extends PartialType(CreateTimesheetEntryDto) {}

export class CreateWeeklyTimesheetEntriesDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  taskId?: string;

  @ApiProperty({ description: 'Target week start date (YYYY-MM-DD)' })
  @IsDateString()
  weekStartDate: string;

  @ApiProperty({ description: 'Hours to create for each day in the week' })
  @Type(() => Number)
  @IsNumber()
  @Min(0.25)
  dailyHours: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: TimesheetEntryType })
  @IsOptional()
  @IsEnum(TimesheetEntryType)
  entryType?: TimesheetEntryType;

  @ApiPropertyOptional({ enum: TimesheetEntrySource })
  @IsOptional()
  @IsEnum(TimesheetEntrySource)
  source?: TimesheetEntrySource;

  @ApiPropertyOptional({ description: 'Mark weekly entries as billable time', default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isBillable?: boolean;

  @ApiPropertyOptional({ description: 'Convenience flag for non-project entries' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isNonProjectTime?: boolean;

  @ApiPropertyOptional({ description: 'Non-project time category', example: 'LEAVE' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nonProjectTimeType?: string;
}

export class StartTimesheetTimerDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  taskId?: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isBillable?: boolean;

  @ApiPropertyOptional({ enum: TimesheetEntrySource })
  @IsOptional()
  @IsEnum(TimesheetEntrySource)
  source?: TimesheetEntrySource;
}

export class StopTimesheetTimerDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional({ description: 'Optional work date for generated entry (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  workDate?: string;

  @ApiPropertyOptional({ enum: TimesheetEntryType })
  @IsOptional()
  @IsEnum(TimesheetEntryType)
  entryType?: TimesheetEntryType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nonProjectTimeType?: string;
}

export class SubmitTimesheetDto {
  @ApiPropertyOptional({
    description: 'Ignored for authenticated requests. Present for backward compatibility.',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

export class ReviewTimesheetDto {
  @ApiPropertyOptional({
    description: 'Ignored for authenticated requests. Present for backward compatibility.',
  })
  @IsOptional()
  @IsUUID()
  approverEmployeeId?: string;

  @ApiProperty({ enum: ['APPROVED', 'REJECTED', 'REVISION_REQUESTED'] })
  @IsIn(['APPROVED', 'REJECTED', 'REVISION_REQUESTED'])
  status: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(800)
  rejectedReason?: string;
}

export class CopyPreviousWeekDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ description: 'Target week start date (YYYY-MM-DD)' })
  @IsDateString()
  weekStartDate: string;
}

export class CreateTimesheetLockPeriodDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsDateString()
  periodStart: string;

  @ApiProperty()
  @IsDateString()
  periodEnd: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isLocked?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  lockedByEmployeeId?: string;
}

export class UpdateTimesheetLockPeriodDto extends PartialType(CreateTimesheetLockPeriodDto) {}

export class CreateTimesheetFavoriteDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional({
    description:
      'Ignored for authenticated requests unless a privileged actor is creating a favorite on behalf of an employee.',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  label: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  taskId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.25)
  defaultHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isBillable?: boolean;

  @ApiPropertyOptional({ enum: TimesheetEntryType })
  @IsOptional()
  @IsEnum(TimesheetEntryType)
  entryType?: TimesheetEntryType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nonProjectTimeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateTimesheetFavoriteDto extends PartialType(CreateTimesheetFavoriteDto) {}

export class TimesheetComplianceQueryDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateTo?: string;
}

export class TimesheetReportQueryDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}
