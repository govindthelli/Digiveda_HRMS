import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { AuthorizationService } from '../../../common/authorization/authorization.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { DistributedJobLockService } from '../../../common/services/distributed-job-lock.service';
import { AdminConfigModule } from '../../admin-config/admin-config.module';
import { AdminConfigService } from '../../admin-config/admin-config.service';
import { ApiPlatformService } from '../../api-platform/api-platform.service';
import { EmailModule } from '../../email/email.module';
import { EmailService } from '../../email/email.service';
import { TrackedEmailTransportService } from '../../email/tracked-email-transport.service';
import { FileUploadModule } from '../../file-upload/file-upload.module';
import { FileUploadService } from '../../file-upload/file-upload.service';
import { ReportsModule } from '../reports.module';
import { ReportsService } from '../reports.service';
import { ScheduledReportDeliveriesService } from './scheduled-report-deliveries.service';
import { ScheduledReportDeliveryFlagService } from './scheduled-report-delivery-flag.service';
import { ScheduledReportLedgerService } from './scheduled-report-ledger.service';

/**
 * Dependency wiring of the ReportsModule providers and controllers, with the services other
 * modules export replaced by stubs. Catches a missing provider or import without booting
 * AppModule (which needs a database, Redis and SMTP).
 */
describe('ReportsModule delivery-ledger wiring', () => {
  const meta = (key: string, target: object) =>
    (Reflect.getMetadata(key, target) ?? []) as unknown[];

  it('imports the modules that export what the ledger needs', () => {
    const imports = meta(MODULE_METADATA.IMPORTS, ReportsModule);
    expect(imports).toEqual(
      expect.arrayContaining([EmailModule, AdminConfigModule, FileUploadModule])
    );
    expect(meta(MODULE_METADATA.EXPORTS, EmailModule)).toEqual(
      expect.arrayContaining([EmailService, TrackedEmailTransportService])
    );
    expect(meta(MODULE_METADATA.EXPORTS, FileUploadModule)).toContain(FileUploadService);
    expect(meta(MODULE_METADATA.EXPORTS, AdminConfigModule)).toContain(AdminConfigService);
  });

  it('resolves every ReportsModule provider and controller', async () => {
    const stub = {};
    const moduleRef = await Test.createTestingModule({
      controllers: meta(MODULE_METADATA.CONTROLLERS, ReportsModule) as never[],
      providers: [
        ...(meta(MODULE_METADATA.PROVIDERS, ReportsModule) as never[]),
        { provide: PrismaService, useValue: stub },
        { provide: EmailService, useValue: stub },
        { provide: TrackedEmailTransportService, useValue: stub },
        { provide: FileUploadService, useValue: stub },
        { provide: AdminConfigService, useValue: stub },
        { provide: ApiPlatformService, useValue: stub },
        { provide: AuthorizationService, useValue: stub },
        { provide: DistributedJobLockService, useValue: stub },
        { provide: ConfigService, useValue: { get: () => undefined } },
      ],
    }).compile();

    expect(moduleRef.get(ScheduledReportLedgerService)).toBeInstanceOf(
      ScheduledReportLedgerService
    );
    expect(moduleRef.get(ScheduledReportDeliveriesService)).toBeInstanceOf(
      ScheduledReportDeliveriesService
    );
    const reports = moduleRef.get(ReportsService);
    // The existing scheduler receives the flag service, so it can skip ledger companies.
    expect((reports as unknown as { deliveryFlags?: unknown }).deliveryFlags).toBeInstanceOf(
      ScheduledReportDeliveryFlagService
    );
  });
});
