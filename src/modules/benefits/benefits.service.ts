import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BenefitsEsopService } from './benefits-esop.service';

@Injectable()
export class BenefitsService extends BenefitsEsopService {
  constructor(protected readonly prisma: PrismaService) {
    super(prisma);
  }
}
