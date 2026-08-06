import { Module } from '@nestjs/common';
import { CompaniesService } from './companies.service';
import { CompaniesController } from './companies.controller';
import { BrandingController } from './branding.controller';

@Module({
  controllers: [CompaniesController, BrandingController],
  providers: [CompaniesService],
  exports: [CompaniesService],
})
export class CompaniesModule {}
