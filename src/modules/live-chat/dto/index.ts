import { IsString, IsOptional, IsEnum, IsInt, IsBoolean, IsArray, Min, Max } from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HandoffStatus, LiveChatAgentStatus } from '@prisma/client';

// ===== Agent Management DTOs =====

export class RegisterAgentDto {
  @ApiPropertyOptional({ description: 'Max concurrent chats this agent can handle', default: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  maxConcurrentChats?: number;

  @ApiPropertyOptional({ description: 'Department specializations', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  departments?: string[];

  @ApiPropertyOptional({ description: 'Skill/category specializations', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  skills?: string[];
}

export class UpdateAgentStatusDto {
  @ApiProperty({ enum: LiveChatAgentStatus, description: 'Agent availability status' })
  @IsEnum(LiveChatAgentStatus)
  status: LiveChatAgentStatus;
}

export class UpdateAgentProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  maxConcurrentChats?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  departments?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  skills?: string[];
}

// ===== Handoff DTOs =====

export class RequestHandoffDto {
  @ApiProperty({ description: 'Session ID of the chatbot conversation' })
  @IsString()
  sessionId: string;

  @ApiPropertyOptional({ description: 'Reason for requesting human agent' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class AcceptHandoffDto {
  @ApiProperty({ description: 'Handoff ID to accept' })
  @IsString()
  handoffId: string;
}

export class TransferHandoffDto {
  @ApiProperty({ description: 'Employee ID of the target agent' })
  @IsString()
  targetAgentEmployeeId: string;

  @ApiPropertyOptional({ description: 'Reason for transfer' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ResolveHandoffDto {
  @ApiPropertyOptional({ description: 'Resolution notes' })
  @IsOptional()
  @IsString()
  resolutionNotes?: string;

  @ApiPropertyOptional({
    description: 'Return conversation to bot after resolution',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  returnToBot?: boolean;
}

export class AgentSendMessageDto {
  @ApiProperty({ description: 'Message content' })
  @IsString()
  content: string;

  @ApiPropertyOptional({ description: 'Internal note (not visible to user)', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isInternalNote?: boolean;
}
