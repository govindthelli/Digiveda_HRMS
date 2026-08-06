import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';

export class UpdateMobilePreferencesDto {
  @ApiPropertyOptional({
    description: 'Enable or disable push notifications for the mobile app',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  notificationsEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Enable or disable biometric unlock preference',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  biometricEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Enable or disable privacy mode masking in the mobile UI',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  privacyModeEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Preferred mobile UI language',
    enum: ['EN', 'HI', 'AR'],
  })
  @IsOptional()
  @IsIn(['EN', 'HI', 'AR'])
  language?: 'EN' | 'HI' | 'AR';
}
