import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import {
  BreachIncidentStatus,
  ComplianceArea,
  ComplianceFrequency,
  ComplianceRequirementStatus,
  ConsentStatus,
  ConsentType,
  DataRequestStatus,
  DataRequestType,
  InternalAuditSeverity,
  InternalAuditStatus,
  PrivacyAssessmentStatus,
  PrivacyRiskLevel,
} from '@prisma/client';

export const COMPLIANCE_AUDIT_CHECKLIST_STATUSES = ['PENDING', 'IN_PROGRESS', 'COMPLETED'] as const;
export const COMPLIANCE_AUDIT_FINDING_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
] as const;
export const COMPLIANCE_CORRECTIVE_ACTION_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'COMPLETED',
  'VERIFIED',
  'OVERDUE',
] as const;

export class CreateConsentRecordDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ enum: ConsentType })
  @IsEnum(ConsentType)
  consentType: ConsentType;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  purpose: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  source?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional({ enum: ConsentStatus, default: ConsentStatus.GRANTED })
  @IsOptional()
  @IsEnum(ConsentStatus)
  status?: ConsentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateConsentRecordDto extends PartialType(
  OmitType(CreateConsentRecordDto, ['employeeId'] as const)
) {}

export class CreateDataSubjectRequestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiProperty({ enum: DataRequestType })
  @IsEnum(DataRequestType)
  requestType: DataRequestType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  details?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  evidenceUrls?: string[];
}

export class UpdateDataSubjectRequestDto {
  @ApiPropertyOptional({ enum: DataRequestStatus })
  @IsOptional()
  @IsEnum(DataRequestStatus)
  status?: DataRequestStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  resolutionNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedToId?: string;

  @ApiPropertyOptional({
    description:
      'Explicit dual-control confirmation required to complete an irreversible ERASURE request.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  confirmErasure?: boolean;
}

export class CreateDataBreachIncidentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  incidentCode: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: BreachIncidentStatus, default: BreachIncidentStatus.OPEN })
  @IsOptional()
  @IsEnum(BreachIncidentStatus)
  status?: BreachIncidentStatus;

  @ApiPropertyOptional({ enum: PrivacyRiskLevel, default: PrivacyRiskLevel.MEDIUM })
  @IsOptional()
  @IsEnum(PrivacyRiskLevel)
  riskLevel?: PrivacyRiskLevel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  detectedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  affectedRecords?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rootCause?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  mitigationPlan?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remediationStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateDataBreachIncidentDto extends PartialType(CreateDataBreachIncidentDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  reportedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  authorityNotifiedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dataSubjectsNotifiedAt?: string;
}

export class NotifyDataBreachIncidentDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emailRecipients?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  smsRecipients?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  notifyAuthority?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  notifyDataSubjects?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  message?: string;
}

export class CreatePrivacyImpactAssessmentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  assessmentCode: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  processingActivity: string;

  @ApiPropertyOptional({ enum: PrivacyAssessmentStatus, default: PrivacyAssessmentStatus.DRAFT })
  @IsOptional()
  @IsEnum(PrivacyAssessmentStatus)
  status?: PrivacyAssessmentStatus;

  @ApiPropertyOptional({ enum: PrivacyRiskLevel, default: PrivacyRiskLevel.MEDIUM })
  @IsOptional()
  @IsEnum(PrivacyRiskLevel)
  riskLevel?: PrivacyRiskLevel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assessorEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  assessmentDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  reviewDueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  findingsSummary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  recommendations?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  controls?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdatePrivacyImpactAssessmentDto extends PartialType(
  CreatePrivacyImpactAssessmentDto
) {}

export class CreateStatutoryComplianceRequirementDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  complianceCode: string;

  @ApiProperty({ enum: ComplianceArea })
  @IsEnum(ComplianceArea)
  area: ComplianceArea;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: ComplianceFrequency, default: ComplianceFrequency.MONTHLY })
  @IsOptional()
  @IsEnum(ComplianceFrequency)
  frequency?: ComplianceFrequency;

  @ApiPropertyOptional({
    enum: ComplianceRequirementStatus,
    default: ComplianceRequirementStatus.PENDING,
  })
  @IsOptional()
  @IsEnum(ComplianceRequirementStatus)
  status?: ComplianceRequirementStatus;

  @ApiProperty()
  @IsDateString()
  dueDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  nextDueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;

  @ApiPropertyOptional({ default: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  reminderDaysBefore?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  documentUrls?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  referenceNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateStatutoryComplianceRequirementDto extends PartialType(
  OmitType(CreateStatutoryComplianceRequirementDto, ['createdByEmployeeId'] as const)
) {}

export class CompleteStatutoryComplianceRequirementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  completedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  nextDueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  referenceNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  documentUrls?: string[];
}

export class SendStatutoryReminderDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  emailRecipients?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  smsRecipients?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  message?: string;
}

export class ComplianceAuditChecklistItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: COMPLIANCE_AUDIT_CHECKLIST_STATUSES, default: 'PENDING' })
  @IsOptional()
  @IsIn(COMPLIANCE_AUDIT_CHECKLIST_STATUSES)
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  completedAt?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  evidenceUrls?: string[];
}

export class ComplianceAuditFindingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: InternalAuditSeverity, default: InternalAuditSeverity.MEDIUM })
  @IsOptional()
  @IsEnum(InternalAuditSeverity)
  severity?: InternalAuditSeverity;

  @ApiPropertyOptional({ enum: COMPLIANCE_AUDIT_FINDING_STATUSES, default: 'OPEN' })
  @IsOptional()
  @IsIn(COMPLIANCE_AUDIT_FINDING_STATUSES)
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  targetDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  resolvedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  impact?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  evidenceUrls?: string[];
}

export class ComplianceCorrectiveActionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: COMPLIANCE_CORRECTIVE_ACTION_STATUSES, default: 'OPEN' })
  @IsOptional()
  @IsIn(COMPLIANCE_CORRECTIVE_ACTION_STATUSES)
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  completedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  verificationNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  linkedFindingId?: string;
}

export class CreateInternalAuditDto {
  @ApiProperty({ description: 'Unique audit code within the company' })
  @IsString()
  @IsNotEmpty()
  auditCode: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  scope?: string;

  @ApiPropertyOptional({ enum: InternalAuditStatus, default: InternalAuditStatus.PLANNED })
  @IsOptional()
  @IsEnum(InternalAuditStatus)
  status?: InternalAuditStatus;

  @ApiPropertyOptional({ enum: InternalAuditSeverity, default: InternalAuditSeverity.MEDIUM })
  @IsOptional()
  @IsEnum(InternalAuditSeverity)
  severity?: InternalAuditSeverity;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduledDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  findingsSummary?: string;

  @ApiPropertyOptional({ type: [ComplianceAuditChecklistItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ComplianceAuditChecklistItemDto)
  checklistItems?: ComplianceAuditChecklistItemDto[];

  @ApiPropertyOptional({ type: [ComplianceAuditFindingDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ComplianceAuditFindingDto)
  findings?: ComplianceAuditFindingDto[];

  @ApiPropertyOptional({ type: [ComplianceCorrectiveActionDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ComplianceCorrectiveActionDto)
  correctiveActions?: ComplianceCorrectiveActionDto[];

  @ApiPropertyOptional({ type: [ComplianceCorrectiveActionDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ComplianceCorrectiveActionDto)
  actionItems?: ComplianceCorrectiveActionDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  evidenceUrls?: string[];
}

export class UpdateInternalAuditDto extends PartialType(CreateInternalAuditDto) {}

export class ComplianceFiltersDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional({ enum: ConsentType })
  @IsOptional()
  @IsEnum(ConsentType)
  consentType?: ConsentType;

  @ApiPropertyOptional({ enum: DataRequestStatus })
  @IsOptional()
  @IsEnum(DataRequestStatus)
  requestStatus?: DataRequestStatus;

  @ApiPropertyOptional({ enum: InternalAuditStatus })
  @IsOptional()
  @IsEnum(InternalAuditStatus)
  auditStatus?: InternalAuditStatus;

  @ApiPropertyOptional({ enum: ComplianceArea })
  @IsOptional()
  @IsEnum(ComplianceArea)
  area?: ComplianceArea;

  @ApiPropertyOptional({ enum: ComplianceRequirementStatus })
  @IsOptional()
  @IsEnum(ComplianceRequirementStatus)
  requirementStatus?: ComplianceRequirementStatus;

  @ApiPropertyOptional({ enum: BreachIncidentStatus })
  @IsOptional()
  @IsEnum(BreachIncidentStatus)
  breachStatus?: BreachIncidentStatus;

  @ApiPropertyOptional({ enum: PrivacyAssessmentStatus })
  @IsOptional()
  @IsEnum(PrivacyAssessmentStatus)
  privacyAssessmentStatus?: PrivacyAssessmentStatus;

  @ApiPropertyOptional({ enum: PrivacyRiskLevel })
  @IsOptional()
  @IsEnum(PrivacyRiskLevel)
  riskLevel?: PrivacyRiskLevel;
}

export class InternalAuditReportFiltersDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ enum: InternalAuditStatus })
  @IsOptional()
  @IsEnum(InternalAuditStatus)
  status?: InternalAuditStatus;
}
