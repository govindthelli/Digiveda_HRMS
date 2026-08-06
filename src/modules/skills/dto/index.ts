import {
  IsString,
  IsOptional,
  IsEnum,
  IsNumber,
  IsBoolean,
  IsObject,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { SkillProficiency } from '@prisma/client';
import { Transform, Type } from 'class-transformer';

export class SkillRoleMappingDto {
  @IsOptional()
  @IsString()
  roleId?: string;

  @IsOptional()
  @IsString()
  roleName?: string;

  @IsEnum(SkillProficiency)
  requiredLevel: SkillProficiency;
}

export class CreateSkillCategoryDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  icon?: string;
}

export class UpdateSkillCategoryDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSkillDto {
  @IsString()
  categoryId: string;

  @IsString()
  name: string;

  @IsString()
  code: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsObject()
  proficiencyDefinitions?: Record<string, string>;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SkillRoleMappingDto)
  roleMapping?: SkillRoleMappingDto[];
}

export class UpdateSkillDto {
  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsObject()
  proficiencyDefinitions?: Record<string, string>;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SkillRoleMappingDto)
  roleMapping?: SkillRoleMappingDto[];
}

export class AssessSkillDto {
  @IsString()
  employeeId: string;

  @IsString()
  skillId: string;

  @IsOptional()
  @IsEnum(SkillProficiency)
  selfRating?: SkillProficiency;

  @IsOptional()
  @IsEnum(SkillProficiency)
  managerRating?: SkillProficiency;

  @IsOptional()
  @IsString()
  assessedById?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  testScore?: number;

  @IsOptional()
  @IsString()
  certificationId?: string;

  @IsOptional()
  @IsEnum(SkillProficiency)
  targetProficiency?: SkillProficiency;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpdateEmployeeSkillDto {
  @IsOptional()
  @IsEnum(SkillProficiency)
  selfRating?: SkillProficiency;

  @IsOptional()
  @IsEnum(SkillProficiency)
  managerRating?: SkillProficiency;

  @IsOptional()
  @IsString()
  assessedById?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  testScore?: number;

  @IsOptional()
  @IsString()
  certificationId?: string;

  @IsOptional()
  @IsEnum(SkillProficiency)
  targetProficiency?: SkillProficiency;

  @IsOptional()
  @IsString()
  notes?: string;
}
