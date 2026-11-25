import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterKioskDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  locationId?: string;
}

export class DecideSelfieDto {
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
