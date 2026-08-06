import { Module } from '@nestjs/common';
import { LocalHuggingFaceAiService } from './local-huggingface-ai.service';

@Module({
  providers: [LocalHuggingFaceAiService],
  exports: [LocalHuggingFaceAiService],
})
export class LocalHuggingFaceAiModule {}
