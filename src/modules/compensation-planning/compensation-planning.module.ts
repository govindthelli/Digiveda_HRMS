import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { CompensationPlanningController } from './compensation-planning.controller';
import { CompensationPlanningService } from './compensation-planning.service';

@Module({
  imports: [PrismaModule],
  controllers: [CompensationPlanningController],
  providers: [CompensationPlanningService],
  exports: [CompensationPlanningService],
})
export class CompensationPlanningModule {}
