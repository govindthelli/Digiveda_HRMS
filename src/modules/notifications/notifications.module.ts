import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EmailModule } from '../email/email.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { DomainEventsService } from './domain-events.service';
import { NotificationInboxController } from './notification-inbox.controller';
import { NotificationInboxService } from './notification-inbox.service';
import { NotificationOutboxProcessor } from './notification-outbox.processor';
import { NotificationsService } from './notifications.service';

@Global()
@Module({
  imports: [ConfigModule, EmailModule, RealtimeModule],
  controllers: [NotificationInboxController],
  providers: [
    NotificationsService,
    NotificationOutboxProcessor,
    DomainEventsService,
    NotificationInboxService,
  ],
  exports: [NotificationsService, DomainEventsService, NotificationOutboxProcessor],
})
export class NotificationsModule {}
