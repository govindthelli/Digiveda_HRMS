import { Module } from '@nestjs/common';
import { LocalHuggingFaceAiModule } from '../../common/ai';
import { LettersController } from './letters.controller';
import { LettersService } from './letters.service';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { EmailModule } from '../email/email.module';
import { FileUploadModule } from '../file-upload/file-upload.module';

@Module({
  imports: [PrismaModule, EmailModule, FileUploadModule, LocalHuggingFaceAiModule],
  controllers: [LettersController],
  providers: [LettersService],
  exports: [LettersService],
})
export class LettersModule {}
