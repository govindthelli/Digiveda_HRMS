import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma';
import { BiometricService } from './biometric.service';
import { BiometricController } from './biometric.controller';

@Module({
  imports: [PrismaModule],
  providers: [BiometricService],
  controllers: [BiometricController],
  exports: [BiometricService],
})
export class BiometricModule {}
