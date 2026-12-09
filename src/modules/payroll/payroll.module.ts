import { Module } from '@nestjs/common';
import { PayrollController } from './payroll.controller';
import { PayrollLegacyController } from './payroll-legacy.controller';
import { PayrollApprovalService } from './payroll-approval.service';
import { PayrollService } from './payroll.service';
import { StatutoryRatesService } from './statutory-rates.service';
import { PrismaModule } from '../../common/prisma';
import { EmailModule } from '../email/email.module';
import { ResignationsModule } from '../resignations/resignations.module';
import { ExitClearancesModule } from '../exit-clearances/exit-clearances.module';
import { ExitDocumentsModule } from '../exit-documents/exit-documents.module';
import { WebhooksModule } from '../webhooks/webhooks.module';

@Module({
  imports: [
    PrismaModule,
    EmailModule,
    ResignationsModule,
    ExitClearancesModule,
    ExitDocumentsModule,
    WebhooksModule,
  ],
  controllers: [PayrollController, PayrollLegacyController],
  providers: [PayrollService, PayrollApprovalService, StatutoryRatesService],
  exports: [PayrollService, PayrollApprovalService, StatutoryRatesService],
})
export class PayrollModule {}
