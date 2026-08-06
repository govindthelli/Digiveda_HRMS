import {
  IsString,
  IsOptional,
  IsEnum,
  IsNumber,
  IsDateString,
  IsBoolean,
  IsIn,
  IsArray,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { TrainingStatus } from '@prisma/client';

export const TRAINING_SESSION_TYPES = ['ILT', 'VILT', 'WORKSHOP', 'SEMINAR', 'WEBINAR'] as const;
export const TRAINING_LOCATION_TYPES = ['PHYSICAL', 'VIRTUAL', 'HYBRID'] as const;
export const TRAINING_NOMINATION_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'WAITLISTED',
] as const;
export const TRAINING_EFFECTIVENESS = [
  'HIGHLY_EFFECTIVE',
  'EFFECTIVE',
  'SOMEWHAT_EFFECTIVE',
  'NOT_EFFECTIVE',
] as const;

export class CreateTrainingLocationDto {
  @IsString()
  name: string;

  @IsString()
  @IsIn(TRAINING_LOCATION_TYPES)
  locationType: string;

  @IsOptional()
  @IsString()
  venue?: string;

  @IsOptional()
  @IsString()
  meetingUrl?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  capacity?: number;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateTrainingLocationDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  @IsIn(TRAINING_LOCATION_TYPES)
  locationType?: string;

  @IsOptional()
  @IsString()
  venue?: string;

  @IsOptional()
  @IsString()
  meetingUrl?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  capacity?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class CreateTrainingTrainerDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  bio?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  expertise?: string[];

  @IsOptional()
  @IsString()
  phone?: string;
}

export class UpdateTrainingTrainerDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  bio?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  expertise?: string[];

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class CreateTrainingSessionDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @IsString()
  @IsIn(TRAINING_SESSION_TYPES)
  sessionType?: string;

  @IsDateString()
  startDate: string;

  @IsDateString()
  endDate: string;

  @IsOptional()
  @IsString()
  startTime?: string;

  @IsOptional()
  @IsString()
  endTime?: string;

  @IsOptional()
  @IsString()
  @IsIn(TRAINING_LOCATION_TYPES)
  locationType?: string;

  @IsOptional()
  @IsString()
  locationId?: string | null;

  @IsOptional()
  @IsString()
  venue?: string;

  @IsOptional()
  @IsString()
  meetingUrl?: string;

  @IsOptional()
  @IsString()
  trainerName?: string;

  @IsOptional()
  @IsString()
  trainerId?: string;

  @IsOptional()
  @IsString()
  trainerEmail?: string;

  @IsOptional()
  @IsString()
  trainerBio?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxCapacity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  minCapacity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  costPerPerson?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  totalBudget?: number;
}

export class UpdateTrainingSessionDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @IsString()
  @IsIn(TRAINING_SESSION_TYPES)
  sessionType?: string;

  @IsOptional()
  @IsEnum(TrainingStatus)
  status?: TrainingStatus;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsString()
  startTime?: string;

  @IsOptional()
  @IsString()
  endTime?: string;

  @IsOptional()
  @IsString()
  @IsIn(TRAINING_LOCATION_TYPES)
  locationType?: string;

  @IsOptional()
  @IsString()
  locationId?: string | null;

  @IsOptional()
  @IsString()
  venue?: string;

  @IsOptional()
  @IsString()
  meetingUrl?: string;

  @IsOptional()
  @IsString()
  trainerName?: string;

  @IsOptional()
  @IsString()
  trainerId?: string | null;

  @IsOptional()
  @IsString()
  trainerEmail?: string;

  @IsOptional()
  @IsString()
  trainerBio?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxCapacity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  minCapacity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  costPerPerson?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  totalBudget?: number;
}

export class NominateEmployeeDto {
  @IsString()
  employeeId: string;

  @IsString()
  sessionId: string;

  @IsOptional()
  @IsString()
  nominatedById?: string;
}

export class UpdateNominationDto {
  @IsOptional()
  @IsString()
  @IsIn(TRAINING_NOMINATION_STATUSES)
  status?: string;

  @IsOptional()
  @IsString()
  approvedById?: string;

  @IsOptional()
  @IsString()
  rejectionReason?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  attended?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  feedbackRating?: number;

  @IsOptional()
  @IsString()
  feedbackText?: string;

  @IsOptional()
  @IsString()
  @IsIn(TRAINING_EFFECTIVENESS)
  effectiveness?: string;
}

export class MarkTrainingAttendanceDto {
  @IsDateString()
  attendanceDate: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  attended: boolean;

  @IsOptional()
  @IsString()
  markedById?: string;

  @IsOptional()
  @IsDateString()
  checkInAt?: string;

  @IsOptional()
  @IsDateString()
  checkOutAt?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
