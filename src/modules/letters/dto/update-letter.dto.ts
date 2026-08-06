import { IsString, IsBoolean, IsOptional, IsEnum, IsDateString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { LetterType } from '@prisma/client';

export class UpdateLetterDto {
  @ApiPropertyOptional({ enum: LetterType, description: 'Type of letter' })
  @IsOptional()
  @IsEnum(LetterType)
  letterType?: LetterType;

  @ApiPropertyOptional({ description: 'Letter subject' })
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiPropertyOptional({ description: 'Rendered letter body HTML' })
  @IsOptional()
  @IsString()
  bodyHtml?: string;

  @ApiPropertyOptional({ description: 'Effective date of the letter' })
  @IsOptional()
  @IsDateString()
  effectiveDate?: string;

  @ApiPropertyOptional({ description: 'PDF URL' })
  @IsOptional()
  @IsString()
  pdfUrl?: string;

  @ApiPropertyOptional({ description: 'Is letter delivered?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDelivered?: boolean;

  @ApiPropertyOptional({ description: 'Date when letter was delivered' })
  @IsOptional()
  @IsDateString()
  deliveredAt?: string;

  @ApiPropertyOptional({ description: 'Delivery mode (EMAIL, PORTAL, PRINT)' })
  @IsOptional()
  @IsString()
  deliveryMode?: string;

  @ApiPropertyOptional({ description: 'Is letter signed?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isSigned?: boolean;

  @ApiPropertyOptional({ description: 'Digital signature data' })
  @IsOptional()
  @IsString()
  digitalSignature?: string;
}
