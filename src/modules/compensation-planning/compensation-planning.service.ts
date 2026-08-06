import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CompensationPlanningAnalyticsService } from './compensation-planning-analytics.service';

export type { CompensationActorContext } from './compensation-planning-core.service';

@Injectable()
export class CompensationPlanningService extends CompensationPlanningAnalyticsService {
  constructor(protected readonly prisma: PrismaService) {
    super(prisma);
  }
}
