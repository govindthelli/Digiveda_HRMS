import {
  IsNotEmpty,
  IsUUID,
  IsOptional,
  IsString,
  IsNumber,
  IsBoolean,
  Min,
  Max,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';

export class CreateTaxDeclarationDto {
  @ApiProperty({ description: 'Employee ID' })
  @IsNotEmpty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ description: 'Financial year (e.g., "2024-25")' })
  @IsNotEmpty()
  @IsString()
  financialYear: string;

  @ApiPropertyOptional({ description: 'Use new tax regime' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isNewRegime?: boolean;

  // Section 80C investments
  @ApiPropertyOptional({ description: '80C - PPF' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80C_PPF?: number;

  @ApiPropertyOptional({ description: '80C - ELSS' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80C_ELSS?: number;

  @ApiPropertyOptional({ description: '80C - LIC' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80C_LIC?: number;

  @ApiPropertyOptional({ description: '80C - Home Loan Principal' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80C_HomeLoan?: number;

  @ApiPropertyOptional({ description: '80C - Tuition Fee' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80C_TuitionFee?: number;

  @ApiPropertyOptional({ description: '80C - NSC' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80C_NSC?: number;

  @ApiPropertyOptional({ description: '80C - Other' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80C_Other?: number;

  // Section 80D - Medical Insurance
  @ApiPropertyOptional({ description: '80D - Self & Family' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80D_Self?: number;

  @ApiPropertyOptional({ description: '80D - Parents' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80D_Parents?: number;

  @ApiPropertyOptional({ description: '80D - Preventive Health Checkup' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80D_Preventive?: number;

  // Other sections
  @ApiPropertyOptional({ description: '80E - Education loan interest' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80E_Education?: number;

  @ApiPropertyOptional({ description: '80G - Donations' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80G_Donations?: number;

  @ApiPropertyOptional({ description: '80TTA - Savings interest' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10000)
  section80TTA_Savings?: number;

  @ApiPropertyOptional({ description: '80EE - Additional home loan interest' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80EE_HomeLoanInterest?: number;

  @ApiPropertyOptional({ description: '80EEA - Affordable housing loan interest' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80EEA_HomeLoanInterest?: number;

  @ApiPropertyOptional({ description: 'Other deductions not explicitly mapped to a section' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  otherDeductions?: number;

  // HRA Exemption
  @ApiPropertyOptional({ description: 'HRA - Annual rent paid' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  hraRentPaid?: number;

  @ApiPropertyOptional({ description: 'Is metro city' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  hraMetroCity?: boolean;

  @ApiPropertyOptional({ description: 'Landlord PAN (if rent > 100000/year)' })
  @IsOptional()
  @IsString()
  hraLandlordPAN?: string;

  // Home Loan Interest
  @ApiPropertyOptional({ description: 'Section 24 - Home loan interest' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  homeLoanInterest?: number;

  @ApiPropertyOptional({ description: 'Home loan lender name' })
  @IsOptional()
  @IsString()
  homeLoanLenderName?: string;

  @ApiPropertyOptional({ description: 'Home loan lender PAN' })
  @IsOptional()
  @IsString()
  homeLoanLenderPAN?: string;

  // NPS
  @ApiPropertyOptional({ description: '80CCD - NPS contribution' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  section80CCD_NPS?: number;

  // Previous employment
  @ApiPropertyOptional({ description: 'Previous employer income' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  prevEmployerIncome?: number;

  @ApiPropertyOptional({ description: 'Previous employer TDS' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  prevEmployerTDS?: number;

  @ApiPropertyOptional({ description: 'Other income sources (interest, rental, etc.)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  otherIncomeSources?: number;
}

export class UpdateTaxDeclarationDto extends PartialType(CreateTaxDeclarationDto) {
  @ApiPropertyOptional({ description: 'HR verification comments' })
  @IsOptional()
  @IsString()
  verificationComments?: string;
}

export class SubmitProofDto {
  @ApiProperty({ description: 'Proof type (e.g., 80C_PPF, HRA, 80D)' })
  @IsNotEmpty()
  @IsString()
  proofType: string;

  @ApiProperty({ description: 'Document URL/path' })
  @IsNotEmpty()
  @IsString()
  documentUrl: string;

  @ApiPropertyOptional({ description: 'Remarks' })
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ description: 'Optional proof title' })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ description: 'Submission deadline (ISO date)' })
  @IsOptional()
  @IsString()
  deadline?: string;
}

export class VerifyProofDto {
  @ApiProperty({ description: 'Whether proof is approved' })
  @IsNotEmpty()
  approved: boolean;

  @ApiPropertyOptional({ description: 'Verifier comments' })
  @IsOptional()
  @IsString()
  comments?: string;
}
