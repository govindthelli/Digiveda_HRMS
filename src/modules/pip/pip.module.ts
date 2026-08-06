import { Module } from '@nestjs/common';
import { PipService } from './pip.service';
import { PipController } from './pip.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [PipController],
  providers: [PipService],
  exports: [PipService],
})
export class PipModule {}
