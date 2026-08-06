import {
  IsNotEmpty,
  IsUUID,
  IsOptional,
  IsString,
  IsNumber,
  IsBoolean,
  IsEnum,
  Min,
  Max,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ComponentType, CalculationType, SalaryStructureType } from '@prisma/client';
import { assertValidSalaryFormulaExpression } from '../salary-formula.util';

// ============================================
// SALARY COMPONENT DTOs
// ============================================

export class CreateSalaryComponentDto {
  @ApiProperty({ description: 'Company ID' })
  @IsNotEmpty()
  @IsUUID()
  companyId: string;

  @ApiProperty({ description: 'Component name (e.g., Basic Salary, HRA)' })
  @IsNotEmpty()
  @IsString()
  name: string;

  @ApiProperty({ description: 'Component code (e.g., BASIC, HRA)' })
  @IsNotEmpty()
  @IsString()
  code: string;

  @ApiPropertyOptional({ description: 'Description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ description: 'Component type', enum: ComponentType })
  @IsNotEmpty()
  @IsEnum(ComponentType)
  componentType: ComponentType;

  @ApiPropertyOptional({ description: 'Calculation type', enum: CalculationType })
  @IsOptional()
  @IsEnum(CalculationType)
  calculationType?: CalculationType;

  @ApiPropertyOptional({ description: 'Percentage value for percentage-based calculation' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  percentageValue?: number;

  @ApiPropertyOptional({ description: 'Formula expression (e.g., BASIC * 0.12)' })
  @IsOptional()
  @IsString()
  @Transform(({ value }) => assertValidSalaryFormulaExpression(value))
  formulaExpression?: string;

  @ApiPropertyOptional({ description: 'Is this component taxable?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isTaxable?: boolean;

  @ApiPropertyOptional({ description: 'Annual tax exemption limit' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  taxExemptLimit?: number;

  @ApiPropertyOptional({ description: 'Is statutory (PF, ESI, PT)?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isStatutory?: boolean;

  @ApiPropertyOptional({ description: 'Include in PF calculation?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPFApplicable?: boolean;

  @ApiPropertyOptional({ description: 'Include in ESI calculation?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isESIApplicable?: boolean;

  @ApiPropertyOptional({ description: 'Include in PT calculation?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPTApplicable?: boolean;

  @ApiPropertyOptional({ description: 'Display order in payslip' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  displayOrder?: number;

  @ApiPropertyOptional({ description: 'Show in payslip?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  showInPayslip?: boolean;
}

export class UpdateSalaryComponentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: CalculationType })
  @IsOptional()
  @IsEnum(CalculationType)
  calculationType?: CalculationType;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  percentageValue?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Transform(({ value }) => assertValidSalaryFormulaExpression(value))
  formulaExpression?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isTaxable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  taxExemptLimit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isStatutory?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPFApplicable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isESIApplicable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPTApplicable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  displayOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  showInPayslip?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

// ============================================
// SALARY STRUCTURE DTOs
// ============================================

export class CreateSalaryStructureDto {
  @ApiProperty({ description: 'Company ID' })
  @IsNotEmpty()
  @IsUUID()
  companyId: string;

  @ApiProperty({ description: 'Structure name' })
  @IsNotEmpty()
  @IsString()
  name: string;

  @ApiProperty({ description: 'Structure code' })
  @IsNotEmpty()
  @IsString()
  code: string;

  @ApiPropertyOptional({ description: 'Description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Salary structure type', enum: SalaryStructureType })
  @IsOptional()
  @IsEnum(SalaryStructureType)
  structureType?: SalaryStructureType;

  @ApiPropertyOptional({ description: 'Grade ID (if grade-specific)' })
  @IsOptional()
  @IsUUID()
  gradeId?: string;

  @ApiProperty({ description: 'Effective from date' })
  @IsNotEmpty()
  @IsString()
  effectiveFrom: string;

  @ApiPropertyOptional({ description: 'Effective to date' })
  @IsOptional()
  @IsString()
  effectiveTo?: string;

  @ApiPropertyOptional({ description: 'Is default structure?' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateSalaryStructureDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: SalaryStructureType })
  @IsOptional()
  @IsEnum(SalaryStructureType)
  structureType?: SalaryStructureType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  gradeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  effectiveFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  effectiveTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class AddStructureComponentDto {
  @ApiProperty({ description: 'Salary component ID' })
  @IsNotEmpty()
  @IsUUID()
  componentId: string;

  @ApiPropertyOptional({ description: 'Override calculation type', enum: CalculationType })
  @IsOptional()
  @IsEnum(CalculationType)
  calculationType?: CalculationType;

  @ApiPropertyOptional({ description: 'Override percentage value' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  percentageValue?: number;

  @ApiPropertyOptional({ description: 'Fixed amount' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  fixedAmount?: number;
}

// ============================================
// EMPLOYEE SALARY DTOs
// ============================================

export class AssignEmployeeSalaryDto {
  @ApiProperty({ description: 'Employee ID' })
  @IsNotEmpty()
  @IsUUID()
  employeeId: string;

  @ApiPropertyOptional({ description: 'Salary structure ID' })
  @IsOptional()
  @IsUUID()
  structureId?: string;

  @ApiProperty({ description: 'Annual CTC' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  annualCTC: number;

  @ApiProperty({ description: 'Monthly gross salary' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyGross: number;

  @ApiPropertyOptional({ description: 'Monthly net salary (calculated)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  monthlyNet?: number;

  @ApiProperty({ description: 'Effective from date' })
  @IsNotEmpty()
  @IsString()
  effectiveFrom: string;

  @ApiPropertyOptional({ description: 'Revision reason' })
  @IsOptional()
  @IsString()
  revisionReason?: string;

  @ApiPropertyOptional({ description: 'Component breakdown' })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => EmployeeSalaryComponentDto)
  components?: EmployeeSalaryComponentDto[];
}

export class EmployeeSalaryComponentDto {
  @ApiProperty({ description: 'Salary component ID' })
  @IsNotEmpty()
  @IsUUID()
  componentId: string;

  @ApiProperty({ description: 'Monthly amount' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyAmount: number;

  @ApiProperty({ description: 'Annual amount' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  annualAmount: number;
}

export class UpdateEmployeeSalaryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  annualCTC?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyGross?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyNet?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  effectiveTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isCurrent?: boolean;
}
