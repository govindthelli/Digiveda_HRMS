import { JobPostingStatus } from '@prisma/client';
import { buildCareerApplyUrl } from '../job-postings/career-apply-url';
import { JobPostingsService } from '../job-postings/job-postings.service';
import { JobPortalPostingsService, LINKEDIN_TITLE_WARNING, MISSING_CONNECTION_WARNING, portalContentHash } from './job-portal-postings.service';

const COMPANY = 'co-1';
const JOB = 'job-1';
const actor = { companyId: COMPANY };

function currentHash(boardCode = 'NONE') {
  return portalContentHash({
    title: 'Engineer',
    description: 'Build the product with care.',
    location: { name: 'HQ', city: 'Pune', state: 'MH', country: 'IN' },
    employmentType: 'FULL_TIME',
    workplaceType: '',
    salary: { min: '', max: '' },
    requisitionCode: 'REQ-1',
    applyUrl: buildCareerApplyUrl('engineer'),
    portalOptions: {},
    boardCode,
    posterEmail: 'hr@example.com',
  });
}

function world() {
  const jobs = new Map<string, any>();
  const postings = new Map<string, any>();
  const events: any[] = [];
  const requisition = {
    id: 'req-1',
    companyId: COMPANY,
    requisitionCode: 'REQ-1',
    requisitionType: 'FULL_TIME',
    minSalary: null,
    maxSalary: null,
    location: { name: 'HQ', city: 'Pune', state: 'MH', country: 'IN' },
  };
  const connection = { id: 'int-1', companyId: COMPANY, config: { posterEmail: 'hr@example.com' } };
  jobs.set(JOB, {
    id: JOB,
    companyId: COMPANY,
    requisitionId: requisition.id,
    status: JobPostingStatus.PUBLISHED,
    title: 'Engineer',
    description: 'Build the product with care.',
    slug: 'engineer',
  });

  const copy = () => ({
    jobs: new Map([...jobs].map(([id, row]) => [id, { ...row }])),
    postings: new Map([...postings].map(([id, row]) => [id, { ...row }])),
    events: events.map(event => ({ ...event })),
  });
  const restore = (snap: ReturnType<typeof copy>) => {
    jobs.clear();
    snap.jobs.forEach((row, id) => jobs.set(id, row));
    postings.clear();
    snap.postings.forEach((row, id) => postings.set(id, row));
    events.splice(0, events.length, ...snap.events);
  };

  let failNextEvent = false;
  const prisma: any = {
    jobPosting: {
      findFirst: async ({ where }: any) => {
        const row = jobs.get(where.id);
        if (!row || (where.companyId && row.companyId !== where.companyId)) return null;
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = jobs.get(where.id);
        for (const [key, value] of Object.entries(data)) {
          if (value !== undefined) row[key] = value;
        }
        return { ...row };
      },
    },
    jobPortalPosting: {
      findMany: async ({ where }: any) => [...postings.values()].filter(row => {
        if (where.jobPostingId && row.jobPostingId !== where.jobPostingId) return false;
        if (where.companyId && row.companyId !== where.companyId) return false;
        if (where.status?.in && !where.status.in.includes(row.status)) return false;
        if (where.status?.notIn && where.status.notIn.includes(row.status)) return false;
        return true;
      }),
      update: async ({ where, data }: any) => {
        const row = postings.get(where.id);
        Object.assign(row, data);
        return row;
      },
    },
    jobPortalPostingEvent: {
      create: async ({ data }: any) => {
        if (failNextEvent) {
          failNextEvent = false;
          throw new Error('forced queue failure');
        }
        events.push(data);
        return data;
      },
    },
    jobRequisition: { findFirst: async () => requisition },
    integrationConfig: { findFirst: async ({ where }: any) => (where.id === connection.id && where.companyId === connection.companyId ? connection : null) },
    $transaction: async (fn: any) => {
      const snap = copy();
      try {
        return await fn(prisma);
      } catch (error) {
        restore(snap);
        throw error;
      }
    },
  };

  const portals = new JobPortalPostingsService(prisma, { decryptJobPortalConfig: async (config: any) => config } as any, {} as any);
  const jobsService = new JobPostingsService(prisma, { get: () => undefined } as any, {} as any, {} as any, portals);
  const add = (overrides: Record<string, unknown> = {}) => {
    const row = {
      id: `row-${postings.size + 1}`,
      companyId: COMPANY,
      jobPostingId: JOB,
      integrationConfigId: connection.id,
      boardCode: 'NONE',
      portalCode: 'LINKEDIN',
      status: 'PENDING',
      operation: 'PUBLISH',
      contentHash: currentHash(overrides.boardCode as string | undefined),
      idempotencyKey: 'old-key',
      submittedAt: null,
      liveAt: null,
      remotePostingId: null,
      portalOptions: {},
      ...overrides,
    };
    postings.set(row.id, row);
    return row;
  };
  return { jobs, postings, events, jobsService, add, setFail: () => { failNextEvent = true; } };
}

describe('job posting portal hooks', () => {
  const previous = process.env.WEB_URL;
  beforeAll(() => { process.env.WEB_URL = 'https://www.example.com'; });
  afterAll(() => { process.env.WEB_URL = previous; });

  it('closes pending, submitted, and live rows and leaves closed and failed alone', async () => {
    const { jobsService, add, events } = world();
    const pending = add();
    const submitted = add({ status: 'SUBMITTED', submittedAt: new Date() });
    const live = add({ status: 'LIVE', liveAt: new Date() });
    const closed = add({ status: 'CLOSED', operation: 'CLOSE' });
    const failed = add({ status: 'FAILED' });
    await jobsService.unpublish(JOB, actor);
    expect(pending.status).toBe('CLOSED');
    expect(pending.operation).toBe('CLOSE');
    expect(submitted).toMatchObject({ status: 'PENDING', operation: 'CLOSE' });
    expect(live).toMatchObject({ status: 'PENDING', operation: 'CLOSE' });
    expect(closed.status).toBe('CLOSED');
    expect(failed.status).toBe('FAILED');
    expect(events).toHaveLength(3);
    expect(events.every(event => String(event.message).includes('no longer published'))).toBe(true);
  });

  it('archives the same way', async () => {
    const { jobsService, add } = world();
    const live = add({ status: 'LIVE', liveAt: new Date() });
    await jobsService.archive(JOB, actor);
    expect(live).toMatchObject({ status: 'PENDING', operation: 'CLOSE' });
  });

  it('queues an update only when portal content changes', async () => {
    const { jobsService, jobs, add, events } = world();
    const row = add();
    await jobsService.update(JOB, { seoTitle: 'SEO only' } as any, actor);
    expect(row.operation).toBe('PUBLISH');
    expect(events).toHaveLength(0);
    await jobsService.update(JOB, { description: 'A different description for the portal.' } as any, actor);
    expect(row.operation).toBe('PUBLISH');
    expect(row.status).toBe('PENDING');
    expect(row.contentHash).not.toBe(currentHash());
    expect(row.idempotencyKey).toContain(':PUBLISH:');
    expect(events.map(event => event.message)).toEqual(['Content changed before sending']);
    expect(jobs.get(JOB).description).toContain('different');
  });

  it('queues UPDATE on a title save only when that portal row was already sent', async () => {
    const pending = world();
    const queued = pending.add();
    await pending.jobsService.update(JOB, { title: 'Staff Engineer' } as any, actor);
    expect(queued.operation).toBe('PUBLISH');

    const sent = world();
    const live = sent.add({ status: 'LIVE', operation: 'PUBLISH', liveAt: new Date() });
    await sent.jobsService.update(JOB, { title: 'Staff Engineer' } as any, actor);
    expect(live).toMatchObject({ status: 'PENDING', operation: 'UPDATE' });
  });

  it('warns on a LinkedIn title change and not on another portal', async () => {
    const { jobsService, add } = world();
    const linkedIn = add();
    const result = await jobsService.update(JOB, { title: 'Staff Engineer' } as any, actor);
    expect(result.warnings).toEqual([LINKEDIN_TITLE_WARNING]);
    expect(linkedIn.operation).toBe('PUBLISH');
    const other = world();
    const naukri = other.add({ portalCode: 'ZWAYAM_AMPLIFY', boardCode: 'NAUKRI' });
    const quiet = await other.jobsService.update(JOB, { title: 'Staff Engineer' } as any, actor);
    expect(quiet.warnings).toBeUndefined();
    expect(naukri.operation).toBe('PUBLISH');
  });

  it('keeps an unsent publish, turns a sent row into an update, and leaves a pending close untouched', async () => {
    const { jobsService, add, events } = world();
    const unsent = add();
    const sent = add({ status: 'SUBMITTED', operation: 'PUBLISH', submittedAt: new Date() });
    const closing = add({ status: 'PENDING', operation: 'CLOSE', contentHash: 'close-hash', idempotencyKey: 'close-key' });
    const refreshing = add({ status: 'PENDING', operation: 'UPDATE', contentHash: 'old-update', idempotencyKey: 'old-update-key' });
    await jobsService.update(JOB, { description: 'A different description for the portal.' } as any, actor);
    expect(unsent.operation).toBe('PUBLISH');
    expect(unsent.idempotencyKey).toContain(':PUBLISH:');
    expect(sent).toMatchObject({ status: 'PENDING', operation: 'UPDATE' });
    expect(sent.idempotencyKey).toContain(':UPDATE:');
    expect(closing).toMatchObject({ operation: 'CLOSE', contentHash: 'close-hash', idempotencyKey: 'close-key' });
    expect(refreshing.operation).toBe('UPDATE');
    expect(refreshing.idempotencyKey).toContain(':UPDATE:');
    expect(refreshing.contentHash).not.toBe('old-update');
    expect(events.some(event => event.jobPortalPostingId === closing.id)).toBe(false);
    expect(events.find(event => event.jobPortalPostingId === unsent.id).message).toBe('Content changed before sending');
  });

  it('warns when the portal connection is missing and still saves the job', async () => {
    const edit = world();
    const unsent = edit.add({ integrationConfigId: 'missing' });
    const edited = await edit.jobsService.update(JOB, { description: 'A different description for the portal.' } as any, actor);
    expect(edited.warnings).toEqual([MISSING_CONNECTION_WARNING]);
    expect(edit.jobs.get(JOB).description).toContain('different');
    expect(unsent.operation).toBe('PUBLISH');
    expect(unsent.contentHash).toBe(currentHash());
    expect(edit.events.map(event => event.message)).toEqual([MISSING_CONNECTION_WARNING]);

    const close = world();
    const sent = close.add({ integrationConfigId: 'missing', status: 'SUBMITTED', submittedAt: new Date() });
    const unpublished = await close.jobsService.unpublish(JOB, actor);
    expect(unpublished.warnings).toEqual([MISSING_CONNECTION_WARNING]);
    expect(close.jobs.get(JOB).status).toBe(JobPostingStatus.UNPUBLISHED);
    expect(sent).toMatchObject({ status: 'PENDING', operation: 'CLOSE' });
    expect(close.events.some(event => event.message === 'Job portal connection was not found. Close was still queued.')).toBe(true);
  });

  it('does not queue a portal publish when the job is published again', async () => {
    const { jobsService, jobs, add, events } = world();
    jobs.get(JOB).status = JobPostingStatus.UNPUBLISHED;
    add({ status: 'CLOSED', operation: 'CLOSE' });
    await jobsService.publish(JOB, actor);
    expect(jobs.get(JOB).status).toBe(JobPostingStatus.PUBLISHED);
    expect(events).toHaveLength(0);
  });

  it('rolls the job change and the queue write back together', async () => {
    const { jobsService, jobs, postings, add, events, setFail } = world();
    const row = add({ status: 'SUBMITTED', submittedAt: new Date() });
    setFail();
    await expect(jobsService.unpublish(JOB, actor)).rejects.toThrow('forced queue failure');
    expect(jobs.get(JOB).status).toBe(JobPostingStatus.PUBLISHED);
    expect(postings.get(row.id).status).toBe('SUBMITTED');
    expect(events).toHaveLength(0);
  });

  it('does not close another company and does nothing without portal rows', async () => {
    const { jobsService, add, events } = world();
    const foreign = add({ companyId: 'co-2', status: 'LIVE', liveAt: new Date() });
    await jobsService.unpublish(JOB, actor);
    expect(foreign.status).toBe('LIVE');
    const empty = world();
    await empty.jobsService.unpublish(JOB, actor);
    expect(empty.events).toHaveLength(0);
    expect(events).toHaveLength(0);
  });
});
