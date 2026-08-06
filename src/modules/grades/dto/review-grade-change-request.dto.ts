import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GradeChangeRequestStatus } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReviewGradeChangeRequestDto {
  @ApiProperty({
    enum: [
      GradeChangeRequestStatus.APPROVED,
      GradeChangeRequestStatus.REJECTED,
      GradeChangeRequestStatus.CANCELLED,
    ],
    description: 'Review decision',
  })
  @IsIn([
    GradeChangeRequestStatus.APPROVED,
    GradeChangeRequestStatus.REJECTED,
    GradeChangeRequestStatus.CANCELLED,
  ])
  decision: GradeChangeRequestStatus;

  @ApiPropertyOptional({ description: 'Review notes' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
