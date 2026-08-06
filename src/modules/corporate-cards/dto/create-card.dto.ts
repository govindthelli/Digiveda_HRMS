import {
  IsString,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsEnum,
  IsDateString,
  IsNotEmpty,
  IsUUID,
  Min,
  Max,
  MinLength,
  MaxLength,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { CorporateCardStatus } from '@prisma/client';

export class CreateCardDto {
  @ApiProperty({
    example: '**** **** **** 1234',
    description: 'Masked card number (last 4 digits visible)',
  })
  @IsString({ message: 'Card number masked must be a string' })
  @IsNotEmpty({ message: 'Card number masked is required' })
  @Matches(/^\*{4}\s\*{4}\s\*{4}\s\d{4}$/, {
    message: 'Card number must be in format: **** **** **** 1234',
  })
  cardNumberMasked: string;

  @ApiPropertyOptional({ description: 'Tokenized card number for security' })
  @IsOptional()
  @IsString({ message: 'Card token must be a string' })
  @MaxLength(500, { message: 'Card token must not exceed 500 characters' })
  cardToken?: string;

  @ApiProperty({ example: 'HDFC Bank', description: 'Card issuer (e.g., HDFC, ICICI, Axis)' })
  @IsString({ message: 'Issuer must be a string' })
  @IsNotEmpty({ message: 'Issuer is required' })
  @MinLength(2, { message: 'Issuer must be at least 2 characters long' })
  @MaxLength(100, { message: 'Issuer must not exceed 100 characters' })
  issuer: string;

  @ApiPropertyOptional({
    example: 'Visa',
    description: 'Type of card (e.g., Visa, MasterCard, Amex)',
  })
  @IsOptional()
  @IsString({ message: 'Card type must be a string' })
  @MaxLength(50, { message: 'Card type must not exceed 50 characters' })
  cardType?: string;

  @ApiProperty({
    description: 'Credit limit on the card',
    example: 100000,
    minimum: 0,
    maximum: 10000000,
  })
  @IsNumber({}, { message: 'Credit limit must be a number' })
  @IsNotEmpty({ message: 'Credit limit is required' })
  @Min(0, { message: 'Credit limit must be at least 0' })
  @Max(10000000, { message: 'Credit limit must not exceed 10000000' })
  @Type(() => Number)
  creditLimit: number;

  @ApiPropertyOptional({
    description: 'Available credit limit',
    example: 75000,
    minimum: 0,
    maximum: 10000000,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Available limit must be a number' })
  @Min(0, { message: 'Available limit must be at least 0' })
  @Max(10000000, { message: 'Available limit must not exceed 10000000' })
  @Type(() => Number)
  availableLimit?: number;

  @ApiPropertyOptional({
    description: 'Day of month for billing cycle (1-31)',
    example: 15,
    minimum: 1,
    maximum: 31,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Billing cycle day must be a number' })
  @Min(1, { message: 'Billing cycle day must be at least 1' })
  @Max(31, { message: 'Billing cycle day must not exceed 31' })
  @Type(() => Number)
  billingCycleDay?: number;

  @ApiPropertyOptional({
    example: '2024-01-15',
    description: 'Date when card was issued (YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'Issued date must be a valid date string (YYYY-MM-DD)' })
  issuedDate?: string;

  @ApiPropertyOptional({ example: '2027-12-31', description: 'Card expiry date (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString({}, { message: 'Expiry date must be a valid date string (YYYY-MM-DD)' })
  expiryDate?: string;

  @ApiPropertyOptional({ enum: CorporateCardStatus, description: 'Card status', default: 'ACTIVE' })
  @IsOptional()
  @IsEnum(CorporateCardStatus, { message: 'Status must be a valid corporate card status' })
  status?: CorporateCardStatus;

  @ApiPropertyOptional({ description: 'Is this a virtual card?', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Is virtual must be a boolean' })
  isVirtual?: boolean;

  @ApiPropertyOptional({ description: 'Additional notes about the card' })
  @IsOptional()
  @IsString({ message: 'Notes must be a string' })
  @MaxLength(1000, { message: 'Notes must not exceed 1000 characters' })
  notes?: string;

  @ApiProperty({ description: 'Employee ID who will be the cardholder' })
  @IsUUID('4', { message: 'Cardholder ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Cardholder ID is required' })
  cardholderId: string;
}
