import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterPushTokenDto {
  @ApiProperty({
    description: 'Device push token (Expo / FCM / APNS)',
    example: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]',
  })
  @IsString()
  @MinLength(16)
  @MaxLength(512)
  token: string;

  @ApiPropertyOptional({
    description: 'Push provider',
    example: 'EXPO',
    default: 'EXPO',
  })
  @IsOptional()
  @IsString()
  @IsIn(['EXPO', 'FCM', 'APNS'])
  provider?: string;

  @ApiPropertyOptional({
    description: 'Device platform',
    example: 'android',
    default: 'android',
  })
  @IsOptional()
  @IsString()
  @IsIn(['android', 'ios', 'web'])
  platform?: string;

  @ApiPropertyOptional({
    description: 'Device binding identifier from mobile client',
    example: 'pixel-9-1741083625000',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  deviceBindingId?: string;
}

export class UnregisterPushTokenDto {
  @ApiPropertyOptional({
    description:
      'Specific token to unregister. If omitted, all active tokens for current user are deactivated.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  token?: string;
}
