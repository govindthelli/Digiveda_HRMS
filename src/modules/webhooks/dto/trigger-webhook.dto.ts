import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsObject, IsOptional } from 'class-validator';
import { WebhookEventType } from '@prisma/client';

export class TriggerWebhookDto {
  @ApiProperty({ enum: WebhookEventType, example: 'EMPLOYEE_CREATED' })
  @IsEnum(WebhookEventType)
  @IsNotEmpty()
  eventType: WebhookEventType;

  @ApiProperty({
    description: 'Event payload data',
    example: {
      employeeId: '550e8400-e29b-41d4-a716-446655440000',
      firstName: 'John',
      lastName: 'Doe',
      email: 'john.doe@company.com',
      action: 'created',
    },
  })
  @IsObject()
  @IsNotEmpty()
  payload: Record<string, any>;

  @ApiPropertyOptional({
    description: 'Optional metadata',
    example: { triggeredBy: 'system', timestamp: '2024-01-15T10:30:00Z' },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
