import {
  IsString,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsEnum,
  IsDateString,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { CorporateCardStatus } from '@prisma/client';

export class UpdateCardDto {
  @ApiPropertyOptional({ description: 'Masked card number (e.g., **** **** **** 1234)' })
  @IsOptional()
  @IsString()
  cardNumberMasked?: string;

  @ApiPropertyOptional({ description: 'Tokenized card number for security' })
  @IsOptional()
  @IsString()
  cardToken?: string;

  @ApiPropertyOptional({ description: 'Card issuer (e.g., HDFC, ICICI, Axis)' })
  @IsOptional()
  @IsString()
  issuer?: string;

  @ApiPropertyOptional({ description: 'Type of card (e.g., Visa, MasterCard)' })
  @IsOptional()
  @IsString()
  cardType?: string;

  @ApiPropertyOptional({ description: 'Credit limit on the card', example: 100000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  creditLimit?: number;

  @ApiPropertyOptional({ description: 'Available credit limit', example: 75000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  availableLimit?: number;

  @ApiPropertyOptional({ description: 'Day of month for billing cycle (1-31)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  billingCycleDay?: number;

  @ApiPropertyOptional({ description: 'Date when card was issued' })
  @IsOptional()
  @IsDateString()
  issuedDate?: string;

  @ApiPropertyOptional({ description: 'Card expiry date' })
  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @ApiPropertyOptional({ enum: CorporateCardStatus, description: 'Card status' })
  @IsOptional()
  @IsEnum(CorporateCardStatus)
  status?: CorporateCardStatus;

  @ApiPropertyOptional({ description: 'Is this a virtual card?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isVirtual?: boolean;

  @ApiPropertyOptional({ description: 'Additional notes about the card' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'Employee ID who will be the cardholder' })
  @IsOptional()
  @IsString()
  cardholderId?: string;
}
