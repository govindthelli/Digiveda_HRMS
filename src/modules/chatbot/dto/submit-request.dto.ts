import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TicketCategory, TicketPriority } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class SubmitRequestDto {
  @ApiProperty({
    description: 'Ticket subject',
    maxLength: 200,
  })
  @IsString()
  @MaxLength(200)
  subject: string;

  @ApiProperty({
    description: 'Detailed request description',
  })
  @IsString()
  description: string;

  @ApiProperty({
    enum: TicketCategory,
    description: 'Helpdesk category',
  })
  @IsEnum(TicketCategory)
  category: TicketCategory;

  @ApiPropertyOptional({
    enum: TicketPriority,
    description: 'Ticket priority',
    default: TicketPriority.MEDIUM,
  })
  @IsOptional()
  @IsEnum(TicketPriority)
  priority?: TicketPriority;

  @ApiPropertyOptional({
    description: 'Current chatbot session id (if request is created from an active chat)',
  })
  @IsOptional()
  @IsString()
  sessionId?: string;
}
