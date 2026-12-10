import { readFileSync } from 'fs';
import { join } from 'path';
import { JobPortalOperation, JobPortalPostingStatus } from '@prisma/client';
import { LinkedInFeedAdapter } from './adapters/linkedin-feed.adapter';
import { PortalAdapterRegistry } from './adapters/portal-adapter-registry';
import { SandboxPortalAdapter } from './adapters/sandbox-portal.adapter';
import { ZwayamAmplifyAdapter } from './adapters/zwayam-amplify.adapter';
import { PortalAdapterError, PortalAdapterErrorClass } from './errors/portal-adapter.error';
import { JobPortalPostingsService } from './job-portal-postings.service';
import {
  JOB_PORTAL_BACKOFF_MS,
  JobPortalWorkerService,
  sanitizeProviderPayload,
} from './job-portal-worker.service';

const NOW = new Date('2026-11-24T10:00:00.000Z');
const JOB = 'job-1';
const COMPANY = 'co-1';
const CONNECTION = 'conn-1';

function matches(row: any, where: any): boolean {
  if (!where) return true;
  if (where.id && row.id !== where.id) return false;
  if (where.companyId && row.companyId !== where.companyId) return false;
  if (where.lockedBy && row.lockedBy !== where.lockedBy) return false;
  if (where.status && row.status !== where.status) return false;
  if (where.nextAttemptAt?.lte && row.nextAttemptAt > where.nextAttemptAt.lte) return false;
  if (where.OR) {
    const ok = where.OR.some((clause: any) => {
      if (clause.lockedAt === null) return row.lockedAt == null;
      if (clause.lockedAt?.lt) return row.lockedAt instanceof Date && row.lockedAt < clause.lockedAt.lt;
      return false;
    });
    if (!ok) return false;
  }
  return true;
}

function applyData(row: any, data: any) {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && 'increment' in (value as any)) {
      row[key] = (row[key] || 0) + (value as any).increment;
    } else {
      row[key] = value;
    }
  }
}

function world() {
  const rows = new Map<string, any>();
  const events: any[] = [];
  const jobs = new Map<string, any>([[JOB, {
    id: JOB, companyId: COMPANY, requisitionId: 'req-1', status: 'PUBLISHED', title: 'Engineer', description: 'D'.repeat(120),
    slug: 'engineer', publishedAt: NOW, createdAt: NOW,
  }]]);
  const integrations = new Map<string, any>([[CONNECTION, {
    id: CONNECTION, companyId: COMPANY, provider: 'SANDBOX', category: 'JOB_PORTAL', isActive: true,
    config: { adapterMode: 'SANDBOX', posterEmail: 'jobs@example.com', portalCompanyId: 'urn:1', apiKey: 'do-not-store' },
  }]]);
  const postingApi = {
    findMany: jest.fn(async ({ where, take }: any) => {
      let list = [...rows.values()];
      if (where?.jobPosting) {
        list = list.filter(row => {
          const job = jobs.get(row.jobPostingId);
          return job && job.status && job.status !== 'PUBLISHED';
        }).filter(row => !where.OR || where.OR.some((clause: any) =>
          (!clause.status || row.status === clause.status) && (!clause.operation || row.operation === clause.operation)
        ));
      } else {
        list = list.filter(row => matches(row, where));
      }
      return list.slice(0, take ?? 100);
    }),
    findFirst: jest.fn(async ({ where }: any) => [...rows.values()].find(row => matches(row, where)) || null),
    findUnique: jest.fn(async ({ where }: any) => rows.get(where.id) || null),
    update: jest.fn(async ({ where, data }: any) => {
      const row = rows.get(where.id);
      applyData(row, data);
      return row;
    }),
    updateMany: jest.fn(({ where, data }: any) => {
      const hits = [...rows.values()].filter(row => matches(row, where));
      if (where.id) {
        const row = rows.get(where.id);
        if (!row || !matches(row, where)) return Promise.resolve({ count: 0 });
        applyData(row, data);
        return Promise.resolve({ count: 1 });
      }
      hits.forEach(row => applyData(row, data));
      return Promise.resolve({ count: hits.length });
    }),
  };
  const prisma = {
    jobPortalPosting: postingApi,
    jobPortalPostingEvent: { create: jest.fn(async ({ data }: any) => { events.push(data); return data; }) },
    jobPosting: { findFirst: jest.fn(async ({ where }: any) => {
      const job = jobs.get(where.id);
      if (!job) return null;
      if (where.companyId && job.companyId !== where.companyId) return null;
      return job;
    }) },
    jobRequisition: { findFirst: jest.fn(async () => ({ requisitionCode: 'REQ-1', requisitionType: 'PERMANENT', location: { name: 'HQ', city: 'Noida', state: 'UP', country: 'IN' } })) },
    company: { findFirst: jest.fn(async () => ({ name: 'Local', website: 'https://www.example.com', logo: null })) },
    integrationConfig: { findFirst: jest.fn(async ({ where }: any) => {
      const row = integrations.get(where.id);
      if (!row) return null;
      if (where.companyId && row.companyId !== where.companyId) return null;
      return row;
    }) },
    runAsSystem: jest.fn(async (work: () => Promise<unknown>) => work()),
  };
  const sandbox = new SandboxPortalAdapter();
  const linkedIn = new LinkedInFeedAdapter();
  const registry = new PortalAdapterRegistry(sandbox, linkedIn, new ZwayamAmplifyAdapter());
  const postings = new JobPortalPostingsService(prisma as any, { decryptJobPortalConfig: async (config: any) => config } as any, registry);
  const lock = { runExclusive: jest.fn(async (_name: string, callback: () => Promise<void>) => callback()) };
  const worker = new JobPortalWorkerService(prisma as any, { decryptJobPortalConfig: async (config: any) => config } as any, registry, postings, lock as any);
  const add = (overrides: Record<string, unknown> = {}) => {
    const row = {
      id: `row-${rows.size + 1}`,
      companyId: COMPANY,
      jobPostingId: JOB,
      integrationConfigId: CONNECTION,
      portalCode: 'SANDBOX',
      boardCode: 'NONE',
      status: JobPortalPostingStatus.PENDING,
      operation: JobPortalOperation.PUBLISH,
      portalOptions: {},
      contentHash: 'hash',
      attemptCount: 0,
      maxAttempts: 3,
      nextAttemptAt: new Date(NOW.getTime() - 1000),
      lastAttemptAt: null,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      idempotencyKey: `idem-${rows.size + 1}`,
      createdAt: NOW,
      ...overrides,
    };
    rows.set(row.id, row);
    return row;
  };
  return { worker, rows, events, jobs, integrations, prisma, sandbox, registry, lock, add };
}

describe('job portal worker', () => {
  const previousJobs = process.env.BACKGROUND_JOBS_ENABLED;
  const previousWorker = process.env.JOB_PORTAL_WORKER_ENABLED;
  const previousWeb = process.env.WEB_URL;

  beforeEach(() => {
    process.env.BACKGROUND_JOBS_ENABLED = 'true';
    process.env.JOB_PORTAL_WORKER_ENABLED = 'true';
    process.env.WEB_URL = 'https://www.example.com';
  });

  afterEach(() => {
    process.env.BACKGROUND_JOBS_ENABLED = previousJobs;
    process.env.JOB_PORTAL_WORKER_ENABLED = previousWorker;
    process.env.WEB_URL = previousWeb;
  });

  it('claims only due rows, reclaims a stale lock, and leaves a fresh lock alone', async () => {
    const { worker, add, rows } = world();
    const due = add();
    const later = add({ nextAttemptAt: new Date(NOW.getTime() + 60_000) });
    const fresh = add({ lockedAt: NOW, lockedBy: 'other-worker' });
    const stale = add({ lockedAt: new Date(NOW.getTime() - 11 * 60 * 1000), lockedBy: 'crashed-worker' });

    const result = await worker.processDue(NOW);

    expect(result.claimed).toBe(2);
    expect(rows.get(due.id).status).toBe('LIVE');
    expect(rows.get(due.id).lockedBy).toBeNull();
    expect(rows.get(later.id).status).toBe('PENDING');
    expect(rows.get(later.id).attemptCount).toBe(0);
    expect(rows.get(fresh.id).lockedBy).toBe('other-worker');
    expect(rows.get(fresh.id).attemptCount).toBe(0);
    expect(rows.get(stale.id).status).toBe('LIVE');
    expect(rows.get(stale.id).lockedBy).toBeNull();
  });

  it('does not let two concurrent passes process the same row', async () => {
    const { worker, add, sandbox } = world();
    add();
    const publish = jest.spyOn(sandbox, 'publish');
    await Promise.all([worker.processDue(NOW), worker.processDue(NOW)]);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('publishes through sandbox and LinkedIn, closes, and treats LinkedIn update as a no-op', async () => {
    const { worker, add, integrations, events } = world();
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({} as Response);
    integrations.set('li', {
      id: 'li', companyId: COMPANY, provider: 'LINKEDIN', category: 'JOB_PORTAL', isActive: true,
      config: { adapterMode: 'SANDBOX', posterEmail: 'jobs@example.com', portalCompanyId: 'urn:1' },
    });
    const sandboxRow = add();
    const feedRow = add({ integrationConfigId: 'li', portalCode: 'LINKEDIN' });
    const closeRow = add({ integrationConfigId: 'li', portalCode: 'LINKEDIN', operation: JobPortalOperation.CLOSE });
    const updateRow = add({ integrationConfigId: 'li', portalCode: 'LINKEDIN', operation: JobPortalOperation.UPDATE });

    await worker.processDue(NOW);

    expect(sandboxRow.status).toBe('LIVE');
    expect(sandboxRow.liveAt).toEqual(NOW);
    expect(sandboxRow.remotePostingId).toContain('sandbox-');
    expect(events.filter(event => event.jobPortalPostingId === sandboxRow.id)).toHaveLength(1);
    expect(feedRow.status).toBe('SUBMITTED');
    expect(feedRow.submittedAt).toEqual(NOW);
    expect(closeRow.status).toBe('CLOSED');
    expect(closeRow.closedAt).toEqual(NOW);
    expect(updateRow.status).toBe('SUBMITTED');
    expect(JSON.stringify(updateRow.lastProviderPayload)).toContain('no-op');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('maps each adapter error class to retry or a permanent failure, with backoff then exhaustion', async () => {
    const retryable = new Set(['RATE_LIMIT', 'TIMEOUT', 'NETWORK', 'PROVIDER_5XX', 'CONFLICT', 'UNKNOWN']);
    const { worker, add, sandbox, rows } = world();
    for (const errorClass of ['VALIDATION', 'AUTHENTICATION', 'AUTHORIZATION', 'RATE_LIMIT', 'TIMEOUT', 'NETWORK', 'PROVIDER_5XX', 'PROVIDER_4XX', 'CONFLICT', 'UNKNOWN'] as PortalAdapterErrorClass[]) {
      const row = add({ idempotencyKey: errorClass });
      sandbox.simulateFailure(errorClass);
      await worker.processDue(NOW);
      sandbox.simulateFailure(null);
      if (retryable.has(errorClass)) {
        expect(rows.get(row.id).status).toBe('PENDING');
        expect(rows.get(row.id).nextAttemptAt.getTime() - NOW.getTime()).toBe(JOB_PORTAL_BACKOFF_MS[0]);
      } else {
        expect(rows.get(row.id).status).toBe('FAILED');
      }
      rows.get(row.id).status = 'CLOSED';
    }

    const retry = add({ maxAttempts: 3, idempotencyKey: 'backoff' });
    sandbox.simulateFailure('NETWORK');
    await worker.processDue(NOW);
    expect(retry.nextAttemptAt.getTime() - NOW.getTime()).toBe(60_000);
    retry.nextAttemptAt = NOW;
    retry.lockedAt = null;
    retry.lockedBy = null;
    await worker.processDue(NOW);
    expect(retry.attemptCount).toBe(2);
    expect(retry.nextAttemptAt.getTime() - NOW.getTime()).toBe(5 * 60_000);
    retry.nextAttemptAt = NOW;
    retry.lockedAt = null;
    await worker.processDue(NOW);
    expect(retry.status).toBe('FAILED');
    expect(retry.lastError).toContain('stopped after 3 attempts');
    sandbox.simulateFailure(null);
  });

  it('keeps the idempotency key, isolates a bad row, and fails disabled, missing, and contract-pending work', async () => {
    const { worker, add, integrations, jobs, sandbox, events } = world();
    const keys: string[] = [];
    const original = sandbox.publish.bind(sandbox);
    sandbox.publish = async (job, connection, idempotencyKey) => {
      keys.push(idempotencyKey);
      return original(job, connection, idempotencyKey);
    };
    const good = add({ idempotencyKey: 'same-key' });
    const thrown = add({ idempotencyKey: 'throws' });
    const disabled = add({ integrationConfigId: 'disabled', idempotencyKey: 'disabled-key' });
    const missing = add({ jobPostingId: 'missing-job', idempotencyKey: 'missing-key' });
    const zwayam = add({ integrationConfigId: 'zwayam', portalCode: 'ZWAYAM_AMPLIFY', idempotencyKey: 'zwayam-key' });
    integrations.set('disabled', { id: 'disabled', companyId: COMPANY, provider: 'SANDBOX', category: 'JOB_PORTAL', isActive: false, config: {} });
    integrations.set('zwayam', {
      id: 'zwayam', companyId: COMPANY, provider: 'ZWAYAM_AMPLIFY', category: 'JOB_PORTAL', isActive: true,
      config: { adapterMode: 'PRODUCTION', apiKey: 'super-secret-key' },
    });
    sandbox.publish = async (job, connection, idempotencyKey) => {
      keys.push(idempotencyKey);
      if (idempotencyKey === 'throws') throw new Error('socket hung up');
      return original(job, connection, idempotencyKey);
    };

    await worker.processDue(NOW);
    expect(good.status).toBe('LIVE');
    expect(thrown.status).toBe('PENDING');
    expect(thrown.lastError).toContain('socket hung up');
    expect(disabled.status).toBe('FAILED');
    expect(disabled.lastError).toContain('disabled');
    expect(missing.status).toBe('FAILED');
    expect(missing.lastError).toContain('no longer exists');
    expect(zwayam.status).toBe('FAILED');
    expect(zwayam.lastError).toContain('contract pending');
    expect(JSON.stringify(zwayam.lastProviderPayload)).not.toContain('super-secret-key');
    expect(keys).toContain('same-key');
    expect(events.length).toBeGreaterThan(0);
    jobs.delete(JOB);
  });

  it('does not overwrite a row after the lock is lost, and stores no secrets', async () => {
    const { worker, add, registry } = world();
    const row = add({ idempotencyKey: 'locked' });
    jest.spyOn(registry, 'get').mockReturnValue({
      portalCode: 'SANDBOX',
      publish: async () => {
        row.lockedBy = 'other-worker';
        return {
          success: true,
          retryable: false,
          status: 'LIVE' as const,
          safeMetadata: { apiKey: 'super-secret', note: 'visible', message: 'token=abc' },
        };
      },
    } as any);
    await worker.processDue(NOW);
    expect(row.status).toBe('PENDING');
    expect(row.lockedBy).toBe('other-worker');

    const cleaned = sanitizeProviderPayload({ apiKey: 'super-secret', note: 'visible', nested: { token: 'abc' } });
    expect(JSON.stringify(cleaned)).not.toContain('super-secret');
    expect(JSON.stringify(cleaned)).toContain('visible');
    expect(JSON.stringify(cleaned)).not.toContain('"token"');
  });

  it('passes the same idempotency key on a retry', async () => {
    const { worker, add, sandbox } = world();
    const keys: string[] = [];
    sandbox.publish = async (_job, _connection, idempotencyKey) => {
      keys.push(idempotencyKey);
      throw new PortalAdapterError('NETWORK', 'timed out');
    };
    const row = add({ idempotencyKey: 'stable-key', maxAttempts: 3 });
    await worker.processDue(NOW);
    row.nextAttemptAt = NOW;
    row.lockedAt = null;
    row.lockedBy = null;
    await worker.processDue(NOW);
    expect(keys).toEqual(['stable-key', 'stable-key']);
  });

  it('leaves publish, retry, and close on the request tenant context', () => {
    const source = readFileSync(join(__dirname, 'job-portal-postings.service.ts'), 'utf8');
    expect(source).not.toContain('runAsSystem');
  });

  it('runs each database step in runAsSystem and calls the adapter outside it', async () => {
    const { worker, add, sandbox, prisma } = world();
    let inside = false;
    let adapterInside = false;
    (prisma.runAsSystem as jest.Mock).mockImplementation(async (work: () => Promise<unknown>) => {
      inside = true;
      try {
        return await work();
      } finally {
        inside = false;
      }
    });
    sandbox.publish = async () => {
      adapterInside = inside;
      return { success: true, retryable: false, status: 'LIVE' as const, providerCode: 'SANDBOX' };
    };
    add();
    await worker.processDue(NOW);
    expect(adapterInside).toBe(false);
    expect(prisma.runAsSystem).toHaveBeenCalledTimes(5);
  });

  it('fails a job or connection from another company and does not call the adapter', async () => {
    const { worker, add, jobs, integrations, sandbox } = world();
    const publish = jest.spyOn(sandbox, 'publish');
    const otherJob = add();
    jobs.set(JOB, { ...jobs.get(JOB), companyId: 'co-2' });
    await worker.processDue(NOW);
    expect(otherJob.status).toBe('FAILED');
    expect(otherJob.lastError).toContain('another company');
    jobs.set(JOB, { ...jobs.get(JOB), companyId: COMPANY });
    otherJob.status = 'CLOSED';
    const otherConnection = add();
    integrations.set(CONNECTION, { ...integrations.get(CONNECTION), companyId: 'co-2' });
    await worker.processDue(NOW);
    expect(otherConnection.status).toBe('FAILED');
    expect(otherConnection.lastError).toContain('another company');
    expect(publish).not.toHaveBeenCalled();
  });

  it('sweeps unpublished jobs once per row and keeps another company untouched', async () => {
    const { worker, add, jobs, events } = world();
    jobs.set(JOB, { ...jobs.get(JOB), status: 'UNPUBLISHED' });
    const stray = add({ status: 'SUBMITTED', operation: 'PUBLISH', submittedAt: NOW });
    const other = add({ companyId: 'co-2', status: 'LIVE', operation: 'PUBLISH' });
    expect(await worker.sweepUnpublishedJobs()).toBe(1);
    expect(stray.status).toBe('PENDING');
    expect(stray.operation).toBe('CLOSE');
    expect(events.some(event => event.message === 'Close queued by safety-net sweep' && event.companyId === COMPANY)).toBe(true);
    expect(other.status).toBe('LIVE');
    expect(await worker.sweepUnpublishedJobs()).toBe(0);
    expect(events.filter(event => event.jobPortalPostingId === stray.id)).toHaveLength(1);
  });

  it('does nothing when the kill switch is off', async () => {
    const { worker, add, prisma, lock } = world();
    add();
    process.env.JOB_PORTAL_WORKER_ENABLED = 'false';
    await worker.runScheduledPass();
    expect(lock.runExclusive).not.toHaveBeenCalled();
    expect(prisma.jobPortalPosting.findMany).not.toHaveBeenCalled();
    process.env.JOB_PORTAL_WORKER_ENABLED = 'true';
    process.env.BACKGROUND_JOBS_ENABLED = 'false';
    await worker.runScheduledPass();
    expect(lock.runExclusive).not.toHaveBeenCalled();
  });
});
