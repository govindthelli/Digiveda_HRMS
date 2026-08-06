import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { CandidateAssessmentsController } from './candidate-assessments.controller';
import { CandidateAssessmentsService } from './candidate-assessments.service';

@Module({
  imports: [NotificationsModule],
  controllers: [CandidateAssessmentsController],
  providers: [CandidateAssessmentsService],
  exports: [CandidateAssessmentsService],
})
export class CandidateAssessmentsModule {}
