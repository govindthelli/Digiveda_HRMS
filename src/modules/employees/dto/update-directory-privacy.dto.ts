import { ApiPropertyOptional } from '@nestjs/swagger';
import { EmployeeDirectoryVisibility } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';

export class UpdateDirectoryPrivacyDto {
  @ApiPropertyOptional({ enum: EmployeeDirectoryVisibility })
  @IsEnum(EmployeeDirectoryVisibility)
  @IsOptional()
  directoryVisibility?: EmployeeDirectoryVisibility;

  @ApiPropertyOptional({ description: 'Show email in directory' })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  showEmailInDirectory?: boolean;

  @ApiPropertyOptional({ description: 'Show phone number in directory' })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  showPhoneInDirectory?: boolean;

  @ApiPropertyOptional({ description: 'Show birthday in directory' })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  showBirthdayInDirectory?: boolean;

  @ApiPropertyOptional({ description: 'Show work anniversary in directory' })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  showWorkAnniversaryInDirectory?: boolean;
}
