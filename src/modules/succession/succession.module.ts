import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { SuccessionController } from './succession.controller';
import { SuccessionService } from './succession.service';

@Module({
  imports: [PrismaModule],
  controllers: [SuccessionController],
  providers: [SuccessionService],
  exports: [SuccessionService],
})
export class SuccessionModule {}
