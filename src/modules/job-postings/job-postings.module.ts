import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { AdminConfigModule } from '../admin-config/admin-config.module';
import { JobPortalsModule } from '../job-portals/job-portals.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { JobPostingDevRunnerMiddleware } from './job-posting-dev-runner.middleware';
import { JobPostingDueDateScheduler } from './job-posting-due-date.scheduler';
import { JobPostingsController } from './job-postings.controller';
import { JobPostingsService } from './job-postings.service';

@Module({
  imports: [NotificationsModule, AdminConfigModule, JobPortalsModule, AuditLogsModule],
  controllers: [JobPostingsController],
  providers: [JobPostingsService, JobPostingDueDateScheduler],
  exports: [JobPostingsService],
})
export class JobPostingsModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(JobPostingDevRunnerMiddleware).forRoutes({
      path: 'job-postings/auto-close/run',
      method: RequestMethod.POST,
    });
  }
}
