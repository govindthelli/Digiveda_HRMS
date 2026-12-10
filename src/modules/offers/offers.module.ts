import { Module } from '@nestjs/common';
import { CandidatesModule } from '../candidates/candidates.module';
import { EmployeesModule } from '../employees/employees.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { SalaryStructuresModule } from '../salary-structures/salary-structures.module';
import { OfferConversionService } from './offer-conversion.service';
import { OffersController } from './offers.controller';
import { OffersService } from './offers.service';

@Module({
  imports: [
    NotificationsModule,
    EmployeesModule,
    OnboardingModule,
    SalaryStructuresModule,
    CandidatesModule,
  ],
  controllers: [OffersController],
  providers: [OffersService, OfferConversionService],
  exports: [OffersService, OfferConversionService],
})
export class OffersModule {}
