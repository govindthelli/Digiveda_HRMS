import { PortalAdapterError, PortalAdapterErrorClass } from './errors/portal-adapter.error';
import { LinkedInFeedAdapter } from './adapters/linkedin-feed.adapter';
import { PortalAdapterRegistry } from './adapters/portal-adapter-registry';
import { SandboxPortalAdapter } from './adapters/sandbox-portal.adapter';
import { ZwayamAmplifyAdapter } from './adapters/zwayam-amplify.adapter';
import { PortalConnection, PortalJob } from './adapters/portal-adapter.interface';

const CLASSES: PortalAdapterErrorClass[] = [
  'VALIDATION',
  'AUTHENTICATION',
  'AUTHORIZATION',
  'RATE_LIMIT',
  'TIMEOUT',
  'NETWORK',
  'PROVIDER_5XX',
  'PROVIDER_4XX',
  'CONFLICT',
  'UNKNOWN',
];

const RETRYABLE = new Set([
  'RATE_LIMIT',
  'TIMEOUT',
  'NETWORK',
  'PROVIDER_5XX',
  'CONFLICT',
  'UNKNOWN',
]);

function connection(overrides: Partial<PortalConnection> = {}): PortalConnection {
  return {
    id: 'int-1',
    companyId: 'co-1',
    provider: 'SANDBOX',
    config: { adapterMode: 'SANDBOX' },
    ...overrides,
  };
}

function job(overrides: Partial<PortalJob> = {}): PortalJob {
  return {
    id: 'job-1',
    companyId: 'co-1',
    title: 'Node.js Developer',
    description: 'A'.repeat(100),
    applyUrl: 'https://www.example.com/careers/node',
    location: { name: 'Noida HQ', city: 'Noida', state: 'UP', country: 'IN' },
    publishedAt: '2026-11-23T00:00:00.000Z',
    requisitionCode: 'REQ-1',
    posterEmail: 'hr@example.com',
    portalCompanyId: 'li-company-1',
    company: { name: 'Local HRMS Dev', website: 'https://www.example.com' },
    ...overrides,
  };
}

describe('PortalAdapterError', () => {
  it.each(CLASSES)('maps %s to the retryable rule', errorClass => {
    const error = new PortalAdapterError(errorClass, 'failed');
    expect(error.retryable).toBe(RETRYABLE.has(errorClass));
  });

  it('strips secrets from the message', () => {
    const error = new PortalAdapterError(
      'AUTHENTICATION',
      'rejected apiKey=super-secret and Bearer abc.def'
    );
    expect(error.message).not.toContain('super-secret');
    expect(error.message).not.toContain('abc.def');
    expect(error.message).toContain('[redacted]');
  });
});

describe('SandboxPortalAdapter', () => {
  const adapter = new SandboxPortalAdapter();

  afterEach(() => adapter.simulateFailure(null));

  it('returns the same remote id for the same idempotency key', async () => {
    const first = await adapter.publish(job(), connection(), 'key-1');
    const second = await adapter.publish(job(), connection(), 'key-1');
    const other = await adapter.publish(job(), connection(), 'key-2');
    expect(first).toEqual(second);
    expect(first.remotePostingId).not.toBe(other.remotePostingId);
    expect(first.status).toBe('LIVE');
  });

  it.each(CLASSES)('simulates a %s failure only through the test hook', async errorClass => {
    adapter.simulateFailure(errorClass);
    await expect(adapter.publish(job(), connection(), 'key-1')).rejects.toMatchObject({
      errorClass,
      retryable: RETRYABLE.has(errorClass),
    });
  });

  it('ignores a failure flag placed in connection config', async () => {
    const result = await adapter.publish(
      job(),
      connection({ config: { adapterMode: 'SANDBOX', simulateFailure: 'TIMEOUT' } }),
      'key-9'
    );
    expect(result.success).toBe(true);
  });
});

describe('LinkedInFeedAdapter', () => {
  const adapter = new LinkedInFeedAdapter();
  const linkedIn = connection({ provider: 'LINKEDIN', config: { adapterMode: 'SANDBOX' } });

  it('requires adapterMode', () => {
    expect(adapter.validate(connection({ config: {} }))).toEqual([
      expect.objectContaining({ field: 'adapterMode' }),
    ]);
  });

  it('accepts a job that meets the feed rules', () => {
    expect(adapter.validateJob(job(), linkedIn)).toEqual([]);
  });

  it.each([
    ['title', job({ title: '  ' }), 'title'],
    ['short description', job({ description: 'short' }), 'description'],
    ['apply url scheme', job({ applyUrl: 'http://www.example.com/jobs' }), 'applyUrl'],
    ['apply url host', job({ applyUrl: 'https://careers.example.com/jobs' }), 'applyUrl'],
    ['redirect query', job({ applyUrl: 'https://www.example.com/jobs?redirect=https://evil' }), 'applyUrl'],
    ['long partner job id', job({ id: 'x'.repeat(41) }), 'id'],
    ['poster email', job({ posterEmail: '' }), 'posterEmail'],
    ['portal company id', job({ portalCompanyId: '' }), 'portalCompanyId'],
  ] as const)('rejects %s', (_label, sample, field) => {
    expect(adapter.validateJob(sample, linkedIn).map(error => error.field)).toContain(field);
  });

  it('publish, update, and close do not call the network', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const published = await adapter.publish(job(), linkedIn, 'key-1');
    const updated = await adapter.update(job(), linkedIn, 'key-1');
    const closed = await adapter.close(job(), linkedIn, 'key-1');
    expect(published).toMatchObject({ success: true, status: 'SUBMITTED', retryable: false });
    expect(updated).toMatchObject({ success: true, safeMetadata: { noOp: true } });
    expect(closed).toMatchObject({ success: true, status: 'CLOSED' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('ZwayamAmplifyAdapter stub', () => {
  const adapter = new ZwayamAmplifyAdapter();
  const sandbox = connection({
    provider: 'ZWAYAM_AMPLIFY',
    config: { adapterMode: 'SANDBOX', apiKey: 'secret' },
  });
  const production = connection({
    provider: 'ZWAYAM_AMPLIFY',
    config: { adapterMode: 'PRODUCTION', apiKey: 'secret' },
  });
  const zwayamJob = job({
    portalOptions: { location: 'Noida', industry: 'IT', salary: '10-12 LPA', boardCode: 'NAUKRI' },
  });

  it('requires apiKey and adapterMode', () => {
    const fields = adapter.validate(connection({ config: { adapterMode: 'NOPE' } })).map(e => e.field);
    expect(fields).toEqual(expect.arrayContaining(['adapterMode', 'apiKey']));
  });

  it('requires portal options and a supported board', () => {
    const fields = adapter.validateJob(job({ portalOptions: { boardCode: 'INDEED' } }), sandbox);
    expect(fields.map(error => error.field)).toEqual(
      expect.arrayContaining([
        'portalOptions.location',
        'portalOptions.industry',
        'portalOptions.salary',
        'portalOptions.boardCode',
      ])
    );
  });

  it('accepts Naukri, Hirist, and IIM Jobs board codes', () => {
    for (const boardCode of ['NAUKRI', 'HIRIST', 'IIMJOBS', 'NONE']) {
      expect(
        adapter.validateJob(
          job({
            portalOptions: { location: 'Noida', industry: 'IT', salary: { min: 1 }, boardCode },
          }),
          sandbox
        )
      ).toEqual([]);
    }
  });

  it('uses the sandbox remote id in SANDBOX mode', async () => {
    const first = await adapter.publish(zwayamJob, sandbox, 'same-key');
    const second = await adapter.update(zwayamJob, sandbox, 'same-key');
    expect(first.remotePostingId).toBe(second.remotePostingId);
    expect(first.success).toBe(true);
  });

  it('returns a non-retryable contract-pending failure in PRODUCTION', async () => {
    for (const call of [
      adapter.publish(zwayamJob, production, 'k'),
      adapter.update(zwayamJob, production, 'k'),
      adapter.close(zwayamJob, production, 'k'),
    ]) {
      await expect(call).resolves.toEqual({
        success: false,
        retryable: false,
        status: 'FAILED',
        providerCode: 'CONTRACT_PENDING',
        message: 'Zwayam Amplify contract pending',
      });
    }
  });
});

describe('PortalAdapterRegistry', () => {
  const registry = new PortalAdapterRegistry(
    new SandboxPortalAdapter(),
    new LinkedInFeedAdapter(),
    new ZwayamAmplifyAdapter()
  );

  it('resolves each known provider', () => {
    expect(registry.get('linkedin').portalCode).toBe('LINKEDIN');
    expect(registry.get('ZWAYAM_AMPLIFY').portalCode).toBe('ZWAYAM_AMPLIFY');
    expect(registry.get('SANDBOX').portalCode).toBe('SANDBOX');
  });

  it('rejects an unknown provider', () => {
    expect(() => registry.get('NAUKRI')).toThrow('Unknown job portal provider: NAUKRI');
  });
});
