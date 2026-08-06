import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

/**
 * Structured per-country tax rule for an entity (spec 22.3 "Multi-country tax
 * compliance"). India statutory items (PF/ESI/PT) remain modeled as first-class
 * fields below; this generic rule set lets non-India entities declare their own
 * tax types (VAT, GST, withholding, social security, etc.) as first-class config
 * rather than free-form JSON.
 */
export class CountryTaxRuleDto {
  @ApiPropertyOptional({ description: 'ISO 3166-1 alpha-2 country code, e.g. US, GB, AE' })
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  countryCode: string;

  @ApiPropertyOptional({ description: 'Tax type label, e.g. VAT, WITHHOLDING, SOCIAL_SECURITY' })
  @IsString()
  @MaxLength(60)
  taxType: string;

  @ApiPropertyOptional({ description: 'Tax rate as a percentage (0-100)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  ratePercentage?: number;

  @ApiPropertyOptional({ description: 'Lower income/turnover threshold the rate applies above' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  threshold?: number;

  @ApiPropertyOptional({ description: 'Filing frequency, e.g. MONTHLY, QUARTERLY, ANNUAL' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  filingFrequency?: string;

  @ApiPropertyOptional({ description: 'Tax authority registration number for this country' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  registrationNumber?: string;

  @ApiPropertyOptional({ description: 'Whether this tax rule is currently enabled' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'Free-form notes' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateEntityConfigurationDto {
  @ApiPropertyOptional({ description: 'Fiscal year start month (1-12)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  fiscalYearStart?: number;

  @ApiPropertyOptional({ description: 'Entity timezone (IANA format)' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({ description: 'Entity default currency (ISO 4217)' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiPropertyOptional({ description: 'Entity locale/language code' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z]{2}(-[A-Z]{2})?$/)
  language?: string;

  @ApiPropertyOptional({ description: 'Date format preference' })
  @IsOptional()
  @IsString()
  dateFormat?: string;

  @ApiPropertyOptional({ description: 'Time format preference' })
  @IsOptional()
  @IsString()
  timeFormat?: string;

  @ApiPropertyOptional({
    description:
      'Shared/separate module data policy map. Example: { employees: "SEPARATE", policies: "SHARED" }',
  })
  @IsOptional()
  @IsObject()
  sharedDataPolicy?: Record<string, 'SHARED' | 'SEPARATE'>;

  @ApiPropertyOptional({
    description:
      'Location specific policy map keyed by locationId. Example: { "<locationId>": { weekStart: "MONDAY" } }',
  })
  @IsOptional()
  @IsObject()
  locationPolicies?: Record<string, Record<string, unknown>>;

  @ApiPropertyOptional({ description: 'Entity-level payroll settings' })
  @IsOptional()
  @IsObject()
  payrollSettings?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Entity-level tax compliance settings' })
  @IsOptional()
  @IsObject()
  taxSettings?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: [CountryTaxRuleDto],
    description: 'Structured per-country tax rules for multi-country tax compliance',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CountryTaxRuleDto)
  countryTaxConfigs?: CountryTaxRuleDto[];

  @ApiPropertyOptional({ description: 'Working days policy object' })
  @IsOptional()
  @IsObject()
  workingDays?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Statutory compliance settings object' })
  @IsOptional()
  @IsObject()
  statutoryCompliance?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Enable Provident Fund compliance' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  pfEnabled?: boolean;

  @ApiPropertyOptional({ description: 'PF registration number' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(/^[A-Z0-9/-]{4,30}$/)
  pfRegistrationNumber?: string;

  @ApiPropertyOptional({ description: 'PF establishment code' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(/^[A-Z0-9/-]{4,30}$/)
  pfEstablishmentCode?: string;

  @ApiPropertyOptional({ description: 'Enable ESI compliance' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  esiEnabled?: boolean;

  @ApiPropertyOptional({ description: '17-digit ESI registration number' })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{17}$/)
  esiRegistrationNumber?: string;

  @ApiPropertyOptional({ description: 'Enable Professional Tax compliance' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  professionalTaxEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Professional Tax registration number' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(/^[A-Z0-9/-]{4,30}$/)
  professionalTaxRegistrationNumber?: string;

  @ApiPropertyOptional({ description: 'Professional Tax state code' })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  @Matches(/^[A-Z]{2}$/)
  professionalTaxState?: string;
}
