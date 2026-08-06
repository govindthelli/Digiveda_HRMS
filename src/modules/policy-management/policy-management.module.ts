import { Module } from '@nestjs/common';
import { PolicyManagementController } from './policy-management.controller';
import { PolicyManagementService } from './policy-management.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { FileUploadModule } from '../file-upload/file-upload.module';

@Module({
  imports: [NotificationsModule, FileUploadModule],
  controllers: [PolicyManagementController],
  providers: [PolicyManagementService],
  exports: [PolicyManagementService],
})
export class PolicyManagementModule {}
