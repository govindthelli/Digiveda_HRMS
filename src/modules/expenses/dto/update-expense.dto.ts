import {
  IsString,
  IsNumber,
  IsBoolean,
  IsOptional,
  IsEnum,
  IsDateString,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ExpenseCategory } from '@prisma/client';

export class UpdateExpenseDto {
  @ApiPropertyOptional({ description: 'Expense title' })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ description: 'Expense description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: ExpenseCategory, description: 'Expense category' })
  @IsOptional()
  @IsEnum(ExpenseCategory)
  category?: ExpenseCategory;

  @ApiPropertyOptional({ description: 'Date of expense' })
  @IsOptional()
  @IsDateString()
  expenseDate?: string;

  @ApiPropertyOptional({ description: 'Expense amount', example: 1500 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @ApiPropertyOptional({ description: 'Currency code' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: 'Receipt file URLs (JSON array)' })
  @IsOptional()
  receiptUrls?: any;

  @ApiPropertyOptional({ description: 'Merchant/vendor name' })
  @IsOptional()
  @IsString()
  merchantName?: string;

  @ApiPropertyOptional({ description: 'Invoice number' })
  @IsOptional()
  @IsString()
  invoiceNumber?: string;

  @ApiPropertyOptional({ description: 'Related travel request ID (if applicable)' })
  @IsOptional()
  @IsString()
  travelRequestId?: string;

  @ApiPropertyOptional({ description: 'Distance in kilometers (for mileage/fuel expenses)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  distanceKm?: number;

  @ApiPropertyOptional({ description: 'Rate per kilometer' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  ratePerKm?: number;

  @ApiPropertyOptional({ description: 'Foreign currency amount' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  foreignAmount?: number;

  @ApiPropertyOptional({ description: 'Foreign currency code' })
  @IsOptional()
  @IsString()
  foreignCurrency?: string;

  @ApiPropertyOptional({ description: 'Exchange rate' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  exchangeRate?: number;

  @ApiPropertyOptional({ description: 'Does this expense violate company policy?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  policyViolation?: boolean;

  @ApiPropertyOptional({ description: 'Note about policy violation (if any)' })
  @IsOptional()
  @IsString()
  violationNote?: string;
}
