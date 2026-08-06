import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CardTransactionStatus,
  CorporateCardStatus,
  ExpenseCategory,
  StatementStatus,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';

// Upper bound shared with the hardened create-card.dto.ts limits.
const MAX_CARD_LIMIT = 10000000;
// Cap on the number of transactions accepted in a single import batch.
const MAX_IMPORT_BATCH = 1000;

export class CreateCorporateCardDto {
  @IsUUID('4', { message: 'Cardholder ID must be a valid UUID' })
  cardholderId: string;

  @IsString()
  @Matches(/^\*{4}\s\*{4}\s\*{4}\s\d{4}$/, {
    message: 'Card number must be in format: **** **** **** 1234',
  })
  cardNumberMasked: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  issuer: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  cardType?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(MAX_CARD_LIMIT)
  creditLimit: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(MAX_CARD_LIMIT)
  availableLimit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(31)
  billingCycleDay?: number;

  @IsOptional()
  @IsDateString()
  issuedDate?: string;

  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @IsOptional()
  @IsEnum(CorporateCardStatus)
  status?: CorporateCardStatus;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isVirtual?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateCorporateCardDto {
  @IsOptional()
  @IsString()
  @Matches(/^\*{4}\s\*{4}\s\*{4}\s\d{4}$/, {
    message: 'Card number must be in format: **** **** **** 1234',
  })
  cardNumberMasked?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  issuer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  cardType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(MAX_CARD_LIMIT)
  creditLimit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(MAX_CARD_LIMIT)
  availableLimit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(31)
  billingCycleDay?: number;

  @IsOptional()
  @IsDateString()
  issuedDate?: string;

  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @IsOptional()
  @IsEnum(CorporateCardStatus)
  status?: CorporateCardStatus;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isVirtual?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ManageCardLimitDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(MAX_CARD_LIMIT)
  creditLimit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(MAX_CARD_LIMIT)
  availableLimit?: number;

  @IsOptional()
  @IsEnum(CorporateCardStatus)
  status?: CorporateCardStatus;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ImportedCardTransactionDto {
  @IsDateString()
  transactionDate: string;

  @IsOptional()
  @IsDateString()
  postedDate?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0, { message: 'Transaction amount cannot be negative' })
  @Max(MAX_CARD_LIMIT, { message: 'Transaction amount is unrealistically large' })
  amount: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsString()
  merchantName: string;

  @IsOptional()
  @IsString()
  merchantCategory?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  externalReference?: string;

  @IsOptional()
  @IsEnum(ExpenseCategory)
  expenseCategory?: ExpenseCategory;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPersonal?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class ImportCardTransactionsDto {
  @IsArray()
  @ArrayNotEmpty({ message: 'At least one transaction is required for import' })
  @ArrayMaxSize(MAX_IMPORT_BATCH, {
    message: `A single import batch cannot exceed ${MAX_IMPORT_BATCH} transactions`,
  })
  @ValidateNested({ each: true })
  @Type(() => ImportedCardTransactionDto)
  transactions: ImportedCardTransactionDto[];
}

export class CategorizeCardTransactionDto {
  @IsOptional()
  @IsEnum(ExpenseCategory)
  expenseCategory?: ExpenseCategory;

  @IsOptional()
  @IsString()
  relatedExpenseId?: string;

  @IsOptional()
  @IsEnum(CardTransactionStatus)
  status?: CardTransactionStatus;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateCardStatementDto {
  @IsString()
  cardId: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  statementMonth: number;

  @Type(() => Number)
  @IsInt()
  @Min(2000)
  statementYear: number;

  @IsDateString()
  periodStart: string;

  @IsDateString()
  periodEnd: string;

  @IsDateString()
  statementDate: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  openingBalance?: number;

  @Type(() => Number)
  @IsNumber()
  closingBalance: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  totalDebits?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  totalCredits?: number;
}

export class ReconcileStatementDto {
  @IsOptional()
  @IsEnum(StatementStatus)
  status?: StatementStatus;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  transactionIds?: string[];

  @IsOptional()
  @IsObject()
  reconciliationNotes?: Record<string, unknown>;
}
