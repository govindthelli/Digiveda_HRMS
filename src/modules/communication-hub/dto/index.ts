import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  AnnouncementAudienceScope,
  AnnouncementType,
  MessageThreadType,
  NewsletterStatus,
  ThreadVisibility,
} from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class MediaAttachmentDto {
  @ApiProperty()
  @IsString()
  @MaxLength(160)
  fileName: string;

  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  fileUrl: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  mimeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  fileSizeBytes?: number;
}

export class CreateAnnouncementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(160)
  title: string;

  @ApiProperty()
  @IsString()
  content: string;

  @ApiPropertyOptional({ enum: AnnouncementType })
  @IsOptional()
  @IsEnum(AnnouncementType)
  type?: AnnouncementType;

  @ApiPropertyOptional({ enum: AnnouncementAudienceScope })
  @IsOptional()
  @IsEnum(AnnouncementAudienceScope)
  audienceScope?: AnnouncementAudienceScope;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  boardCategory?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPinned?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublished?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  targetGroups?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Target departments by id' })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  targetDepartmentIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Target locations by id' })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  targetLocationIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Target employees by id' })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  targetEmployeeIds?: string[];

  @ApiPropertyOptional({ type: [MediaAttachmentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MediaAttachmentDto)
  mediaAttachments?: MediaAttachmentDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresAcknowledgement?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class UpdateAnnouncementDto extends PartialType(CreateAnnouncementDto) {}

export class ArchiveAnnouncementDto {
  @ApiProperty()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isArchived: boolean;
}

export class MarkAnnouncementReadDto {}

export class AcknowledgeAnnouncementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class CreateNewsletterTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(240)
  description?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(180)
  subjectTemplate: string;

  @ApiProperty()
  @IsString()
  contentTemplate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class UpdateNewsletterTemplateDto extends PartialType(CreateNewsletterTemplateDto) {}

export class CreateNewsletterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(160)
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(180)
  subject?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  content?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({ enum: NewsletterStatus })
  @IsOptional()
  @IsEnum(NewsletterStatus)
  status?: NewsletterStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  recipientGroups?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  recipientDepartmentIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  recipientLocationIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  recipientEmployeeIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class UpdateNewsletterDto extends PartialType(CreateNewsletterDto) {}

export class MarkNewsletterOpenDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  source?: string;
}

export class CreateThreadDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  subject?: string;

  @ApiPropertyOptional({ enum: ThreadVisibility })
  @IsOptional()
  @IsEnum(ThreadVisibility)
  visibility?: ThreadVisibility;

  @ApiPropertyOptional({ enum: MessageThreadType })
  @IsOptional()
  @IsEnum(MessageThreadType)
  threadType?: MessageThreadType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  participantEmployeeIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdByEmployeeId?: string;
}

export class ThreadMessageAttachmentDto {
  @ApiProperty()
  @IsString()
  @MaxLength(160)
  fileName: string;

  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  fileUrl: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fileType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  fileSizeBytes?: number;
}

export class CreateThreadMessageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  content?: string;

  @ApiPropertyOptional({ type: [ThreadMessageAttachmentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ThreadMessageAttachmentDto)
  attachments?: ThreadMessageAttachmentDto[];
}
