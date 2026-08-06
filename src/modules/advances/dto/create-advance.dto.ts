import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsNotEmpty,
  IsUUID,
  Min,
  Max,
  MinLength,
  MaxLength,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { AdvanceType } from '@prisma/client';

export class CreateAdvanceDto {
  @ApiProperty({ enum: AdvanceType, description: 'Type of advance' })
  @IsEnum(AdvanceType, { message: 'Type must be a valid advance type' })
  @IsNotEmpty({ message: 'Advance type is required' })
  type: AdvanceType;

  @ApiProperty({ example: 'Medical emergency expenses', description: 'Purpose of advance request' })
  @IsString({ message: 'Purpose must be a string' })
  @IsNotEmpty({ message: 'Purpose is required' })
  @MinLength(10, { message: 'Purpose must be at least 10 characters long' })
  @MaxLength(500, { message: 'Purpose must not exceed 500 characters' })
  purpose: string;

  @ApiProperty({ description: 'Requested amount', example: 5000, minimum: 0.01, maximum: 1000000 })
  @IsNumber({}, { message: 'Requested amount must be a number' })
  @Min(0.01, { message: 'Requested amount must be at least 0.01' })
  @Max(1000000, { message: 'Requested amount must not exceed 1000000' })
  @Type(() => Number)
  requestedAmount: number;

  @ApiPropertyOptional({ description: 'Currency code (ISO 4217)', example: 'USD' })
  @IsOptional()
  @IsString({ message: 'Currency must be a string' })
  @MinLength(3, { message: 'Currency code must be 3 characters (ISO 4217)' })
  @MaxLength(3, { message: 'Currency code must be 3 characters (ISO 4217)' })
  @Matches(/^[A-Z]{3}$/, {
    message: 'Currency code must be uppercase 3-letter ISO code (e.g., USD, EUR)',
  })
  currency?: string;

  @ApiPropertyOptional({ description: 'Related travel request ID (if applicable)' })
  @IsOptional()
  @IsUUID('4', { message: 'Travel request ID must be a valid UUID' })
  travelRequestId?: string;
}
