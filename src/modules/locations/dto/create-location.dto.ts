import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsUUID,
  MaxLength,
  MinLength,
  IsNumber,
  IsInt,
  Min,
  Max,
  IsEmail,
  Matches,
  IsObject,
  IsBoolean,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

export class CreateLocationDto {
  @ApiProperty({ example: 'Bangalore Office', description: 'Location name' })
  @IsString({ message: 'Location name must be a string' })
  @IsNotEmpty({ message: 'Location name is required' })
  @MinLength(2, { message: 'Location name must be at least 2 characters long' })
  @MaxLength(100, { message: 'Location name must not exceed 100 characters' })
  name: string;

  @ApiProperty({ example: 'BLR', description: 'Location code' })
  @IsString({ message: 'Location code must be a string' })
  @IsNotEmpty({ message: 'Location code is required' })
  @MinLength(2, { message: 'Location code must be at least 2 characters long' })
  @MaxLength(20, { message: 'Location code must not exceed 20 characters' })
  code: string;

  @ApiPropertyOptional({ description: 'Address line 1' })
  @IsString({ message: 'Address line 1 must be a string' })
  @IsOptional()
  @MaxLength(200, { message: 'Address line 1 must not exceed 200 characters' })
  addressLine1?: string;

  @ApiPropertyOptional({ description: 'Address line 2' })
  @IsString({ message: 'Address line 2 must be a string' })
  @IsOptional()
  @MaxLength(200, { message: 'Address line 2 must not exceed 200 characters' })
  addressLine2?: string;

  @ApiPropertyOptional({ example: 'Bangalore', description: 'City name' })
  @IsString({ message: 'City must be a string' })
  @IsOptional()
  @MaxLength(100, { message: 'City must not exceed 100 characters' })
  city?: string;

  @ApiPropertyOptional({ example: 'Karnataka', description: 'State/Province name' })
  @IsString({ message: 'State must be a string' })
  @IsOptional()
  @MaxLength(100, { message: 'State must not exceed 100 characters' })
  state?: string;

  @ApiPropertyOptional({ example: 'India', description: 'Country name' })
  @IsString({ message: 'Country must be a string' })
  @IsOptional()
  @MaxLength(100, { message: 'Country must not exceed 100 characters' })
  country?: string;

  @ApiPropertyOptional({ example: '560001', description: 'Postal/ZIP code' })
  @IsString({ message: 'Pincode must be a string' })
  @IsOptional()
  @MaxLength(10, { message: 'Pincode must not exceed 10 characters' })
  pincode?: string;

  @ApiPropertyOptional({
    example: 12.9716,
    description: 'Latitude coordinate',
    minimum: -90,
    maximum: 90,
  })
  @IsNumber({}, { message: 'Latitude must be a number' })
  @IsOptional()
  @Min(-90, { message: 'Latitude must be at least -90' })
  @Max(90, { message: 'Latitude must not exceed 90' })
  @Type(() => Number)
  latitude?: number;

  @ApiPropertyOptional({
    example: 77.5946,
    description: 'Longitude coordinate',
    minimum: -180,
    maximum: 180,
  })
  @IsNumber({}, { message: 'Longitude must be a number' })
  @IsOptional()
  @Min(-180, { message: 'Longitude must be at least -180' })
  @Max(180, { message: 'Longitude must not exceed 180' })
  @Type(() => Number)
  longitude?: number;

  @ApiPropertyOptional({
    description:
      'When false, GPS punches skip the geo-fence for this office. Default true; the only safe way to allow punches without coordinates.',
    default: true,
  })
  @Transform(({ value }) =>
    value === undefined || value === null || value === ''
      ? undefined
      : value === true || value === 'true' || value === '1'
  )
  @IsBoolean({ message: 'Geo-fence enabled flag must be a boolean' })
  @IsOptional()
  geoFenceEnabled?: boolean;

  @ApiPropertyOptional({
    example: 100,
    description: 'Geo-fence radius in meters',
    minimum: 50,
    maximum: 10000,
  })
  @IsInt({ message: 'Radius must be an integer' })
  @Min(50, { message: 'Radius must be at least 50 meters' })
  @Max(10000, { message: 'Radius must not exceed 10000 meters' })
  @IsOptional()
  @Type(() => Number)
  radiusMeters?: number;

  @ApiPropertyOptional({ example: 'Asia/Kolkata', description: 'Timezone' })
  @IsString({ message: 'Timezone must be a string' })
  @IsOptional()
  timezone?: string;

  @ApiPropertyOptional({ description: 'GeoJSON polygon coordinates for advanced geofence' })
  @IsOptional()
  @IsObject()
  polygonGeoJson?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Floor/building zone definitions as JSON' })
  @IsOptional()
  @IsObject()
  floorZones?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Location grouping label', example: 'NORTH_REGION' })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Location group must not exceed 100 characters' })
  locationGroup?: string;

  @ApiPropertyOptional({ description: 'Working hours for this location as JSON' })
  @IsOptional()
  @IsObject()
  workingHours?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Location-level grace period in minutes',
    minimum: 0,
    maximum: 120,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  @Type(() => Number)
  gracePeriodMinutes?: number;

  @ApiPropertyOptional({ example: '+91-9876543210', description: 'Contact phone' })
  @IsString({ message: 'Phone must be a string' })
  @IsOptional()
  @MinLength(10, { message: 'Phone must be at least 10 characters long' })
  @MaxLength(20, { message: 'Phone must not exceed 20 characters' })
  @Matches(/^[+]?[\d\s\-()]+$/, { message: 'Phone format is invalid' })
  phone?: string;

  @ApiPropertyOptional({ example: 'blr@company.com', description: 'Contact email' })
  @IsEmail({}, { message: 'Email must be a valid email address' })
  @IsOptional()
  email?: string;

  @ApiPropertyOptional({ example: false, description: 'Whether this location is the head office' })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean({ message: 'Head office flag must be a boolean' })
  @IsOptional()
  isHeadOffice?: boolean;

  @ApiProperty({ description: 'Company ID' })
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  @IsNotEmpty({ message: 'Company ID is required' })
  companyId: string;
}
