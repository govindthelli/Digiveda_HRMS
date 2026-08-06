import { Module } from '@nestjs/common';
import { EmployeesService } from './employees.service';
import { EmployeesController } from './employees.controller';
import { FaceVerificationService } from './face-verification.service';
import { IdentityVerificationService } from './identity-verification.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { LettersModule } from '../letters/letters.module';
import { AdminConfigModule } from '../admin-config/admin-config.module';
import { WebhooksModule } from '../webhooks/webhooks.module';

@Module({
  imports: [NotificationsModule, LettersModule, AdminConfigModule, WebhooksModule],
  controllers: [EmployeesController],
  providers: [EmployeesService, FaceVerificationService, IdentityVerificationService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
