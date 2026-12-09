import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { PolicyManagementService } from './policy-management.service';

describe('PolicyManagementService', () => {
  let service: PolicyManagementService;

  const companyId = 'company-1';
  const hrCtx = { userId: 'user-hr-1', employeeId: 'hr-1', roleCode: 'HR_ADMIN', companyId };
  const employeeCtx = {
    userId: 'user-emp-1',
    employeeId: 'emp-1',
    roleCode: 'EMPLOYEE',
    companyId,
  };

  const prisma = {
    policyDocument: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    policyAcknowledgement: {
      upsert: jest.fn(),
      count: jest.fn(),
    },
    employee: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    $transaction: jest.fn(async (callback: (tx: any) => Promise<unknown>) =>
      callback({
        policyDocument: {
          updateMany: prisma.policyDocument.updateMany,
          update: prisma.policyDocument.update,
        },
      })
    ),
  };

  const notifications = {
    sendSystemNotification: jest.fn().mockResolvedValue({ emailSent: 1, smsSent: 0, errors: [] }),
  };

  const fileUploadService = {
    fileExists: jest.fn().mockResolvedValue(true),
    getSignedUrl: jest
      .fn()
      .mockImplementation(async (filePath: string) => `https://signed.test/${filePath}`),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback: (tx: any) => Promise<unknown>) =>
      callback({
        policyDocument: {
          updateMany: prisma.policyDocument.updateMany,
          update: prisma.policyDocument.update,
        },
      })
    );
    notifications.sendSystemNotification.mockResolvedValue({
      emailSent: 1,
      smsSent: 0,
      errors: [],
    });
    fileUploadService.fileExists.mockResolvedValue(true);
    fileUploadService.getSignedUrl.mockImplementation(
      async (filePath: string) => `https://signed.test/${filePath}`
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PolicyManagementService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: NotificationsService,
          useValue: notifications,
        },
        {
          provide: FileUploadService,
          useValue: fileUploadService,
        },
      ],
    }).compile();

    service = module.get<PolicyManagementService>(PolicyManagementService);
  });

  it('creates policies with defaults inside the company scope', async () => {
    prisma.policyDocument.create.mockResolvedValue({ id: 'p1' });

    await expect(
      service.createPolicy(
        {
          policyCode: 'POL-001',
          title: 'Leave Policy',
          category: 'HR',
          content: 'Body',
          fileUrl: '/uploads/policies/leave.pdf',
        } as any,
        'creator-1',
        companyId
      )
    ).resolves.toEqual({ id: 'p1' });

    expect(prisma.policyDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          version: 1,
          status: 'DRAFT',
          isMandatory: true,
          fileUrl: 'policies/leave.pdf',
          createdById: 'creator-1',
        }),
      })
    );
  });

  it('finds policies with company-scoped filters and secure file URLs', async () => {
    prisma.policyDocument.findMany.mockResolvedValue([{ id: 'p1', fileUrl: 'policies/leave.pdf' }]);
    prisma.policyDocument.count.mockResolvedValue(1);

    await expect(
      service.findPolicies(
        {
          status: 'PUBLISHED',
          category: 'HR',
          search: 'leave',
          policyCode: 'POL-001',
          skip: 5,
          take: 10,
        },
        hrCtx
      )
    ).resolves.toEqual({
      data: [
        {
          id: 'p1',
          fileUrl: 'https://signed.test/policies/leave.pdf',
          filePath: 'policies/leave.pdf',
          downloadUrl: 'https://signed.test/policies/leave.pdf',
        },
      ],
      total: 1,
    });

    expect(prisma.policyDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId,
          status: 'PUBLISHED',
          category: 'HR',
          policyCode: 'POL-001',
          OR: expect.any(Array),
        }),
        skip: 5,
        take: 10,
      })
    );
  });

  it('finds a single policy via company scope and throws when missing', async () => {
    prisma.policyDocument.findFirst
      .mockResolvedValueOnce({ id: 'p1', status: 'PUBLISHED', fileUrl: null })
      .mockResolvedValueOnce(null);

    await expect(service.findOnePolicy('p1', hrCtx)).resolves.toEqual({
      id: 'p1',
      status: 'PUBLISHED',
      fileUrl: null,
      filePath: null,
      downloadUrl: null,
    });

    await expect(service.findOnePolicy('missing', hrCtx)).rejects.toThrow(
      new NotFoundException('Policy not found')
    );
  });

  it('updates policies using the current company context and preserves category when omitted', async () => {
    jest.spyOn(service, 'findOnePolicy').mockResolvedValue({
      id: 'p1',
      category: 'HR',
    } as any);
    prisma.policyDocument.update.mockResolvedValue({ id: 'p1', title: 'Updated' });

    await expect(service.updatePolicy('p1', { title: 'Updated' } as any, hrCtx)).resolves.toEqual({
      id: 'p1',
      title: 'Updated',
    });

    expect(prisma.policyDocument.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'Updated',
          category: 'HR',
        }),
      })
    );
  });

  it('rejects PUBLISHED/ARCHIVED status transitions via the generic update endpoint', async () => {
    jest.spyOn(service, 'findOnePolicy').mockResolvedValue({ id: 'p1', category: 'HR' } as any);

    await expect(service.updatePolicy('p1', { status: 'PUBLISHED' } as any, hrCtx)).rejects.toThrow(
      BadRequestException
    );
    await expect(service.updatePolicy('p1', { status: 'ARCHIVED' } as any, hrCtx)).rejects.toThrow(
      BadRequestException
    );

    // The state-machine guard short-circuits before any DB write so version archival /
    // publish bookkeeping can only happen through publishPolicy().
    expect(prisma.policyDocument.update).not.toHaveBeenCalled();
  });

  it('still allows a DRAFT status on the generic update endpoint', async () => {
    jest.spyOn(service, 'findOnePolicy').mockResolvedValue({ id: 'p1', category: 'HR' } as any);
    prisma.policyDocument.update.mockResolvedValue({ id: 'p1', status: 'DRAFT' });

    await service.updatePolicy('p1', { status: 'DRAFT' } as any, hrCtx);

    expect(prisma.policyDocument.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'DRAFT' }),
      })
    );
  });

  it('creates the next policy version inside the tenant boundary', async () => {
    jest.spyOn(service, 'findOnePolicy').mockResolvedValue({
      id: 'p1',
      parentPolicyId: null,
      version: 2,
      policyCode: 'POL-001',
      title: 'Leave Policy',
      description: 'Desc',
      category: 'HR',
      content: 'Body',
      fileUrl: '/uploads/policies/leave.pdf',
      filePath: 'policies/leave.pdf',
      tags: ['a'],
      isMandatory: true,
      effectiveDate: null,
    } as any);
    prisma.policyDocument.findFirst.mockResolvedValue({ version: 4 });
    prisma.policyDocument.create.mockResolvedValue({ id: 'p5', version: 5 });

    await expect(
      service.createVersion(
        'p1',
        {
          title: 'Leave Policy v5',
          content: 'Body v5',
        } as any,
        'creator-2',
        companyId
      )
    ).resolves.toEqual({ id: 'p5', version: 5 });

    expect(prisma.policyDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          parentPolicyId: 'p1',
          version: 5,
          status: 'DRAFT',
        }),
      })
    );
  });

  it('publishes a policy by archiving older published versions and notifying only same-company employees', async () => {
    jest.spyOn(service, 'findOnePolicy').mockResolvedValue({
      id: 'p1',
      policyCode: 'POL-001',
      title: 'Leave Policy',
      version: 2,
      status: 'DRAFT',
      effectiveDate: new Date('2026-03-10T00:00:00.000Z'),
    } as any);
    prisma.policyDocument.update.mockResolvedValueOnce({
      id: 'p1',
      title: 'Leave Policy',
      policyCode: 'POL-001',
      version: 2,
      status: 'PUBLISHED',
      effectiveDate: new Date('2026-03-10T00:00:00.000Z'),
    });
    prisma.policyDocument.update.mockResolvedValueOnce({
      id: 'p1',
      status: 'PUBLISHED',
      notificationSentAt: new Date('2026-03-08T00:00:00.000Z'),
    });
    prisma.employee.findMany.mockResolvedValue([
      { workEmail: 'emp1@example.com', personalEmail: null },
      { workEmail: null, personalEmail: 'emp2@example.com' },
    ]);

    await service.publishPolicy('p1', { notifyEmployees: true } as any, 'publisher-1', hrCtx);

    expect(prisma.policyDocument.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId,
          policyCode: 'POL-001',
          status: 'PUBLISHED',
          id: { not: 'p1' },
        }),
        data: expect.objectContaining({
          status: 'ARCHIVED',
        }),
      })
    );
    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          companyId,
          isActive: true,
        },
      })
    );
    // Company-wide announcement: Bcc batches, so employees do not see each other's addresses.
    expect(notifications.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({ deliveryMode: 'BULK' })
    );
  });

  it('acknowledges a published policy with company ownership preserved', async () => {
    jest.spyOn(service, 'findOnePolicy').mockResolvedValue({
      id: 'p1',
      version: 3,
      status: 'PUBLISHED',
    } as any);
    prisma.policyAcknowledgement.upsert.mockResolvedValue({ id: 'ack-1' });

    await expect(
      service.acknowledgePolicy(
        'p1',
        'emp-1',
        {
          ipAddress: '127.0.0.1',
          userAgent: 'jest',
        } as any,
        employeeCtx
      )
    ).resolves.toEqual({ id: 'ack-1' });

    expect(prisma.policyAcknowledgement.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          companyId,
          policyId: 'p1',
          employeeId: 'emp-1',
          version: 3,
        }),
      })
    );
  });

  it('rejects acknowledging a non-published (DRAFT) policy', async () => {
    // Acknowledgement integrity: only PUBLISHED policies may be acknowledged so
    // acknowledgement records always bind to a live, published version.
    jest.spyOn(service, 'findOnePolicy').mockResolvedValue({
      id: 'p1',
      version: 1,
      status: 'DRAFT',
    } as any);

    await expect(
      service.acknowledgePolicy('p1', 'emp-1', {} as any, employeeCtx)
    ).rejects.toThrow(BadRequestException);
    expect(prisma.policyAcknowledgement.upsert).not.toHaveBeenCalled();
  });

  it('lets an employee acknowledge a FILE-BACKED policy (full actor context reaches signed download)', async () => {
    // Regression for BUG-002: acknowledgePolicy previously rebuilt a minimal actor
    // context that dropped userId/sessionId, so findOnePolicy → withSecureFile →
    // toSignedDownloadAccess threw a 400 for any policy with a fileUrl. Exercise the
    // REAL findOnePolicy path (no spy) with a file-backed published policy.
    prisma.policyDocument.findFirst.mockResolvedValue({
      id: 'p-file',
      version: 3,
      status: 'PUBLISHED',
      fileUrl: 'policies/leave.pdf',
    });
    prisma.policyAcknowledgement.upsert.mockResolvedValue({ id: 'ack-file' });

    await expect(
      service.acknowledgePolicy(
        'p-file',
        'emp-1',
        { ipAddress: '127.0.0.1', userAgent: 'jest' } as any,
        employeeCtx
      )
    ).resolves.toEqual({ id: 'ack-file' });

    // The signed-download access context must carry the acting user's id — proof
    // that the full ctx (userId/sessionId) survived into withSecureFile.
    expect(fileUploadService.getSignedUrl).toHaveBeenCalledWith(
      'policies/leave.pdf',
      3600,
      expect.objectContaining({ userId: employeeCtx.userId })
    );
    expect(prisma.policyAcknowledgement.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          companyId,
          policyId: 'p-file',
          employeeId: 'emp-1',
          version: 3,
        }),
      })
    );
  });

  it('creates a new version of a FILE-BACKED policy (full actor context reaches signed download)', async () => {
    // Regression for BUG-002 on createVersion: the minimal context dropped userId,
    // so a file-backed policy 400ed in findOnePolicy. Exercise the real path.
    prisma.policyDocument.findFirst
      .mockResolvedValueOnce({
        id: 'p1',
        parentPolicyId: null,
        version: 2,
        policyCode: 'POL-001',
        title: 'Leave Policy',
        description: 'Desc',
        category: 'HR',
        content: 'Body',
        fileUrl: 'policies/leave.pdf',
        isMandatory: true,
        effectiveDate: null,
        status: 'PUBLISHED',
      })
      .mockResolvedValueOnce({ version: 4 });
    prisma.policyDocument.create.mockResolvedValue({ id: 'p5', version: 5 });

    await expect(
      service.createVersion(
        'p1',
        { title: 'Leave Policy v5', content: 'Body v5' } as any,
        'creator-2',
        companyId,
        hrCtx
      )
    ).resolves.toEqual({ id: 'p5', version: 5 });

    expect(fileUploadService.getSignedUrl).toHaveBeenCalledWith(
      'policies/leave.pdf',
      3600,
      expect.objectContaining({ userId: hrCtx.userId })
    );
  });

  it('returns only pending mandatory published policies for the current company', async () => {
    prisma.policyDocument.findMany.mockResolvedValue([
      { id: 'p1', acknowledgements: [], fileUrl: null },
      { id: 'p2', acknowledgements: [{ id: 'ack-1' }], fileUrl: null },
    ]);

    await expect(service.getMyPendingPolicies('emp-1', employeeCtx)).resolves.toEqual([
      { id: 'p1', acknowledgements: [], fileUrl: null, filePath: null, downloadUrl: null },
    ]);
  });

  it('returns acknowledgement statistics and dashboard totals within the tenant scope', async () => {
    jest.spyOn(service, 'findOnePolicy').mockResolvedValue({ id: 'p1' } as any);
    prisma.employee.count.mockResolvedValueOnce(10);
    prisma.policyAcknowledgement.count.mockResolvedValueOnce(4);
    prisma.policyDocument.count
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(6)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(5);

    await expect(service.getAcknowledgementStats('p1', hrCtx)).resolves.toEqual({
      totalEmployees: 10,
      acknowledged: 4,
      pending: 6,
      acknowledgementRate: 40,
    });

    await expect(service.getDashboardStats(hrCtx)).resolves.toEqual({
      totalPolicies: 20,
      publishedPolicies: 8,
      draftPolicies: 6,
      archivedPolicies: 2,
      policiesWithoutAcknowledgement: 5,
    });

    expect(prisma.policyDocument.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId },
      })
    );
  });
});
