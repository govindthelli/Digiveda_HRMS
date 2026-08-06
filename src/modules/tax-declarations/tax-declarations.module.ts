import { Module } from '@nestjs/common';
import { TaxDeclarationsController } from './tax-declarations.controller';
import { TaxDeclarationsService } from './tax-declarations.service';
import { PrismaModule } from '../../common/prisma';

@Module({
  imports: [PrismaModule],
  controllers: [TaxDeclarationsController],
  providers: [TaxDeclarationsService],
  exports: [TaxDeclarationsService],
})
export class TaxDeclarationsModule {}
