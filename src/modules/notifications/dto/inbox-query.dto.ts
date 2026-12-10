import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { ASSIGNMENT_EVENT_KEYS } from '../domain-event.types';

export class InboxQueryDto extends PaginationDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  unreadOnly?: boolean;

  @IsOptional()
  @IsString()
  @IsIn([...ASSIGNMENT_EVENT_KEYS])
  eventKey?: string;
}
