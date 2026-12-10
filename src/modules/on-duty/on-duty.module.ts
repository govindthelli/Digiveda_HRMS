import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma';
import { OnDutyController } from './on-duty.controller';
import { OnDutyService } from './on-duty.service';

@Module({
  imports: [PrismaModule],
  controllers: [OnDutyController],
  providers: [OnDutyService],
  exports: [OnDutyService],
})
export class OnDutyModule {}
