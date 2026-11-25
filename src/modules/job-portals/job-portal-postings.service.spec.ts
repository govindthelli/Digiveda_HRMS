import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JobPortalOperation, JobPortalPostingStatus } from '@prisma/client';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { LinkedInFeedAdapter } from './adapters/linkedin-feed.adapter';
import { PortalAdapterRegistry } from './adapters/portal-adapter-registry';
import { SandboxPortalAdapter } from './adapters/sandbox-portal.adapter';
import { ZwayamAmplifyAdapter } from './adapters/zwayam-amplify.adapter';
import { JobPostingPortalsController } from './job-posting-portals.controller';
import { portalContentHash } from './job-portal-postings.service';
import { JobPortalPostingsService } from './job-portal-postings.service';
import { applyPortalTransition, assertPortalTransition } from './job-portal-posting-transitions';
import { JobPortalsController } from './job-portals.controller';

const JOB = '11111111-1111-4111-8111-111111111111';
const OTHER_JOB = '11111111-1111-4111-8111-111111111112';
const LINKEDIN = '22222222-2222-4222-8222-222222222222';
const SECOND = '33333333-3333-4333-8333-333333333333';
const ACTOR = { companyId: 'co-1', role: { code: 'HR_ADMIN' } };

function world() {
  const jobs = new Map<string, any>([
    [JOB, { id: JOB, companyId: 'co-1', requisitionId: 'req-1', status: 'PUBLISHED', title: 'Engineer', description: 'D'.repeat(120), slug: 'engineer', publishedAt: new Date(), createdAt: new Date() }],
  ]);
  const requisition = { id: 'req-1', companyId: 'co-1', requisitionCode: 'REQ-1', location: { name: 'HQ', city: 'Noida', state: 'UP', country: 'IN' } };
  const integrations = new Map<string, any>([
    [LINKEDIN, { id: LINKEDIN, companyId: 'co-1', provider: 'LINKEDIN', category: 'JOB_PORTAL', isActive: true, config: { adapterMode: 'SANDBOX', posterEmail: 'jobs@example.com', portalCompanyId: 'urn:li:organization:1' } }],
  ]);
  const postings = new Map<string, any>();
  const events: any[] = [];
  let seq = 0;
  const withEvents = (row: any) => ({ ...row, events: events.filter(event => event.jobPortalPostingId === row.id) });
  const postingApi = {
    findMany: jest.fn(async ({ where }) => [...postings.values()].filter(row => row.jobPostingId === where.jobPostingId && row.companyId === where.companyId).map(withEvents)),
    findFirst: jest.fn(async ({ where }) => {
      const row = [...postings.values()].find(item => item.id === where.id && (!where.companyId || item.companyId === where.companyId));
      return row ? withEvents(row) : null;
    }),
    findUnique: jest.fn(async ({ where }) => {
      const key = where.jobPostingId_integrationConfigId_boardCode;
      const row = key
        ? [...postings.values()].find(item => item.jobPostingId === key.jobPostingId && item.integrationConfigId === key.integrationConfigId && item.boardCode === key.boardCode)
        : postings.get(where.id);
      return row ? withEvents(row) : null;
    }),
    findUniqueOrThrow: jest.fn(async (args) => {
      const row = await postingApi.findUnique(args);
      if (!row) throw new Error('missing');
      return row;
    }),
    create: jest.fn(async ({ data }) => {
      const row = { id: `row-${++seq}`, remotePostingId: null, remotePostingUrl: null, attemptCount: 0, lastError: null, submittedAt: null, liveAt: null, lockedAt: null, lockedBy: null, ...data };
      postings.set(row.id, row);
      return row;
    }),
    update: jest.fn(async ({ where, data }) => {
      const row = postings.get(where.id);
      Object.assign(row, data);
      return row;
    }),
  };
  const prisma = {
    jobPosting: { findFirst: jest.fn(async ({ where }) => [...jobs.values()].find(job => job.id === where.id && (!where.companyId || job.companyId === where.companyId)) || null) },
    jobRequisition: { findFirst: jest.fn(async () => requisition) },
    company: { findFirst: jest.fn(async () => ({ name: 'Local', website: 'https://www.example.com', logo: null })) },
    integrationConfig: { findFirst: jest.fn(async ({ where }) => {
      const row = integrations.get(where.id);
      return row && row.companyId === where.companyId ? row : null;
    }) },
    jobPortalPosting: postingApi,
    jobPortalPostingEvent: { create: jest.fn(async ({ data }) => { events.push({ id: `ev-${events.length + 1}`, ...data }); return data; }) },
    $transaction: jest.fn(async (fn: any) => {
      const postingSnap = [...postings.entries()];
      const eventSnap = events.map(event => ({ ...event }));
      try {
        return await fn(prisma);
      } catch (error) {
        postings.clear();
        for (const [key, value] of postingSnap) postings.set(key, value);
        events.splice(0, events.length, ...eventSnap);
        throw error;
      }
    }),
  };
  const registry = new PortalAdapterRegistry(new SandboxPortalAdapter(), new LinkedInFeedAdapter(), new ZwayamAmplifyAdapter());
  const service = new JobPortalPostingsService(prisma as any, { decryptJobPortalConfig: jest.fn(async (config) => config) } as any, registry);
  return { service, jobs, integrations, postings, events, prisma };
}

describe('portal content hash', () => {
  const base = {
    title: 'Engineer',
    description: 'Build things',
    location: { name: 'HQ', city: 'Noida', state: 'UP', country: 'IN' },
    employmentType: 'PERMANENT',
    workplaceType: 'ONSITE',
    salary: { min: '100', max: '200' },
    requisitionCode: 'REQ-1',
    applyUrl: 'https://www.example.com/careers/engineer',
    portalOptions: { industry: 'Software', salary: { min: 1 } },
    boardCode: 'NONE',
    posterEmail: 'jobs@example.com',
  };

  it('is stable for unchanged content and whitespace, and ignores key order', () => {
    expect(portalContentHash(base)).toBe(portalContentHash({
      ...base,
      title: '  Engineer  ',
      description: 'Build   things',
      location: { ...base.location },
    }));
    expect(portalContentHash(base)).toBe(portalContentHash({
      ...base,
      portalOptions: { salary: { min: 1 }, industry: 'Software' },
    }));
  });

  it('changes when any hashed field changes', () => {
    const variants = [
      { title: 'Lead' },
      { description: 'Other work' },
      { location: { ...base.location, city: 'Pune' } },
      { employmentType: 'CONTRACT' },
      { workplaceType: 'REMOTE' },
      { salary: { min: '150', max: '200' } },
      { requisitionCode: 'REQ-2' },
      { applyUrl: 'https://www.example.com/careers/other' },
      { portalOptions: { industry: 'Finance', salary: { min: 1 } } },
      { boardCode: 'NAUKRI' },
      { posterEmail: 'other@example.com' },
    ];
    for (const change of variants) {
      expect(portalContentHash({ ...base, ...change })).not.toBe(portalContentHash(base));
    }
  });
});

describe('portal transitions', () => {
  const allowed: Array<[JobPortalPostingStatus, JobPortalPostingStatus]> = [
    ['PENDING', 'SUBMITTED'], ['PENDING', 'LIVE'], ['PENDING', 'FAILED'], ['PENDING', 'PENDING'], ['PENDING', 'CLOSED'],
    ['SUBMITTED', 'LIVE'], ['SUBMITTED', 'FAILED'], ['SUBMITTED', 'CLOSED'], ['SUBMITTED', 'PENDING'],
    ['LIVE', 'PENDING'], ['FAILED', 'PENDING'], ['CLOSED', 'PENDING'],
  ];
  const statuses = Object.values(JobPortalPostingStatus);

  it('allows the queue transitions and writes one event for each', async () => {
    for (const [from, to] of allowed) {
      const create = jest.fn(async () => ({}));
      await applyPortalTransition(
        { jobPortalPosting: { update: jest.fn(async () => ({ id: 'p', companyId: 'co-1', status: to, operation: 'PUBLISH' })) }, jobPortalPostingEvent: { create } } as any,
        { id: 'p', companyId: 'co-1', status: from, operation: JobPortalOperation.PUBLISH },
        to,
        JobPortalOperation.PUBLISH,
        'moved'
      );
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0][0].data).toEqual(expect.objectContaining({ fromStatus: from, toStatus: to }));
    }
  });

  it('rejects every other transition and writes no event', async () => {
    for (const from of statuses) {
      for (const to of statuses) {
        if (allowed.some(([left, right]) => left === from && right === to)) continue;
        const create = jest.fn();
        expect(() => assertPortalTransition(from, to)).toThrow(BadRequestException);
        await expect(applyPortalTransition(
          { jobPortalPosting: { update: jest.fn() }, jobPortalPostingEvent: { create } } as any,
          { id: 'p', companyId: 'co-1', status: from, operation: JobPortalOperation.PUBLISH },
          to,
          JobPortalOperation.PUBLISH,
          'nope'
        )).rejects.toBeInstanceOf(BadRequestException);
        expect(create).not.toHaveBeenCalled();
      }
    }
  });
});

describe('JobPortalPostingsService', () => {
  const publish = LinkedInFeedAdapter.prototype.publish;
  const update = LinkedInFeedAdapter.prototype.update;
  const close = LinkedInFeedAdapter.prototype.close;
  const previousWeb = process.env.WEB_URL;
  const previousApp = process.env.APP_BASE_URL;

  beforeEach(() => {
    process.env.WEB_URL = 'https://www.example.com';
  });

  afterEach(() => {
    LinkedInFeedAdapter.prototype.publish = publish;
    LinkedInFeedAdapter.prototype.update = update;
    LinkedInFeedAdapter.prototype.close = close;
    process.env.WEB_URL = previousWeb;
    process.env.APP_BASE_URL = previousApp;
  });

  function body(id = LINKEDIN) {
    return { connections: [{ integrationConfigId: id }] };
  }

  it('queues a published job and does not call the adapter', async () => {
    const { service, postings, events } = world();
    const calls = { publish: 0, update: 0, close: 0 };
    LinkedInFeedAdapter.prototype.publish = (async () => { calls.publish += 1; return {}; }) as any;
    LinkedInFeedAdapter.prototype.update = (async () => { calls.update += 1; return {}; }) as any;
    LinkedInFeedAdapter.prototype.close = (async () => { calls.close += 1; return {}; }) as any;
    const result = await service.publishToPortals(JOB, body(), ACTOR as any);
    expect(result.data[0].status).toBe('PENDING');
    expect(result.data[0].events).toHaveLength(1);
    expect(result.data[0].events[0].fromStatus).toBeNull();
    expect(postings.size).toBe(1);
    expect(events).toHaveLength(1);
    expect(calls).toEqual({ publish: 0, update: 0, close: 0 });
  });

  it('creates no rows when validation fails', async () => {
    const { service, jobs, postings } = world();
    jobs.get(JOB).description = 'short';
    await expect(service.publishToPortals(JOB, body(), ACTOR as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(postings.size).toBe(0);
  });

  it('rejects an unpublished job and another company', async () => {
    const { service, jobs, postings } = world();
    jobs.get(JOB).status = 'DRAFT';
    await expect(service.publishToPortals(JOB, body(), ACTOR as any)).rejects.toThrow('published');
    jobs.get(JOB).status = 'PUBLISHED';
    await expect(service.publishToPortals(JOB, body(), { companyId: 'co-2', role: { code: 'HR_ADMIN' } } as any)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getPosting('missing', { companyId: 'co-2' } as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(postings.size).toBe(0);
  });

  it('rejects a disabled connection and a Zwayam production connection', async () => {
    const disabled = world();
    disabled.integrations.get(LINKEDIN).isActive = false;
    await expect(disabled.service.publishToPortals(JOB, body(), ACTOR as any)).rejects.toThrow('disabled');
    expect(disabled.postings.size).toBe(0);

    const zwayam = world();
    zwayam.integrations.set(SECOND, { id: SECOND, companyId: 'co-1', provider: 'ZWAYAM_AMPLIFY', category: 'JOB_PORTAL', isActive: true, config: { adapterMode: 'PRODUCTION', apiKey: 'secret' } });
    await expect(zwayam.service.publishToPortals(JOB, body(SECOND), ACTOR as any)).rejects.toThrow('contract pending');
    expect(zwayam.postings.size).toBe(0);
    expect(JSON.stringify(zwayam.events)).not.toContain('secret');
  });

  it('is idempotent and republishes a closed row once', async () => {
    const { service, postings, events } = world();
    await service.publishToPortals(JOB, body(), ACTOR as any);
    await service.publishToPortals(JOB, body(), ACTOR as any);
    expect(postings.size).toBe(1);
    expect(events).toHaveLength(1);
    const row = [...postings.values()][0];
    row.status = 'CLOSED';
    const again = await service.publishToPortals(JOB, body(), ACTOR as any);
    expect(again.data[0].status).toBe('PENDING');
    expect(events).toHaveLength(2);
    expect(events[1].fromStatus).toBe('CLOSED');
    expect(events[1].toStatus).toBe('PENDING');
    await service.publishToPortals(JOB, body(), ACTOR as any);
    expect(events).toHaveLength(2);
  });

  it('retries only a failed row and clears the lock', async () => {
    const { service, postings } = world();
    await service.publishToPortals(JOB, body(), ACTOR as any);
    const row = [...postings.values()][0];
    await expect(service.requestRetry(row.id, ACTOR as any)).rejects.toThrow('failed');
    row.status = 'FAILED';
    row.lockedAt = new Date();
    row.lockedBy = 'worker';
    const retried = await service.requestRetry(row.id, ACTOR as any);
    expect(retried.data.status).toBe('PENDING');
    expect(postings.get(row.id).lockedAt).toBeNull();
    expect(postings.get(row.id).lockedBy).toBeNull();
  });

  it('closes an unsent row immediately and queues close after it is live', async () => {
    const { service, postings } = world();
    await service.publishToPortals(JOB, body(), ACTOR as any);
    const row = [...postings.values()][0];
    const closed = await service.requestClose(row.id, ACTOR as any);
    expect(closed.data.status).toBe('CLOSED');
    expect(closed.data.operation).toBe('CLOSE');
    row.status = 'LIVE';
    row.operation = 'PUBLISH';
    row.remotePostingId = 'remote-1';
    const queued = await service.requestClose(row.id, ACTOR as any);
    expect(queued.data.status).toBe('PENDING');
    expect(queued.data.operation).toBe('CLOSE');
    row.status = 'SUBMITTED';
    row.operation = 'PUBLISH';
    const submitted = await service.requestClose(row.id, ACTOR as any);
    expect(submitted.data.status).toBe('PENDING');
    expect(submitted.data.operation).toBe('CLOSE');
    expect(submitted.data.events.some(event => event.fromStatus === 'SUBMITTED' && event.toStatus === 'PENDING')).toBe(true);
    row.status = 'FAILED';
    row.operation = 'PUBLISH';
    await expect(service.requestClose(row.id, ACTOR as any)).rejects.toThrow('retry');
    row.status = 'CLOSED';
    await expect(service.requestClose(row.id, ACTOR as any)).rejects.toThrow('already closed');
  });

  it('rolls back every connection when a later write in the publish transaction throws', async () => {
    const { service, integrations, postings, events, prisma } = world();
    integrations.set(SECOND, {
      id: SECOND,
      companyId: 'co-1',
      provider: 'LINKEDIN',
      category: 'JOB_PORTAL',
      isActive: true,
      config: { adapterMode: 'SANDBOX', posterEmail: 'jobs@example.com', portalCompanyId: 'urn:li:organization:1' },
    });
    const create = prisma.jobPortalPosting.create.getMockImplementation();
    let writes = 0;
    prisma.jobPortalPosting.create.mockImplementation(async (args: any) => {
      writes += 1;
      if (writes === 2) throw new Error('second write failed');
      return create(args);
    });
    await expect(service.publishToPortals(JOB, {
      connections: [{ integrationConfigId: LINKEDIN }, { integrationConfigId: SECOND }],
    }, ACTOR as any)).rejects.toThrow('second write failed');
    expect(postings.size).toBe(0);
    expect(events).toHaveLength(0);
  });

  it('writes nothing when a mixed batch includes a refused connection', async () => {
    const { service, integrations, postings, events, prisma } = world();
    integrations.set(SECOND, {
      id: SECOND,
      companyId: 'co-1',
      provider: 'LINKEDIN',
      category: 'JOB_PORTAL',
      isActive: false,
      config: { adapterMode: 'SANDBOX', posterEmail: 'jobs@example.com', portalCompanyId: 'urn:li:organization:1' },
    });
    await expect(service.publishToPortals(JOB, {
      connections: [{ integrationConfigId: LINKEDIN }, { integrationConfigId: SECOND }],
    }, ACTOR as any)).rejects.toThrow('disabled');
    expect(postings.size).toBe(0);
    expect(events).toHaveLength(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns a LinkedIn apply URL field error instead of a placeholder', async () => {
    const { service, postings } = world();
    const reject = async () => {
      try {
        await service.publishToPortals(JOB, body(), ACTOR as any);
        throw new Error('expected a field error');
      } catch (error) {
        return JSON.stringify((error as BadRequestException).getResponse?.() ?? error);
      }
    };
    process.env.WEB_URL = 'http://localhost:5173';
    process.env.APP_BASE_URL = '';
    expect(await reject()).toContain('https://www');
    process.env.WEB_URL = '';
    expect(await reject()).toContain('https://www');
    expect(postings.size).toBe(0);
  });

  it('lists and reads only the actor company', async () => {
    const { service, jobs } = world();
    await service.publishToPortals(JOB, body(), ACTOR as any);
    const listed = await service.listPostingsForJob(JOB, ACTOR as any);
    expect(listed.data).toHaveLength(1);
    expect(listed.data[0].remotePostingId).toBeNull();
    jobs.set(OTHER_JOB, { ...jobs.get(JOB), id: OTHER_JOB, companyId: 'co-2' });
    await expect(service.listPostingsForJob(OTHER_JOB, ACTOR as any)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('portal queue route grants', () => {
  it('lets HR_MANAGER publish, retry, and close, and keeps MANAGER on read only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, JobPostingPortalsController.prototype.publish)).toEqual([
      'SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, JobPostingPortalsController.prototype.publish)).toEqual(['recruitment.job_portal.publish']);
    expect(Reflect.getMetadata(ROLES_KEY, JobPostingPortalsController.prototype.list)).toContain('MANAGER');
    expect(Reflect.getMetadata(ROLES_KEY, JobPortalsController.prototype.retryPosting)).not.toContain('MANAGER');
    expect(Reflect.getMetadata(ROLES_KEY, JobPortalsController.prototype.closePosting)).toContain('HR_MANAGER');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, JobPortalsController.prototype.getPosting)).toEqual(['recruitment.job_portal.read']);
  });
});

describe('PermissionsGuard portal queue', () => {
  const reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector;
  const guard = new PermissionsGuard(reflector);

  beforeEach(() => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) => {
      if (key === PERMISSIONS_KEY) return ['recruitment.job_portal.publish'];
      if (key === ROLES_KEY) return ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'];
      return undefined;
    });
  });

  function context(user: unknown) {
    return { getHandler: () => function publish() {}, getClass: () => class JobPostingPortalsController {}, switchToHttp: () => ({ getRequest: () => ({ user, method: 'POST', route: { path: '' } }) }) } as any;
  }

  it('denies a missing permission and an ADMIN without the grant', async () => {
    await expect(guard.canActivate(context({ role: { code: 'HR_MANAGER' }, permissions: [] }))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(context({ role: { code: 'ADMIN' }, permissions: ['recruitment.job_portal.read'], isSuperAdmin: false }))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
