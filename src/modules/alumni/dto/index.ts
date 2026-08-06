import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';
import { Transform } from 'class-transformer';
import { AlumniStatus } from '@prisma/client';

export class UpdateAlumniProfileDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  networkOptIn?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  communicationEmail?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  rehireEligible?: boolean;

  @ApiPropertyOptional({ enum: AlumniStatus })
  @IsOptional()
  @IsEnum(AlumniStatus)
  status?: AlumniStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class SendAlumniCommunicationDto {
  @ApiProperty()
  @IsString()
  subject: string;

  @ApiProperty()
  @IsString()
  message: string;

  @ApiPropertyOptional({ default: 'EMAIL', description: 'EMAIL | SMS | BOTH' })
  @IsOptional()
  @IsString()
  channel?: string;
}

export class CreateAlumniProfileDto extends PartialType(UpdateAlumniProfileDto) {
  @ApiProperty()
  @IsString()
  resignationId: string;
}

export class SendBulkAlumniCommunicationDto extends SendAlumniCommunicationDto {
  @ApiPropertyOptional({ enum: AlumniStatus })
  @IsOptional()
  @IsEnum(AlumniStatus)
  status?: AlumniStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  rehireEligible?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  profileIds?: string[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeOptedOut?: boolean;
}
