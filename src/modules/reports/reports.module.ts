import { Module } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';
import { EmailModule } from '../email/email.module';
import { ApiPlatformModule } from '../api-platform/api-platform.module';
import { ReportsExternalController } from './reports-external.controller';
import { ReportsApiAuthGuard } from './reports-api-auth.guard';
import { AdminConfigModule } from '../admin-config/admin-config.module';
import { FileUploadModule } from '../file-upload/file-upload.module';
import { ScheduledReportDeliveryFlagService } from './scheduled-delivery/scheduled-report-delivery-flag.service';
import { ScheduledReportLedgerService } from './scheduled-delivery/scheduled-report-ledger.service';
import { ScheduledReportDeliveriesService } from './scheduled-delivery/scheduled-report-deliveries.service';
import {
  ScheduledReportDeliveriesController,
  ScheduledReportExportDownloadController,
} from './scheduled-delivery/scheduled-report-deliveries.controller';

@Module({
  imports: [EmailModule, ApiPlatformModule, AdminConfigModule, FileUploadModule],
  controllers: [
    ReportsController,
    ReportsExternalController,
    ScheduledReportDeliveriesController,
    ScheduledReportExportDownloadController,
  ],
  providers: [
    ReportsService,
    ReportsApiAuthGuard,
    // Scheduled report delivery ledger (Phase 2). Off unless SCHEDULED_REPORT_LEDGER_ENABLED
    // and the company flag are both on.
    ScheduledReportDeliveryFlagService,
    ScheduledReportLedgerService,
    ScheduledReportDeliveriesService,
  ],
  exports: [ReportsService],
})
export class ReportsModule {}
