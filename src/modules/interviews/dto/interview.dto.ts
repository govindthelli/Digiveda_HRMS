import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsObject,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { InterviewRecommendation, InterviewStatus } from '@prisma/client';

export class CreateInterviewDto {
  @IsUUID()
  applicationId: string;

  @IsString()
  round: string;

  @IsDateString()
  scheduledAt: string;

  @Type(() => Number)
  @IsNumber()
  @Min(15)
  @Max(480)
  @IsOptional()
  durationMinutes?: number;

  @IsString()
  @IsOptional()
  location?: string;

  @IsString()
  @IsOptional()
  meetingLink?: string;

  @IsString()
  @IsOptional()
  videoProvider?: string;

  @IsUUID()
  interviewerId: string;

  @IsArray()
  @IsUUID(undefined, { each: true })
  @IsOptional()
  panelInterviewerIds?: string[];

  @IsObject()
  @IsOptional()
  rubric?: Record<string, unknown>;

  @IsString()
  @IsOptional()
  roomName?: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  selfScheduleEnabled?: boolean;
}

export class UpdateInterviewDto {
  @IsDateString()
  @IsOptional()
  scheduledAt?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(15)
  @Max(480)
  @IsOptional()
  durationMinutes?: number;

  @IsString()
  @IsOptional()
  location?: string;

  @IsString()
  @IsOptional()
  meetingLink?: string;

  @IsUUID()
  @IsOptional()
  interviewerId?: string;

  @IsString()
  @IsOptional()
  videoProvider?: string;

  @IsArray()
  @IsUUID(undefined, { each: true })
  @IsOptional()
  panelInterviewerIds?: string[];

  @IsObject()
  @IsOptional()
  rubric?: Record<string, unknown>;

  @IsString()
  @IsOptional()
  roomName?: string;

  @IsString()
  @IsOptional()
  recordingUrl?: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  selfScheduleEnabled?: boolean;
}

export class SubmitFeedbackDto {
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  rating: number;

  @IsEnum(InterviewRecommendation)
  recommendation: InterviewRecommendation;

  @IsString()
  feedback: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  strengths?: string[];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  weaknesses?: string[];

  @IsObject()
  @IsOptional()
  scorecard?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  competencyRatings?: Record<string, unknown>;
}

export class FilterInterviewsDto {
  @IsUUID()
  @IsOptional()
  applicationId?: string;

  @IsUUID()
  @IsOptional()
  interviewerId?: string;

  @IsEnum(InterviewStatus)
  @IsOptional()
  status?: InterviewStatus;

  @IsDateString()
  @IsOptional()
  fromDate?: string;

  @IsDateString()
  @IsOptional()
  toDate?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number;
}

export class SelfScheduleInterviewDto {
  @IsString()
  token: string;

  @IsDateString()
  scheduledAt: string;

  @Type(() => Number)
  @IsNumber()
  @Min(15)
  @Max(480)
  @IsOptional()
  durationMinutes?: number;

  @IsString()
  @IsOptional()
  location?: string;

  @IsString()
  @IsOptional()
  meetingLink?: string;
}

export class RescheduleInterviewDto {
  @IsDateString()
  scheduledAt: string;

  @IsString()
  @IsOptional()
  remarks?: string;
}

export class SetTrainingStatusDto {
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  verified: boolean;
}

/** Sends a sample interview notification to a single inbox (SMTP smoke test). */
export class SendInterviewTestEmailDto {
  @IsEmail()
  recipientEmail: string;

  @IsUUID()
  @IsOptional()
  interviewId?: string;

  @IsString()
  @IsOptional()
  @IsIn([
    'interview-scheduled',
    'interview-rescheduled',
    'interview-cancelled',
    'interview-reminder',
  ])
  emailTemplate?: string;
}
