import { IsOptional, IsUUID, IsEnum, IsBoolean, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  EmploymentType,
  EmploymentStatus,
  WorkMode,
  CareerTrack,
  EmployeeDirectoryVisibility,
} from '@prisma/client';
import { PaginationDto } from '../../../common/dto';

export class EmployeeFilterDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Filter by company ID' })
  @IsUUID()
  @IsOptional()
  companyId?: string;

  @ApiPropertyOptional({ description: 'Filter by department ID' })
  @IsUUID()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Filter by designation ID' })
  @IsUUID()
  @IsOptional()
  designationId?: string;

  @ApiPropertyOptional({ description: 'Filter by grade ID' })
  @IsUUID()
  @IsOptional()
  gradeId?: string;

  @ApiPropertyOptional({ description: 'Filter by location ID' })
  @IsUUID()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({ enum: EmploymentStatus, description: 'Filter by employment status' })
  @IsEnum(EmploymentStatus)
  @IsOptional()
  employmentStatus?: EmploymentStatus;

  @ApiPropertyOptional({ enum: EmploymentType, description: 'Filter by employment type' })
  @IsEnum(EmploymentType)
  @IsOptional()
  employmentType?: EmploymentType;

  @ApiPropertyOptional({ enum: WorkMode, description: 'Filter by work mode' })
  @IsEnum(WorkMode)
  @IsOptional()
  workMode?: WorkMode;

  @ApiPropertyOptional({ enum: CareerTrack, description: 'Filter by career track' })
  @IsEnum(CareerTrack)
  @IsOptional()
  careerTrack?: CareerTrack;

  @ApiPropertyOptional({ description: 'Filter by sub-department' })
  @IsString()
  @IsOptional()
  subDepartment?: string;

  @ApiPropertyOptional({ description: 'Filter by business unit' })
  @IsString()
  @IsOptional()
  businessUnit?: string;

  @ApiPropertyOptional({ description: 'Filter by BusinessUnit model ID' })
  @IsUUID()
  @IsOptional()
  businessUnitId?: string;

  @ApiPropertyOptional({ description: 'Skill-based search (single skill or comma-separated list)' })
  @IsString()
  @IsOptional()
  skills?: string;

  @ApiPropertyOptional({
    enum: EmployeeDirectoryVisibility,
    description: 'Filter by directory visibility',
  })
  @IsEnum(EmployeeDirectoryVisibility)
  @IsOptional()
  directoryVisibility?: EmployeeDirectoryVisibility;

  @ApiPropertyOptional({ description: 'Filter by active status', default: true })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
