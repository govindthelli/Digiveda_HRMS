/**
 * Real AppModule integration check for the Phase 2 scheduled report delivery ledger.
 *
 * Boots the full AppModule (no stubs) and checks dependency injection, PostgreSQL with RLS,
 * Redis, the shared EmailService next to the ledger-only SMTP transport, file storage, and the
 * feature flag in both positions, ending with one real ledger run.
 *
 * Opt-in only. It runs when APP_INTEGRATION=1 and both DATABASE_URL and DIRECT_URL point at a
 * database whose name ends in `_integration` (a disposable copy). Run it with
 * `test/jest-integration.json`, which does not load the unit-test env defaults, so every other
 * setting comes from backend/.env.local and backend/.env exactly as the dev API reads them.
 *
 * Overrides, so nothing leaves the machine and no background job runs:
 * - BACKGROUND_JOBS_ENABLED=false (no cron jobs; set before AppModule is imported);
 * - SMTP points at an in-process smtp-server on 127.0.0.1 (no real mail provider is contacted);
 * - FILE_UPLOAD_PROVIDER=local with a temporary folder (no cloud storage).
 * It writes test rows (two saved reports, two schedules, one company flag, ledger rows, audit
 * rows) to the disposable database only.
 */
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { mkdtempSync, rmSync } from 'fs';
import { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { SMTPServer } from 'smtp-server';
import request from 'supertest';

const enabled = process.env.APP_INTEGRATION === '1';
const dbName = (url?: string) => (url ?? '').replace(/\?.*$/, '').split('/').pop() ?? '';
if (enabled) {
  for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
    if (!dbName(process.env[key]).endsWith('_integration')) {
      throw new Error(`${key} must point at a disposable *_integration database`);
    }
  }
}
const describeIntegration = enabled ? describe : describe.skip;

type Received = { to: string[]; raw: string };

describeIntegration('AppModule integration (real wiring, disposable database)', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let smtp: SMTPServer;
  const received: Received[] = [];
  const uploadDir = mkdtempSync(join(tmpdir(), 'hrms-integration-uploads-'));
  // Loaded after the environment is prepared, because AppModule reads it at import time.
  let m: Record<string, any> = {};

  const get = <T>(token: unknown): T => moduleRef.get(token as never, { strict: false }) as T;

  beforeAll(async () => {
    smtp = new SMTPServer({
      authOptional: true,
      allowInsecureAuth: true,
      disabledCommands: ['STARTTLS'],
      logger: false,
      onAuth: (_auth, _session, callback) => callback(null, { user: 'integration' }),
      onData(stream, session, callback) {
        const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('end', () => {
          received.push({
            to: session.envelope.rcptTo.map(r => r.address.toLowerCase()),
            raw: Buffer.concat(chunks).toString('utf8'),
          });
          callback(null, 'Ok: queued as INTEGRATION1');
        });
      },
    });
    await new Promise<void>(resolve => smtp.listen(0, '127.0.0.1', () => resolve()));
    const port = (smtp.server.address() as AddressInfo).port;

    Object.assign(process.env, {
      BACKGROUND_JOBS_ENABLED: 'false',
      SCHEDULED_REPORT_LEDGER_ENABLED: 'false',
      EMAIL_PROVIDER: 'SMTP',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(port),
      SMTP_SECURE: 'false',
      SMTP_USER: 'integration',
      SMTP_PASS: 'integration',
      FILE_UPLOAD_PROVIDER: 'local',
      UPLOAD_PATH: uploadDir,
      ELASTICSEARCH_ENABLED: 'false',
    });

    m = {
      ...(await import('../src/app.module')),
      ...(await import('../src/common/prisma/prisma.service')),
      ...(await import('../src/common/services/distributed-job-lock.service')),
      ...(await import('../src/modules/email/email.service')),
      ...(await import('../src/modules/email/tracked-email-transport.service')),
      ...(await import('../src/modules/file-upload/file-upload.service')),
      ...(await import('../src/modules/reports/reports.service')),
      ...(await import('../src/modules/reports/scheduled-delivery/scheduled-report-ledger.service')),
      ...(await import('../src/modules/reports/scheduled-delivery/scheduled-report-deliveries.service')),
      ...(await import('../src/modules/reports/scheduled-delivery/scheduled-report-delivery-flag.service')),
      ...(await import('../src/modules/reports/scheduled-delivery/scheduled-report-deliveries.controller')),
    };

    moduleRef = await Test.createTestingModule({ imports: [m.AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: ['error', 'warn'] });
    await app.init();
  });

  afterAll(async () => {
    process.env.SCHEDULED_REPORT_LEDGER_ENABLED = 'false';
    await app?.close();
    await new Promise<void>(resolve => smtp.close(() => resolve()));
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it('wires the ledger services, controllers and the existing services in the real container', () => {
    expect(get(m.ScheduledReportLedgerService)).toBeInstanceOf(m.ScheduledReportLedgerService);
    expect(get(m.ScheduledReportDeliveriesService)).toBeInstanceOf(m.ScheduledReportDeliveriesService);
    expect(get(m.ScheduledReportDeliveriesController)).toBeInstanceOf(m.ScheduledReportDeliveriesController);
    expect(get(m.ScheduledReportExportDownloadController)).toBeInstanceOf(m.ScheduledReportExportDownloadController);
    expect(get(m.TrackedEmailTransportService)).toBeInstanceOf(m.TrackedEmailTransportService);
    const reports = get<Record<string, unknown>>(m.ReportsService);
    expect(reports.deliveryFlags).toBeInstanceOf(m.ScheduledReportDeliveryFlagService);
  });

  it('connects to PostgreSQL as the application role and reaches the ledger tables', async () => {
    const prisma = get<any>(m.PrismaService);
    const [{ role }] = await prisma.runAsSystem(() => prisma.$queryRaw`select current_user as role`);
    const company = await prisma.runAsSystem(() => prisma.company.findFirst({ select: { id: true } }));
    // hrms_app is not a superuser, so row-level security applies to everything it reads.
    expect(role).toBe('hrms_app');
    expect(company?.id).toBeTruthy();
    expect(await prisma.runAsSystem(() => prisma.scheduledReportRun.count())).toBeGreaterThanOrEqual(0);
  });

  it('uses the real Redis for the distributed job lock', async () => {
    const locks = get<any>(m.DistributedJobLockService);
    // Note: with the env files as they are, the booted app takes REDIS_URL from backend/.env
    // (Prisma loads that file at import, before Nest reads .env.local), and its password is
    // rejected by hrms_redis. The runner can pass the .env.local REDIS_URL explicitly.
    const health = await locks.getHealthSnapshot();
    expect(health).toEqual(expect.objectContaining({ backend: 'redis', connected: true }));
    const run = await locks.runExclusive(`integration-check-${randomUUID()}`, async () => 'ran', 5000);
    expect(run).toEqual({ executed: true, result: 'ran' });
  });

  it('keeps EmailService on its own transport and gives only the ledger transport maxRequeues 0', async () => {
    const email = get<any>(m.EmailService);
    const tracked = get<any>(m.TrackedEmailTransportService);
    const before = received.length;

    const plain = await email.sendEmail({ to: 'plain@integration.test', subject: 'Integration plain', text: 'plain' });
    const ledger = await tracked.send({
      to: 'ledger@integration.test',
      subject: 'Integration ledger',
      html: '<p>ledger</p>',
      text: 'ledger',
      deliveryId: randomUUID(),
      attemptNumber: 1,
    });

    expect(plain).toEqual(expect.objectContaining({ success: true, sentCount: 1 }));
    expect(ledger).toEqual(expect.objectContaining({ outcome: 'ACCEPTED', providerMessageId: 'INTEGRATION1' }));
    const [plainMsg, ledgerMsg] = received.slice(before);
    expect(plainMsg.to).toEqual(['plain@integration.test']);
    expect(plainMsg.raw).not.toMatch(/x-hrms-delivery-id/i);
    expect(ledgerMsg.raw).toMatch(/^x-hrms-delivery-id: /im);
    expect(email.transporter).not.toBe(tracked.transporter);
    expect(email.transporter.options.maxRequeues).toBeUndefined();
    expect(tracked.transporter.options.maxRequeues).toBe(0);
  });

  it('stores, reads, signs and deletes a private file through FileUploadService', async () => {
    const files = get<any>(m.FileUploadService);
    const buffer = Buffer.from('code,name\nE1,Integration\n');
    const upload = await files.uploadFile(
      { originalname: 'integration.csv', mimetype: 'text/csv', size: buffer.length, buffer },
      { folder: 'scheduled-report-exports/integration', isPublic: false, maxSize: 1024 * 1024 }
    );
    expect(upload.success).toBe(true);
    expect((await files.downloadFile(upload.file.path)).equals(buffer)).toBe(true);
    expect(await files.getSignedUrl(upload.file.path, 60, { userId: 'integration-user' })).toMatch(/\/files\/local\/signed\//);
    expect((await files.deleteFile(upload.file.path)).success).toBe(true);
  });

  it('registers the delivery routes behind authentication', async () => {
    const server = app.getHttpServer();
    await request(server).get('/report-deliveries/summary').expect(401);
    await request(server).post(`/report-deliveries/deliveries/${randomUUID()}/resend`).send({ reason: 'integration check' }).expect(401);
    await request(server).get(`/report-deliveries/downloads/${randomUUID()}`).expect(401);
  });

  describe('feature flag and one real scheduled report', () => {
    let prisma: any;
    let companyId: string;
    let recipient: string;
    let employeeId: string;

    const createSchedule = async (name: string) => {
      const reportId = randomUUID();
      const scheduleId = randomUUID();
      await prisma.runAsSystem(async () => {
        await prisma.savedReport.create({
          data: { id: reportId, name, category: 'Integration', module: 'employees', queryConfig: {}, columns: [], companyId, createdById: employeeId },
        });
        await prisma.scheduledReport.create({
          data: {
            id: scheduleId, reportId, frequency: 'DAILY', timeOfDay: '00:00', timezone: 'UTC', exportFormat: 'CSV',
            recipientEmails: [recipient], recipientEmployeeIds: [], isActive: true, createdById: employeeId,
          },
        });
      });
      return scheduleId;
    };

    beforeAll(async () => {
      prisma = get<any>(m.PrismaService);
      const employee = await prisma.runAsSystem(() =>
        prisma.employee.findFirst({
          where: { workEmail: { not: null }, employmentStatus: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED'] } },
          select: { id: true, companyId: true, workEmail: true },
        })
      );
      if (!employee) throw new Error('The disposable database has no current employee with a work email');
      companyId = employee.companyId;
      employeeId = employee.id;
      recipient = employee.workEmail.trim().toLowerCase();
      // Company flag on, changed an hour ago, so the 15-minute settle window has passed.
      await prisma.runAsSystem(async () => {
        const row = await prisma.company.findUnique({ where: { id: companyId }, select: { settings: true } });
        const settings = (row?.settings ?? {}) as Record<string, any>;
        await prisma.company.update({
          where: { id: companyId },
          data: {
            settings: {
              ...settings,
              reports: {
                ...(settings.reports ?? {}),
                scheduledDeliveryLedger: { enabled: true, changedAt: new Date(Date.now() - 3600_000).toISOString(), changedById: null },
              },
            },
          },
        });
      });
    });

    it('global switch off: the existing path sends the report and the ledger takes nothing', async () => {
      process.env.SCHEDULED_REPORT_LEDGER_ENABLED = 'false';
      const scheduleId = await createSchedule('Integration legacy path');
      const flags = get<any>(m.ScheduledReportDeliveryFlagService);
      const reports = get<any>(m.ReportsService);
      const ledger = get<any>(m.ScheduledReportLedgerService);
      const before = received.length;

      expect(flags.isGlobalSwitchOn()).toBe(false);
      expect(await flags.listLedgerCompanyIds(new Date())).toEqual([]);
      const result = await reports.executeDueSchedules(new Date());
      const pass = await ledger.runPass();

      expect(result.executed).toBeGreaterThanOrEqual(1);
      expect(result.ledgerManaged).toBeUndefined();
      expect(pass.claimedRuns).toBe(0);
      const sent = received.slice(before).filter(msg => msg.to.includes(recipient));
      expect(sent).toHaveLength(1);
      expect(sent[0].raw).not.toMatch(/x-hrms-delivery-id/i);
      expect(await prisma.runAsSystem(() => prisma.scheduledReportRun.count({ where: { scheduleId } }))).toBe(0);
    });

    it('global switch on: the existing path skips the company and the ledger sends once', async () => {
      process.env.SCHEDULED_REPORT_LEDGER_ENABLED = 'true';
      const scheduleId = await createSchedule('Integration ledger path');
      const flags = get<any>(m.ScheduledReportDeliveryFlagService);
      const reports = get<any>(m.ReportsService);
      const ledger = get<any>(m.ScheduledReportLedgerService);
      const before = received.length;

      expect(await flags.listLedgerCompanyIds(new Date())).toContain(companyId);
      const legacy = await reports.executeDueSchedules(new Date());
      expect(legacy.executed).toBe(0);
      expect(legacy.ledgerManaged).toBeGreaterThanOrEqual(1);
      expect(received.length).toBe(before);

      await ledger.runPass();
      await ledger.closeFinishedRuns();

      const run = await prisma.runAsSystem(() =>
        prisma.scheduledReportRun.findFirst({ where: { scheduleId }, include: { deliveries: { include: { attempts: true } } } })
      );
      expect(run).toEqual(expect.objectContaining({ status: 'COMPLETED', deliveryMode: 'ATTACHMENT', sentCount: 1 }));
      expect(run.deliveries).toHaveLength(1);
      expect(run.deliveries[0]).toEqual(expect.objectContaining({ status: 'SENT', providerMessageId: 'INTEGRATION1' }));
      expect(run.deliveries[0].attempts[0]).toEqual(expect.objectContaining({ outcome: 'SENT', smtpStartedAt: expect.any(Date) }));
      const sent = received.slice(before).filter(msg => msg.to.includes(recipient));
      expect(sent).toHaveLength(1);
      expect(sent[0].raw).toMatch(new RegExp(`^x-hrms-delivery-id: ${run.deliveries[0].id}\\r?$`, 'im'));
      expect(sent[0].raw).toMatch(/filename=integration_ledger_path\.csv/);
      const audit = await prisma.runAsSystem(() =>
        prisma.auditLog.findFirst({ where: { entityId: run.id, action: 'REPORT_SCHEDULED_RUN_COMPLETED' } })
      );
      expect(audit?.companyId).toBe(companyId);

      // Next pass and the existing path: nothing is sent again for this period.
      await ledger.runPass();
      await reports.executeDueSchedules(new Date());
      expect(received.slice(before).filter(msg => msg.to.includes(recipient))).toHaveLength(1);

      // RLS as the application role: the run is visible only inside its own company's scope.
      const scope = (id: string) => ({ companyId: id, homeCompanyId: id, activeCompanyId: id, userId: 'integration-check' });
      const count = (id: string) =>
        prisma.runInDatabaseRlsScope(scope(id), () =>
          prisma.$queryRaw`select count(*)::int as n from "scheduled_report_deliveries" where "runId" = ${run.id}`
        );
      expect((await count(companyId))[0].n).toBe(1);
      expect((await count(`integration-other-${randomUUID()}`))[0].n).toBe(0);
    });
  });
});
