import {
  IsString,
  IsUUID,
  IsOptional,
  IsArray,
  Matches,
  IsDateString,
  IsBoolean,
  IsInt,
  Min,
  Max,
  ArrayNotEmpty,
  IsNotEmpty,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Validated year/month query params (standalone @Query scalars skip the global pipe). */
export class LateMonthlyQueryDto {
  @ApiProperty({ example: 2026 })
  @Type(() => Number)
  @IsInt()
  @Min(1970)
  @Max(2200)
  year: number;

  @ApiProperty({ example: 3, minimum: 1, maximum: 12 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month: number;
}

/** Optional filter/pagination for late-request list endpoint. */
export class LateRequestListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class CreateLateRequestDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ example: '2024-01-15' })
  @IsDateString()
  date: string;

  @ApiProperty({ example: '09:00' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/)
  expectedTime: string;

  @ApiProperty({ example: '09:45' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/)
  actualTime: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Whether this request was raised before arrival (pre-arrival request)',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  preArrivalRequest?: boolean;

  @ApiProperty({
    example: 'TRAFFIC',
    description:
      'Late reason category. Supports system categories and policy-configured custom categories.',
  })
  @IsString()
  @IsNotEmpty()
  reasonCategory: string;

  @ApiProperty({ example: 'Heavy traffic due to road construction' })
  @IsString()
  reason: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  attachments?: string[];
}

export class UpdateLateRequestDto {
  @ApiPropertyOptional({ example: 'Updated reason' })
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  attachments?: string[];
}

export class ApprovalDto {
  @ApiProperty()
  @IsUUID()
  approverId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}

export class BulkApprovalDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  requestIds: string[];

  @ApiProperty()
  @IsUUID()
  approverId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comments?: string;
}
