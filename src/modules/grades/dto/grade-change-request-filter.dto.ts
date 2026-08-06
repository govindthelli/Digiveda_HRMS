import { ApiPropertyOptional } from '@nestjs/swagger';
import { GradeChangeRequestStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { PaginationDto } from '../../../common/dto';

export class GradeChangeRequestFilterDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Company ID' })
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @ApiPropertyOptional({ enum: GradeChangeRequestStatus, description: 'Filter by workflow status' })
  @IsOptional()
  @IsEnum(GradeChangeRequestStatus)
  status?: GradeChangeRequestStatus;

  @ApiPropertyOptional({ description: 'Filter by employee ID' })
  @IsOptional()
  @IsUUID('4')
  employeeId?: string;
}
