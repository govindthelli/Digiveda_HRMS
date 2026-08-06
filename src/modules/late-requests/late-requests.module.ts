import { Module } from '@nestjs/common';
import { AdminConfigModule } from '../admin-config/admin-config.module';
import { LateRequestsService } from './late-requests.service';
import { LateRequestsController } from './late-requests.controller';
import { PrismaModule } from '../../common/prisma';

@Module({
  imports: [PrismaModule, AdminConfigModule],
  controllers: [LateRequestsController],
  providers: [LateRequestsService],
  exports: [LateRequestsService],
})
export class LateRequestsModule {}
