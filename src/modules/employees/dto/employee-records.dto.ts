import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsIn,
  IsEnum,
  IsBoolean,
  IsNumber,
  IsEmail,
  IsObject,
  IsInt,
  IsDate,
  IsLatitude,
  IsLongitude,
  Min,
  Max,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DataVerificationStatus, EmployeeVerificationType } from '@prisma/client';

const ADDRESS_TYPES = ['CURRENT', 'PERMANENT', 'CORRESPONDENCE'] as const;
const DOCUMENT_TYPES = [
  'PAN_CARD',
  'AADHAR_CARD',
  'PASSPORT',
  'DRIVING_LICENSE',
  'VOTER_ID',
  'WORK_PERMIT',
  'VISA',
  'OTHER',
] as const;
const ACCOUNT_TYPES = ['SAVINGS', 'CURRENT', 'SALARY'] as const;
const RELATIONSHIPS = [
  'SPOUSE',
  'FATHER',
  'MOTHER',
  'SON',
  'DAUGHTER',
  'BROTHER',
  'SISTER',
  'GUARDIAN',
  'OTHER',
] as const;
const GENDERS = ['MALE', 'FEMALE', 'OTHER'] as const;

// ---------------------------------------------------------------------------
// Address
// ---------------------------------------------------------------------------
export class UpsertEmployeeAddressDto {
  @ApiProperty({ enum: ADDRESS_TYPES })
  @IsIn(ADDRESS_TYPES)
  type: (typeof ADDRESS_TYPES)[number];

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  addressLine1: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(255)
  addressLine2?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  state: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(100)
  country?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  pincode: string;

  @ApiPropertyOptional()
  @IsLatitude()
  @IsOptional()
  latitude?: number;

  @ApiPropertyOptional()
  @IsLongitude()
  @IsOptional()
  longitude?: number;

  @ApiPropertyOptional({ enum: DataVerificationStatus })
  @IsEnum(DataVerificationStatus)
  @IsOptional()
  verificationStatus?: DataVerificationStatus;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(500)
  changeReason?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  addressId?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isCurrent?: boolean;
}

// ---------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------
export class CreateEmployeeDocumentDto {
  @ApiProperty({ enum: DOCUMENT_TYPES })
  @IsIn(DOCUMENT_TYPES)
  documentType: (typeof DOCUMENT_TYPES)[number];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  documentNumber?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  documentName?: string;

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  issuedDate?: Date;

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  expiryDate?: Date;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  filePath?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  verificationSource?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  verificationReference?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  verificationRemarks?: string;

  @ApiPropertyOptional({ type: Object })
  @IsObject()
  @IsOptional()
  documentMetadata?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  expiryAlertEnabled?: boolean;
}

export class UpdateEmployeeDocumentDto {
  @ApiPropertyOptional({ enum: DOCUMENT_TYPES })
  @IsIn(DOCUMENT_TYPES)
  @IsOptional()
  documentType?: (typeof DOCUMENT_TYPES)[number];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  documentNumber?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  documentName?: string;

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  issuedDate?: Date;

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  expiryDate?: Date;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  filePath?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  verificationSource?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  verificationReference?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  verificationRemarks?: string;

  @ApiPropertyOptional({ type: Object })
  @IsObject()
  @IsOptional()
  documentMetadata?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  expiryAlertEnabled?: boolean;
}

// ---------------------------------------------------------------------------
// Bank account
// ---------------------------------------------------------------------------
export class CreateEmployeeBankAccountDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  bankName: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(100)
  branchName?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(34)
  accountNumber: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  ifscCode: string;

  @ApiPropertyOptional({ enum: ACCOUNT_TYPES })
  @IsIn(ACCOUNT_TYPES)
  @IsOptional()
  accountType?: (typeof ACCOUNT_TYPES)[number];

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isPrimary?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(20)
  swiftCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(34)
  iban?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(100)
  bankCountry?: string;
}

export class UpdateEmployeeBankAccountDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(100)
  bankName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(100)
  branchName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(34)
  accountNumber?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(20)
  ifscCode?: string;

  @ApiPropertyOptional({ enum: ACCOUNT_TYPES })
  @IsIn(ACCOUNT_TYPES)
  @IsOptional()
  accountType?: (typeof ACCOUNT_TYPES)[number];

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isPrimary?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(20)
  swiftCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(34)
  iban?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(100)
  bankCountry?: string;
}

// ---------------------------------------------------------------------------
// Family member
// ---------------------------------------------------------------------------
export class CreateEmployeeFamilyMemberDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @ApiProperty({ enum: RELATIONSHIPS })
  @IsIn(RELATIONSHIPS)
  relationship: (typeof RELATIONSHIPS)[number];

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  dateOfBirth?: Date;

  @ApiPropertyOptional({ enum: GENDERS })
  @IsIn(GENDERS)
  @IsOptional()
  gender?: (typeof GENDERS)[number];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(20)
  mobileNumber?: string;

  @ApiPropertyOptional()
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isEmergencyContact?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isDependent?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isNominee?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  nomineePercentage?: number;
}

export class UpdateEmployeeFamilyMemberDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ enum: RELATIONSHIPS })
  @IsIn(RELATIONSHIPS)
  @IsOptional()
  relationship?: (typeof RELATIONSHIPS)[number];

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  dateOfBirth?: Date;

  @ApiPropertyOptional({ enum: GENDERS })
  @IsIn(GENDERS)
  @IsOptional()
  gender?: (typeof GENDERS)[number];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(20)
  mobileNumber?: string;

  @ApiPropertyOptional()
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isEmergencyContact?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isDependent?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isNominee?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  nomineePercentage?: number;
}

// ---------------------------------------------------------------------------
// Education
// ---------------------------------------------------------------------------
export class CreateEmployeeEducationDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  qualificationType?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  degree: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  institution: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(150)
  fieldOfStudy?: string;

  @ApiPropertyOptional({ minimum: 1900, maximum: 2100 })
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  @IsOptional()
  startYear?: number;

  @ApiPropertyOptional({ minimum: 1900, maximum: 2100 })
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  @IsOptional()
  endYear?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  grade?: string;

  @ApiPropertyOptional({ enum: DataVerificationStatus })
  @IsEnum(DataVerificationStatus)
  @IsOptional()
  verificationStatus?: DataVerificationStatus;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isVerified?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  documentPath?: string;
}

export class UpdateEmployeeEducationDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  qualificationType?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(150)
  degree?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(200)
  institution?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(150)
  fieldOfStudy?: string;

  @ApiPropertyOptional({ minimum: 1900, maximum: 2100 })
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  @IsOptional()
  startYear?: number;

  @ApiPropertyOptional({ minimum: 1900, maximum: 2100 })
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  @IsOptional()
  endYear?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  grade?: string;

  @ApiPropertyOptional({ enum: DataVerificationStatus })
  @IsEnum(DataVerificationStatus)
  @IsOptional()
  verificationStatus?: DataVerificationStatus;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isVerified?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  documentPath?: string;
}

// ---------------------------------------------------------------------------
// Experience
// ---------------------------------------------------------------------------
export class CreateEmployeeExperienceDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  companyName: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  designation: string;

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  startDate?: Date;

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  endDate?: Date;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  location?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  referenceName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  referenceContact?: string;

  @ApiPropertyOptional()
  @IsEmail()
  @IsOptional()
  referenceEmail?: string;

  @ApiPropertyOptional({ enum: DataVerificationStatus })
  @IsEnum(DataVerificationStatus)
  @IsOptional()
  backgroundVerificationStatus?: DataVerificationStatus;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isCurrentJob?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  documentPath?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  experienceLetterPath?: string;
}

export class UpdateEmployeeExperienceDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(200)
  companyName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(150)
  designation?: string;

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  startDate?: Date;

  @ApiPropertyOptional()
  @IsDate()
  @Type(() => Date)
  @IsOptional()
  endDate?: Date;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  location?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  referenceName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  referenceContact?: string;

  @ApiPropertyOptional()
  @IsEmail()
  @IsOptional()
  referenceEmail?: string;

  @ApiPropertyOptional({ enum: DataVerificationStatus })
  @IsEnum(DataVerificationStatus)
  @IsOptional()
  backgroundVerificationStatus?: DataVerificationStatus;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isCurrentJob?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  documentPath?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  experienceLetterPath?: string;
}

// ---------------------------------------------------------------------------
// Verification event
// ---------------------------------------------------------------------------
export class RecordEmployeeVerificationDto {
  @ApiProperty({ enum: EmployeeVerificationType })
  @IsEnum(EmployeeVerificationType)
  verificationType: EmployeeVerificationType;

  @ApiPropertyOptional({ enum: DataVerificationStatus })
  @IsEnum(DataVerificationStatus)
  @IsOptional()
  status?: DataVerificationStatus;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  score?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  referenceId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({ type: Object })
  @IsObject()
  @IsOptional()
  payload?: Record<string, unknown>;
}
