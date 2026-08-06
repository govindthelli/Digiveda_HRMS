import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { EmailModule } from '../email/email.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CommunicationHubController } from './communication-hub.controller';
import { CommunicationHubService } from './communication-hub.service';

@Module({
  imports: [ConfigModule, PrismaModule, NotificationsModule, EmailModule],
  controllers: [CommunicationHubController],
  providers: [CommunicationHubService],
  exports: [CommunicationHubService],
})
export class CommunicationHubModule {}
