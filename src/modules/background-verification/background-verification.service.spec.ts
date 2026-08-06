import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BGVStatus, IntegrationCategory, IntegrationProvider } from '@prisma/client';
import { BackgroundVerificationService } from './background-verification.service';

describe('BackgroundVerificationService', () => {
  let service: BackgroundVerificationService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      backgroundVerification: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        findFirst: jest.fn(),
      },
      integrationConfig: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
      },
      jobApplication: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      candidate: {
        findUnique: jest.fn(),
      },
    };
    service = new BackgroundVerificationService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it('applies candidate and verification type filters in findAll', async () => {
    prisma.backgroundVerification.findMany.mockResolvedValue([{ id: 'bgv-1' }]);

    const result = await service.findAll({
      candidateId: 'cand-1',
      verificationType: 'EDUCATION' as any,
      status: 'PENDING' as any,
    } as any);

    expect(result).toEqual([{ id: 'bgv-1' }]);
    expect(prisma.backgroundVerification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          candidateId: 'cand-1',
          verificationType: 'EDUCATION',
          status: 'PENDING',
        }),
      })
    );
  });

  it('rejects creating a BGV for a candidate that does not exist', async () => {
    prisma.candidate.findUnique.mockResolvedValue(null);

    await expect(
      service.create({ candidateId: 'candidate-x', verificationType: 'EDUCATION' } as any)
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.backgroundVerification.create).not.toHaveBeenCalled();
  });

  it('rejects creating a BGV for a cross-tenant candidate (no existence leak)', async () => {
    prisma.candidate.findUnique.mockResolvedValue({ id: 'candidate-1' });
    // The candidate has no application in the actor's company.
    prisma.jobApplication.findFirst.mockResolvedValue(null);

    const actor = { id: 'user-2', employee: { id: 'emp-2', companyId: 'company-2' } } as any;

    await expect(
      service.create({ candidateId: 'candidate-1', verificationType: 'EDUCATION' } as any, actor)
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.jobApplication.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { candidateId: 'candidate-1', requisition: { companyId: 'company-2' } },
      })
    );
    expect(prisma.backgroundVerification.create).not.toHaveBeenCalled();
  });

  it('creates a BGV for an in-tenant candidate', async () => {
    prisma.candidate.findUnique.mockResolvedValue({ id: 'candidate-1' });
    prisma.jobApplication.findFirst.mockResolvedValue({ id: 'app-1' });
    prisma.backgroundVerification.create.mockResolvedValue({ id: 'bgv-1' });

    const actor = { id: 'user-1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;

    await expect(
      service.create({ candidateId: 'candidate-1', verificationType: 'EDUCATION' } as any, actor)
    ).resolves.toEqual({ id: 'bgv-1' });
    expect(prisma.backgroundVerification.create).toHaveBeenCalled();
  });

  it('throws not found when BGV record is missing', async () => {
    prisma.backgroundVerification.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('hides cross-tenant BGV cases from a scoped actor', async () => {
    prisma.backgroundVerification.findUnique.mockResolvedValue({
      id: 'bgv-1',
      candidateId: 'candidate-1',
      candidate: { id: 'candidate-1' },
    });
    // No application of the candidate belongs to the actor's company.
    prisma.jobApplication.findFirst.mockResolvedValue(null);

    const actor = { id: 'user-2', employee: { id: 'emp-2', companyId: 'company-2' } } as any;

    await expect(service.findOne('bgv-1', actor)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.jobApplication.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { candidateId: 'candidate-1', requisition: { companyId: 'company-2' } },
      })
    );
  });

  it('scopes BGV list queries to the actor company', async () => {
    prisma.backgroundVerification.findMany.mockResolvedValue([]);

    const actor = { id: 'user-1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;
    await service.findAll({} as any, actor);

    expect(prisma.backgroundVerification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          candidate: { applications: { some: { requisition: { companyId: 'company-1' } } } },
        }),
      })
    );
  });

  it('sets completedAt when updating BGV status to completed', async () => {
    prisma.backgroundVerification.findUnique.mockResolvedValue({ id: 'bgv-1' });
    prisma.backgroundVerification.update.mockResolvedValue({ id: 'bgv-1' });

    await service.update('bgv-1', {
      status: BGVStatus.COMPLETED,
      comments: 'clear',
    } as any);

    expect(prisma.backgroundVerification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: BGVStatus.COMPLETED,
          completedAt: expect.any(Date),
        }),
      })
    );
  });

  it('syncs BGV through the mapped provider integration without falling back to custom integrations', async () => {
    prisma.backgroundVerification.findUnique.mockResolvedValue({
      id: 'bgv-1',
      candidateId: 'candidate-1',
      verificationType: 'EMPLOYMENT',
      vendorName: 'AuthBridge',
      vendorReferenceId: null,
      verificationScope: { years: 5 },
      candidate: { id: 'candidate-1', firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
    });
    prisma.jobApplication.findMany.mockResolvedValue([{ requisition: { companyId: 'company-1' } }]);
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'integration-1',
      companyId: 'company-1',
      provider: IntegrationProvider.AUTHBRIDGE,
      category: IntegrationCategory.BACKGROUND_VERIFICATION,
      isActive: true,
      syncEnabled: true,
      config: {
        syncEndpoint: 'https://example.com/bgv-sync',
        apiKey: 'provider-key',
      },
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      text: jest.fn().mockResolvedValue(JSON.stringify({ caseId: 'vendor-case-1' })),
    } as any);
    prisma.backgroundVerification.update.mockResolvedValue({
      id: 'bgv-1',
      status: BGVStatus.IN_PROGRESS,
    });

    const result = await service.initiateVendorSync('bgv-1', {} as any);

    expect(prisma.integrationConfig.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          provider: IntegrationProvider.AUTHBRIDGE,
          category: IntegrationCategory.BACKGROUND_VERIFICATION,
        }),
      })
    );
    expect(JSON.stringify(prisma.integrationConfig.findFirst.mock.calls[0][0])).not.toContain(
      '"CUSTOM"'
    );
    expect(result.vendorResponse).toEqual(
      expect.objectContaining({
        success: true,
        integrationId: 'integration-1',
        provider: IntegrationProvider.AUTHBRIDGE,
      })
    );
  });

  it('rejects a caller-supplied vendor-sync endpoint whose host is not allow-listed (no cred exfil)', async () => {
    prisma.backgroundVerification.findUnique.mockResolvedValue({
      id: 'bgv-1',
      candidateId: 'candidate-1',
      verificationType: 'EMPLOYMENT',
      vendorName: 'AuthBridge',
      vendorReferenceId: null,
      verificationScope: { years: 5 },
      candidate: { id: 'candidate-1', firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
    });
    prisma.jobApplication.findMany.mockResolvedValue([{ requisition: { companyId: 'company-1' } }]);
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'integration-1',
      companyId: 'company-1',
      provider: IntegrationProvider.AUTHBRIDGE,
      category: IntegrationCategory.BACKGROUND_VERIFICATION,
      isActive: true,
      syncEnabled: true,
      config: {
        syncEndpoint: 'https://example.com/bgv-sync',
        apiKey: 'provider-key',
      },
    });
    const fetchSpy = jest.spyOn(globalThis, 'fetch');

    await expect(
      service.initiateVendorSync('bgv-1', {
        endpoint: 'https://attacker.example.net/collect',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    // The stored vendor credentials must never reach the arbitrary host.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('honours a caller-supplied vendor-sync endpoint that shares the configured host', async () => {
    prisma.backgroundVerification.findUnique.mockResolvedValue({
      id: 'bgv-1',
      candidateId: 'candidate-1',
      verificationType: 'EMPLOYMENT',
      vendorName: 'AuthBridge',
      vendorReferenceId: null,
      verificationScope: { years: 5 },
      candidate: { id: 'candidate-1', firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
    });
    prisma.jobApplication.findMany.mockResolvedValue([{ requisition: { companyId: 'company-1' } }]);
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'integration-1',
      companyId: 'company-1',
      provider: IntegrationProvider.AUTHBRIDGE,
      category: IntegrationCategory.BACKGROUND_VERIFICATION,
      isActive: true,
      syncEnabled: true,
      config: {
        syncEndpoint: 'https://example.com/bgv-sync',
        apiKey: 'provider-key',
      },
    });
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      text: jest.fn().mockResolvedValue(JSON.stringify({ caseId: 'vendor-case-1' })),
    } as any);
    prisma.backgroundVerification.update.mockResolvedValue({
      id: 'bgv-1',
      status: BGVStatus.IN_PROGRESS,
    });

    const result = await service.initiateVendorSync('bgv-1', {
      endpoint: 'https://example.com/bgv-sync/cases',
    } as any);

    expect(result.vendorResponse).toEqual(expect.objectContaining({ success: true }));
    expect(fetchSpy).toHaveBeenCalled();
    expect(String(fetchSpy.mock.calls[0][0])).toContain('https://example.com/bgv-sync/cases');
  });

  it('rejects unsupported BGV vendor names instead of guessing a generic integration', async () => {
    prisma.backgroundVerification.findUnique.mockResolvedValue({
      id: 'bgv-1',
      candidateId: 'candidate-1',
      verificationType: 'EMPLOYMENT',
      vendorName: 'Unknown Vendor',
      candidate: { id: 'candidate-1' },
    });

    await expect(
      service.initiateVendorSync('bgv-1', { companyId: 'company-1' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.integrationConfig.findFirst).not.toHaveBeenCalled();
  });

  it('accepts BGV vendor webhooks and updates mapped result fields', async () => {
    prisma.integrationConfig.findUnique.mockResolvedValue({
      id: 'integration-1',
      companyId: 'company-1',
      provider: IntegrationProvider.HIRERIGHT,
      category: IntegrationCategory.BACKGROUND_VERIFICATION,
      isActive: true,
      config: {
        webhookSecret: 'secret',
        statusPath: 'case.status',
        resultPath: 'case.result',
        reportUrlPath: 'case.reportUrl',
      },
    });
    prisma.backgroundVerification.findUnique.mockResolvedValue({ id: 'bgv-1' });
    prisma.backgroundVerification.update.mockResolvedValue({
      id: 'bgv-1',
      status: BGVStatus.COMPLETED,
    });

    const result = await service.handleVendorWebhook(
      'integration-1',
      {
        verificationId: 'bgv-1',
        case: {
          status: 'COMPLETED',
          result: 'CLEAR',
          reportUrl: 'https://reports.example.com/bgv-1',
        },
      },
      { authorization: 'Bearer secret' }
    );

    expect(result.accepted).toBe(true);
    expect(prisma.backgroundVerification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'bgv-1' },
        data: expect.objectContaining({
          status: BGVStatus.COMPLETED,
          result: 'CLEAR',
          reportUrl: 'https://reports.example.com/bgv-1',
          completedAt: expect.any(Date),
        }),
      })
    );
  });
});
