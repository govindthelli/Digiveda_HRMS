import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUrl,
  IsArray,
  IsBoolean,
  IsInt,
  Min,
  MinLength,
  IsUUID,
  IsObject,
  IsEnum,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { WebhookEventType } from '@prisma/client';

export class CreateWebhookDto {
  @ApiProperty({ example: 'Employee Events Webhook' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: 'Webhook for syncing employee data to external system' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty()
  @IsUrl({ require_protocol: true, protocols: ['https'] })
  @IsNotEmpty()
  url: string;

  @ApiPropertyOptional({
    example: 'a-strong-secret-of-at-least-32-characters',
    description:
      'HMAC signing secret for webhook verification. Must be at least 32 characters; omit to have a cryptographically strong secret generated automatically.',
    minLength: 32,
  })
  @IsOptional()
  @IsString()
  @MinLength(32, { message: 'Webhook secret must be at least 32 characters long' })
  secret?: string;

  @ApiProperty({
    description: 'Array of event types to subscribe to',
    enum: WebhookEventType,
    isArray: true,
    example: ['EMPLOYEE_CREATED', 'EMPLOYEE_UPDATED', 'ATTENDANCE_MARKED'],
  })
  @IsArray()
  @IsNotEmpty({ each: true })
  @IsEnum(WebhookEventType, { each: true })
  events: WebhookEventType[];

  @ApiPropertyOptional({
    description: 'Custom headers to include in webhook requests',
    example: { 'X-Custom-Header': 'value', Authorization: 'Bearer token' },
  })
  @IsOptional()
  @IsObject()
  headers?: Record<string, string>;

  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  @IsUUID()
  @IsNotEmpty()
  companyId: string;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440001',
    description: 'Optional integration ID to associate this webhook with',
  })
  @IsOptional()
  @IsUUID()
  integrationId?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 3, minimum: 0, maximum: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  retryCount?: number;

  @ApiPropertyOptional({
    default: 30000,
    minimum: 1000,
    maximum: 120000,
    description: 'Timeout in milliseconds',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  timeoutMs?: number;
}
