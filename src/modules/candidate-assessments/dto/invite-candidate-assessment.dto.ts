import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString } from 'class-validator';

export class InviteCandidateAssessmentDto {
  @ApiPropertyOptional({ description: 'Custom invitation message' })
  @IsOptional()
  @IsString()
  message?: string;

  @ApiPropertyOptional({ description: 'Provider launch/test URL' })
  @IsOptional()
  @IsString()
  providerLaunchUrl?: string;

  @ApiPropertyOptional({ description: 'Override due date for invitation' })
  @IsOptional()
  @IsDateString()
  dueAt?: string;
}
