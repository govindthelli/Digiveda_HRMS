import {
  IsNotEmpty,
  IsUUID,
  IsOptional,
  IsString,
  IsNumber,
  IsEnum,
  IsDateString,
  Min,
  IsArray,
  IsBoolean,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ReimbursementType,
  ReimbursementTaxTreatment,
  ReimbursementPayoutMode,
} from '@prisma/client';

export class CreateReimbursementDto {
  @ApiProperty({ description: 'Employee ID' })
  @IsNotEmpty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ description: 'Reimbursement type', enum: ReimbursementType })
  @IsNotEmpty()
  @IsEnum(ReimbursementType)
  type: ReimbursementType;

  @ApiProperty({ description: 'Expense date' })
  @IsNotEmpty()
  @IsDateString()
  expenseDate: string;

  @ApiProperty({ description: 'Claimed amount' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  amount: number;

  @ApiProperty({ description: 'Description of expense' })
  @IsNotEmpty()
  @IsString()
  description: string;

  @ApiPropertyOptional({
    description: 'Tax treatment for the claim',
    enum: ReimbursementTaxTreatment,
  })
  @IsOptional()
  @IsEnum(ReimbursementTaxTreatment)
  taxTreatment?: ReimbursementTaxTreatment;

  @ApiPropertyOptional({ description: 'Payout mode', enum: ReimbursementPayoutMode })
  @IsOptional()
  @IsEnum(ReimbursementPayoutMode)
  payoutMode?: ReimbursementPayoutMode;

  @ApiPropertyOptional({ description: 'Receipt URLs (array of file paths)' })
  @IsOptional()
  @IsArray()
  receiptUrls?: string[];

  @ApiPropertyOptional({ description: 'Save claim as draft instead of submitting immediately' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  saveAsDraft?: boolean;
}

export class UpdateReimbursementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expenseDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  amount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: ReimbursementTaxTreatment })
  @IsOptional()
  @IsEnum(ReimbursementTaxTreatment)
  taxTreatment?: ReimbursementTaxTreatment;

  @ApiPropertyOptional({ enum: ReimbursementPayoutMode })
  @IsOptional()
  @IsEnum(ReimbursementPayoutMode)
  payoutMode?: ReimbursementPayoutMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  receiptUrls?: string[];
}

export class ApproveReimbursementDto {
  @ApiProperty({ description: 'Whether to approve' })
  @IsNotEmpty()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  approved: boolean;

  @ApiPropertyOptional({ description: 'Approved amount (may differ from claimed)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  approvedAmount?: number;

  @ApiPropertyOptional({ description: 'Comments' })
  @IsOptional()
  @IsString()
  approverComments?: string;

  @ApiPropertyOptional({
    description: 'Tax treatment override during approval',
    enum: ReimbursementTaxTreatment,
  })
  @IsOptional()
  @IsEnum(ReimbursementTaxTreatment)
  taxTreatment?: ReimbursementTaxTreatment;
}
