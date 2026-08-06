import { ApiPropertyOptional } from '@nestjs/swagger';
import { PositionStatus, PositionWorkflowStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { PaginationDto } from '../../../common/dto';

export class PositionFilterDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Company ID' })
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @ApiPropertyOptional({ enum: PositionStatus })
  @IsOptional()
  @IsEnum(PositionStatus)
  status?: PositionStatus;

  @ApiPropertyOptional({ enum: PositionWorkflowStatus })
  @IsOptional()
  @IsEnum(PositionWorkflowStatus)
  workflowStatus?: PositionWorkflowStatus;

  @ApiPropertyOptional({ description: 'Department ID' })
  @IsOptional()
  @IsUUID('4')
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Location ID' })
  @IsOptional()
  @IsUUID('4')
  locationId?: string;

  @ApiPropertyOptional({ description: 'Return only vacant positions', default: false })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  vacantOnly?: boolean = false;

  @ApiPropertyOptional({ description: 'Include inactive positions', default: false })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  includeInactive?: boolean = false;
}
