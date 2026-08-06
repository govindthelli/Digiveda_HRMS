import { Module, forwardRef } from '@nestjs/common';
import { LocalHuggingFaceAiModule } from '../../common/ai';
import { ChatbotService } from './chatbot.service';
import { ChatbotController } from './chatbot.controller';
import { HelpdeskModule } from '../helpdesk/helpdesk.module';
import { LiveChatModule } from '../live-chat/live-chat.module';
import { AdminConfigModule } from '../admin-config/admin-config.module';

@Module({
  imports: [
    HelpdeskModule,
    LocalHuggingFaceAiModule,
    forwardRef(() => LiveChatModule),
    AdminConfigModule,
  ],
  controllers: [ChatbotController],
  providers: [ChatbotService],
  exports: [ChatbotService],
})
export class ChatbotModule {}
