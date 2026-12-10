import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  IsArray,
  IsString,
  IsOptional,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsDateString,
  IsUUID,
  IsObject,
  IsInt,
  Min,
  Max,
  ValidateNested,
} from 'class-validator';
import {
  OnboardingStatus,
  JoiningStatus,
  TaskStatus,
  MilestoneType,
  MilestoneStatus,
  OnboardingNdaStatus,
  SafetyTrainingStatus,
  WelcomeKitStatus,
  ProvisioningAccountType,
  ProvisioningRequestStatus,
  OnboardingOfficeTourMode,
  OnboardingOfficeTourStatus,
  OnboardingLearningModuleStatus,
  OnboardingMeetGreetMode,
  OnboardingMeetGreetStatus,
} from '@prisma/client';

export class UpsertNdaWorkflowDto {
  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ndaVersion?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  documentUrl?: string;

  @ApiPropertyOptional({ enum: OnboardingNdaStatus })
  @IsOptional()
  @IsEnum(OnboardingNdaStatus)
  status?: OnboardingNdaStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class AcceptNdaWorkflowDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isAccepted?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  acceptedByName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  acceptedByEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateSafetyTrainingDto {
  @ApiProperty()
  @IsString()
  trainingCode: string;

  @ApiProperty()
  @IsString()
  trainingName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  provider?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  required?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ enum: SafetyTrainingStatus })
  @IsOptional()
  @IsEnum(SafetyTrainingStatus)
  status?: SafetyTrainingStatus;
}

export class CompleteSafetyTrainingDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  score?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  certificateUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  completionMeta?: Record<string, unknown>;
}

export class CreateWelcomeKitDto {
  @ApiProperty()
  @IsString()
  kitCode: string;

  @ApiProperty()
  @IsString()
  kitName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  inventoryReference?: string;

  @ApiPropertyOptional({ enum: WelcomeKitStatus })
  @IsOptional()
  @IsEnum(WelcomeKitStatus)
  status?: WelcomeKitStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  carrier?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  trackingNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateWelcomeKitStatusDto {
  @ApiProperty({ enum: WelcomeKitStatus })
  @IsEnum(WelcomeKitStatus)
  status: WelcomeKitStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  carrier?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  trackingNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  acknowledgedByName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateOfficeTourDto {
  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional({ enum: OnboardingOfficeTourMode })
  @IsOptional()
  @IsEnum(OnboardingOfficeTourMode)
  mode?: OnboardingOfficeTourMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  meetingLink?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ enum: OnboardingOfficeTourStatus })
  @IsOptional()
  @IsEnum(OnboardingOfficeTourStatus)
  status?: OnboardingOfficeTourStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateOfficeTourDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ enum: OnboardingOfficeTourMode })
  @IsOptional()
  @IsEnum(OnboardingOfficeTourMode)
  mode?: OnboardingOfficeTourMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  meetingLink?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ enum: OnboardingOfficeTourStatus })
  @IsOptional()
  @IsEnum(OnboardingOfficeTourStatus)
  status?: OnboardingOfficeTourStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CompleteOfficeTourDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  completedByName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateLearningModuleDto {
  @ApiProperty()
  @IsString()
  moduleCode: string;

  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  provider?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  url?: string;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  durationMinutes?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  required?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ enum: OnboardingLearningModuleStatus })
  @IsOptional()
  @IsEnum(OnboardingLearningModuleStatus)
  status?: OnboardingLearningModuleStatus;
}

export class UpdateLearningModuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  provider?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  url?: string;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  durationMinutes?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  required?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ enum: OnboardingLearningModuleStatus })
  @IsOptional()
  @IsEnum(OnboardingLearningModuleStatus)
  status?: OnboardingLearningModuleStatus;
}

export class CompleteLearningModuleDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  score?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  certificateUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  completionMeta?: Record<string, unknown>;
}

export class CreateMeetGreetDto {
  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  withEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  withName?: string;

  @ApiPropertyOptional({ enum: OnboardingMeetGreetMode })
  @IsOptional()
  @IsEnum(OnboardingMeetGreetMode)
  mode?: OnboardingMeetGreetMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  meetingLink?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ enum: OnboardingMeetGreetStatus })
  @IsOptional()
  @IsEnum(OnboardingMeetGreetStatus)
  status?: OnboardingMeetGreetStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateMeetGreetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  withEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  withName?: string;

  @ApiPropertyOptional({ enum: OnboardingMeetGreetMode })
  @IsOptional()
  @IsEnum(OnboardingMeetGreetMode)
  mode?: OnboardingMeetGreetMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  meetingLink?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ enum: OnboardingMeetGreetStatus })
  @IsOptional()
  @IsEnum(OnboardingMeetGreetStatus)
  status?: OnboardingMeetGreetStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CompleteMeetGreetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateProvisioningRequestDto {
  @ApiProperty({ enum: ProvisioningAccountType })
  @IsEnum(ProvisioningAccountType)
  accountType: ProvisioningAccountType;

  @ApiProperty()
  @IsString()
  systemName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accessLevel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  externalRequestId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  automationPayload?: Record<string, unknown>;
}

export class UpdateProvisioningRequestStatusDto {
  @ApiProperty({ enum: ProvisioningRequestStatus })
  @IsEnum(ProvisioningRequestStatus)
  status: ProvisioningRequestStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  externalRequestId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  failureReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  automationResult?: Record<string, unknown>;
}

export class RunProvisioningAutomationDto {
  @ApiProperty({ type: [CreateProvisioningRequestDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateProvisioningRequestDto)
  requests: CreateProvisioningRequestDto[];
}

export class StartOnboardingDayOneDto {
  @ApiPropertyOptional({ type: UpsertNdaWorkflowDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpsertNdaWorkflowDto)
  nda?: UpsertNdaWorkflowDto;

  @ApiPropertyOptional({ type: [CreateSafetyTrainingDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSafetyTrainingDto)
  safetyTrainings?: CreateSafetyTrainingDto[];

  @ApiPropertyOptional({ type: [CreateWelcomeKitDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateWelcomeKitDto)
  welcomeKits?: CreateWelcomeKitDto[];

  @ApiPropertyOptional({ type: [CreateProvisioningRequestDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateProvisioningRequestDto)
  provisioningRequests?: CreateProvisioningRequestDto[];
}

export class CreatePreBoardingPortalTokenDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 90, default: 14 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  expiresInDays?: number;
}

export class StartOnboardingDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ type: StartOnboardingDayOneDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => StartOnboardingDayOneDto)
  dayOne?: StartOnboardingDayOneDto;
}

export class UpdateJoiningDto {
  @ApiPropertyOptional({ enum: JoiningStatus })
  @IsOptional()
  @IsEnum(JoiningStatus)
  joiningStatus?: JoiningStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpdateOnboardingDto {
  @ApiPropertyOptional({ enum: OnboardingStatus })
  @IsOptional()
  @IsEnum(OnboardingStatus)
  status?: OnboardingStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateOnboardingTaskDto {
  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assigneeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  completedById?: string;
}

export class SubmitDocumentDto {
  @ApiProperty()
  @IsString()
  documentType: string;

  @ApiProperty()
  @IsString()
  documentName: string;

  @ApiProperty()
  @IsString()
  fileName: string;

  @ApiProperty()
  @IsString()
  fileUrl: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isRequired?: boolean;
}

export class VerifyDocumentDto {
  @ApiProperty()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  verified: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;
}

export class AssignBuddyDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @IsUUID()
  buddyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class AcknowledgePolicyDto {
  @ApiProperty()
  @IsString()
  policyName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  policyVersion?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isAccepted?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class SubmitOnboardingFormDto {
  @ApiProperty()
  @IsString()
  formType: string;

  @ApiProperty({ description: 'JSON payload of form responses' })
  @IsObject()
  formData: Record<string, unknown>;
}

export class ApproveOnboardingFormDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isApproved?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;
}

export class SendReminderDto {
  @ApiPropertyOptional({ default: 'EMAIL', description: 'EMAIL | SMS | BOTH' })
  @IsOptional()
  @IsString()
  channel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  message?: string;
}

export class EscalateOverdueDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  escalatedToId?: string;
}

export class UpsertOnboardingMilestoneDto {
  @ApiProperty({ enum: MilestoneType })
  @IsEnum(MilestoneType)
  milestoneType: MilestoneType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  targetDate?: string;

  @ApiPropertyOptional({ enum: MilestoneStatus })
  @IsOptional()
  @IsEnum(MilestoneStatus)
  status?: MilestoneStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  goalSetting?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  checkInDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  checkInNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  progressReview?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  earlyFeedback?: string;
}

export class SubmitOnboardingFeedbackDto {
  @ApiPropertyOptional({ enum: MilestoneType })
  @IsOptional()
  @IsEnum(MilestoneType)
  milestoneType?: MilestoneType;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}
