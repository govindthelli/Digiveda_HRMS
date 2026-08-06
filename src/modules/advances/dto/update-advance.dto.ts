import { IsEnum, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { AdvanceType } from '@prisma/client';

export class UpdateAdvanceDto {
  @ApiPropertyOptional({ enum: AdvanceType, description: 'Type of advance' })
  @IsOptional()
  @IsEnum(AdvanceType)
  type?: AdvanceType;

  @ApiPropertyOptional({ description: 'Purpose of advance request' })
  @IsOptional()
  @IsString()
  purpose?: string;

  @ApiPropertyOptional({ description: 'Requested amount', example: 5000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  requestedAmount?: number;

  @ApiPropertyOptional({ description: 'Currency code', example: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: 'Related travel request ID' })
  @IsOptional()
  @IsString()
  travelRequestId?: string;
}
