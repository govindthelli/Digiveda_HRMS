import {
  IsString,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsArray,
  IsUUID,
  IsNumber,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { FeedbackType } from '@prisma/client';

export class CreateFeedbackDto {
  // requestedById is intentionally NOT part of the public create DTO. It is set
  // server-side only by the requestFeedback flow; accepting it from a caller would
  // let them forge a feedback record as if it were a response to a request they
  // never made (CWE-915 mass assignment).
  @IsOptional()
  @IsUUID()
  fromEmployeeId?: string;

  @IsUUID()
  toEmployeeId: string;

  @IsEnum(FeedbackType)
  type: FeedbackType;

  @IsOptional()
  @IsString()
  title?: string;

  @IsString()
  content: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isAnonymous?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPrivate?: boolean;
}

export class RequestFeedbackDto {
  @IsUUID()
  fromEmployeeId: string;

  @IsOptional()
  @IsEnum(FeedbackType)
  type?: FeedbackType;

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  message?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

export class FeedbackSuggestionDto {
  @IsOptional()
  @IsEnum(FeedbackType)
  type?: FeedbackType;

  @IsOptional()
  @IsUUID()
  toEmployeeId?: string;

  @IsOptional()
  @IsString()
  context?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  focusTags?: string[];
}

export class CreateFeedbackTagDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;
}

export class UpdateFeedbackTagDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class CreateFeedbackAttachmentDto {
  @IsString()
  fileName: string;

  @IsString()
  fileUrl: string;

  @IsOptional()
  @IsString()
  fileType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  fileSize?: number;

  @IsOptional()
  @IsString()
  notes?: string;
}
