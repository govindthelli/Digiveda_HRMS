import { PartialType, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsDecimal,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import {
  BenefitCategory,
  BenefitEnrollmentStatus,
  EsopExerciseStatus,
  FlexiDeclarationStatus,
  FlexiProofStatus,
  InsuranceClaimStatus,
  InsurancePolicyType,
  PerkEnrollmentStatus,
  PerkType,
  RetirementContributionType,
} from '@prisma/client';

// ===== Base Benefit Plan / Enrollment =====

export class BenefitPlanFilterDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional({ enum: BenefitCategory })
  @IsOptional()
  @IsEnum(BenefitCategory)
  category?: BenefitCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class CreateBenefitPlanDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiProperty({ enum: BenefitCategory })
  @IsEnum(BenefitCategory)
  category: BenefitCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  terms?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  provider?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  annualCost?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateBenefitPlanDto extends PartialType(CreateBenefitPlanDto) {}

export class CreateBenefitEnrollmentDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  benefitPlanId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional({ enum: BenefitEnrollmentStatus })
  @IsOptional()
  @IsEnum(BenefitEnrollmentStatus)
  status?: BenefitEnrollmentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  meta?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class UpdateBenefitEnrollmentStatusDto {
  @ApiProperty({ enum: BenefitEnrollmentStatus })
  @IsEnum(BenefitEnrollmentStatus)
  status: BenefitEnrollmentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

// ===== 11.1 Insurance =====

export class CreateInsurancePolicyDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiProperty({ enum: InsurancePolicyType })
  @IsEnum(InsurancePolicyType)
  type: InsurancePolicyType;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  provider: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  policyNumber: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  sumInsured?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  premiumAmount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  premiumDeductionEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  policyStartDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  policyEndDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  contactDetails?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  policyDetails?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateInsurancePolicyDto extends PartialType(CreateInsurancePolicyDto) {}

export class CreateInsuranceDependentDto {
  @ApiProperty()
  @IsUUID()
  policyId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @IsString()
  @MaxLength(60)
  relationship: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  gender?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  memberCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  meta?: Record<string, unknown>;
}

export class CreateInsuranceECardDto {
  @ApiProperty()
  @IsUUID()
  policyId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  dependentId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  cardNumber: string;

  @ApiPropertyOptional({
    description: 'External insurer download URL. Optional — the API can render the card as a PDF.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  downloadUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  validFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  validTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class CreateInsuranceClaimDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  policyId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  dependentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  treatmentDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  hospitalName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  claimAmount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  claimDetails?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class UpdateInsuranceClaimStatusDto {
  @ApiProperty({ enum: InsuranceClaimStatus })
  @IsEnum(InsuranceClaimStatus)
  status: InsuranceClaimStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  approvedAmount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  settledAmount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class CreateInsuranceNetworkHospitalDto {
  @ApiProperty()
  @IsUUID()
  policyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(160)
  name: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  city: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  pincode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  contactNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isCashless?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  specialties?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

// ===== 11.2 Flexi-Pay =====

export class CreateFlexiComponentDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  annualLimit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  monthlyLimit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  taxExemptLimit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isProofRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateFlexiComponentDto extends PartialType(CreateFlexiComponentDto) {}

export class CreateFlexiDeclarationWindowDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @IsString()
  @MaxLength(20)
  fiscalYear: string;

  @ApiProperty()
  @IsDateString()
  startDate: string;

  @ApiProperty()
  @IsDateString()
  endDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateFlexiDeclarationWindowDto extends PartialType(CreateFlexiDeclarationWindowDto) {}

export class CreateFlexiDeclarationDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  windowId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  selectedComponents?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  totalDeclaredAmount?: string;
}

export class UpdateFlexiDeclarationDto {
  @ApiPropertyOptional({ description: 'Revised component selection (replaces existing)' })
  @IsOptional()
  @IsObject()
  selectedComponents?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  totalDeclaredAmount?: string;
}

export class UpdateFlexiDeclarationStatusDto {
  @ApiProperty({ enum: FlexiDeclarationStatus })
  @IsEnum(FlexiDeclarationStatus)
  status: FlexiDeclarationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  reviewerEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class CreateFlexiProofSubmissionDto {
  @ApiProperty()
  @IsString()
  @MaxLength(40)
  componentCode: string;

  @ApiProperty()
  @IsString()
  @MaxLength(1024)
  documentUrl: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateFlexiProofStatusDto {
  @ApiProperty({ enum: FlexiProofStatus })
  @IsEnum(FlexiProofStatus)
  status: FlexiProofStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  verifierEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

// ===== 11.3 Perks =====

export class CreatePerkVendorDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  contactPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  website?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePerkVendorDto extends PartialType(CreatePerkVendorDto) {}

export class CreatePerkCatalogItemDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vendorId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  code: string;

  @ApiProperty({ enum: PerkType })
  @IsEnum(PerkType)
  type: PerkType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  eligibility?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  discountDetails?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  enrollmentRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdatePerkCatalogItemDto extends PartialType(CreatePerkCatalogItemDto) {}

export class CreatePerkEnrollmentDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  perkId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional({ enum: PerkEnrollmentStatus })
  @IsOptional()
  @IsEnum(PerkEnrollmentStatus)
  status?: PerkEnrollmentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdatePerkEnrollmentStatusDto {
  @ApiProperty({ enum: PerkEnrollmentStatus })
  @IsEnum(PerkEnrollmentStatus)
  status: PerkEnrollmentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class CreatePerkUsageDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  perkId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  enrollmentId?: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @IsDateString()
  usageDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  amountSaved?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

// ===== 11.4 ESOP =====

export class CreateEsopGrantDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @IsString()
  @MaxLength(40)
  grantCode: string;

  @ApiProperty()
  @IsDateString()
  grantDate: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  totalOptions: number;

  @ApiProperty()
  @IsDecimal()
  strikePrice: string;

  @ApiProperty()
  @IsDateString()
  vestingStartDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  vestingCliffMonths?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  vestingFrequencyMonths?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  exerciseWindowStart?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  exerciseWindowEnd?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expirationDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  taxRate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateEsopGrantDto extends PartialType(CreateEsopGrantDto) {}

export class CreateEsopVestingEventDto {
  @ApiProperty()
  @IsDateString()
  vestDate: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  optionsVested: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  optionsExercised?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  optionsLapsed?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class GenerateEsopVestingScheduleDto {
  @ApiPropertyOptional({
    description: 'Override the grant vesting start date for generation (defaults to grant value)',
  })
  @IsOptional()
  @IsDateString()
  vestingStartDate?: string;

  @ApiPropertyOptional({
    description: 'Override cliff months before the first tranche vests (defaults to grant value)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  cliffMonths?: number;

  @ApiPropertyOptional({
    description: 'Override months between subsequent tranches (defaults to grant value)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  frequencyMonths?: number;

  @ApiPropertyOptional({
    description: 'Total vesting period in months. Defaults to 48 (4 years).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  totalDurationMonths?: number;

  @ApiPropertyOptional({
    description:
      'When true, deletes any existing vesting events before generating. Fails (409) if false and events already exist.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  replaceExisting?: boolean;
}

export class CreateEsopExerciseRequestDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  grantId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  optionsToExercise: number;

  @ApiProperty()
  @IsDecimal()
  exercisePrice: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateEsopExerciseStatusDto {
  @ApiProperty({ enum: EsopExerciseStatus })
  @IsEnum(EsopExerciseStatus)
  status: EsopExerciseStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  approvedByEmployeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

// ===== 11.5 Retirement =====

export class CreateRetirementBenefitProfileDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  pfUan?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  pfNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  pfContributionEmployee?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  pfContributionEmployer?: string;

  @ApiPropertyOptional({
    description: 'Carry-forward PF accumulation from prior years/employers (opening balance)',
  })
  @IsOptional()
  @IsDecimal()
  pfOpeningBalance?: string;

  @ApiPropertyOptional({ description: 'Declared annual EPF interest rate %, e.g. 8.25' })
  @IsOptional()
  @IsDecimal()
  pfInterestRatePercent?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  vpfEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  vpfPercentage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  npsEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  npsPran?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  npsContributionEmployee?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  npsContributionEmployer?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  gratuityEligibleDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  gratuityLastDrawnSalary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  superannuationEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  superannuationProvider?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  superannuationContribution?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateRetirementBenefitProfileDto extends PartialType(
  CreateRetirementBenefitProfileDto
) {}

export class CreateRetirementContributionDto {
  @ApiProperty({ enum: RetirementContributionType })
  @IsEnum(RetirementContributionType)
  type: RetirementContributionType;

  @ApiProperty()
  @IsDateString()
  contributionDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  employeeContribution?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  employerContribution?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  referenceNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class VpfEnrollmentDto {
  @ApiProperty()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  vpfEnabled: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  vpfPercentage?: string;
}

export class NpsEnrollmentDto {
  @ApiProperty()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  npsEnabled: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  npsPran?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  npsContributionEmployee?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  npsContributionEmployer?: string;
}

export class SuperannuationEnrollmentDto {
  @ApiProperty()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  superannuationEnabled: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  superannuationProvider?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  superannuationContribution?: string;
}

export class GratuityProjectionInputDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dateOfJoining?: string;

  @ApiPropertyOptional({
    description:
      'Future date to project gratuity to (e.g. planned exit date). Defaults to today when omitted.',
  })
  @IsOptional()
  @IsDateString()
  projectionDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDecimal()
  lastDrawnBasic?: string;

  @ApiPropertyOptional({
    description:
      'Optional discount factor (0-1) applied to the accrual, e.g. for partial-period weighting.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  serviceWeight?: number;
}
