import { Module } from '@nestjs/common';
import { ThreeSixtyFeedbackService } from './three-sixty-feedback.service';
import { ThreeSixtyFeedbackController } from './three-sixty-feedback.controller';

@Module({
  controllers: [ThreeSixtyFeedbackController],
  providers: [ThreeSixtyFeedbackService],
  exports: [ThreeSixtyFeedbackService],
})
export class ThreeSixtyFeedbackModule {}
