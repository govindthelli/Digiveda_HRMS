import { Module } from '@nestjs/common';
import { LearningAnalyticsService } from './learning-analytics.service';
import { LearningAnalyticsController } from './learning-analytics.controller';

@Module({
  controllers: [LearningAnalyticsController],
  providers: [LearningAnalyticsService],
  exports: [LearningAnalyticsService],
})
export class LearningAnalyticsModule {}
