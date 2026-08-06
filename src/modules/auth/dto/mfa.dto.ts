import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, MaxLength } from 'class-validator';

export class MfaCodeDto {
  @ApiProperty({ description: 'Authenticator (TOTP) code or recovery code' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code!: string;
}
