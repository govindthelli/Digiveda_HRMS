import {
  IsNotEmpty,
  IsUUID,
  IsOptional,
  IsString,
  IsNumber,
  IsEnum,
  IsInt,
  Min,
  IsDateString,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { LoanType } from '@prisma/client';

export class CreateLoanDto {
  @ApiProperty({ description: 'Employee ID' })
  @IsNotEmpty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ description: 'Loan type', enum: LoanType })
  @IsNotEmpty()
  @IsEnum(LoanType)
  loanType: LoanType;

  @ApiProperty({ description: 'Loan amount requested' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1000)
  amount: number;

  @ApiProperty({ description: 'Number of EMI installments (months)' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  tenure: number;

  @ApiProperty({ description: 'Reason/purpose of loan' })
  @IsNotEmpty()
  @IsString()
  reason: string;

  @ApiPropertyOptional({ description: 'Interest rate (annual %)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  interestRate?: number;
}

export class UpdateLoanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  tenure?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ApproveLoanDto {
  @ApiProperty({ description: 'Whether to approve the loan' })
  @IsNotEmpty()
  approved: boolean;

  @ApiPropertyOptional({ description: 'Interest rate (annual %)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  interestRate?: number;

  @ApiPropertyOptional({ description: 'Approved tenure (months)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  tenure?: number;

  @ApiPropertyOptional({ description: 'Disbursement date' })
  @IsOptional()
  @IsDateString()
  disbursementDate?: string;

  @ApiPropertyOptional({ description: 'Repayment start date' })
  @IsOptional()
  @IsDateString()
  repaymentStartDate?: string;

  @ApiPropertyOptional({ description: 'Comments' })
  @IsOptional()
  @IsString()
  approverComments?: string;
}

export class RecordRepaymentDto {
  @ApiProperty({ description: 'Repayment amount' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount: number;
}

export class PrepayLoanDto {
  @ApiProperty({ description: 'Prepayment amount' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  amount: number;
}
