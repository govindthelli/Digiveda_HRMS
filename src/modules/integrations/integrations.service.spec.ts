import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IntegrationsService } from './integrations.service';

describe('IntegrationsService', () => {
  let service: IntegrationsService;

  const prisma = {
    integrationConfig: {
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      delete: jest.fn(),
    },
    integrationSyncLog: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
    employee: {
      count: jest.fn(),
    },
    attendance: {
      count: jest.fn(),
    },
    leaveRequest: {
      count: jest.fn(),
    },
    payrollRun: {
      count: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new IntegrationsService(prisma as any);
  });

  it('validates required provider configuration fields on create', async () => {
    await expect(
      service.create({
        name: 'Azure SSO',
        provider: 'AZURE_AD' as any,
        category: 'SSO_AUTH' as any,
        companyId: 'company-1',
        config: {
          tenantId: 'tenant',
          clientId: 'client-id',
        },
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates job-portal provider mode and Zwayam apiKey', async () => {
    await expect(
      service.create({
        name: 'Zwayam',
        provider: 'ZWAYAM_AMPLIFY' as any,
        category: 'JOB_PORTAL' as any,
        companyId: 'company-1',
        config: { adapterMode: 'SANDBOX' },
      } as any)
    ).rejects.toThrow('apiKey');

    await expect(
      service.create({
        name: 'Zwayam',
        provider: 'ZWAYAM_AMPLIFY' as any,
        category: 'JOB_PORTAL' as any,
        companyId: 'company-1',
        config: { apiKey: 'secret', adapterMode: 'INVALID' },
      } as any)
    ).rejects.toThrow('adapterMode');
  });

  it('exposes LinkedIn and Zwayam job-portal catalog metadata', () => {
    const providers = service.getAvailableProviders().data;
    expect(providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'LINKEDIN', category: 'JOB_PORTAL' }),
        expect.objectContaining({
          key: 'ZWAYAM_AMPLIFY',
          category: 'JOB_PORTAL',
          requiredFields: ['apiKey', 'adapterMode'],
        }),
      ])
    );
    expect(service.getCategories().data).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'JOB_PORTAL' })])
    );
  });

  it('redacts job-portal apiKey while preserving configured state', () => {
    const redacted = (service as any).redactIntegrationSecrets({
      provider: 'ZWAYAM_AMPLIFY',
      category: 'JOB_PORTAL',
      config: { apiKey: 'ciphertext', adapterMode: 'SANDBOX' },
    });
    expect(redacted.config.apiKey).toEqual({ configured: true });
    expect(redacted.config.adapterMode).toBe('SANDBOX');
  });

  it('rejects a second active LinkedIn job-portal integration but not social configs', async () => {
    prisma.integrationConfig.findFirst.mockResolvedValueOnce({ id: 'existing' });
    await expect(
      service.create({
        name: 'LinkedIn Feed 2',
        provider: 'LINKEDIN' as any,
        category: 'JOB_PORTAL' as any,
        companyId: 'company-1',
        config: { adapterMode: 'PRODUCTION' },
      } as any)
    ).rejects.toThrow('Only one active LinkedIn');

    prisma.integrationConfig.findFirst.mockResolvedValueOnce(null);
    prisma.integrationConfig.create.mockResolvedValue({ id: 'social' });
    await expect(
      service.create({
        name: 'LinkedIn Social',
        provider: 'CUSTOM' as any,
        category: 'COMMUNICATION' as any,
        companyId: 'company-1',
        config: { baseUrl: 'https://social.example.test' },
      } as any)
    ).resolves.toEqual(expect.objectContaining({ message: 'Integration created successfully' }));
  });

  it('creates integration with pending setup status', async () => {
    prisma.integrationConfig.create.mockResolvedValue({
      id: 'integration-1',
      name: 'Azure SSO',
      status: 'PENDING_SETUP',
    });

    const result = await service.create({
      name: 'Azure SSO',
      provider: 'AZURE_AD' as any,
      category: 'SSO_AUTH' as any,
      companyId: 'company-1',
      config: {
        tenantId: 'tenant',
        clientId: 'client-id',
        clientSecret: 'secret',
      },
    } as any);

    expect(result.message).toBe('Integration created successfully');
    expect(prisma.integrationConfig.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PENDING_SETUP',
        }),
      })
    );
  });

  it('maps unique-constraint violations to conflict and rethrows unknown create errors', async () => {
    prisma.integrationConfig.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: 'test',
      })
    );

    await expect(
      service.create({
        name: 'Azure SSO',
        provider: 'AZURE_AD' as any,
        category: 'SSO_AUTH' as any,
        companyId: 'company-1',
        config: {
          tenantId: 'tenant',
          clientId: 'client-id',
          clientSecret: 'secret',
        },
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.integrationConfig.create.mockRejectedValueOnce(new Error('db down'));
    await expect(
      service.create({
        name: 'Azure SSO',
        provider: 'AZURE_AD' as any,
        category: 'SSO_AUTH' as any,
        companyId: 'company-1',
        config: {
          tenantId: 'tenant',
          clientId: 'client-id',
          clientSecret: 'secret',
        },
      } as any)
    ).rejects.toThrow('db down');
  });

  it('lists integrations with filters', async () => {
    prisma.integrationConfig.findMany.mockResolvedValue([{ id: 'int-1' }]);

    const result = await service.findAll({
      companyId: 'company-1',
      provider: 'AZURE_AD' as any,
      category: 'SSO_AUTH' as any,
      status: 'ACTIVE' as any,
      isActive: true,
    } as any);

    expect(result.total).toBe(1);
    expect(prisma.integrationConfig.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          provider: 'AZURE_AD',
          category: 'SSO_AUTH',
          status: 'ACTIVE',
          isActive: true,
        }),
      })
    );
  });

  it('finds integration and throws for unknown id', async () => {
    prisma.integrationConfig.findUnique
      .mockResolvedValueOnce({ id: 'int-1' })
      .mockResolvedValueOnce(null);

    const found = await service.findOne('int-1');
    expect(found.data.id).toBe('int-1');

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('updates integration with merged validations', async () => {
    jest.spyOn(service as any, 'loadIntegrationForWrite').mockResolvedValue({
      id: 'int-1',
      provider: 'AZURE_AD',
      syncEnabled: true,
      syncDirection: 'inbound',
      syncSchedule: '0 0 * * *',
    } as any);
    prisma.integrationConfig.update.mockResolvedValue({ id: 'int-1', name: 'Updated' });

    await expect(
      service.update('int-1', {
        syncEnabled: true,
        syncDirection: 'invalid',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    const result = await service.update('int-1', {
      name: 'Updated',
      config: {
        tenantId: 'tenant',
        clientId: 'client-id',
        clientSecret: 'secret',
      },
      syncEnabled: true,
      syncDirection: 'bidirectional',
      syncSchedule: '0 12 * * *',
    } as any);

    expect(result.message).toBe('Integration updated successfully');
  });

  it('updates integration with full field mapping and provider+config validation', async () => {
    jest.spyOn(service as any, 'loadIntegrationForWrite').mockResolvedValue({
      id: 'int-2',
      provider: 'AZURE_AD',
      category: 'SSO_AUTH',
      syncEnabled: false,
      syncDirection: null,
      syncSchedule: null,
    } as any);
    prisma.integrationConfig.update.mockResolvedValue({ id: 'int-2' });

    await service.update('int-2', {
      name: 'New Name',
      description: 'updated desc',
      provider: 'AZURE_AD' as any,
      category: 'CUSTOM' as any,
      status: 'ACTIVE' as any,
      ssoEnabled: true,
      syncEnabled: true,
      syncDirection: 'inbound',
      syncSchedule: '0 8 * * *',
      syncMapping: { employeeId: 'id' },
      config: {
        tenantId: 'tenant',
        clientId: 'client-id',
        clientSecret: 'secret',
      },
    } as any);

    expect(prisma.integrationConfig.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'New Name',
          description: 'updated desc',
          ssoEnabled: true,
          syncEnabled: true,
          syncDirection: 'inbound',
          syncSchedule: '0 8 * * *',
          syncMapping: { employeeId: 'id' },
          provider: 'AZURE_AD',
          category: 'CUSTOM',
        }),
      })
    );
  });

  it('removes integration after existence check', async () => {
    jest
      .spyOn(service as any, 'loadIntegrationForWrite')
      .mockResolvedValue({ id: 'int-1' } as any);
    prisma.integrationConfig.delete.mockResolvedValue({ id: 'int-1' });

    const result = await service.remove('int-1');
    expect(result.message).toBe('Integration deleted successfully');
  });

  it('updates status to ACTIVE when connection test succeeds', async () => {
    jest.spyOn(service as any, 'loadIntegrationForWrite').mockResolvedValue({
      id: 'integration-1',
      provider: 'AZURE_AD',
      config: {
        tenantId: 'tenant',
        clientId: 'client-id',
        clientSecret: 'secret',
      },
    } as any);
    prisma.integrationConfig.update.mockResolvedValue({});

    const result = await service.testConnection('integration-1');

    expect(result.success).toBe(true);
    expect(prisma.integrationConfig.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'integration-1' },
        data: expect.objectContaining({ status: 'ACTIVE' }),
      })
    );
  });

  it('returns failed readiness result for unknown provider', async () => {
    jest.spyOn(service as any, 'loadIntegrationForWrite').mockResolvedValue({
      id: 'integration-2',
      provider: 'UNKNOWN_PROVIDER',
      config: { token: 'x' },
    } as any);
    prisma.integrationConfig.update.mockResolvedValue({});

    const result = await service.testConnection('integration-2');

    expect(result.success).toBe(false);
    expect(result.error).toContain('not recognized');
  });

  it('validates sync preconditions and creates manual sync log', async () => {
    jest
      .spyOn(service as any, 'loadIntegrationForWrite')
      .mockResolvedValueOnce({
        id: 'int-1',
        companyId: 'company-1',
        syncEnabled: false,
        isActive: true,
      } as any)
      .mockResolvedValueOnce({
        id: 'int-1',
        companyId: 'company-1',
        syncEnabled: true,
        isActive: false,
      } as any)
      .mockResolvedValueOnce({
        id: 'int-1',
        companyId: 'company-1',
        syncEnabled: true,
        isActive: true,
        syncDirection: 'inbound',
        category: 'SSO_AUTH',
        syncMapping: { entityType: 'employee' },
        lastSyncAt: null,
      } as any);

    await expect(service.triggerSync('int-1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.triggerSync('int-1')).rejects.toBeInstanceOf(BadRequestException);

    jest.spyOn(service as any, 'runProviderSync').mockResolvedValue({
      recordsTotal: 3,
      recordsFailed: 0,
      note: 'Employee sync batch prepared from HRMS source.',
      errors: [],
    });
    prisma.integrationSyncLog.create.mockResolvedValue({ id: 'sync-1', status: 'completed' });
    prisma.integrationConfig.update.mockResolvedValue({ id: 'int-1' });

    const result = await service.triggerSync('int-1');

    expect(result.data.id).toBe('sync-1');
    expect(result.message).toContain('records processed');
    expect(prisma.integrationSyncLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recordsTotal: 3,
          recordsOk: 3,
          recordsFail: 0,
        }),
      })
    );
  });

  it('gets sync logs', async () => {
    jest
      .spyOn(service as any, 'loadIntegrationForWrite')
      .mockResolvedValue({ id: 'int-1' } as any);
    prisma.integrationSyncLog.findMany.mockResolvedValue([{ id: 'sync-1' }]);

    const result = await service.getSyncLogs('int-1', 5);

    expect(result.total).toBe(1);
    expect(prisma.integrationSyncLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 5 })
    );
  });

  it('toggles integration active state', async () => {
    jest
      .spyOn(service as any, 'loadIntegrationForWrite')
      .mockResolvedValue({ id: 'int-1', isActive: true } as any);
    prisma.integrationConfig.update.mockResolvedValue({ id: 'int-1', isActive: false });

    const result = await service.toggleActive('int-1');

    expect(result.message).toContain('deactivated');
    expect(result.data.isActive).toBe(false);
  });

  it('calculates health statuses across branches', async () => {
    prisma.integrationSyncLog.findMany.mockResolvedValue([
      { status: 'failed' },
      { status: 'completed' },
    ]);

    jest
      .spyOn(service as any, 'loadIntegrationForWrite')
      .mockResolvedValueOnce({
        id: 'int-1',
        provider: 'AZURE_AD',
        status: 'ACTIVE',
        isActive: false,
        lastSyncAt: null,
        lastError: null,
        errorCount: 0,
      } as any)
      .mockResolvedValueOnce({
        id: 'int-2',
        provider: 'AZURE_AD',
        status: 'ERROR',
        isActive: true,
        lastSyncAt: null,
        lastError: 'boom',
        errorCount: 1,
      } as any)
      .mockResolvedValueOnce({
        id: 'int-3',
        provider: 'AZURE_AD',
        status: 'PENDING_SETUP',
        isActive: true,
        lastSyncAt: null,
        lastError: null,
        errorCount: 0,
      } as any)
      .mockResolvedValueOnce({
        id: 'int-4',
        provider: 'AZURE_AD',
        status: 'ACTIVE',
        isActive: true,
        lastSyncAt: null,
        lastError: null,
        errorCount: 0,
      } as any);

    const inactive = await service.getHealthStatus('int-1');
    const critical = await service.getHealthStatus('int-2');
    const unknown = await service.getHealthStatus('int-3');

    prisma.integrationSyncLog.findMany.mockResolvedValue([
      { status: 'completed' },
      { status: 'completed' },
    ]);
    const healthy = await service.getHealthStatus('int-4');

    expect(inactive.healthStatus).toBe('inactive');
    expect(critical.healthStatus).toBe('critical');
    expect(unknown.healthStatus).toBe('degraded');
    expect(healthy.healthStatus).toBe('healthy');
  });

  it('returns provider catalog and categories', () => {
    const providers = service.getAvailableProviders();
    const categories = service.getCategories();

    expect(providers.data.some(p => p.key === 'AZURE_AD')).toBe(true);
    expect(categories.data.some(c => c.key === 'SSO_AUTH')).toBe(true);
  });

  it('covers helper validation branches', () => {
    expect((service as any).looksLikeCron('0 12 * * *')).toBe(true);
    expect((service as any).looksLikeCron('invalid cron')).toBe(false);

    expect((service as any).isValidUrl('https://example.com')).toBe(true);
    expect((service as any).isValidUrl('example.com')).toBe(true);
    expect((service as any).isValidUrl('')).toBe(false);

    const ldapErrors = (service as any).validateProviderConfigShape('LDAP', {
      host: 'ldap.company.local',
      port: -1,
    });
    const whatsappErrors = (service as any).validateProviderConfigShape('WHATSAPP', {
      phoneNumberId: 'abc',
    });
    const oktaErrors = (service as any).validateProviderConfigShape('OKTA', {
      domain: 'bad domain',
    });

    expect(ldapErrors.some((e: string) => e.includes('port'))).toBe(true);
    expect(whatsappErrors.some((e: string) => e.includes('phoneNumberId'))).toBe(true);
    expect(oktaErrors.some((e: string) => e.includes('domain'))).toBe(true);
  });

  it('covers readiness and operational helper failure branches', async () => {
    const noConfig = (service as any).evaluateConnectionReadiness('AZURE_AD', null);
    expect(noConfig.success).toBe(false);
    expect(noConfig.error).toContain('No configuration provided');

    const shapeError = (service as any).evaluateConnectionReadiness('CUSTOM', {
      baseUrl: 'not-a-url value',
    });
    expect(shapeError.success).toBe(false);
    expect(shapeError.error).toContain('baseUrl must be a valid URL');

    jest.spyOn(service as any, 'loadIntegrationForWrite').mockResolvedValue({
      id: 'int-1',
      provider: 'AZURE_AD',
      syncEnabled: true,
      syncDirection: 'inbound',
      syncSchedule: '0 0 * * *',
    } as any);

    await expect(
      service.update('int-1', {
        syncEnabled: true,
        syncSchedule: 'not a cron',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('runScheduledSyncs (cron parsing)', () => {
    it('triggers a due integration whose schedule matches (named day-of-week + hour)', async () => {
      // Local Monday 2026-03-09 09:00 (cron matches in server-local time).
      const now = new Date(2026, 2, 9, 9, 0, 0);
      prisma.integrationConfig.findMany.mockResolvedValue([
        { id: 'int-1', syncSchedule: '0 9 * * MON', lastSyncAt: null },
      ]);
      const triggerSpy = jest
        .spyOn(service, 'triggerSync')
        .mockResolvedValue({ message: 'ok', data: {} } as any);

      const result = await service.runScheduledSyncs(now);

      expect(triggerSpy).toHaveBeenCalledWith('int-1');
      expect(result).toEqual({ due: 1, triggered: 1 });
    });

    it('expands @hourly macro and triggers a never-synced integration', async () => {
      const now = new Date(2026, 2, 9, 9, 30, 0);
      prisma.integrationConfig.findMany.mockResolvedValue([
        { id: 'int-2', syncSchedule: '@hourly', lastSyncAt: null },
      ]);
      const triggerSpy = jest
        .spyOn(service, 'triggerSync')
        .mockResolvedValue({ message: 'ok', data: {} } as any);

      const result = await service.runScheduledSyncs(now);

      expect(triggerSpy).toHaveBeenCalledWith('int-2');
      expect(result.triggered).toBe(1);
    });

    it('does not trigger when the schedule does not fall in the window', async () => {
      // Schedule fires only at 02:00; window is ~08:50-10:00 — no match.
      const now = new Date(2026, 2, 9, 10, 0, 0);
      prisma.integrationConfig.findMany.mockResolvedValue([
        { id: 'int-3', syncSchedule: '0 2 * * *', lastSyncAt: new Date(2026, 2, 9, 8, 50, 0) },
      ]);
      const triggerSpy = jest
        .spyOn(service, 'triggerSync')
        .mockResolvedValue({ message: 'ok', data: {} } as any);

      const result = await service.runScheduledSyncs(now);

      expect(triggerSpy).not.toHaveBeenCalled();
      expect(result).toEqual({ due: 0, triggered: 0 });
    });
  });
});
