import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma';
import { AttendancePoliciesService } from './attendance-policies.service';
import { AttendancePoliciesController } from './attendance-policies.controller';

@Module({
  imports: [PrismaModule],
  providers: [AttendancePoliciesService],
  controllers: [AttendancePoliciesController],
  exports: [AttendancePoliciesService],
})
export class AttendancePoliciesModule {}
