import { Module } from '@nestjs/common';
import { CompensatoryOffController } from './compensatory-off.controller';
import { CompensatoryOffService } from './compensatory-off.service';
import { PrismaModule } from '../../common/prisma';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [CompensatoryOffController],
  providers: [CompensatoryOffService],
  exports: [CompensatoryOffService],
})
export class CompensatoryOffModule {}
