import { Module } from '@nestjs/common';
import { ManpowerPlanningModule } from '../manpower-planning/manpower-planning.module';
import { AdminConfigModule } from '../admin-config/admin-config.module';
import { JobRequisitionsController } from './job-requisitions.controller';
import { JobRequisitionsService } from './job-requisitions.service';

@Module({
  imports: [ManpowerPlanningModule, AdminConfigModule],
  controllers: [JobRequisitionsController],
  providers: [JobRequisitionsService],
  exports: [JobRequisitionsService],
})
export class JobRequisitionsModule {}
