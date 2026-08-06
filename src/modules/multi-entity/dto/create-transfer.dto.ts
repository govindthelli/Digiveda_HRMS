import {
  IsNotEmpty,
  IsString,
  IsEnum,
  IsDateString,
  IsOptional,
  IsBoolean,
  IsObject,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

export enum TransferTypeEnum {
  INTER_COMPANY = 'INTER_COMPANY',
  INTER_LOCATION = 'INTER_LOCATION',
  INTER_DEPARTMENT = 'INTER_DEPARTMENT',
  SECONDMENT = 'SECONDMENT',
  DEPUTATION = 'DEPUTATION',
}

export class CreateTransferDto {
  @ApiProperty({ description: 'Employee ID to transfer', example: 'uuid-employee-id' })
  @IsString()
  @IsNotEmpty()
  employeeId: string;

  @ApiProperty({ description: 'Source company ID', example: 'uuid-from-company' })
  @IsString()
  @IsNotEmpty()
  fromCompanyId: string;

  @ApiProperty({ description: 'Destination company ID', example: 'uuid-to-company' })
  @IsString()
  @IsNotEmpty()
  toCompanyId: string;

  @ApiProperty({
    description: 'Type of transfer',
    enum: TransferTypeEnum,
    example: TransferTypeEnum.INTER_COMPANY,
  })
  @IsEnum(TransferTypeEnum)
  @IsNotEmpty()
  transferType: TransferTypeEnum;

  @ApiProperty({ description: 'Effective date of the transfer', example: '2026-03-01' })
  @IsDateString()
  @IsNotEmpty()
  effectiveDate: string;

  @ApiProperty({ description: 'Reason for transfer', example: 'Business restructuring' })
  @IsString()
  @IsNotEmpty()
  reason: string;

  @ApiPropertyOptional({ description: 'Additional notes' })
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({ description: 'Target department ID' })
  @IsString()
  @IsOptional()
  toDepartmentId?: string;

  @ApiPropertyOptional({ description: 'Target location ID' })
  @IsString()
  @IsOptional()
  toLocationId?: string;

  @ApiPropertyOptional({ description: 'Target designation ID' })
  @IsString()
  @IsOptional()
  toDesignationId?: string;

  @ApiProperty({
    description: 'Whether salary revision is applicable',
    example: false,
    default: false,
  })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  salaryRevision: boolean;

  @ApiPropertyOptional({
    description: 'New compensation details if salary revision is true',
    example: { baseSalary: 80000, currency: 'USD' },
  })
  @IsObject()
  @IsOptional()
  newCompensation?: Record<string, unknown>;
}
