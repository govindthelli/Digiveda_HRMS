import { Module } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';
import { EmailModule } from '../email/email.module';
import { ApiPlatformModule } from '../api-platform/api-platform.module';
import { ReportsExternalController } from './reports-external.controller';
import { ReportsApiAuthGuard } from './reports-api-auth.guard';
import { AdminConfigModule } from '../admin-config/admin-config.module';

@Module({
  imports: [EmailModule, ApiPlatformModule, AdminConfigModule],
  controllers: [ReportsController, ReportsExternalController],
  providers: [ReportsService, ReportsApiAuthGuard],
  exports: [ReportsService],
})
export class ReportsModule {}
