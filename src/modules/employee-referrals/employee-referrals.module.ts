import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmployeeReferralsController } from './employee-referrals.controller';
import { EmployeeReferralsService } from './employee-referrals.service';

@Module({
  imports: [NotificationsModule],
  controllers: [EmployeeReferralsController],
  providers: [EmployeeReferralsService],
  exports: [EmployeeReferralsService],
})
export class EmployeeReferralsModule {}
