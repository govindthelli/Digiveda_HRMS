import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { LiveChatService } from './live-chat.service';
import { LiveChatController } from './live-chat.controller';

@Module({
  imports: [PrismaModule, RealtimeModule],
  controllers: [LiveChatController],
  providers: [LiveChatService],
  exports: [LiveChatService],
})
export class LiveChatModule {}
