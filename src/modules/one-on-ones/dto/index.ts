import {
  IsString,
  IsOptional,
  IsDateString,
  IsBoolean,
  IsNumber,
  IsArray,
  IsUUID,
  IsEnum,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { OneOnOneTalkingPointSource } from '@prisma/client';

export class CreateMeetingDto {
  @IsString()
  employeeId: string;

  @IsOptional()
  @IsString()
  title?: string;

  @IsDateString()
  scheduledAt: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  duration?: number;

  @IsOptional()
  @IsString()
  location?: string;

  @IsOptional()
  @IsString()
  meetingLink?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isRecurring?: boolean;

  @IsOptional()
  @IsString()
  recurringPattern?: string;

  @IsOptional()
  @IsString()
  agenda?: string;

  @IsOptional()
  @IsString()
  agendaTemplate?: string;

  @IsOptional()
  @IsUUID()
  agendaTemplateId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  talkingPoints?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  goalsDiscussed?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  feedbackTopics?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  feedbackIds?: string[];
}

export class UpdateMeetingDto {
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  duration?: number;

  @IsOptional()
  @IsString()
  location?: string;

  @IsOptional()
  @IsString()
  agenda?: string;

  @IsOptional()
  @IsString()
  meetingLink?: string;

  @IsOptional()
  @IsString()
  privateNotes?: string;

  @IsOptional()
  @IsString()
  sharedNotes?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isCompleted?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isCancelled?: boolean;

  @IsOptional()
  @IsString()
  cancelReason?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  goalsDiscussed?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  feedbackTopics?: string[];
}

export class CreateActionItemDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsString()
  assignedTo: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;
}

export class CreateAgendaTemplateDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsArray()
  sections: Array<Record<string, unknown> | string>;

  @IsOptional()
  @IsArray()
  talkingPoints?: Array<Record<string, unknown> | string>;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class AddTalkingPointDto {
  @IsOptional()
  @IsEnum(OneOnOneTalkingPointSource)
  sourceType?: OneOnOneTalkingPointSource;

  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  details?: string;

  @IsOptional()
  @IsUUID()
  feedbackId?: string;

  @IsOptional()
  @IsUUID()
  goalId?: string;
}

export class UpdateTalkingPointDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  details?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDiscussed?: boolean;
}

export class LinkFeedbackDiscussionDto {
  @IsUUID()
  feedbackId: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
