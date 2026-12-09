import { Module } from '@nestjs/common';
import { SchedulerService } from './scheduler.service';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { EmailModule } from '../email/email.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { CandidatesModule } from '../candidates/candidates.module';
import { BiometricModule } from '../biometric/biometric.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { WfhRequestsModule } from '../wfh-requests/wfh-requests.module';
import { CompensatoryOffModule } from '../compensatory-off/compensatory-off.module';
import { LeavesModule } from '../leaves/leaves.module';
import { CertificationsModule } from '../certifications/certifications.module';
import { RecognitionModule } from '../recognition/recognition.module';
import { ShiftsModule } from '../shifts/shifts.module';
import { InterviewsModule } from '../interviews/interviews.module';
import { OffersModule } from '../offers/offers.module';
import { IntegrationsModule } from '../integrations/integrations.module';

@Module({
  imports: [
    PrismaModule,
    EmailModule,
    NotificationsModule,
    ComplianceModule,
    AuditLogsModule,
    CandidatesModule,
    BiometricModule,
    AttendanceModule,
    WfhRequestsModule,
    CompensatoryOffModule,
    LeavesModule,
    CertificationsModule,
    RecognitionModule,
    ShiftsModule,
    InterviewsModule,
    OffersModule,
    IntegrationsModule,
  ],
  providers: [SchedulerService],
  exports: [SchedulerService],
})
export class SchedulerModule {}
