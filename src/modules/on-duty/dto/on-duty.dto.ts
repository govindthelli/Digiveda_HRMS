import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateOnDutyDto {
  @ApiProperty({ example: '2026-12-20' })
  @IsDateString()
  fromDate!: string;

  @ApiProperty({ example: '2026-12-20' })
  @IsDateString()
  toDate!: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({ description: 'HR may file this for someone in the same company.' })
  @IsOptional()
  @IsUUID('4')
  employeeId?: string;
}

export class DecideOnDutyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comments?: string;
}
