import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class EnsureMobileDeviceBindingDto {
  @ApiProperty({
    description: 'Stable installation identifier stored locally on the mobile app',
    example: 'install-01hzz7m7kr1v9yn6f7z8q9w0ab',
  })
  @IsString()
  @MinLength(12)
  @MaxLength(255)
  installationId: string;

  @ApiPropertyOptional({
    description: 'Mobile platform',
    example: 'android',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  platform?: string;

  @ApiPropertyOptional({
    description: 'User-visible device name',
    example: 'Kapil Pixel 9',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  deviceName?: string;

  @ApiPropertyOptional({
    description: 'Device model identifier',
    example: 'Pixel 9',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  deviceModel?: string;

  @ApiPropertyOptional({
    description: 'App version reported by the mobile client',
    example: '1.0.0',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  appVersion?: string;
}
