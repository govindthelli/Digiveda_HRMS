import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsUUID,
  MaxLength,
  IsEmail,
  IsEnum,
  IsDateString,
  IsBoolean,
  MinLength,
  IsObject,
  IsArray,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  EmploymentType,
  EmploymentStatus,
  Gender,
  MaritalStatus,
  WorkMode,
  DataVerificationStatus,
  CareerTrack,
  EmployeeDirectoryVisibility,
} from '@prisma/client';

export class CreateEmployeeDto {
  @ApiPropertyOptional({
    example: 'ACME-2026-0001',
    description:
      'Unique employee code. Leave empty to auto-generate based on employee code pattern.',
  })
  @IsString()
  @IsOptional()
  @MaxLength(20)
  employeeCode?: string;

  @ApiProperty({ example: 'John', description: 'First name' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  firstName: string;

  @ApiPropertyOptional({ example: 'William', description: 'Middle name' })
  @IsString()
  @IsOptional()
  @MaxLength(50)
  middleName?: string;

  @ApiProperty({ example: 'Doe', description: 'Last name' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  lastName: string;

  @ApiPropertyOptional({ example: '1990-01-15', description: 'Date of birth' })
  @IsDateString()
  @IsOptional()
  dateOfBirth?: string;

  @ApiPropertyOptional({ enum: Gender, description: 'Gender' })
  @IsEnum(Gender)
  @IsOptional()
  gender?: Gender;

  @ApiPropertyOptional({ example: 'O+', description: 'Blood group' })
  @IsString()
  @IsOptional()
  bloodGroup?: string;

  @ApiPropertyOptional({ example: 'john.personal@email.com' })
  @IsEmail()
  @IsOptional()
  personalEmail?: string;

  @ApiPropertyOptional({ example: 'john.secondary@email.com' })
  @IsEmail()
  @IsOptional()
  secondaryEmail?: string;

  @ApiPropertyOptional({ example: 'john.doe@company.com' })
  @IsEmail()
  @IsOptional()
  workEmail?: string;

  @ApiPropertyOptional({ example: '+91-9876543210' })
  @IsString()
  @IsOptional()
  mobilePersonal?: string;

  @ApiPropertyOptional({ example: '+91-9876543211' })
  @IsString()
  @IsOptional()
  mobileWork?: string;

  @ApiPropertyOptional({ example: 'Indian' })
  @IsString()
  @IsOptional()
  nationality?: string;

  @ApiPropertyOptional({ example: 'Indian' })
  @IsString()
  @IsOptional()
  citizenship?: string;

  @ApiPropertyOptional({ example: 'H1B' })
  @IsString()
  @IsOptional()
  visaStatus?: string;

  @ApiPropertyOptional({ example: '2028-01-31' })
  @IsDateString()
  @IsOptional()
  visaExpiryDate?: string;

  @ApiPropertyOptional({ enum: MaritalStatus })
  @IsEnum(MaritalStatus)
  @IsOptional()
  maritalStatus?: MaritalStatus;

  @ApiPropertyOptional({ description: 'Profile photo URL' })
  @IsString()
  @IsOptional()
  profilePhoto?: string;

  @ApiPropertyOptional({ description: 'Short bio' })
  @IsString()
  @IsOptional()
  @MaxLength(500)
  bio?: string;

  @ApiPropertyOptional({ description: 'Social profile URLs keyed by provider' })
  @IsObject()
  @IsOptional()
  socialProfiles?: Record<string, string>;

  @ApiPropertyOptional({
    description: 'Languages known with proficiency',
    type: [Object],
    example: [{ language: 'English', proficiency: 'ADVANCED' }],
  })
  @IsArray()
  @IsOptional()
  languagesKnown?: Array<{ language: string; proficiency?: string }>;

  @ApiPropertyOptional({ description: 'Emergency contact name' })
  @IsString()
  @IsOptional()
  emergencyContactName?: string;

  @ApiPropertyOptional({ description: 'Emergency contact number' })
  @IsString()
  @IsOptional()
  emergencyContactNumber?: string;

  @ApiPropertyOptional({ description: 'Emergency contact relationship' })
  @IsString()
  @IsOptional()
  emergencyContactRelation?: string;

  @ApiPropertyOptional({ enum: DataVerificationStatus })
  @IsEnum(DataVerificationStatus)
  @IsOptional()
  profileVerificationStatus?: DataVerificationStatus;

  @ApiPropertyOptional({ enum: EmploymentType, default: EmploymentType.FULL_TIME })
  @IsEnum(EmploymentType)
  @IsOptional()
  employmentType?: EmploymentType;

  @ApiPropertyOptional({ enum: EmploymentStatus, default: EmploymentStatus.PROBATION })
  @IsEnum(EmploymentStatus)
  @IsOptional()
  employmentStatus?: EmploymentStatus;

  @ApiPropertyOptional({ description: 'Sub-department name', example: 'Platform Engineering' })
  @IsString()
  @IsOptional()
  subDepartment?: string;

  @ApiPropertyOptional({
    description: 'Business unit name/code/id. Resolved to businessUnitId on write.',
    example: 'Enterprise SaaS',
  })
  @IsString()
  @IsOptional()
  businessUnit?: string;

  @ApiPropertyOptional({ description: 'BusinessUnit model ID', example: 'uuid' })
  @IsUUID()
  @IsOptional()
  businessUnitId?: string;

  @ApiPropertyOptional({ description: 'Workstation/seat number', example: 'B2-147' })
  @IsString()
  @IsOptional()
  workstationNumber?: string;

  @ApiProperty({ description: 'Company ID' })
  @IsUUID()
  @IsNotEmpty()
  companyId: string;

  @ApiPropertyOptional({ description: 'Department ID' })
  @IsUUID()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Designation ID' })
  @IsUUID()
  @IsOptional()
  designationId?: string;

  @ApiPropertyOptional({ description: 'Grade ID' })
  @IsUUID()
  @IsOptional()
  gradeId?: string;

  @ApiPropertyOptional({ description: 'Location ID' })
  @IsUUID()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({ description: 'Division ID' })
  @IsUUID()
  @IsOptional()
  divisionId?: string;

  @ApiPropertyOptional({ description: 'Cost center ID' })
  @IsUUID()
  @IsOptional()
  costCenterId?: string;

  @ApiPropertyOptional({ description: 'Team organization-unit ID' })
  @IsUUID()
  @IsOptional()
  teamId?: string;

  @ApiPropertyOptional({ description: 'Profit center organization-unit ID' })
  @IsUUID()
  @IsOptional()
  profitCenterId?: string;

  @ApiPropertyOptional({ example: '2024-01-15', description: 'Date of joining' })
  @IsDateString()
  @IsOptional()
  dateOfJoining?: string;

  @ApiPropertyOptional({ description: 'Confirmation date' })
  @IsDateString()
  @IsOptional()
  confirmationDate?: string;

  @ApiPropertyOptional({ description: 'Probation end date' })
  @IsDateString()
  @IsOptional()
  probationEndDate?: string;

  @ApiPropertyOptional({ description: 'Contract start date' })
  @IsDateString()
  @IsOptional()
  contractStartDate?: string;

  @ApiPropertyOptional({ description: 'Contract end date' })
  @IsDateString()
  @IsOptional()
  contractEndDate?: string;

  @ApiPropertyOptional({ description: 'Last promotion date' })
  @IsDateString()
  @IsOptional()
  lastPromotionDate?: string;

  @ApiPropertyOptional({ description: 'Last increment date' })
  @IsDateString()
  @IsOptional()
  lastIncrementDate?: string;

  @ApiPropertyOptional({ description: 'Notice period start date' })
  @IsDateString()
  @IsOptional()
  noticePeriodStartDate?: string;

  @ApiPropertyOptional({ description: 'Reporting manager employee ID' })
  @IsUUID()
  @IsOptional()
  reportingManagerId?: string;

  @ApiPropertyOptional({ description: 'HR partner employee ID' })
  @IsUUID()
  @IsOptional()
  hrPartnerId?: string;

  @ApiPropertyOptional({ description: 'Secondary/dotted-line manager employee ID' })
  @IsUUID()
  @IsOptional()
  secondaryManagerId?: string;

  @ApiPropertyOptional({ description: 'Skip-level manager employee ID' })
  @IsUUID()
  @IsOptional()
  skipLevelManagerId?: string;

  @ApiPropertyOptional({ description: 'Mentor employee ID' })
  @IsUUID()
  @IsOptional()
  mentorId?: string;

  @ApiPropertyOptional({ enum: WorkMode, default: WorkMode.OFFICE })
  @IsEnum(WorkMode)
  @IsOptional()
  workMode?: WorkMode;

  @ApiPropertyOptional({
    description: 'Hybrid schedule plan',
    type: Object,
    example: { officeDays: ['MONDAY', 'WEDNESDAY'], remoteDays: ['TUESDAY', 'THURSDAY', 'FRIDAY'] },
  })
  @IsObject()
  @IsOptional()
  hybridSchedule?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Remote work agreement acceptance timestamp',
    example: '2026-02-01T09:00:00.000Z',
  })
  @IsDateString()
  @IsOptional()
  remoteWorkAgreementAcceptedAt?: string;

  @ApiPropertyOptional({
    description: 'Flexible-hours agreement details',
    type: Object,
    example: { enabled: true, coreHoursStart: '10:00', coreHoursEnd: '16:00' },
  })
  @IsObject()
  @IsOptional()
  flexibleHoursAgreement?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Pay band', example: 'PB-4' })
  @IsString()
  @IsOptional()
  payBand?: string;

  @ApiPropertyOptional({ enum: CareerTrack, description: 'Career track (IC/Management/Dual)' })
  @IsEnum(CareerTrack)
  @IsOptional()
  careerTrack?: CareerTrack;

  @ApiPropertyOptional({
    enum: EmployeeDirectoryVisibility,
    description: 'Directory visibility control',
  })
  @IsEnum(EmployeeDirectoryVisibility)
  @IsOptional()
  directoryVisibility?: EmployeeDirectoryVisibility;

  @ApiPropertyOptional({ description: 'Whether to show email in directory', default: true })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  showEmailInDirectory?: boolean;

  @ApiPropertyOptional({ description: 'Whether to show phone in directory', default: true })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  showPhoneInDirectory?: boolean;

  @ApiPropertyOptional({ description: 'Whether to show birthday in directory', default: true })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  showBirthdayInDirectory?: boolean;

  @ApiPropertyOptional({
    description: 'Whether to show work anniversary in directory',
    default: true,
  })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  showWorkAnniversaryInDirectory?: boolean;

  // User account creation fields
  @ApiPropertyOptional({ description: 'Create user account for this employee', default: false })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  createUserAccount?: boolean;

  @ApiPropertyOptional({
    description: 'Password for user account (required if createUserAccount is true)',
  })
  @IsString()
  @IsOptional()
  @MinLength(8)
  password?: string;

  @ApiPropertyOptional({
    description: 'Role ID for user account (required if createUserAccount is true)',
  })
  @IsUUID()
  @IsOptional()
  roleId?: string;
}
