import {
  IsNotEmpty,
  IsString,
  IsNumber,
  IsDateString,
  IsOptional,
  IsPositive,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

export class ExchangeRateDto {
  @ApiProperty({ description: 'Source currency code', example: 'USD' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10)
  fromCurrency: string;

  @ApiProperty({ description: 'Target currency code', example: 'EUR' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10)
  toCurrency: string;

  @ApiProperty({ description: 'Exchange rate', example: 83.12 })
  @Type(() => Number)
  @IsNumber()
  @IsNotEmpty()
  @IsPositive()
  rate: number;

  @ApiProperty({ description: 'Effective date for this rate', example: '2026-02-18' })
  @IsDateString()
  @IsNotEmpty()
  effectiveDate: string;

  @ApiPropertyOptional({
    description: 'Source of the exchange rate (e.g., manual, api)',
    example: 'manual',
  })
  @IsString()
  @IsOptional()
  source?: string;
}
