import { createHash } from 'crypto';
import { Logger } from '@nestjs/common';
import { DOMParser } from '@xmldom/xmldom';
import { LinkedInFeedAdapter } from './adapters/linkedin-feed.adapter';
import { LinkedInFeedService } from './linkedin-feed.service';
import { JobPortalPostingsService } from './job-portal-postings.service';

const DESCRIPTION = `Build the hiring platform with care. ${'detail '.repeat(20)}`;

function hash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function world() {
  const tokens = new Map<string, any>();
  const postings = new Map<string, any>();
  const events: any[] = [];
  const requisition = {
    id: 'req-1',
    companyId: 'co-1',
    requisitionCode: 'REQ-1',
    requisitionType: 'FULL_TIME',
    location: { name: 'HQ', city: 'Pune', state: 'MH', country: 'IN' },
  };
  const company = { id: 'co-1', name: 'Acme', website: 'https://www.example.com', logo: null };
  const connection = {
    id: 'int-1',
    companyId: 'co-1',
    provider: 'LINKEDIN',
    category: 'JOB_PORTAL',
    isActive: true,
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    config: { adapterMode: 'PRODUCTION', feedEnabled: true, posterEmail: 'hr@example.com', portalCompanyId: '9988' },
  };
  const job = {
    id: 'job-123',
    companyId: 'co-1',
    requisitionId: requisition.id,
    status: 'PUBLISHED',
    careerPortalEnabled: true,
    title: 'Engineer',
    description: DESCRIPTION,
    slug: 'engineer',
    publishedAt: new Date('2026-01-01T00:00:00Z'),
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };
  postings.set('row-1', {
    id: 'row-1',
    companyId: 'co-1',
    portalCode: 'LINKEDIN',
    status: 'SUBMITTED',
    operation: 'PUBLISH',
    portalOptions: { workplaceType: 'Hybrid' },
    jobPosting: job,
    integrationConfig: connection,
    lastError: null,
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  });
  const integrations = new Map<string, any>([[connection.id, connection]]);
  const prisma: any = {
    runAsSystem: async (work: any) => work(),
    jobPortalFeedToken: {
      findFirst: async ({ where }: any) => [...tokens.values()].find(row => {
        if (where.companyId && row.companyId !== where.companyId) return false;
        if (where.tokenHash && row.tokenHash !== where.tokenHash) return false;
        if (where.revokedAt === null && row.revokedAt) return false;
        return true;
      }) || null,
      create: async ({ data }: any) => {
        const row = { id: 'token-1', createdAt: new Date(), rotatedAt: null, revokedAt: null, ...data };
        tokens.set(row.companyId, row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = [...tokens.values()].find(item => item.id === where.id);
        Object.assign(row, data);
        return row;
      },
    },
    integrationConfig: {
      findMany: async ({ where }: any) => [...integrations.values()].filter(row => row.companyId === where.companyId && row.provider === where.provider),
    },
    jobPortalPosting: {
      findMany: async ({ where }: any) => [...postings.values()].filter(row => {
        if (row.companyId !== where.companyId) return false;
        if (where.portalCode && row.portalCode !== where.portalCode) return false;
        if (where.status?.in && !where.status.in.includes(row.status)) return false;
        if (where.operation?.not && row.operation === where.operation.not) return false;
        if (where.jobPosting?.status && row.jobPosting.status !== where.jobPosting.status) return false;
        if (where.jobPosting?.careerPortalEnabled === true && row.jobPosting.careerPortalEnabled !== true) return false;
        if (where.jobPosting?.isConfidential === false && row.jobPosting.isConfidential === true) return false;
        if (where.jobPosting?.companyId && row.jobPosting.companyId !== where.jobPosting.companyId) return false;
        if (where.integrationConfig?.isActive === true && row.integrationConfig.isActive !== true) return false;
        if (where.integrationConfig?.companyId && row.integrationConfig.companyId !== where.integrationConfig.companyId) return false;
        return true;
      }),
      aggregate: async ({ where }: any) => {
        const rows = [...postings.values()].filter(row => row.companyId === where.companyId);
        const latest = rows.reduce<Date | null>((max, row) => {
          const at = row.updatedAt ? new Date(row.updatedAt) : null;
          if (!at) return max;
          return !max || at > max ? at : max;
        }, null);
        return { _count: { _all: rows.length }, _max: { updatedAt: latest } };
      },
      updateMany: async ({ where, data }: any) => {
        const row = postings.get(where.id);
        if (!row || row.companyId !== where.companyId) return { count: 0 };
        if (where.NOT?.lastError === row.lastError) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    jobPortalPostingEvent: { create: async ({ data }: any) => { events.push(data); return data; } },
    jobRequisition: { findFirst: async ({ where }: any) => (where.companyId === requisition.companyId && where.id === requisition.id ? requisition : null) },
    company: { findFirst: async ({ where }: any) => (where.id === company.id ? company : null) },
    jobPosting: {
      aggregate: async ({ where }: any) => {
        const linked = [...postings.values()].filter(row => row.companyId === where.companyId && row.jobPosting?.companyId === where.companyId);
        const latest = linked.reduce<Date | null>((max, row) => {
          const at = row.jobPosting?.updatedAt ? new Date(row.jobPosting.updatedAt) : null;
          if (!at) return max;
          return !max || at > max ? at : max;
        }, null);
        return { _max: { updatedAt: latest } };
      },
    },
  };
  const postingsService = new JobPortalPostingsService(prisma, { decryptJobPortalConfig: async (config: any) => config } as any, {} as any);
  const service = new LinkedInFeedService(
    prisma,
    postingsService,
    { decryptJobPortalConfig: async (config: any) => config } as any,
    new LinkedInFeedAdapter()
  );
  return { service, tokens, postings, events, job, connection, integrations };
}

describe('LinkedIn feed service', () => {
  const previous = process.env.WEB_URL;
  beforeAll(() => { process.env.WEB_URL = 'https://www.example.com'; });
  afterAll(() => { process.env.WEB_URL = previous; });

  it('stores only a hash and revokes the previous token on rotation', async () => {
    const { service, tokens } = world();
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const created = await service.createOrRotate({ companyId: 'co-1' } as any);
    expect(created.data.token.length).toBeGreaterThanOrEqual(43);
    expect(JSON.stringify(tokens.get('co-1'))).not.toContain(created.data.token);
    expect(tokens.get('co-1').tokenHash).toBe(hash(created.data.token));
    const rotated = await service.createOrRotate({ companyId: 'co-1' } as any);
    expect(rotated.data.token).not.toBe(created.data.token);
    expect(await service.render(`${created.data.token}.xml`)).toBeNull();
    const xml = await service.render(`${rotated.data.token}.xml`);
    expect(xml).toContain('Engineer');
    const logged = [...log.mock.calls, ...warn.mock.calls].flat().join(' ');
    expect(logged).not.toContain(created.data.token);
    expect(logged).not.toContain(rotated.data.token);
    log.mockRestore();
    warn.mockRestore();
  });

  it.each([
    ['draft', (state: any) => { state.job.status = 'DRAFT'; }],
    ['unpublished', (state: any) => { state.job.status = 'UNPUBLISHED'; }],
    ['archived', (state: any) => { state.job.status = 'ARCHIVED'; }],
    ['sandbox', (state: any) => { state.connection.config.adapterMode = 'SANDBOX'; }],
    ['disabled connection', (state: any) => { state.connection.isActive = false; }],
    ['feed disabled', (state: any) => { state.connection.config.feedEnabled = false; }],
    ['close operation', (state: any) => { state.postings.get('row-1').operation = 'CLOSE'; }],
    ['other company job', (state: any) => { state.job.companyId = 'co-2'; }],
    ['other company connection', (state: any) => { state.connection.companyId = 'co-2'; }],
    ['short description', (state: any) => { state.job.description = 'Too short'; }],
  ])('excludes %s', async (_name, change) => {
    const state = world();
    change(state);
    const created = await state.service.createOrRotate({ companyId: 'co-1' } as any);
    const xml = await state.service.render(`${created.data.token}.xml`);
    const doc = new DOMParser().parseFromString(xml || '', 'text/xml');
    expect(doc.getElementsByTagName('job').length).toBe(0);
  });

  it('drops a job once it is closed and isolates companies by token', async () => {
    const state = world();
    const created = await state.service.createOrRotate({ companyId: 'co-1' } as any);
    const first = await state.service.render(`${created.data.token}.xml`);
    expect(first).toContain('Engineer');
    const tokenB = await state.service.createOrRotate({ companyId: 'co-2' } as any);
    const hidden = await state.service.render(`${tokenB.data.token}.xml`);
    expect(hidden).not.toContain('Engineer');
    expect(hidden).not.toBe(first);
    state.postings.get('row-1').status = 'CLOSED';
    state.postings.get('row-1').updatedAt = new Date('2026-02-01T00:00:00Z');
    const after = await state.service.render(`${created.data.token}.xml`);
    expect(new DOMParser().parseFromString(after || '', 'text/xml').getElementsByTagName('job').length).toBe(0);
  });

  it('serves an edit and a sandbox switch on the next fetch', async () => {
    const state = world();
    const created = await state.service.createOrRotate({ companyId: 'co-1' } as any);
    expect(await state.service.render(`${created.data.token}.xml`)).toContain('Engineer');
    state.job.title = 'Staff Engineer';
    state.job.updatedAt = new Date('2026-04-01T00:00:00Z');
    expect(await state.service.render(`${created.data.token}.xml`)).toContain('Staff Engineer');
    state.connection.config.adapterMode = 'SANDBOX';
    state.connection.updatedAt = new Date('2026-05-01T00:00:00Z');
    const hidden = await state.service.render(`${created.data.token}.xml`);
    expect(new DOMParser().parseFromString(hidden || '', 'text/xml').getElementsByTagName('job').length).toBe(0);
  });

  it('records a validation error once', async () => {
    const state = world();
    state.job.description = 'Too short';
    const created = await state.service.createOrRotate({ companyId: 'co-1' } as any);
    await state.service.render(`${created.data.token}.xml`);
    state.connection.updatedAt = new Date('2026-03-01T00:00:00Z');
    await state.service.render(`${created.data.token}.xml`);
    expect(state.events).toHaveLength(1);
    expect(state.events[0].message).toContain('description');
    expect(state.postings.get('row-1').status).toBe('SUBMITTED');
  });

  it('returns 404 for an unknown token without including it in a log line', async () => {
    const { service } = world();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    expect(await service.render('not-a-token.xml')).toBeNull();
    expect(warn.mock.calls.flat().join(' ')).not.toContain('not-a-token');
    warn.mockRestore();
  });
});
