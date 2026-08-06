import { Module } from '@nestjs/common';
import { RegularizationsService } from './regularizations.service';
import { RegularizationsController } from './regularizations.controller';
import { PrismaModule } from '../../common/prisma';

@Module({
  imports: [PrismaModule],
  controllers: [RegularizationsController],
  providers: [RegularizationsService],
  exports: [RegularizationsService],
})
export class RegularizationsModule {}
