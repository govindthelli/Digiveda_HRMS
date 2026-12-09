import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import { NotFoundException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { AuthorizationService } from '../../../common/authorization/authorization.service';
import type {
  TrackedEmailMessage,
  TrackedSendResult,
} from '../../email/tracked-email-transport.service';
import { ReportsService } from '../reports.service';
import { ScheduledReportDeliveriesService } from './scheduled-report-deliveries.service';
import { ScheduledReportDeliveryFlagService } from './scheduled-report-delivery-flag.service';
import { ScheduledReportLedgerService } from './scheduled-report-ledger.service';

/**
 * Ledger behaviour against a real PostgreSQL database: unique run claim, conditional claims
 * under concurrency, triggers, RLS, crash recovery and retention.
 *
 * Runs only when LEDGER_DB_TEST_URL points at a disposable database migrated with
 * `prisma migrate deploy`. Never point it at a shared database: it inserts companies,
 * employees, reports and audit rows, and grants hrms_app access to the three ledger tables.
 */
const DB_URL = process.env.LEDGER_DB_TEST_URL;
const describeDb = DB_URL ? describe : describe.skip;

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 15_000) {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return { promise, resolve };
}

const accepted = (message: TrackedEmailMessage): TrackedSendResult => ({
  outcome: 'ACCEPTED',
  messageIdHeader: `<${message.deliveryId}.${message.attemptNumber}@hrms.test>`,
  providerMessageId: `prov-${message.deliveryId.slice(0, 8)}-${message.attemptNumber}`,
});

class FakeTransport {
  sends: TrackedEmailMessage[] = [];
  script = new Map<string, Array<TrackedSendResult | (() => Promise<TrackedSendResult>)>>();

  async send(message: TrackedEmailMessage): Promise<TrackedSendResult> {
    this.sends.push(message);
    const next = this.script.get(message.to)?.shift();
    if (typeof next === 'function') return next();
    return next ?? accepted(message);
  }

  sendsTo(address: string) {
    return this.sends.filter(send => send.to === address);
  }
}

class MemoryFiles {
  store = new Map<string, Buffer>();
  downloads: string[] = [];
  deletes: string[] = [];
  hangDownloads = false;

  async uploadFile(file: { originalname: string; buffer: Buffer }) {
    const path = `mem/${randomUUID()}/${file.originalname}`;
    this.store.set(path, Buffer.from(file.buffer));
    return { success: true, file: { path } };
  }
  async downloadFile(path: string) {
    this.downloads.push(path);
    if (this.hangDownloads) return new Promise<Buffer>(() => undefined);
    const buffer = this.store.get(path);
    if (!buffer) throw new Error('File not found');
    return buffer;
  }
  async deleteFile(path: string) {
    this.deletes.push(path);
    return this.store.delete(path)
      ? { success: true }
      : { success: false, error: 'File not found' };
  }
  async getSignedUrl(path: string) {
    return `https://storage.test/${path}?sig=1`;
  }
}

describeDb('ScheduledReportLedgerService against PostgreSQL', () => {
  jest.setTimeout(60_000);

  // describe.skip still runs this body to collect tests, so only connect when configured.
  const client = (DB_URL
    ? new PrismaClient({ datasources: { db: { url: DB_URL } } })
    : null) as unknown as PrismaClient;
  const scope = new AsyncLocalStorage<Prisma.TransactionClient>();
  const runAsSystem = async <T>(work: () => Promise<T>): Promise<T> => {
    if (scope.getStore()) return work();
    return client.$transaction(
      async tx => {
        await tx.$executeRaw`SELECT set_config('app.tenant_bypass', 'on', true)`;
        return scope.run(tx, work);
      },
      { timeout: 15_000, maxWait: 15_000 }
    );
  };
  /** Stand-in for PrismaService: runAsSystem routes model calls into one transaction. */
  const prisma = new Proxy((client ?? {}) as PrismaClient, {
    get(target, property) {
      if (property === 'runAsSystem') return runAsSystem;
      if (property === 'persistAuditLog') {
        return async (data: Prisma.AuditLogUncheckedCreateInput) => {
          await (scope.getStore() ?? target).auditLog.create({ data });
        };
      }
      const source = (scope.getStore() ?? target) as unknown as Record<string | symbol, unknown>;
      const value = source[property];
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(source)
        : value;
    },
  }) as never;

  const companyA = `ledger-a-${randomUUID().slice(0, 8)}`;
  const companyB = `ledger-b-${randomUUID().slice(0, 8)}`;
  const creators: Record<string, string> = {};
  /** Current members per company; tests change it to simulate people leaving. */
  const members: Record<string, string[]> = {};

  let transport: FakeTransport;
  let files: MemoryFiles;
  /** Overrides the generated export for one test. */
  let exportBytes: Buffer | null = null;
  const config = {
    get: (key: string) =>
      (
        ({ 'app.baseUrl': 'https://api.hrms.test', 'app.prefix': 'api/v1' }) as Record<
          string,
          string
        >
      )[key],
  };

  function buildReports() {
    const reports = new ReportsService(prisma, {} as never, {} as never);
    jest
      .spyOn(reports, 'resolveLedgerRecipients')
      .mockImplementation(async (emails: string[], _ids: string[], companyId: string) =>
        emails
          .map(email => email.toLowerCase())
          .filter(email => (members[companyId] ?? []).includes(email))
      );
    jest.spyOn(reports, 'buildScheduledExport').mockImplementation(async report => ({
      buffer: exportBytes ?? Buffer.from(`report,${report.id}\nrow,1\n`),
      fileName: 'headcount.csv',
      mimeType: 'text/csv',
      totalRecords: 1,
    }));
    return reports;
  }

  function buildLedger(
    ledgerCompanies: string[] = [companyA, companyB],
    ledgerConfig: { get: (key: string) => string | undefined } = config
  ) {
    const flags = {
      isGlobalSwitchOn: () => true,
      listLedgerCompanyIds: async () => ledgerCompanies,
    } as unknown as ScheduledReportDeliveryFlagService;
    return new ScheduledReportLedgerService(
      prisma,
      buildReports(),
      flags,
      transport as never,
      files as never,
      {} as never,
      ledgerConfig as never
    );
  }

  async function seedSchedule(
    companyId: string,
    recipients: string[],
    overrides: Record<string, unknown> = {}
  ) {
    const reportId = randomUUID();
    const scheduleId = randomUUID();
    await client.savedReport.create({
      data: {
        id: reportId,
        name: 'Headcount',
        category: 'Workforce',
        module: 'employees',
        queryConfig: {},
        columns: [],
        companyId,
        createdById: creators[companyId],
      },
    });
    await client.scheduledReport.create({
      data: {
        id: scheduleId,
        reportId,
        frequency: 'DAILY',
        timeOfDay: '00:00',
        timezone: 'UTC',
        exportFormat: 'CSV',
        recipientEmails: recipients,
        recipientEmployeeIds: [],
        isActive: true,
        createdById: creators[companyId],
        ...overrides,
      },
    });
    return { reportId, scheduleId };
  }

  const runsFor = (scheduleId: string) =>
    client.scheduledReportRun.findMany({ where: { scheduleId }, include: { deliveries: true } });

  beforeAll(async () => {
    for (const companyId of [companyA, companyB]) {
      await client.company.create({
        data: { id: companyId, name: companyId, code: companyId.toUpperCase(), currency: 'INR' },
      });
      const employee = await client.employee.create({
        data: {
          employeeCode: `${companyId}-E1`,
          firstName: 'Report',
          lastName: 'Owner',
          companyId,
        },
        select: { id: true },
      });
      creators[companyId] = employee.id;
      // Audit rows reference users, so the resend test needs a real admin user per company.
      const role = await client.role.create({
        data: {
          name: `Ledger test ${companyId}`,
          code: `LEDGER_TEST_${companyId.toUpperCase()}`,
          companyId,
        },
        select: { id: true },
      });
      await client.user.create({
        data: {
          id: `user-${companyId}`,
          email: `admin@${companyId}.test`,
          password: 'not-used',
          roleId: role.id,
          companyId,
        },
      });
    }
    await client.$executeRawUnsafe(
      'GRANT SELECT, INSERT, UPDATE ON "scheduled_report_runs", "scheduled_report_deliveries", "scheduled_report_delivery_attempts" TO hrms_app'
    );
  });

  beforeEach(() => {
    transport = new FakeTransport();
    files = new MemoryFiles();
    exportBytes = null;
    delete process.env.SCHEDULED_REPORT_MAX_ATTACHMENT_BYTES;
    members[companyA] = ['ann@a.test', 'bob@a.test', 'cid@a.test'];
    members[companyB] = ['zoe@b.test'];
  });

  afterEach(async () => {
    // Leave no open rows for the next test's global due-row scan.
    await client.$executeRawUnsafe(
      `UPDATE "scheduled_report_deliveries" SET "status" = 'CANCELLED', "leaseToken" = NULL, "leaseExpiresAt" = NULL WHERE "status" IN ('PENDING', 'RETRYABLE', 'SENDING')`
    );
  });

  afterAll(async () => {
    await client.$disconnect();
  });

  it('claims each period once under concurrent workers and stores the export once', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test', 'bob@a.test']);
    const workers = [buildLedger(), buildLedger(), buildLedger()];

    const claimed = await Promise.all(
      workers.map((worker, index) => worker.claimDueRuns(`w${index}`))
    );

    const runs = await runsFor(scheduleId);
    expect(runs).toHaveLength(1);
    expect(claimed.reduce((sum, count) => sum + count, 0)).toBeGreaterThanOrEqual(1);
    expect(runs[0]).toEqual(
      expect.objectContaining({
        status: 'DELIVERING',
        recipientCount: 2,
        deliveryMode: 'ATTACHMENT',
      })
    );
    expect(runs[0].exportPath).toMatch(/^mem\//);
    expect(runs[0].deliveries.map(d => d.recipientEmail).sort()).toEqual([
      'ann@a.test',
      'bob@a.test',
    ]);
    expect(files.store.size).toBe(1);
    const schedule = await client.scheduledReport.findUnique({ where: { id: scheduleId } });
    expect(schedule?.lastRunAt).not.toBeNull();
    expect(schedule?.nextRunAt?.getTime()).toBeGreaterThan(Date.now());

    // A later tick in the same period claims nothing.
    expect(await buildLedger().claimDueRuns('late')).toBe(0);
    expect(await runsFor(scheduleId)).toHaveLength(1);
  });

  it('existing-path guard sees the ledger claim for the period', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    const ledger = buildLedger();
    await ledger.claimDueRuns('w');
    const [run] = await runsFor(scheduleId);
    const flags = new ScheduledReportDeliveryFlagService(prisma, {} as never);

    expect(await flags.hasLedgerRun(scheduleId, run.periodKey)).toBe(true);
    expect(await flags.hasLedgerRun(scheduleId, 'DAILY:1999-01-01')).toBe(false);
  });

  it('sends every recipient exactly once when workers race, then closes the run with an audit summary', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test', 'bob@a.test', 'cid@a.test']);
    await buildLedger().claimDueRuns('w');
    const workers = [buildLedger(), buildLedger(), buildLedger()];

    await Promise.all(workers.map((worker, index) => worker.sendDueDeliveries(`s${index}`)));

    for (const address of ['ann@a.test', 'bob@a.test', 'cid@a.test']) {
      expect(transport.sendsTo(address)).toHaveLength(1);
    }
    const [run] = await runsFor(scheduleId);
    expect(run.deliveries.every(d => d.status === 'SENT' && d.attemptCount === 1)).toBe(true);
    expect(run.deliveries.every(d => d.providerMessageId?.startsWith('prov-'))).toBe(true);
    const attempts = await client.scheduledReportDeliveryAttempt.findMany({
      where: { deliveryId: { in: run.deliveries.map(d => d.id) } },
    });
    expect(attempts).toHaveLength(3);
    expect(attempts.every(a => a.outcome === 'SENT' && a.smtpStartedAt !== null)).toBe(true);
    expect(transport.sends[0].attachments?.[0].filename).toBe('headcount.csv');

    expect(await buildLedger().closeFinishedRuns()).toBeGreaterThanOrEqual(1);
    const closed = await client.scheduledReportRun.findUnique({ where: { id: run.id } });
    expect(closed).toEqual(
      expect.objectContaining({ status: 'COMPLETED', sentCount: 3, failedCount: 0 })
    );
    const audit = await client.auditLog.findFirst({
      where: { entityId: run.id, action: 'REPORT_SCHEDULED_RUN_COMPLETED' },
    });
    expect(audit?.companyId).toBe(companyA);
  });

  it('holds no database transaction open while the SMTP call is in flight', async () => {
    await seedSchedule(companyA, ['ann@a.test']);
    await buildLedger().claimDueRuns('w');
    const gate = deferred<TrackedSendResult>();
    transport.script.set('ann@a.test', [() => gate.promise]);
    const ledger = buildLedger();

    const pass = ledger.sendDueDeliveries('hung');
    await waitFor(() => transport.sends.length === 1); // the SMTP call has started
    const [{ count }] = await client.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count FROM pg_stat_activity
      WHERE datname = current_database() AND state LIKE 'idle in transaction%'`;
    expect(Number(count)).toBe(0);

    gate.resolve({ outcome: 'ACCEPTED', providerMessageId: 'late-ok' });
    await pass;
  });

  it('recovers a crash before the SMTP call as never attempted and sends once', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    await buildLedger().claimDueRuns('w');
    files.hangDownloads = true;
    const crashed = buildLedger();
    void crashed.sendDueDeliveries('crashed'); // never finishes: the export read hangs
    await waitFor(() => files.downloads.length === 1); // claimed, stopped before SMTP

    let [run] = await runsFor(scheduleId);
    expect(run.deliveries[0].status).toBe('SENDING');
    expect(transport.sends).toHaveLength(0);

    files.hangDownloads = false;
    const later = new Date(Date.now() + 11 * 60 * 1000);
    const recoverer = buildLedger();
    recoverer.clock = () => later;
    expect(await recoverer.recoverStaleDeliveries()).toEqual({ notAttempted: 1, uncertain: 0 });
    [run] = await runsFor(scheduleId);
    expect(run.deliveries[0]).toEqual(
      expect.objectContaining({ status: 'PENDING', countedAttempts: 0 })
    );
    const firstAttempt = await client.scheduledReportDeliveryAttempt.findFirst({
      where: { deliveryId: run.deliveries[0].id, attemptNumber: 1 },
    });
    expect(firstAttempt).toEqual(
      expect.objectContaining({ outcome: 'NOT_ATTEMPTED', smtpStartedAt: null })
    );

    await recoverer.sendDueDeliveries('after');
    [run] = await runsFor(scheduleId);
    expect(run.deliveries[0]).toEqual(expect.objectContaining({ status: 'SENT', attemptCount: 2 }));
    expect(transport.sendsTo('ann@a.test')).toHaveLength(1);
  });

  it('marks a crash during the SMTP call UNCERTAIN, never resends it, and fences the stale worker', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    await buildLedger().claimDueRuns('w');
    const gate = deferred<TrackedSendResult>();
    transport.script.set('ann@a.test', [() => gate.promise]);
    const stale = buildLedger();
    const stalePass = stale.sendDueDeliveries('stale'); // SMTP call in flight
    await waitFor(() => transport.sendsTo('ann@a.test').length === 1);

    const later = new Date(Date.now() + 11 * 60 * 1000);
    const recoverer = buildLedger();
    recoverer.clock = () => later;
    expect(await recoverer.recoverStaleDeliveries()).toEqual({ notAttempted: 0, uncertain: 1 });
    let [run] = await runsFor(scheduleId);
    expect(run.deliveries[0].status).toBe('UNCERTAIN');

    // No automatic resend of UNCERTAIN, even long after.
    recoverer.clock = () => new Date(later.getTime() + 60 * 60 * 1000);
    await recoverer.sendDueDeliveries('auto');
    expect(transport.sendsTo('ann@a.test')).toHaveLength(1);

    // The stale worker's result arrives: its fenced write fails; an acceptance is reconciled.
    gate.resolve({ outcome: 'ACCEPTED', providerMessageId: 'late-accept' });
    await stalePass;
    [run] = await runsFor(scheduleId);
    expect(run.deliveries[0]).toEqual(
      expect.objectContaining({ status: 'SENT', providerMessageId: 'late-accept' })
    );
    const attempt = await client.scheduledReportDeliveryAttempt.findFirst({
      where: { deliveryId: run.deliveries[0].id },
    });
    expect(attempt?.outcome).toBe('UNCERTAIN');
  });

  it('retries a temporary failure for that recipient only, with the same stored export', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test', 'bob@a.test']);
    await buildLedger().claimDueRuns('w');
    transport.script.set('bob@a.test', [
      {
        outcome: 'RETRYABLE',
        reason: 'RCPT_TEMPORARY',
        errorCode: 'EENVELOPE',
        smtpResponseCode: 450,
        message: 'busy',
      },
    ]);
    const ledger = buildLedger();
    ledger.random = () => 0.5;

    await ledger.sendDueDeliveries('first');
    let [run] = await runsFor(scheduleId);
    const bob = run.deliveries.find(d => d.recipientEmail === 'bob@a.test')!;
    expect(bob).toEqual(
      expect.objectContaining({
        status: 'RETRYABLE',
        countedAttempts: 1,
        lastSmtpResponseCode: 450,
      })
    );
    expect(bob.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 30_000);

    ledger.clock = () => new Date(bob.nextAttemptAt.getTime() + 1000);
    await ledger.sendDueDeliveries('second');
    [run] = await runsFor(scheduleId);
    expect(run.deliveries.every(d => d.status === 'SENT')).toBe(true);
    expect(transport.sendsTo('ann@a.test')).toHaveLength(1);
    expect(transport.sendsTo('bob@a.test')).toHaveLength(2);
    expect(new Set(files.downloads)).toEqual(new Set([run.exportPath]));
    expect(transport.sendsTo('bob@a.test')[1].attachments?.[0].content.toString()).toBe(
      transport.sendsTo('ann@a.test')[0].attachments?.[0].content.toString()
    );
  });

  it('does not retry a permanent failure and closes the run with the failed address in the audit row', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test', 'bob@a.test']);
    await buildLedger().claimDueRuns('w');
    transport.script.set('bob@a.test', [
      {
        outcome: 'FAILED',
        reason: 'RCPT_REJECTED',
        errorCode: 'EENVELOPE',
        smtpResponseCode: 550,
        message: 'unknown',
      },
    ]);
    const ledger = buildLedger();
    await ledger.sendDueDeliveries('first');
    ledger.clock = () => new Date(Date.now() + 6 * 60 * 60 * 1000);
    await ledger.sendDueDeliveries('later');
    await ledger.closeFinishedRuns();

    expect(transport.sendsTo('bob@a.test')).toHaveLength(1);
    const [run] = await runsFor(scheduleId);
    expect(run).toEqual(
      expect.objectContaining({ status: 'COMPLETED_WITH_FAILURES', sentCount: 1, failedCount: 1 })
    );
    const audit = await client.auditLog.findFirst({
      where: { entityId: run.id, action: 'REPORT_SCHEDULED_RUN_COMPLETED' },
    });
    expect((audit?.newValue as Record<string, unknown>).failedRecipients).toEqual(['bob@a.test']);
  });

  it('pauses the run on throttling without using attempts, then resumes after the pause', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test', 'bob@a.test']);
    await buildLedger().claimDueRuns('w');
    const first = transport;
    const throttle: TrackedSendResult = {
      outcome: 'THROTTLED',
      reason: 'THROTTLED_454',
      errorCode: 'EENVELOPE',
      smtpResponseCode: 454,
      retryAfterMs: 120_000,
      message: 'Maximum sending rate exceeded',
    };
    first.script.set('ann@a.test', [throttle]);
    first.script.set('bob@a.test', [throttle]);
    const ledger = buildLedger();

    await ledger.sendDueDeliveries('first');
    let [run] = await runsFor(scheduleId);
    expect(first.sends).toHaveLength(1); // the pass stops at the first throttle
    expect(run.pausedUntil?.getTime()).toBeGreaterThanOrEqual(Date.now() + 100_000);
    expect(run.deliveries.every(d => d.countedAttempts === 0)).toBe(true);

    ledger.clock = () => new Date(Date.now() + 60_000);
    await ledger.sendDueDeliveries('still-paused');
    expect(first.sends).toHaveLength(1);

    first.script.clear();
    ledger.clock = () => new Date(run.pausedUntil!.getTime() + 1000);
    await ledger.sendDueDeliveries('resumed');
    [run] = await runsFor(scheduleId);
    expect(run.deliveries.every(d => d.status === 'SENT' && d.countedAttempts === 0)).toBe(true);
    expect(run.consecutivePauses).toBe(0);
  });

  it('cancels instead of sending when the recipient left or the schedule was turned off', async () => {
    const left = await seedSchedule(companyA, ['ann@a.test', 'cid@a.test']);
    const off = await seedSchedule(companyA, ['bob@a.test']);
    await buildLedger().claimDueRuns('w');
    members[companyA] = ['ann@a.test', 'bob@a.test'];
    await client.scheduledReport.update({
      where: { id: off.scheduleId },
      data: { isActive: false },
    });

    await buildLedger().sendDueDeliveries('send');

    const [leftRun] = await runsFor(left.scheduleId);
    expect(leftRun.deliveries.find(d => d.recipientEmail === 'cid@a.test')).toEqual(
      expect.objectContaining({ status: 'CANCELLED', cancelReason: 'RECIPIENT_NOT_ELIGIBLE' })
    );
    const [offRun] = await runsFor(off.scheduleId);
    expect(offRun.deliveries[0]).toEqual(
      expect.objectContaining({ status: 'CANCELLED', cancelReason: 'SCHEDULE_INACTIVE' })
    );
    expect(transport.sendsTo('cid@a.test')).toHaveLength(0);
    expect(transport.sendsTo('bob@a.test')).toHaveLength(0);
  });

  it('lets an authorized admin resend an UNCERTAIN delivery once, audited, and refuses another company', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    await buildLedger().claimDueRuns('w');
    transport.script.set('ann@a.test', [
      {
        outcome: 'UNCERTAIN',
        reason: 'SOCKET_TIMEOUT',
        errorCode: 'ETIMEDOUT',
        message: 'Timeout',
      },
    ]);
    const ledger = buildLedger();
    await ledger.sendDueDeliveries('first');
    let [run] = await runsFor(scheduleId);
    const delivery = run.deliveries[0];
    expect(delivery.status).toBe('UNCERTAIN');

    const authorization = new AuthorizationService(prisma);
    const service = new ScheduledReportDeliveriesService(
      prisma,
      authorization,
      buildReports(),
      { getCompanyFlag: async () => ({ enabled: true, changedAt: null }) } as never,
      files as never
    );
    const grant = (companyId: string) =>
      ({
        id: `user-${companyId}`,
        email: `admin@${companyId}.test`,
        companyId,
        permissions: ['reports.scheduled_delivery.resend'],
        permissionGrants: [{ code: 'reports.scheduled_delivery.resend', scope: 'COMPANY' }],
        role: { code: 'ADMIN' },
      }) as never;

    await expect(
      service.resend(grant(companyB), delivery.id, { reason: 'Recipient says it never arrived' })
    ).rejects.toBeInstanceOf(NotFoundException);

    const queued = await service.resend(grant(companyA), delivery.id, {
      reason: 'Recipient says it never arrived',
    });
    expect(queued.status).toBe('PENDING');
    await expect(
      service.resend(grant(companyA), delivery.id, { reason: 'Second click on the same row' })
    ).rejects.toThrow(/Only FAILED or UNCERTAIN/);

    await ledger.sendDueDeliveries('manual');
    [run] = await runsFor(scheduleId);
    expect(run.deliveries[0].status).toBe('SENT');
    expect(transport.sendsTo('ann@a.test')).toHaveLength(2);
    const attempts = await client.scheduledReportDeliveryAttempt.findMany({
      where: { deliveryId: delivery.id },
      orderBy: { attemptNumber: 'asc' },
    });
    expect(attempts.map(a => [a.trigger, a.outcome])).toEqual([
      ['AUTOMATIC', 'UNCERTAIN'],
      ['MANUAL_RESEND', 'SENT'],
    ]);
    expect(attempts[1]).toEqual(
      expect.objectContaining({
        requestedById: `user-${companyA}`,
        requestReason: 'Recipient says it never arrived',
      })
    );
    const audit = await client.auditLog.findFirst({
      where: { entityId: delivery.id, action: 'REPORT_DELIVERY_MANUAL_RESEND' },
    });
    expect(audit).toEqual(
      expect.objectContaining({ userId: `user-${companyA}`, companyId: companyA })
    );
  });

  it('rejects invalid transitions, closed-attempt edits and unnormalised addresses in the database', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    await buildLedger().claimDueRuns('w');
    await buildLedger().sendDueDeliveries('send');
    const [run] = await runsFor(scheduleId);
    const sent = run.deliveries[0];

    await expect(
      client.scheduledReportDelivery.update({ where: { id: sent.id }, data: { status: 'PENDING' } })
    ).rejects.toThrow(/Invalid scheduled report delivery transition SENT -> PENDING/);
    await expect(
      client.scheduledReportDelivery.update({
        where: { id: sent.id },
        data: { companyId: companyB },
      })
    ).rejects.toThrow();
    const attempt = await client.scheduledReportDeliveryAttempt.findFirstOrThrow({
      where: { deliveryId: sent.id },
    });
    await expect(
      client.scheduledReportDeliveryAttempt.update({
        where: { id: attempt.id },
        data: { outcome: 'FAILED' },
      })
    ).rejects.toThrow(/already closed/);
    await expect(
      client.scheduledReportDelivery.create({
        data: {
          companyId: companyA,
          runId: run.id,
          recipientEmail: 'Upper@A.test',
          expiresAt: new Date(),
        },
      })
    ).rejects.toThrow(/recipient_check/);
    await expect(
      client.scheduledReportDelivery.create({
        data: {
          companyId: companyB,
          runId: run.id,
          recipientEmail: 'zoe@b.test',
          expiresAt: new Date(),
        },
      })
    ).rejects.toThrow(/Foreign key constraint/i);
    await expect(
      client.scheduledReportRun.update({ where: { id: run.id }, data: { status: 'PREPARING' } })
    ).rejects.toThrow(/Invalid scheduled report run transition/);
  });

  it('isolates companies with RLS for the application role', async () => {
    await seedSchedule(companyA, ['ann@a.test']);
    await seedSchedule(companyB, ['zoe@b.test']);
    await buildLedger().claimDueRuns('w');

    const visible = async (companyId: string, bypass: 'on' | 'off') =>
      client.$transaction(async tx => {
        await tx.$executeRawUnsafe('SET LOCAL ROLE hrms_app');
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true), set_config('app.tenant_bypass', ${bypass}, true)`;
        const rows = await tx.$queryRaw<Array<{ companyId: string }>>`
          SELECT DISTINCT "companyId" FROM "scheduled_report_deliveries"
          WHERE "companyId" IN (${companyA}, ${companyB})`;
        return rows.map(row => row.companyId).sort();
      });

    expect(await visible(companyA, 'off')).toEqual([companyA]);
    expect(await visible(companyB, 'off')).toEqual([companyB]);
    expect(await visible(companyA, 'on')).toEqual([companyA, companyB].sort());

    await expect(
      client.$transaction(async tx => {
        await tx.$executeRawUnsafe('SET LOCAL ROLE hrms_app');
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true), set_config('app.tenant_bypass', 'off', true)`;
        await tx.$executeRaw`
          INSERT INTO "scheduled_report_runs" ("id", "companyId", "periodKey", "exportFormat", "expiresAt", "updatedAt")
          VALUES (${randomUUID()}, ${companyB}, 'DAILY:2000-01-01', 'CSV', now(), now())`;
      })
    ).rejects.toThrow(/row-level security/);
  });

  it('sends an oversized export as an authenticated download link, never as a storage URL', async () => {
    process.env.SCHEDULED_REPORT_MAX_ATTACHMENT_BYTES = String(64 * 1024);
    exportBytes = Buffer.alloc(100 * 1024, 'a');
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    await buildLedger().claimDueRuns('w');
    await buildLedger().sendDueDeliveries('send');

    const [run] = await runsFor(scheduleId);
    expect(run).toEqual(
      expect.objectContaining({ deliveryMode: 'DOWNLOAD_LINK', exportSizeBytes: 100 * 1024 })
    );
    const [sent] = transport.sendsTo('ann@a.test');
    expect(sent.attachments).toBeUndefined();
    expect(sent.html).toContain(
      `https://api.hrms.test/api/v1/report-deliveries/downloads/${run.deliveries[0].id}`
    );
    expect(sent.html).not.toContain('storage.test');
    expect(sent.html).not.toContain(run.exportPath!);
    expect(run.deliveries[0].status).toBe('SENT');
  });

  it('fails the run with an actionable error when a download link cannot be built', async () => {
    process.env.SCHEDULED_REPORT_MAX_ATTACHMENT_BYTES = String(64 * 1024);
    exportBytes = Buffer.alloc(100 * 1024, 'a');
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);

    await buildLedger(undefined, { get: () => undefined }).claimDueRuns('w');

    const [run] = await runsFor(scheduleId);
    expect(run.status).toBe('FAILED');
    expect(run.lastError).toMatch(/attachment limit.*APP_BASE_URL is not configured/);
    expect(run.deliveries).toHaveLength(0);
    expect(files.store.size).toBe(0);
    expect(transport.sends).toHaveLength(0);
    const audit = await client.auditLog.findFirst({
      where: { entityId: run.id, action: 'REPORT_SCHEDULED_RUN_FAILED' },
    });
    expect((audit?.newValue as Record<string, unknown>).reason).toMatch(/APP_BASE_URL/);
  });

  it('retries preparation after a storage failure, then fails the run after three attempts', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    files.uploadFile = async () => ({ success: false, error: 'storage unavailable' }) as never;
    const ledger = buildLedger();
    await ledger.claimDueRuns('w');

    let [run] = await runsFor(scheduleId);
    expect(run).toEqual(expect.objectContaining({ status: 'PREPARING', prepareAttempts: 1 }));
    expect(run.lastError).toMatch(/storage unavailable/);

    for (let hop = 1; hop <= 3; hop += 1) {
      ledger.clock = () => new Date(Date.now() + hop * 30 * 60 * 1000);
      await ledger.resumePreparations('resume');
    }
    [run] = await runsFor(scheduleId);
    expect(run.status).toBe('FAILED');
    expect(run.lastError).toMatch(/after 3 attempt/);
    expect(transport.sends).toHaveLength(0);
  });

  it('fails a delivery whose stored export no longer matches its checksum', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    await buildLedger().claimDueRuns('w');
    let [run] = await runsFor(scheduleId);
    files.store.set(run.exportPath!, Buffer.from('tampered'));

    await buildLedger().sendDueDeliveries('send');

    [run] = await runsFor(scheduleId);
    expect(run.deliveries[0]).toEqual(
      expect.objectContaining({ status: 'FAILED', lastErrorClass: 'EXPORT_UNAVAILABLE' })
    );
    expect(transport.sends).toHaveLength(0);
  });

  it('fails a delivery at the attempt limit and expires rows past the retry window', async () => {
    const limited = await seedSchedule(companyA, ['ann@a.test']);
    const late = await seedSchedule(companyA, ['bob@a.test']);
    await buildLedger().claimDueRuns('w');
    const temporary: TrackedSendResult = {
      outcome: 'RETRYABLE',
      reason: 'RCPT_TEMPORARY',
      errorCode: 'EENVELOPE',
      smtpResponseCode: 451,
      message: 'try later',
    };
    transport.script.set(
      'ann@a.test',
      Array.from({ length: 10 }, () => temporary)
    );
    const [lateRun] = await runsFor(late.scheduleId);
    await client.scheduledReportDelivery.updateMany({
      where: { runId: lateRun.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const ledger = buildLedger();
    ledger.random = () => 0.5;
    expect(await ledger.expireOverdueDeliveries()).toBeGreaterThanOrEqual(1);
    let clock = Date.now();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const at = clock;
      ledger.clock = () => new Date(at);
      await ledger.sendDueDeliveries(`try-${attempt}`);
      clock += 2 * 60 * 60 * 1000 + 60_000; // past the longest backoff (2 hours)
    }

    const [limitedRun] = await runsFor(limited.scheduleId);
    expect(limitedRun.deliveries[0]).toEqual(
      expect.objectContaining({
        status: 'FAILED',
        lastErrorClass: 'MAX_ATTEMPTS',
        countedAttempts: 6,
      })
    );
    expect(transport.sendsTo('ann@a.test')).toHaveLength(6);
    const [expiredRun] = await runsFor(late.scheduleId);
    expect(expiredRun.deliveries[0]).toEqual(
      expect.objectContaining({ status: 'FAILED', lastErrorClass: 'EXPIRED' })
    );
    expect(transport.sendsTo('bob@a.test')).toHaveLength(0);
  });

  it('deletes exports after 7 days and run records after 180 days, leaving audit rows', async () => {
    const { scheduleId } = await seedSchedule(companyA, ['ann@a.test']);
    await buildLedger().claimDueRuns('w');
    const ledger = buildLedger();
    await ledger.sendDueDeliveries('send');
    await ledger.closeFinishedRuns();
    let [run] = await runsFor(scheduleId);
    const exportPath = run.exportPath!;
    const auditCount = await client.auditLog.count({ where: { entityId: run.id } });

    ledger.clock = () => new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    const first = await ledger.cleanupRetention();
    expect(first.exportsDeleted).toBeGreaterThanOrEqual(1);
    expect(files.deletes).toContain(exportPath);
    [run] = await runsFor(scheduleId);
    expect(run.exportDeletedAt).not.toBeNull();

    await client.$executeRaw`UPDATE "scheduled_report_runs" SET "createdAt" = now() - interval '181 days' WHERE "id" = ${run.id}`;
    const second = await ledger.cleanupRetention();
    expect(second.runsDeleted).toBeGreaterThanOrEqual(1);
    expect(await runsFor(scheduleId)).toHaveLength(0);
    expect(await client.scheduledReportDelivery.count({ where: { runId: run.id } })).toBe(0);
    expect(await client.auditLog.count({ where: { entityId: run.id } })).toBe(auditCount);
  });
});
