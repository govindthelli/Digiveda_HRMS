import {
  IsString,
  IsUUID,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsEnum,
  IsIn,
  Min,
  Max,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

export enum CheckInMethodDto {
  GPS = 'GPS',
  QR_CODE = 'QR_CODE',
  BIOMETRIC = 'BIOMETRIC',
  MANUAL = 'MANUAL',
  NFC = 'NFC',
  WIFI = 'WIFI',
  GEOMARK = 'GEOMARK',
}

export enum DeviceIntegrityStatusDto {
  SAFE = 'SAFE',
  ROOTED = 'ROOTED',
  JAILBROKEN = 'JAILBROKEN',
  EMULATOR = 'EMULATOR',
  UNKNOWN = 'UNKNOWN',
}

export class CheckInDto {
  @ApiPropertyOptional({
    description: 'Optional for privileged users. Ignored for employee self-service requests.',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional({ example: 28.6139 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  latitude?: number;

  @ApiPropertyOptional({ example: 77.209 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  longitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: CheckInMethodDto, default: 'GPS' })
  @IsOptional()
  @IsEnum(CheckInMethodDto)
  method?: CheckInMethodDto;

  @ApiPropertyOptional({
    description: 'Scheme swipe the person chose. GPS live tracking is not a punch method.',
    enum: ['WEB_SIGN_IN', 'MANUAL_MOBILE', 'GEOFENCE', 'GEOMARK', 'SELFIE'],
  })
  @IsOptional()
  @IsIn(['WEB_SIGN_IN', 'MANUAL_MOBILE', 'GEOFENCE', 'GEOMARK', 'SELFIE'])
  swipeMethod?: string;

  @ApiPropertyOptional({ description: 'Device ID or IMEI' })
  @IsOptional()
  @IsString()
  deviceId?: string;

  @ApiPropertyOptional({ description: 'Tablet kiosk token. Checked when a kiosk punch is used.' })
  @IsOptional()
  @IsString()
  kioskToken?: string;

  @ApiPropertyOptional({
    description: 'Biometric device ID/code when another method is used as its offline fallback',
  })
  @IsOptional()
  @IsString()
  biometricDeviceId?: string;

  @ApiPropertyOptional({
    enum: CheckInMethodDto,
    description: 'Fallback method for offline biometric devices',
  })
  @IsOptional()
  @IsEnum(CheckInMethodDto)
  fallbackMethod?: CheckInMethodDto;

  @ApiPropertyOptional({ description: 'Selfie photo URL' })
  @IsOptional()
  @IsString()
  photo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ipAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ description: 'Flag if mock location is detected on device' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isMockLocation?: boolean;

  @ApiPropertyOptional({ description: 'Flag if VPN is detected' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isVpnDetected?: boolean;

  @ApiPropertyOptional({ description: 'Flag if GPS spoofing is detected by device SDK' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isGpsSpoofingDetected?: boolean;

  @ApiPropertyOptional({
    enum: DeviceIntegrityStatusDto,
    description: 'Device integrity state from mobile security checks',
  })
  @IsOptional()
  @IsEnum(DeviceIntegrityStatusDto)
  deviceIntegrityStatus?: DeviceIntegrityStatusDto;

  @ApiPropertyOptional({ description: 'Explicit rooted flag from device attestation SDK' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isRooted?: boolean;

  @ApiPropertyOptional({ description: 'Explicit jailbreak flag from device attestation SDK' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isJailbroken?: boolean;

  @ApiPropertyOptional({ description: 'Current connected WiFi SSID at check-in time' })
  @IsOptional()
  @IsString()
  wifiSsid?: string;

  @ApiPropertyOptional({ description: 'Resolved Bluetooth beacon identifier' })
  @IsOptional()
  @IsString()
  bluetoothBeaconId?: string;

  @ApiPropertyOptional({ description: 'QR token used for backup check-in validation' })
  @IsOptional()
  @IsString()
  qrToken?: string;

  @ApiPropertyOptional({ description: 'NFC token used for check-in validation' })
  @IsOptional()
  @IsString()
  nfcToken?: string;

  @ApiPropertyOptional({ description: 'Floor zone identifier selected by client app' })
  @IsOptional()
  @IsString()
  floorZoneName?: string;

  @ApiPropertyOptional({ description: 'Location accuracy in meters' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  locationAccuracyMeters?: number;

  @ApiPropertyOptional({ description: 'Liveness score from selfie engine (0-1)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  livenessScore?: number;

  @ApiPropertyOptional({
    description: 'Network type used for check-in',
    enum: ['WIFI', 'MOBILE_DATA', 'VPN', 'UNKNOWN'],
  })
  @IsOptional()
  @IsIn(['WIFI', 'MOBILE_DATA', 'VPN', 'UNKNOWN'])
  networkType?: 'WIFI' | 'MOBILE_DATA' | 'VPN' | 'UNKNOWN';
}
