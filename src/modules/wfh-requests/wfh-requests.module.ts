import { Module } from '@nestjs/common';
import { WfhRequestsService } from './wfh-requests.service';
import { WfhRequestsController } from './wfh-requests.controller';
import { PrismaModule } from '../../common/prisma';

@Module({
  imports: [PrismaModule],
  controllers: [WfhRequestsController],
  providers: [WfhRequestsService],
  exports: [WfhRequestsService],
})
export class WfhRequestsModule {}
