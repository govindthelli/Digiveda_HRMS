import { Module } from '@nestjs/common';
import { TalentMatrixService } from './talent-matrix.service';
import { TalentMatrixController } from './talent-matrix.controller';

@Module({
  controllers: [TalentMatrixController],
  providers: [TalentMatrixService],
  exports: [TalentMatrixService],
})
export class TalentMatrixModule {}
