import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { BackgroundVerificationController } from './background-verification.controller';
import { BackgroundVerificationService } from './background-verification.service';

@Module({
  imports: [NotificationsModule],
  controllers: [BackgroundVerificationController],
  providers: [BackgroundVerificationService],
  exports: [BackgroundVerificationService],
})
export class BackgroundVerificationModule {}
