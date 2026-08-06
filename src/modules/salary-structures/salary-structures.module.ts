import { Module } from '@nestjs/common';
import { SalaryStructuresController } from './salary-structures.controller';
import { SalaryLegacyController } from './salary-legacy.controller';
import { SalaryStructuresService } from './salary-structures.service';
import { PrismaModule } from '../../common/prisma';

@Module({
  imports: [PrismaModule],
  controllers: [SalaryStructuresController, SalaryLegacyController],
  providers: [SalaryStructuresService],
  exports: [SalaryStructuresService],
})
export class SalaryStructuresModule {}
