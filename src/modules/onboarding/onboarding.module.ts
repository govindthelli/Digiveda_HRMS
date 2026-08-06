import { Module } from '@nestjs/common';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { OnboardingTemplatesModule } from '../onboarding-templates/onboarding-templates.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [OnboardingTemplatesModule, NotificationsModule],
  controllers: [OnboardingController],
  providers: [OnboardingService],
  exports: [OnboardingService],
})
export class OnboardingModule {}
