import { Module } from '@nestjs/common';
import { AdminConfigModule } from '../admin-config/admin-config.module';
import { MultiEntityService } from './multi-entity.service';
import { MultiEntityController } from './multi-entity.controller';

@Module({
  imports: [AdminConfigModule],
  controllers: [MultiEntityController],
  providers: [MultiEntityService],
  exports: [MultiEntityService],
})
export class MultiEntityModule {}
