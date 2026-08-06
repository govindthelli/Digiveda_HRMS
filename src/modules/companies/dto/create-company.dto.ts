import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsEmail,
  IsInt,
  Min,
  Max,
  MaxLength,
  MinLength,
  IsUrl,
  Matches,
  IsObject,
  IsIn,
  IsUUID,
  IsBoolean,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

export class CreateCompanyDto {
  @ApiProperty({ example: 'Acme Corporation', description: 'Company name' })
  @IsString({ message: 'Company name must be a string' })
  @IsNotEmpty({ message: 'Company name is required' })
  @MinLength(2, { message: 'Company name must be at least 2 characters long' })
  @MaxLength(200, { message: 'Company name must not exceed 200 characters' })
  name: string;

  @ApiProperty({ example: 'ACME', description: 'Unique company code' })
  @IsString({ message: 'Company code must be a string' })
  @IsNotEmpty({ message: 'Company code is required' })
  @MinLength(2, { message: 'Company code must be at least 2 characters long' })
  @MaxLength(50, { message: 'Company code must not exceed 50 characters' })
  @Matches(/^[A-Z0-9_-]+$/, {
    message: 'Company code must be uppercase alphanumeric with hyphens/underscores',
  })
  code: string;

  @ApiPropertyOptional({ example: 'Acme Corporation Pvt. Ltd.', description: 'Legal name' })
  @IsString({ message: 'Legal name must be a string' })
  @IsOptional()
  @MinLength(2, { message: 'Legal name must be at least 2 characters long' })
  @MaxLength(300, { message: 'Legal name must not exceed 300 characters' })
  legalName?: string;

  @ApiPropertyOptional({ description: 'Company logo URL' })
  @IsString({ message: 'Logo must be a string' })
  @IsOptional()
  @IsUrl({}, { message: 'Logo must be a valid URL' })
  logo?: string;

  @ApiPropertyOptional({ description: 'Registered address' })
  @IsString({ message: 'Registered address must be a string' })
  @IsOptional()
  @MinLength(5, { message: 'Registered address must be at least 5 characters long' })
  @MaxLength(500, { message: 'Registered address must not exceed 500 characters' })
  registeredAddress?: string;

  @ApiPropertyOptional({ example: '22AAAAA0000A1Z5', description: 'GST number' })
  @IsString({ message: 'GSTIN must be a string' })
  @IsOptional()
  @MinLength(15, { message: 'GSTIN must be 15 characters' })
  @MaxLength(15, { message: 'GSTIN must be 15 characters' })
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, {
    message: 'GSTIN format is invalid',
  })
  gstin?: string;

  @ApiPropertyOptional({ example: 'AAAAA0000A', description: 'PAN number' })
  @IsString({ message: 'PAN must be a string' })
  @IsOptional()
  @MinLength(10, { message: 'PAN must be 10 characters' })
  @MaxLength(10, { message: 'PAN must be 10 characters' })
  @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, { message: 'PAN format is invalid (e.g., AAAAA0000A)' })
  pan?: string;

  @ApiPropertyOptional({ description: 'CIN number' })
  @IsString({ message: 'CIN must be a string' })
  @IsOptional()
  @MinLength(21, { message: 'CIN must be 21 characters' })
  @MaxLength(21, { message: 'CIN must be 21 characters' })
  @Matches(/^[A-Z][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/, { message: 'CIN format is invalid' })
  cin?: string;

  @ApiPropertyOptional({ description: 'TAN number' })
  @IsString({ message: 'TAN must be a string' })
  @IsOptional()
  @MinLength(10, { message: 'TAN must be 10 characters' })
  @MaxLength(10, { message: 'TAN must be 10 characters' })
  @Matches(/^[A-Z]{4}[0-9]{5}[A-Z]{1}$/, { message: 'TAN format is invalid (e.g., ABCD12345E)' })
  tan?: string;

  @ApiPropertyOptional({ description: 'Parent legal entity company ID' })
  @IsOptional()
  @IsUUID('4', { message: 'Parent company ID must be a valid UUID' })
  parentCompanyId?: string;

  @ApiPropertyOptional({ example: 'hr@acme.com', description: 'Company email' })
  @IsEmail({}, { message: 'Email must be a valid email address' })
  @IsOptional()
  email?: string;

  @ApiPropertyOptional({ example: '+91-9876543210', description: 'Company phone' })
  @IsString({ message: 'Phone must be a string' })
  @IsOptional()
  @MinLength(10, { message: 'Phone must be at least 10 characters long' })
  @MaxLength(20, { message: 'Phone must not exceed 20 characters' })
  @Matches(/^[+]?[\d\s\-()]+$/, { message: 'Phone format is invalid' })
  phone?: string;

  @ApiPropertyOptional({ example: 'https://acme.com', description: 'Company website' })
  @IsUrl({}, { message: 'Website must be a valid URL' })
  @IsOptional()
  website?: string;

  @ApiPropertyOptional({ example: 4, description: 'Fiscal year start month (1-12)', default: 4 })
  @IsInt({ message: 'Fiscal year start must be an integer' })
  @Min(1, { message: 'Fiscal year start must be at least 1' })
  @Max(12, { message: 'Fiscal year start must not exceed 12' })
  @IsOptional()
  @Type(() => Number)
  fiscalYearStart?: number;

  @ApiPropertyOptional({
    example: 'Asia/Kolkata',
    description: 'Timezone',
    default: 'Asia/Kolkata',
  })
  @IsString({ message: 'Timezone must be a string' })
  @IsOptional()
  timezone?: string;

  @ApiProperty({ example: 'USD', description: 'Currency code (ISO 4217)' })
  @IsString({ message: 'Currency must be a string' })
  @MinLength(3, { message: 'Currency code must be 3 characters (ISO 4217)' })
  @MaxLength(3, { message: 'Currency code must be 3 characters (ISO 4217)' })
  @Matches(/^[A-Z]{3}$/, {
    message: 'Currency code must be uppercase 3-letter ISO code (e.g., USD, EUR)',
  })
  currency: string;

  @ApiPropertyOptional({ example: 'DD/MM/YYYY', description: 'Date format' })
  @IsString({ message: 'Date format must be a string' })
  @IsOptional()
  @Matches(/^(DD|MM|YYYY)(\/|-)(DD|MM|YYYY)(\/|-)(DD|MM|YYYY)$/, {
    message: 'Date format is invalid (e.g., DD/MM/YYYY)',
  })
  dateFormat?: string;

  @ApiPropertyOptional({
    example: '24_HOUR',
    description: 'Time format preference',
    enum: ['12_HOUR', '24_HOUR'],
  })
  @IsString({ message: 'Time format must be a string' })
  @IsOptional()
  @IsIn(['12_HOUR', '24_HOUR'], { message: 'Time format must be either 12_HOUR or 24_HOUR' })
  timeFormat?: string;

  @ApiPropertyOptional({ example: 'en', description: 'Language preference (ISO-like code)' })
  @IsString({ message: 'Language must be a string' })
  @IsOptional()
  @Matches(/^[a-z]{2}(-[A-Z]{2})?$/, {
    message: 'Language should be a locale code such as en or en-US',
  })
  language?: string;

  @ApiPropertyOptional({
    description: 'Working days configuration',
    example: { weekStart: 'MONDAY', weekends: ['SATURDAY', 'SUNDAY'], workingDaysPerWeek: 5 },
  })
  @IsOptional()
  @IsObject({ message: 'Working days configuration must be an object' })
  workingDays?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Statutory compliance settings',
    example: { pfEnabled: true, esiEnabled: true, gratuityEnabled: true },
  })
  @IsOptional()
  @IsObject({ message: 'Statutory compliance settings must be an object' })
  statutoryCompliance?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Enable Provident Fund compliance for this company' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'PF enabled flag must be a boolean' })
  pfEnabled?: boolean;

  @ApiPropertyOptional({ example: 'MH/BAN/1234567', description: 'PF registration number' })
  @IsOptional()
  @IsString({ message: 'PF registration number must be a string' })
  @MaxLength(30, { message: 'PF registration number must not exceed 30 characters' })
  @Matches(/^[A-Z0-9/-]{4,30}$/, {
    message: 'PF registration number may contain uppercase letters, numbers, slash, and hyphen',
  })
  pfRegistrationNumber?: string;

  @ApiPropertyOptional({ example: 'MH/BAN', description: 'PF establishment code' })
  @IsOptional()
  @IsString({ message: 'PF establishment code must be a string' })
  @MaxLength(30, { message: 'PF establishment code must not exceed 30 characters' })
  @Matches(/^[A-Z0-9/-]{4,30}$/, {
    message: 'PF establishment code may contain uppercase letters, numbers, slash, and hyphen',
  })
  pfEstablishmentCode?: string;

  @ApiPropertyOptional({ description: 'Enable ESI compliance for this company' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'ESI enabled flag must be a boolean' })
  esiEnabled?: boolean;

  @ApiPropertyOptional({
    example: '12345678901234567',
    description: '17-digit ESI registration number',
  })
  @IsOptional()
  @IsString({ message: 'ESI registration number must be a string' })
  @Matches(/^[0-9]{17}$/, { message: 'ESI registration number must be exactly 17 digits' })
  esiRegistrationNumber?: string;

  @ApiPropertyOptional({ description: 'Enable Professional Tax compliance for this company' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Professional tax enabled flag must be a boolean' })
  professionalTaxEnabled?: boolean;

  @ApiPropertyOptional({
    example: 'KA/PT/12345',
    description: 'Professional Tax registration number',
  })
  @IsOptional()
  @IsString({ message: 'Professional Tax registration number must be a string' })
  @MaxLength(30, { message: 'Professional Tax registration number must not exceed 30 characters' })
  @Matches(/^[A-Z0-9/-]{4,30}$/, {
    message:
      'Professional Tax registration number may contain uppercase letters, numbers, slash, and hyphen',
  })
  professionalTaxRegistrationNumber?: string;

  @ApiPropertyOptional({ example: 'KA', description: 'Professional Tax state code' })
  @IsOptional()
  @IsString({ message: 'Professional Tax state must be a string' })
  @MaxLength(2, { message: 'Professional Tax state must be a two-letter state code' })
  @Matches(/^[A-Z]{2}$/, {
    message: 'Professional Tax state must be a two-letter uppercase code',
  })
  professionalTaxState?: string;

  @ApiPropertyOptional({
    description: 'Branding settings (colors, tagline, etc.)',
    example: { primaryColor: '#1E40AF', secondaryColor: '#0F172A', accentColor: '#F59E0B' },
  })
  @IsOptional()
  @IsObject({ message: 'Branding settings must be an object' })
  branding?: Record<string, unknown>;
}
