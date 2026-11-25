import 'reflect-metadata';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { LinkedInFeedAdapter } from './adapters/linkedin-feed.adapter';
import { PortalAdapterRegistry } from './adapters/portal-adapter-registry';
import { SandboxPortalAdapter } from './adapters/sandbox-portal.adapter';
import { ZwayamAmplifyAdapter } from './adapters/zwayam-amplify.adapter';
import { JobPortalsController } from './job-portals.controller';
import { JobPortalsService } from './job-portals.service';

const SECRET = 'super-secret-api-key';

function harness() {
  const rows = new Map<string, any>();
  const prisma = {
    integrationConfig: {
      create: jest.fn(async ({ data }) => {
        const row = { id: 'conn-1', metadata: null, lastError: null, ...data };
        rows.set(row.id, row);
        return row;
      }),
      findMany: jest.fn(async ({ where }) =>
        [...rows.values()].filter(row => !where.companyId || row.companyId === where.companyId)
      ),
      findFirst: jest.fn(async ({ where }) => {
        if (where.provider === 'LINKEDIN' && where.isActive) {
          return (
            [...rows.values()].find(
              row =>
                row.companyId === where.companyId &&
                row.provider === 'LINKEDIN' &&
                row.category === 'JOB_PORTAL' &&
                row.isActive &&
                row.id !== where.id?.not
            ) || null
          );
        }
        return (
          [...rows.values()].find(
            row =>
              row.id === where.id &&
              row.category === 'JOB_PORTAL' &&
              (!where.companyId || row.companyId === where.companyId)
          ) || null
        );
      }),
      update: jest.fn(async ({ where, data }) => {
        const row = { ...rows.get(where.id), ...data };
        rows.set(where.id, row);
        return row;
      }),
    },
  };
  const integrations = {
    encryptJobPortalConfig: jest.fn(async (config: Record<string, unknown>) => ({
      ...config,
      ...(typeof config.apiKey === 'string' ? { apiKey: `enc:${config.apiKey}` } : {}),
    })),
    decryptJobPortalConfig: jest.fn(async (config: Record<string, unknown>) => ({
      ...config,
      ...(typeof config.apiKey === 'string' && config.apiKey.startsWith('enc:')
        ? { apiKey: config.apiKey.slice(4) }
        : {}),
    })),
    redactJobPortalIntegration: jest.fn((row: { config?: Record<string, unknown> }) => ({
      ...row,
      config: {
        ...(row.config || {}),
        ...(row.config && 'apiKey' in row.config ? { apiKey: { configured: Boolean(row.config.apiKey) } } : {}),
      },
    })),
  };
  const registry = new PortalAdapterRegistry(
    new SandboxPortalAdapter(),
    new LinkedInFeedAdapter(),
    new ZwayamAmplifyAdapter()
  );
  const service = new JobPortalsService(prisma as any, integrations as any, registry);
  const hr = { companyId: 'co-1', role: { code: 'HR_ADMIN' }, permissions: ['recruitment.job_portal.manage'] };
  return { prisma, integrations, service, rows, hr };
}

describe('JobPortalsController grants', () => {
  it('keeps manage off HR_MANAGER and MANAGER, and read on the existing readers', () => {
    const read = ['list', 'get'] as const;
    const manage = ['create', 'update', 'validate', 'disable'] as const;
    for (const name of read) {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, JobPortalsController.prototype[name])).toEqual([
        'recruitment.job_portal.read',
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, JobPortalsController.prototype[name])).toEqual([
        'SUPER_ADMIN',
        'ADMIN',
        'HR_ADMIN',
        'HR_MANAGER',
        'MANAGER',
      ]);
    }
    for (const name of manage) {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, JobPortalsController.prototype[name])).toEqual([
        'recruitment.job_portal.manage',
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, JobPortalsController.prototype[name])).not.toEqual(
        expect.arrayContaining(['HR_MANAGER', 'MANAGER'])
      );
    }
  });
});

describe('PermissionsGuard job portal manage', () => {
  const reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector;
  const guard = new PermissionsGuard(reflector);

  function context(user: unknown) {
    return {
      getHandler: () => function create() {},
      getClass: () => class JobPortalsController {},
      switchToHttp: () => ({ getRequest: () => ({ user, method: 'POST', route: { path: '' } }) }),
    } as any;
  }

  beforeEach(() => {
    (reflector.getAllAndOverride as jest.Mock).mockImplementation((key: string) => {
      if (key === PERMISSIONS_KEY) return ['recruitment.job_portal.manage'];
      if (key === ROLES_KEY) return ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN'];
      return undefined;
    });
  });

  it('denies a caller with no permissions', async () => {
    await expect(guard.canActivate(context({ role: { code: 'HR_ADMIN' }, permissions: [] }))).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('denies ADMIN who does not hold the grant', async () => {
    await expect(
      guard.canActivate(context({ role: { code: 'ADMIN' }, permissions: ['recruitment.job_portal.read'], isSuperAdmin: false }))
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows a platform super admin without a tenant grant', async () => {
    await expect(guard.canActivate(context({ isSuperAdmin: true, permissions: [] }))).resolves.toBe(true);
  });
});

describe('JobPortalsService connections', () => {
  const linkedIn = {
    adapterMode: 'SANDBOX',
    feedEnabled: true,
    portalCompanyId: 'urn:li:organization:1',
    posterEmail: 'jobs@example.com',
  };

  it('creates, lists, gets, and updates a connection without returning apiKey', async () => {
    const { service, hr, integrations } = harness();
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const created = await service.create(
      { provider: 'ZWAYAM_AMPLIFY', name: 'Naukri', config: { adapterMode: 'SANDBOX', apiKey: SECRET } },
      hr as any
    );
    expect(JSON.stringify(created)).not.toContain(SECRET);
    expect(created.data.config.apiKey).toEqual({ configured: true });
    expect(integrations.encryptJobPortalConfig).toHaveBeenCalled();
    const listed = await service.list(hr as any);
    expect(listed.data).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(SECRET);
    const loaded = await service.get('conn-1', hr as any);
    expect(loaded.data.name).toBe('Naukri');
    const updated = await service.update('conn-1', { name: 'Naukri sandbox', config: { adapterMode: 'SANDBOX' } }, hr as any);
    expect(updated.data.name).toBe('Naukri sandbox');
    expect(JSON.stringify(updated)).not.toContain(SECRET);
    expect(log.mock.calls.flat().join(' ')).not.toContain(SECRET);
    log.mockRestore();
  });

  it('returns each validation failure and does not call the network', async () => {
    const { service, hr, rows } = harness();
    const fetchSpy = jest.spyOn(global, 'fetch');
    await service.create({ provider: 'LINKEDIN', name: 'Feed', config: linkedIn }, hr as any);
    rows.get('conn-1').config = { ...linkedIn, adapterMode: '' };
    const missingMode = await service.validate('conn-1', hr as any);
    expect(missingMode.ok).toBe(false);
    expect(missingMode.errors.map(error => error.field)).toContain('adapterMode');

    rows.get('conn-1').config = { ...linkedIn, adapterMode: 'NOPE' };
    const badMode = await service.validate('conn-1', hr as any);
    expect(badMode.errors.map(error => error.message).join(' ')).toContain('SANDBOX or PRODUCTION');

    const missingKey = harness();
    await expect(
      missingKey.service.create(
        { provider: 'ZWAYAM_AMPLIFY', name: 'Boards', config: { adapterMode: 'SANDBOX', apiKey: ' ' } },
        hr as any
      )
    ).rejects.toThrow('apiKey');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('rejects a second active LinkedIn connection', async () => {
    const { service, hr } = harness();
    await service.create({ provider: 'LINKEDIN', name: 'Feed', config: linkedIn }, hr as any);
    await expect(
      service.create({ provider: 'LINKEDIN', name: 'Feed 2', config: linkedIn }, hr as any)
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns 404 for another company and lets an unbound super admin read across companies', async () => {
    const { service, hr } = harness();
    await service.create({ provider: 'LINKEDIN', name: 'Feed', config: linkedIn }, hr as any);
    await expect(service.get('conn-1', { companyId: 'co-2', role: { code: 'HR_ADMIN' } } as any)).rejects.toBeInstanceOf(
      NotFoundException
    );
    const seen = await service.get('conn-1', { isSuperAdmin: true } as any);
    expect(seen.data.id).toBe('conn-1');
  });

  it('returns contract pending for Zwayam production validation', async () => {
    const { service, hr, rows } = harness();
    await service.create(
      { provider: 'ZWAYAM_AMPLIFY', name: 'Live', config: { adapterMode: 'SANDBOX', apiKey: SECRET } },
      hr as any
    );
    rows.get('conn-1').config = { adapterMode: 'PRODUCTION', apiKey: `enc:${SECRET}` };
    const result = await service.validate('conn-1', hr as any);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('contract pending');
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it('rejects an arbitrary production endpoint', async () => {
    const { service, hr } = harness();
    await expect(
      service.create(
        {
          provider: 'LINKEDIN',
          name: 'Feed',
          config: { ...linkedIn, adapterMode: 'PRODUCTION', baseUrl: 'https://example.test/custom' },
        },
        hr as any
      )
    ).rejects.toThrow('arbitrary endpoint');
  });
});
