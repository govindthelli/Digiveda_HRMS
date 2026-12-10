import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, IsString, MinLength } from 'class-validator';

export class KioskPunchDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  employeeCode: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  kioskToken: string;

  @ApiProperty({ enum: ['check-in', 'check-out'] })
  @IsIn(['check-in', 'check-out'])
  mode: 'check-in' | 'check-out';

  @ApiProperty()
  @IsString()
  @MinLength(1)
  photo: string;

  @ApiProperty()
  @IsNumber()
  latitude: number;

  @ApiProperty()
  @IsNumber()
  longitude: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  locationAccuracyMeters?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;
}
