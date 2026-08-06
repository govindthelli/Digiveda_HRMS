import { Module } from '@nestjs/common';
import { ExitInterviewsController } from './exit-interviews.controller';
import { ExitInterviewsService } from './exit-interviews.service';

@Module({
  controllers: [ExitInterviewsController],
  providers: [ExitInterviewsService],
  exports: [ExitInterviewsService],
})
export class ExitInterviewsModule {}
