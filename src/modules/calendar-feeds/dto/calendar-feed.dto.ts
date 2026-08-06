import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { CalendarFeedType } from '@prisma/client';

export class CreateCalendarFeedDto {
  @ApiProperty({ enum: CalendarFeedType, description: 'Type of calendar feed' })
  @IsEnum(CalendarFeedType)
  feedType: CalendarFeedType;

  @ApiPropertyOptional({
    description: 'User-friendly label for this feed',
    example: 'My Outlook Sync',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;
}
