import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsBoolean,
  IsInt,
  IsEnum,
  IsArray,
  IsObject,
  ValidateNested,
  Min,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { TaskAssigneeType } from '@prisma/client';

export class CreateTemplateTaskDto {
  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiProperty({ enum: TaskAssigneeType })
  @IsEnum(TaskAssigneeType)
  assigneeType: TaskAssigneeType;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  dueDay?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  displayOrder?: number;
}

export class CreateOnboardingTemplateDto {
  @ApiProperty()
  @IsString()
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ default: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  durationDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  designationId?: string;

  @ApiPropertyOptional({ description: 'Pre-joining portal welcome content' })
  @IsOptional()
  @IsString()
  welcomePageContent?: string;

  @ApiPropertyOptional({ description: 'Company information shown in pre-joining portal' })
  @IsOptional()
  @IsString()
  companyInformation?: string;

  @ApiPropertyOptional({ description: 'Team introduction content for day-one experience' })
  @IsOptional()
  @IsString()
  teamIntroduction?: string;

  @ApiPropertyOptional({ type: [Object], description: 'Configurable pre-joining form schema' })
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  formSchema?: Record<string, unknown>[];

  @ApiPropertyOptional({
    type: [String],
    description: 'List of policy names requiring acknowledgement',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  policyDocuments?: string[];

  @ApiPropertyOptional({
    type: [Object],
    description:
      'Required pre-boarding document checklist [{ documentType, documentName, isRequired }]',
  })
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  requiredDocuments?: Record<string, unknown>[];

  @ApiPropertyOptional({
    type: [Object],
    description: 'Office tour stops seeded per onboarding [{ title, location, description }]',
  })
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  officeTour?: Record<string, unknown>[];

  @ApiPropertyOptional({
    type: [Object],
    description:
      'Learning modules seeded per onboarding [{ title, description, contentUrl, durationMinutes, isMandatory }]',
  })
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  learningModules?: Record<string, unknown>[];

  @ApiPropertyOptional({
    type: [Object],
    description:
      'Meet & greet sessions seeded per onboarding [{ title, withEmployeeId, scheduledAt, location }]',
  })
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  meetGreets?: Record<string, unknown>[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ type: [CreateTemplateTaskDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTemplateTaskDto)
  tasks?: CreateTemplateTaskDto[];
}

export class UpdateOnboardingTemplateDto extends PartialType(CreateOnboardingTemplateDto) {}
