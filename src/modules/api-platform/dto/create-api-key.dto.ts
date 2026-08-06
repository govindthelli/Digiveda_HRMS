import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  IsInt,
  Min,
  IsUUID,
  IsEnum,
  IsDateString,
} from 'class-validator';
import { Type } from 'class-transformer';
import { IsIpOrCidrArray } from '../util/is-ip-or-cidr.validator';

export enum RateLimitUnit {
  MINUTE = 'minute',
  HOUR = 'hour',
  DAY = 'day',
}

export enum ApiEnvironmentDto {
  SANDBOX = 'SANDBOX',
  PRODUCTION = 'PRODUCTION',
}

export class CreateApiKeyDto {
  @ApiProperty({ example: 'Production API Key' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: 'API key for production environment integration' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  @IsUUID()
  @IsNotEmpty()
  companyId: string;

  @ApiPropertyOptional({
    description: 'Array of permission scopes',
    example: ['employees:read', 'employees:write', 'attendance:read', 'payroll:read'],
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  scopes?: string[];

  @ApiPropertyOptional({
    description: 'IP addresses or CIDR ranges allowed to use this key',
    example: ['192.168.1.1', '10.0.0.0/24'],
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @IsIpOrCidrArray()
  ipWhitelist?: string[];

  @ApiPropertyOptional({
    default: 1000,
    description: 'Number of requests allowed per rate limit unit',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  rateLimit?: number;

  @ApiPropertyOptional({ enum: RateLimitUnit, default: RateLimitUnit.HOUR })
  @IsOptional()
  @IsEnum(RateLimitUnit)
  rateLimitUnit?: RateLimitUnit;

  @ApiPropertyOptional({
    enum: ApiEnvironmentDto,
    default: ApiEnvironmentDto.PRODUCTION,
    description: 'Execution environment for this API key',
  })
  @IsOptional()
  @IsEnum(ApiEnvironmentDto)
  environment?: ApiEnvironmentDto;

  @ApiPropertyOptional({ example: '2025-12-31T23:59:59Z', description: 'Optional expiration date' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
