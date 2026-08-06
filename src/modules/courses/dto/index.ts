import {
  ArrayNotEmpty,
  IsString,
  IsOptional,
  IsEnum,
  IsNumber,
  IsBoolean,
  IsArray,
  IsInt,
  Min,
  Max,
  IsObject,
  ArrayUnique,
  IsIn,
  ValidateNested,
  Matches,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CourseType, CourseStatus, DifficultyLevel, EnrollmentStatus } from '@prisma/client';

export const COURSE_MODULE_CONTENT_TYPES = [
  'SCORM',
  'VIDEO',
  'DOCUMENT',
  'HTML',
  'QUIZ',
  'ASSIGNMENT',
  'CERTIFICATE_TEMPLATE',
] as const;
export type CourseModuleContentType = (typeof COURSE_MODULE_CONTENT_TYPES)[number];

export class CreateCourseDto {
  @IsString()
  title: string;

  @IsString()
  code: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsEnum(CourseType)
  courseType: CourseType;

  @IsOptional()
  @IsEnum(DifficultyLevel)
  difficultyLevel?: DifficultyLevel;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  durationMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  creditHours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  cost?: number;

  @IsOptional()
  @IsString()
  contentUrl?: string;

  @IsOptional()
  @IsString()
  syllabus?: string;

  @IsOptional()
  @IsString()
  instructorName?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxEnrollments?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMandatory?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  validityDays?: number;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  prerequisites?: string[];

  @IsOptional()
  @IsString()
  thumbnail?: string;
}

export class UpdateCourseDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(CourseType)
  courseType?: CourseType;

  @IsOptional()
  @IsEnum(CourseStatus)
  status?: CourseStatus;

  @IsOptional()
  @IsEnum(DifficultyLevel)
  difficultyLevel?: DifficultyLevel;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  durationMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  creditHours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  cost?: number;

  @IsOptional()
  @IsString()
  contentUrl?: string;

  @IsOptional()
  @IsString()
  syllabus?: string;

  @IsOptional()
  @IsString()
  instructorName?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMandatory?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxEnrollments?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  validityDays?: number;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  prerequisites?: string[];

  @IsOptional()
  @IsString()
  thumbnail?: string;
}

export class CreateCourseModuleDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsString()
  contentUrl?: string;

  @IsOptional()
  @IsIn(COURSE_MODULE_CONTENT_TYPES)
  contentType?: CourseModuleContentType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  durationMinutes?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMandatory?: boolean;
}

export class EnrollCourseDto {
  @IsString()
  employeeId: string;

  @IsString()
  courseId: string;
}

export class UpdateEnrollmentDto {
  @IsOptional()
  @IsEnum(EnrollmentStatus)
  status?: EnrollmentStatus;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  progressPercent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  timeSpentMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  score?: number;

  @IsOptional()
  @IsString()
  grade?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  rating?: number;

  @IsOptional()
  @IsString()
  feedbackText?: string;
}

export class CreateQuizDto {
  @IsString()
  courseId: string;

  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  passingScore?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  timeLimitMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxAttempts?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  shuffleQuestions?: boolean;
}

export class CreateQuizQuestionDto {
  @IsString()
  questionText: string;

  @IsOptional()
  @IsString()
  questionType?: string;

  @IsOptional()
  @IsArray()
  options?: any[];

  @IsOptional()
  @IsString()
  correctAnswer?: string;

  @IsOptional()
  @IsString()
  explanation?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  points?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class FilterCoursesDto {
  @IsOptional()
  @IsEnum(CourseType)
  courseType?: CourseType;

  @IsOptional()
  @IsEnum(CourseStatus)
  status?: CourseStatus;

  @IsOptional()
  @IsEnum(DifficultyLevel)
  difficultyLevel?: DifficultyLevel;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;
}

export class CreateAssignmentDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  instructions?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  dueInDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  maxScore?: number;

  @IsOptional()
  @IsString()
  @IsIn(['TEXT', 'FILE', 'LINK', 'MIXED'])
  submissionType?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowLateSubmissions?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  attachments?: string[];
}

/**
 * A certificate background image may ONLY be supplied as:
 *  - a base64 data URI restricted to PNG/JPEG (rendered directly), OR
 *  - an http(s) URL (fetched at render time through the SSRF-guarded outbound util), OR
 *  - a server-managed relative asset path inside the upload sandbox (no scheme, no
 *    leading slash, no `..`; resolved + verified to stay within the sandbox root).
 *
 * Absolute or traversal filesystem paths are rejected to prevent local file
 * disclosure (SEC-025).
 */
export const CERTIFICATE_BACKGROUND_URL_REGEX =
  /^(?:data:image\/(?:png|jpe?g);base64,[A-Za-z0-9+/=\s]+|https?:\/\/[^\s]+|(?!\.\.?(?:\/|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9._-]+)*)$/;

export class CertificateDesignDto {
  @IsString()
  templateName: string;

  @IsOptional()
  @IsString()
  headerText?: string;

  @IsOptional()
  @IsString()
  footerText?: string;

  @IsOptional()
  @IsString()
  @Matches(CERTIFICATE_BACKGROUND_URL_REGEX, {
    message:
      'backgroundUrl must be a PNG/JPEG data URI, an http(s) URL, or a relative asset path (no absolute or traversal filesystem paths)',
  })
  backgroundUrl?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  signatories?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  fields?: string[];

  @IsOptional()
  @IsObject()
  style?: Record<string, unknown>;
}

export class QuizAnswerSubmissionDto {
  @IsString()
  questionId: string;

  @IsOptional()
  answer?: unknown;
}

export class SubmitQuizAttemptDto {
  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => QuizAnswerSubmissionDto)
  answers: QuizAnswerSubmissionDto[];
}

export class SubmitAssignmentDto {
  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsOptional()
  @IsString()
  submissionText?: string;

  @IsOptional()
  @IsString()
  submissionUrl?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  attachments?: string[];
}

export class GradeAssignmentSubmissionDto {
  @IsOptional()
  @IsString()
  gradedById?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100000)
  score: number;

  @IsOptional()
  @IsString()
  feedback?: string;

  @IsOptional()
  @IsString()
  @IsIn(['GRADED', 'RETURNED'])
  status?: string;
}

export class UpdateModuleProgressDto {
  @IsOptional()
  @IsString()
  @IsIn(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'])
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  progressPercent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  timeSpentMinutes?: number;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class ScormSetValueDto {
  @IsString()
  key: string;

  @IsString()
  value: string;
}

export class ScormCommitDto {
  @IsObject()
  data: Record<string, string>;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sessionTimeSeconds?: number;
}
