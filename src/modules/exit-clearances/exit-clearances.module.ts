import { Module } from '@nestjs/common';
import { ExitClearancesController } from './exit-clearances.controller';
import { ExitClearancesService } from './exit-clearances.service';

@Module({
  controllers: [ExitClearancesController],
  providers: [ExitClearancesService],
  exports: [ExitClearancesService],
})
export class ExitClearancesModule {}
