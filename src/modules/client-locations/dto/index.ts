import {
  IsString,
  IsUUID,
  IsNumber,
  IsOptional,
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsEmail,
  Min,
  Max,
  MinLength,
  MaxLength,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';

export class CreateClientLocationDto {
  @ApiProperty()
  @IsUUID()
  companyId: string;

  @ApiProperty({ example: 'Acme Corp Office' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  @ApiProperty({ example: 'ACME-01' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(20)
  code: string;

  @ApiProperty({ example: 'Acme Corporation' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(200)
  clientName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  contactPerson?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(10)
  @MaxLength(20)
  @Matches(/^[+]?[\d\s\-()]+$/, { message: 'Contact phone format is invalid' })
  contactPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  @MaxLength(150)
  contactEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine1?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  pincode?: string;

  @ApiProperty({ example: 28.6139, minimum: -90, maximum: 90 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  @Type(() => Number)
  latitude: number;

  @ApiProperty({ example: 77.209, minimum: -180, maximum: 180 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  @Type(() => Number)
  longitude: number;

  @ApiPropertyOptional({ example: 200, minimum: 1, maximum: 10000 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(10000)
  @Type(() => Number)
  radiusMeters?: number;
}

export class UpdateClientLocationDto extends PartialType(
  OmitType(CreateClientLocationDto, ['companyId', 'code'] as const)
) {}

export class CreateClientVisitDto {
  @ApiProperty()
  @IsUUID()
  employeeId: string;

  @ApiProperty()
  @IsUUID()
  clientLocationId: string;

  @ApiProperty({ example: '2024-01-15' })
  @IsDateString()
  visitDate: string;

  @ApiProperty({ example: 'Client meeting for project discussion' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  purpose: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  attendees?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Photo proof URLs' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  photoProofs?: string[];
}

export class CheckInOutDto {
  @ApiProperty({ example: 28.6139 })
  @IsNumber()
  @Type(() => Number)
  latitude: number;

  @ApiProperty({ example: 77.209 })
  @IsNumber()
  @Type(() => Number)
  longitude: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  photo?: string;

  @ApiPropertyOptional({ description: 'Optional travel start timestamp (ISO)' })
  @IsOptional()
  @IsDateString()
  travelStartTime?: string;

  @ApiPropertyOptional({ description: 'Optional travel end timestamp (ISO)' })
  @IsOptional()
  @IsDateString()
  travelEndTime?: string;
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

export class LinkExpenseDto {
  @ApiProperty()
  @IsString()
  expenseClaimId: string;
}
