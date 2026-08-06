import {
  IsString,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsArray,
  ArrayNotEmpty,
  ArrayMaxSize,
  IsDateString,
  IsObject,
  IsEmail,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { FormSubmissionStatus, LetterType } from '@prisma/client';

// ===== Template DTOs =====

export class CreateLetterTemplateDto {
  @IsString()
  name: string;

  @IsEnum(LetterType)
  letterType: LetterType;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  subject?: string;

  @IsString()
  bodyTemplate: string;

  @IsOptional()
  @IsString()
  headerHtml?: string;

  @IsOptional()
  @IsString()
  footerHtml?: string;

  @IsOptional()
  @IsObject()
  placeholders?: Record<string, string>;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresSignature?: boolean;

  @IsOptional()
  @IsString()
  signatoryRole?: string;
}

export class UpdateLetterTemplateDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsEnum(LetterType)
  letterType?: LetterType;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsString()
  bodyTemplate?: string;

  @IsOptional()
  @IsString()
  headerHtml?: string;

  @IsOptional()
  @IsString()
  footerHtml?: string;

  @IsOptional()
  @IsObject()
  placeholders?: Record<string, string>;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresSignature?: boolean;

  @IsOptional()
  @IsString()
  signatoryRole?: string;
}

// ===== Letter Generation DTOs =====

export class GenerateLetterDto {
  @IsString()
  employeeId: string;

  @IsString()
  templateId: string;

  @IsDateString()
  effectiveDate: string;

  @IsOptional()
  @IsObject()
  customPlaceholders?: Record<string, string>;

  @IsOptional()
  @IsString()
  generatedById?: string;
}

export class BulkGenerateLetterDto {
  // Cap the batch size: each id triggers a heavy employee-graph load plus PDF
  // render/virus-scan/upload, so an unbounded array would let one synchronous
  // request exhaust workers and hammer storage/AV.
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  employeeIds: string[];

  @IsString()
  templateId: string;

  @IsDateString()
  effectiveDate: string;

  @IsOptional()
  @IsObject()
  customPlaceholders?: Record<string, string>;

  @IsOptional()
  @IsString()
  generatedById?: string;
}

export class DeliverLetterDto {
  @IsOptional()
  @IsString()
  deliveryMode?: string;

  // EMAIL delivery attaches a PII-laden letter PDF. Reject anything that is not a
  // syntactically valid address; the service additionally restricts the recipient
  // to the subject employee's own on-file work/personal email.
  @IsOptional()
  @IsEmail()
  recipientEmail?: string;
}

export class SignLetterDto {
  @IsOptional()
  @IsString()
  signedById?: string;

  @IsOptional()
  @IsString()
  digitalSignature?: string;
}

export class DraftLetterTemplateDto {
  @IsEnum(LetterType)
  letterType: LetterType;

  @IsString()
  purpose: string;

  @IsOptional()
  @IsString()
  audience?: string;

  @IsOptional()
  @IsString()
  tone?: string;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  placeholders?: string[];

  @IsOptional()
  @IsString()
  instructions?: string;
}

export class DraftFormSchemaDto {
  @IsString()
  formName: string;

  @IsString()
  purpose: string;

  @IsOptional()
  @IsString()
  audience?: string;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @IsString()
  instructions?: string;
}

export class CreateFormTemplateDto {
  @IsString()
  name: string;

  @IsString()
  purpose: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  audience?: string;

  @IsOptional()
  @IsString()
  language?: string;

  @IsObject()
  schema: Record<string, unknown>;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresEmployeeSignature?: boolean;
}

export class UpdateFormTemplateDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  purpose?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  audience?: string;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @IsObject()
  schema?: Record<string, unknown>;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requiresEmployeeSignature?: boolean;
}

export class CreateFormSubmissionDto {
  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsObject()
  answers: Record<string, unknown>;

  @IsOptional()
  @IsString()
  signatureValue?: string;
}

export class ReviewFormSubmissionDto {
  @IsEnum(FormSubmissionStatus)
  status: FormSubmissionStatus;

  @IsOptional()
  @IsString()
  reviewNotes?: string;
}
