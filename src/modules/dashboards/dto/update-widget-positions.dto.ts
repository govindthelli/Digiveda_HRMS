import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsObject, IsString, ValidateNested } from 'class-validator';

export class WidgetPositionDto {
  @ApiProperty()
  @IsString()
  id: string;

  @ApiProperty()
  @IsObject()
  position: Record<string, unknown>;
}

export class UpdateWidgetPositionsDto {
  @ApiProperty({ type: [WidgetPositionDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => WidgetPositionDto)
  positions: WidgetPositionDto[];
}
