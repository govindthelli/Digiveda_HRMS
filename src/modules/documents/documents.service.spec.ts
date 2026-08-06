import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { DocumentsService } from './documents.service';

describe('DocumentsService', () => {
  let service: DocumentsService;

  const companyId = 'company-1';
  const employeeCtx = {
    userId: 'user-emp-1',
    employeeId: 'emp-1',
    roleCode: 'EMPLOYEE',
    companyId,
    sessionId: 'session-emp-1',
  };
  const hrCtx = {
    userId: 'user-hr-1',
    employeeId: 'hr-1',
    roleCode: 'HR_ADMIN',
    companyId,
    sessionId: 'session-hr-1',
  };

  const prisma = {
    document: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      groupBy: jest.fn(),
    },
    documentShareLink: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
  };

  const configService = {
    get: jest.fn((key: string) => {
      if (key === 'APP_BASE_URL') return 'https://hrms.local';
      if (key === 'API_PREFIX') return 'api/v1';
      return undefined;
    }),
  };

  const notificationsService = {
    sendSystemNotification: jest.fn().mockResolvedValue({
      emailSent: 1,
      smsSent: 0,
      errors: [],
    }),
  };

  const auditLogsService = {
    create: jest.fn().mockResolvedValue(undefined),
  };

  const fileUploadService = {
    fileExists: jest.fn().mockResolvedValue(true),
    getSignedUrl: jest
      .fn()
      .mockImplementation(async (filePath: string) => `https://signed.test/${filePath}`),
    getFileMetadata: jest.fn().mockResolvedValue({
      filename: 'nda.pdf',
      mimeType: 'application/pdf',
    }),
    downloadFile: jest.fn().mockResolvedValue(Buffer.from('document-binary')),
    uploadFile: jest.fn().mockResolvedValue({
      success: true,
      file: { path: 'documents/signatures/d1/signature-certificate.pdf' },
    }),
    deleteFile: jest.fn().mockResolvedValue({ success: true }),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    configService.get.mockImplementation((key: string) => {
      if (key === 'APP_BASE_URL') return 'https://hrms.local';
      if (key === 'API_PREFIX') return 'api/v1';
      return undefined;
    });
    notificationsService.sendSystemNotification.mockResolvedValue({
      emailSent: 1,
      smsSent: 0,
      errors: [],
    });
    auditLogsService.create.mockResolvedValue(undefined);
    fileUploadService.fileExists.mockResolvedValue(true);
    fileUploadService.getSignedUrl.mockImplementation(
      async (filePath: string) => `https://signed.test/${filePath}`
    );
    fileUploadService.getFileMetadata.mockResolvedValue({
      filename: 'nda.pdf',
      mimeType: 'application/pdf',
    });
    fileUploadService.downloadFile.mockResolvedValue(Buffer.from('document-binary'));
    fileUploadService.uploadFile.mockResolvedValue({
      success: true,
      file: { path: 'documents/signatures/d1/signature-certificate.pdf' },
    });
    fileUploadService.deleteFile.mockResolvedValue({ success: true });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DocumentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: configService },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: FileUploadService, useValue: fileUploadService },
        { provide: AuditLogsService, useValue: auditLogsService },
      ],
    }).compile();

    service = module.get<DocumentsService>(DocumentsService);
  });

  it('creates a company-scoped document for self when requester is non-privileged', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId });
    prisma.document.create.mockResolvedValue({ id: 'd1', employeeId: 'emp-1', companyId });

    await expect(
      service.create(
        {
          title: 'Passport',
          category: 'PERSONAL',
          documentType: 'ID',
          fileName: 'passport.pdf',
          fileUrl: '/uploads/documents/passport.pdf',
        } as any,
        'emp-1',
        employeeCtx
      )
    ).resolves.toEqual({ id: 'd1', employeeId: 'emp-1', companyId });

    expect(prisma.document.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          employeeId: 'emp-1',
          uploadedById: 'emp-1',
          fileUrl: 'documents/passport.pdf',
        }),
      })
    );
  });

  it('rejects create when a non-privileged actor targets another employee', async () => {
    await expect(
      service.create(
        {
          employeeId: 'emp-2',
          title: 'PAN',
          category: 'PERSONAL',
          documentType: 'ID',
          fileName: 'pan.pdf',
          fileUrl: '/uploads/documents/pan.pdf',
        } as any,
        'emp-1',
        employeeCtx
      )
    ).rejects.toThrow(
      new ForbiddenException('You can only create documents for your own employee profile')
    );
  });

  it('enforces read access within the tenant scope', async () => {
    prisma.document.findFirst
      .mockResolvedValueOnce({
        id: 'd1',
        companyId,
        employeeId: 'emp-2',
        uploadedById: 'hr-1',
        isConfidential: true,
        accessLevel: 'PRIVATE',
        employee: { reportingManagerId: 'mgr-1' },
      })
      .mockResolvedValueOnce({
        id: 'd2',
        companyId,
        employeeId: 'emp-1',
        uploadedById: 'hr-1',
        isConfidential: false,
        accessLevel: 'PRIVATE',
        employee: { reportingManagerId: 'mgr-1' },
      });

    await expect(service.findOne('d1', employeeCtx)).rejects.toThrow(
      new ForbiddenException('Insufficient access to this document')
    );

    await expect(service.findOne('d2', employeeCtx)).resolves.toEqual(
      expect.objectContaining({ id: 'd2', employeeId: 'emp-1' })
    );

    expect(prisma.document.findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { id: 'd1', companyId },
      })
    );
  });

  it('verifies documents only for privileged actors', async () => {
    prisma.document.findFirst.mockResolvedValue({
      id: 'd1',
      companyId,
      employeeId: 'emp-1',
      uploadedById: 'emp-1',
      isConfidential: false,
      accessLevel: 'PRIVATE',
      employee: null,
    });
    prisma.document.update.mockResolvedValue({ id: 'd1', isVerified: true });

    await expect(service.verifyDocument('d1', {} as any, 'hr-1', hrCtx)).resolves.toEqual({
      id: 'd1',
      isVerified: true,
    });

    await expect(service.verifyDocument('d1', {} as any, 'emp-1', employeeCtx)).rejects.toThrow(
      new ForbiddenException('Only HR/Admin roles can verify documents')
    );
  });

  it('signs documents by generating a persisted signature artifact', async () => {
    prisma.document.findFirst.mockResolvedValue({
      id: 'd1',
      title: 'Passport',
      fileName: 'passport.pdf',
      fileUrl: 'documents/passport.pdf',
      companyId,
      employeeId: 'emp-1',
      uploadedById: 'emp-1',
      documentType: 'ID',
      version: 1,
      isConfidential: false,
      accessLevel: 'PRIVATE',
      employee: null,
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId,
      firstName: 'Kapil',
      lastName: 'Singh',
      employeeCode: 'E001',
    });
    prisma.document.update.mockResolvedValue({ id: 'd1', isESigned: true });

    await expect(
      service.signDocument(
        'd1',
        {
          signatureReference: 'ext-ref-1',
          signatureMetadata: { ipAddress: '127.0.0.1' },
        } as any,
        'emp-1',
        employeeCtx
      )
    ).resolves.toEqual({ id: 'd1', isESigned: true });

    expect(fileUploadService.downloadFile).toHaveBeenCalledWith('documents/passport.pdf');
    expect(fileUploadService.uploadFile).toHaveBeenCalled();
    expect(prisma.document.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isESigned: true,
          signatureProvider: 'INTERNAL_ESIGN',
          signatureReference: 'documents/signatures/d1/signature-certificate.pdf',
          signatureMetadata: expect.objectContaining({
            sourceFilePath: 'documents/passport.pdf',
            signatureArtifactPath: 'documents/signatures/d1/signature-certificate.pdf',
            externalReference: 'ext-ref-1',
            ipAddress: '127.0.0.1',
          }),
        }),
      })
    );
  });

  it('prefers the signed artifact when secure download details are requested', async () => {
    prisma.document.findFirst.mockResolvedValue({
      id: 'd1',
      title: 'Offer Letter',
      fileName: 'offer-letter.pdf',
      fileUrl: 'documents/source/offer-letter.pdf',
      signatureReference: 'documents/signatures/d1/signed-offer-letter.pdf',
      companyId,
      employeeId: 'emp-1',
      uploadedById: 'hr-1',
      documentType: 'CONTRACT',
      version: 2,
      isESigned: true,
      signedAt: new Date('2026-03-08T00:00:00.000Z'),
      isConfidential: false,
      accessLevel: 'PRIVATE',
      employee: null,
      fileSize: 1024,
      mimeType: 'application/pdf',
    });
    fileUploadService.fileExists.mockImplementation(async (filePath: string) =>
      [
        'documents/source/offer-letter.pdf',
        'documents/signatures/d1/signed-offer-letter.pdf',
      ].includes(filePath)
    );

    const result = await service.getDownloadDetails('d1', employeeCtx);

    expect(result.filePath).toBe('documents/signatures/d1/signed-offer-letter.pdf');
    expect(result.downloadUrl).toBe(
      'https://signed.test/documents/signatures/d1/signed-offer-letter.pdf'
    );
    expect(result.sourceDownloadUrl).toBe('https://signed.test/documents/source/offer-letter.pdf');
    expect(result.signatureDownloadUrl).toBe(
      'https://signed.test/documents/signatures/d1/signed-offer-letter.pdf'
    );
  });

  it('creates share links with the corrected API prefix and notifies recipients', async () => {
    prisma.document.findFirst.mockResolvedValue({
      id: 'd1',
      title: 'Employment Contract',
      companyId,
      employeeId: 'emp-1',
      uploadedById: 'emp-1',
      isConfidential: false,
      accessLevel: 'PRIVATE',
      employee: null,
    });
    prisma.documentShareLink.create.mockResolvedValue({
      id: 'share-1',
      token: 'tok',
      expiresAt: new Date('2026-04-01T00:00:00.000Z'),
    });

    const result = await service.createShareLink(
      'd1',
      {
        expiresInDays: 5,
        recipientEmails: ['employee@example.com'],
      } as any,
      'emp-1',
      employeeCtx
    );

    const createdToken = prisma.documentShareLink.create.mock.calls[0][0].data.token;
    expect(result.shareUrl).toBe(`https://hrms.local/api/v1/documents/shared/${createdToken}/file`);
    expect(prisma.documentShareLink.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          documentId: 'd1',
        }),
      })
    );
    expect(notificationsService.sendSystemNotification).toHaveBeenCalled();
  });

  it('returns shared download metadata without consuming the share token', async () => {
    prisma.documentShareLink.findUnique.mockResolvedValue({
      id: 'share-1',
      token: 'tok',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
      maxDownloads: 2,
      downloadCount: 1,
      document: {
        id: 'd1',
        title: 'NDA',
        fileName: 'nda.pdf',
        fileUrl: 'documents/nda.pdf',
        fileSize: 100,
        mimeType: 'application/pdf',
        documentType: 'NDA',
        version: 1,
        isESigned: false,
        signedAt: null,
      },
    });
    const payload = await service.getSharedDownloadByToken('tok');

    expect(payload.document.fileName).toBe('nda.pdf');
    expect(payload.document.downloadUrl).toBe(
      'https://hrms.local/api/v1/documents/shared/tok/file'
    );
    expect(payload.share.remainingDownloads).toBe(1);
    expect(prisma.documentShareLink.update).not.toHaveBeenCalled();
    expect(auditLogsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'DOCUMENT_SHARE_PREVIEW',
        module: 'DOCUMENTS',
        entityId: 'share-1',
      })
    );
  });

  it('streams shared downloads by incrementing the durable share counter', async () => {
    const sharedDocument = {
      id: 'd1',
      title: 'NDA',
      fileName: 'nda.pdf',
      fileUrl: 'documents/nda.pdf',
      fileSize: 100,
      mimeType: 'application/pdf',
      documentType: 'NDA',
      version: 1,
      isESigned: false,
      signedAt: null,
    };
    prisma.documentShareLink.findUnique
      .mockResolvedValueOnce({
        id: 'share-1',
        token: 'tok',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
        maxDownloads: 2,
        downloadCount: 1,
        document: sharedDocument,
      })
      .mockResolvedValueOnce({
        id: 'share-1',
        token: 'tok',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
        maxDownloads: 2,
        downloadCount: 2,
        document: sharedDocument,
      });
    prisma.documentShareLink.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.streamSharedDownloadByToken('tok')).resolves.toEqual({
      buffer: Buffer.from('document-binary'),
      filename: 'nda.pdf',
      mimeType: 'application/pdf',
    });
    // The increment is performed atomically with a conditional guard so that
    // concurrent downloads cannot exceed maxDownloads.
    expect(prisma.documentShareLink.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'share-1', downloadCount: { lt: 2 } },
        data: expect.objectContaining({ downloadCount: { increment: 1 } }),
      })
    );
    expect(prisma.documentShareLink.update).not.toHaveBeenCalled();
    expect(auditLogsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'DOCUMENT_SHARE_DOWNLOAD',
        module: 'DOCUMENTS',
        entityId: 'share-1',
      })
    );
  });

  it('rejects a shared download when the atomic guard finds the limit already reached', async () => {
    const sharedDocument = {
      id: 'd1',
      title: 'NDA',
      fileName: 'nda.pdf',
      fileUrl: 'documents/nda.pdf',
      fileSize: 100,
      mimeType: 'application/pdf',
      documentType: 'NDA',
      version: 1,
      isESigned: false,
      signedAt: null,
    };
    // The optimistic pre-check passes (downloadCount 1 < maxDownloads 2) but a
    // concurrent request has already consumed the last slot, so the conditional
    // updateMany affects 0 rows and the download must be rejected.
    prisma.documentShareLink.findUnique.mockResolvedValue({
      id: 'share-1',
      token: 'tok',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
      maxDownloads: 2,
      downloadCount: 1,
      document: sharedDocument,
    });
    prisma.documentShareLink.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.streamSharedDownloadByToken('tok')).rejects.toThrow(
      new BadRequestException('Share link download limit reached')
    );
    expect(fileUploadService.downloadFile).not.toHaveBeenCalled();
  });

  it('throws a not found error for missing documents and share links', async () => {
    prisma.document.findFirst.mockResolvedValue(null);
    await expect(service.findOne('missing', hrCtx)).rejects.toThrow(
      new NotFoundException('Document with ID "missing" not found')
    );

    prisma.documentShareLink.findUnique.mockResolvedValue(null);
    await expect(service.getSharedDownloadByToken('missing')).rejects.toThrow(
      new NotFoundException('Share link not found')
    );
  });

  it('rejects share links that exceed the allowed expiry window', async () => {
    prisma.document.findFirst.mockResolvedValue({
      id: 'd1',
      title: 'Employment Contract',
      companyId,
      employeeId: 'emp-1',
      uploadedById: 'emp-1',
      isConfidential: false,
      accessLevel: 'PRIVATE',
      employee: null,
    });

    await expect(
      service.createShareLink(
        'd1',
        {
          expiresInDays: 400,
        } as any,
        'emp-1',
        employeeCtx
      )
    ).rejects.toThrow(new BadRequestException('Share link expiry cannot exceed 365 days'));
  });
});
