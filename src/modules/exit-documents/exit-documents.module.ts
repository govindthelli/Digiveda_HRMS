import { Module } from '@nestjs/common';
import { ExitDocumentsController } from './exit-documents.controller';
import { ExitDocumentsService } from './exit-documents.service';
import { FileUploadModule } from '../file-upload/file-upload.module';

@Module({
  imports: [FileUploadModule],
  controllers: [ExitDocumentsController],
  providers: [ExitDocumentsService],
  exports: [ExitDocumentsService],
})
export class ExitDocumentsModule {}
