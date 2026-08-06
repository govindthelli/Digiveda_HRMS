import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma';
import { CalendarFeedsService } from './calendar-feeds.service';
import { CalendarFeedsController } from './calendar-feeds.controller';

@Module({
  imports: [PrismaModule],
  controllers: [CalendarFeedsController],
  providers: [CalendarFeedsService],
  exports: [CalendarFeedsService],
})
export class CalendarFeedsModule {}
