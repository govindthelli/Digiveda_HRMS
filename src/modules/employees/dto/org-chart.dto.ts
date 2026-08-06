import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationDto } from '../../../common/dto';

export class OrgChartQueryDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4')
  @IsNotEmpty()
  companyId: string;

  @ApiPropertyOptional({ description: 'Root employee ID for drill-down' })
  @IsOptional()
  @IsUUID('4')
  rootEmployeeId?: string;

  @ApiPropertyOptional({ description: 'Filter by department ID' })
  @IsOptional()
  @IsUUID('4')
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Filter by location ID' })
  @IsOptional()
  @IsUUID('4')
  locationId?: string;

  @ApiPropertyOptional({ enum: ['tree', 'matrix', 'list'], default: 'tree' })
  @IsOptional()
  @IsIn(['tree', 'matrix', 'list'])
  viewMode?: 'tree' | 'matrix' | 'list' = 'tree';

  @ApiPropertyOptional({ description: 'Show vacancies from positions', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeVacancies?: boolean = false;

  @ApiPropertyOptional({ description: 'Show dotted-line reporting relationships', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeDottedLines?: boolean = false;
}

export class OrgChartExportQueryDto extends OrgChartQueryDto {
  @ApiPropertyOptional({ enum: ['PDF', 'SVG'], default: 'PDF' })
  @IsOptional()
  @IsIn(['PDF', 'SVG'])
  format?: 'PDF' | 'SVG' = 'PDF';

  @ApiPropertyOptional({ description: 'Optional export title override' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;
}

export class OrgChartScenarioChangeDto {
  @ApiProperty({ description: 'Employee ID being moved/changed' })
  @IsUUID('4')
  @IsNotEmpty()
  employeeId: string;

  @ApiPropertyOptional({ description: 'New reporting manager ID' })
  @IsOptional()
  @IsUUID('4')
  reportingManagerId?: string;

  @ApiPropertyOptional({ description: 'New dotted-line manager ID' })
  @IsOptional()
  @IsUUID('4')
  secondaryManagerId?: string;

  @ApiPropertyOptional({ description: 'New department ID' })
  @IsOptional()
  @IsUUID('4')
  departmentId?: string;

  @ApiPropertyOptional({ description: 'New location ID' })
  @IsOptional()
  @IsUUID('4')
  locationId?: string;

  @ApiPropertyOptional({ description: 'Commentary note for this change' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CreateOrgChartScenarioDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4')
  @IsNotEmpty()
  companyId: string;

  @ApiProperty({ description: 'Scenario name' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional({ description: 'Scenario description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ type: [OrgChartScenarioChangeDto], description: 'List of proposed org changes' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrgChartScenarioChangeDto)
  changes: OrgChartScenarioChangeDto[];
}

export class UpdateOrgChartScenarioDto {
  @ApiPropertyOptional({ description: 'Scenario name' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ description: 'Scenario description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    type: [OrgChartScenarioChangeDto],
    description: 'Updated list of proposed org changes',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrgChartScenarioChangeDto)
  changes?: OrgChartScenarioChangeDto[];
}

export class AnalyzeOrgChartScenarioDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4')
  @IsNotEmpty()
  companyId: string;

  @ApiProperty({ type: [OrgChartScenarioChangeDto], description: 'Scenario changes to simulate' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrgChartScenarioChangeDto)
  changes: OrgChartScenarioChangeDto[];

  @ApiPropertyOptional({ description: 'Include dotted-line simulation', default: true })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  includeDottedLines?: boolean = true;
}

export class OrgChartScenarioFilterDto extends PaginationDto {
  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4')
  @IsNotEmpty()
  companyId: string;
}
