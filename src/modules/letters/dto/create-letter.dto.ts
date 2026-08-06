import { IsString, IsBoolean, IsOptional, IsEnum, IsDateString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { LetterType } from '@prisma/client';

export class CreateLetterDto {
  @ApiProperty({ description: 'Employee ID for whom letter is generated' })
  @IsString()
  employeeId: string;

  @ApiProperty({ description: 'Letter template ID' })
  @IsString()
  templateId: string;

  @ApiProperty({ enum: LetterType, description: 'Type of letter' })
  @IsEnum(LetterType)
  letterType: LetterType;

  @ApiPropertyOptional({ description: 'Letter subject' })
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiProperty({ description: 'Rendered letter body HTML' })
  @IsString()
  bodyHtml: string;

  @ApiPropertyOptional({ description: 'Effective date of the letter' })
  @IsOptional()
  @IsDateString()
  effectiveDate?: string;

  @ApiPropertyOptional({ description: 'PDF URL (if already generated)' })
  @IsOptional()
  @IsString()
  pdfUrl?: string;

  @ApiPropertyOptional({ description: 'Is letter delivered?', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDelivered?: boolean;

  @ApiPropertyOptional({ description: 'Delivery mode (EMAIL, PORTAL, PRINT)' })
  @IsOptional()
  @IsString()
  deliveryMode?: string;

  @ApiPropertyOptional({ description: 'Employee ID of person generating the letter' })
  @IsOptional()
  @IsString()
  generatedById?: string;
}
