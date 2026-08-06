import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsEnum, IsArray } from 'class-validator';
import { ClearanceStatus, ExitClearanceItemType, ExitClearanceItemStatus } from '@prisma/client';

export class UpdateClearanceDto {
  @ApiProperty({ enum: ClearanceStatus })
  @IsEnum(ClearanceStatus)
  status: ClearanceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  pendingItems?: string[];
}

export class AddClearanceItemDto {
  @ApiProperty({ enum: ExitClearanceItemType })
  @IsEnum(ExitClearanceItemType)
  itemType: ExitClearanceItemType;

  @ApiProperty()
  @IsString()
  description: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  referenceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateClearanceItemDto {
  @ApiPropertyOptional({ enum: ExitClearanceItemStatus })
  @IsOptional()
  @IsEnum(ExitClearanceItemStatus)
  status?: ExitClearanceItemStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  referenceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  // NOTE: `completedById` is intentionally NOT accepted from the client. The
  // completer is derived server-side from the authenticated user to prevent
  // audit-actor spoofing (see ExitClearancesService.updateClearanceItem).
}
