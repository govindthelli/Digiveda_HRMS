import { Module } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { AttendanceSetupService } from './attendance-setup.service';
import { AttendanceController } from './attendance.controller';
import { AttendancePlanController } from './attendance-plan.controller';
import { AttendanceProcessingService } from './attendance-processing.service';
import { AttendanceTrackingService } from './attendance-tracking.service';
import { FeatureEntitlementsService } from './feature-entitlements.service';
import { AttendanceWorkspaceService } from './attendance-workspace.service';
import { AttendanceSchemeService } from './attendance-scheme.service';
import { AttendanceSchemeController } from './attendance-scheme.controller';
import { AttendanceReviewController } from './attendance-review.controller';
import { AttendanceReviewService } from './attendance-review.service';
import { PrismaModule } from '../../common/prisma';
import { ShiftsModule } from '../shifts/shifts.module';

@Module({
  imports: [PrismaModule, ShiftsModule],
  controllers: [AttendanceController, AttendancePlanController, AttendanceSchemeController, AttendanceReviewController],
  providers: [
    AttendanceService,
    AttendanceSetupService,
    AttendanceProcessingService,
    AttendanceTrackingService,
    FeatureEntitlementsService,
    AttendanceWorkspaceService,
    AttendanceSchemeService,
    AttendanceReviewService,
  ],
  exports: [AttendanceService, AttendanceSetupService, FeatureEntitlementsService],
})
export class AttendanceModule {}
