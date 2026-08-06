import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsString, IsOptional, IsBoolean, IsEnum, IsUUID } from 'class-validator';
import { Transform } from 'class-transformer';
import { ExitDocumentType } from '@prisma/client';

export class CreateExitDocumentDto {
  @ApiProperty()
  @IsUUID()
  resignationId: string;

  @ApiProperty({ enum: ExitDocumentType })
  @IsEnum(ExitDocumentType)
  documentType: ExitDocumentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fileName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fileUrl?: string;
}

export class UpdateExitDocumentDto extends PartialType(CreateExitDocumentDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isGenerated?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDelivered?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  deliveryMode?: string;
}

export class MarkGeneratedDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fileUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fileName?: string;
}

export class MarkDeliveredDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  deliveryMode?: string;
}
