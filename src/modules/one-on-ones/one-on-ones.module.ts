import { Module } from '@nestjs/common';
import { OneOnOnesService } from './one-on-ones.service';
import { OneOnOnesController } from './one-on-ones.controller';

@Module({
  controllers: [OneOnOnesController],
  providers: [OneOnOnesService],
  exports: [OneOnOnesService],
})
export class OneOnOnesModule {}
