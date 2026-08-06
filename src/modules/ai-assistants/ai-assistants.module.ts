import { Module } from '@nestjs/common';
import { LocalHuggingFaceAiModule } from '../../common/ai';
import { AiAssistantsController } from './ai-assistants.controller';
import { AiAssistantsService } from './ai-assistants.service';

@Module({
  imports: [LocalHuggingFaceAiModule],
  controllers: [AiAssistantsController],
  providers: [AiAssistantsService],
  exports: [AiAssistantsService],
})
export class AiAssistantsModule {}
