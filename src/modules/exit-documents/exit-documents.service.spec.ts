import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ExitDocumentsService, toExitDocumentActorContext } from './exit-documents.service';

describe('ExitDocumentsService', () => {
  let service: ExitDocumentsService;
  let prisma: any;
  let fileUploadService: any;

  beforeEach(() => {
    prisma = {
      exitDocument: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        createMany: jest.fn(),
      },
      resignation: {
        findUnique: jest.fn(),
      },
    };
    fileUploadService = {
      uploadFile: jest.fn(),
    };
    service = new ExitDocumentsService(prisma, fileUploadService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('applies documentType/isGenerated/resignation filters in findAll', async () => {
    prisma.exitDocument.findMany.mockResolvedValue([{ id: 'doc-1' }]);
    prisma.exitDocument.count.mockResolvedValue(1);

    const result = await service.findAll({
      documentType: 'RELIEVING_LETTER' as any,
      isGenerated: false,
      resignationId: 'res-1',
      skip: 0,
      take: 10,
    });

    expect(result.total).toBe(1);
    expect(prisma.exitDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          documentType: 'RELIEVING_LETTER',
          isGenerated: false,
          resignationId: 'res-1',
        }),
      })
    );
  });

  it('throws not found for missing exit document', async () => {
    prisma.exitDocument.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing-doc')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('blocks creating a document against a resignation in another company', async () => {
    prisma.resignation.findUnique.mockResolvedValue({
      id: 'res-1',
      employee: { companyId: 'other-company' },
    });

    await expect(
      service.create(
        { resignationId: 'res-1', documentType: 'RELIEVING_LETTER' } as any,
        'company-1'
      )
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.exitDocument.create).not.toHaveBeenCalled();
  });

  it('creates a document when the resignation belongs to the caller company', async () => {
    prisma.resignation.findUnique.mockResolvedValue({
      id: 'res-1',
      employee: { companyId: 'company-1' },
    });
    prisma.exitDocument.create.mockResolvedValue({ id: 'doc-1' });

    await expect(
      service.create(
        { resignationId: 'res-1', documentType: 'RELIEVING_LETTER' } as any,
        'company-1'
      )
    ).resolves.toEqual({ id: 'doc-1' });
    expect(prisma.exitDocument.create).toHaveBeenCalled();
  });

  it('does not let update re-point a document to another resignation (mass assignment)', async () => {
    prisma.exitDocument.findUnique.mockResolvedValue({
      id: 'doc-1',
      resignation: { employee: { companyId: 'company-1' } },
    });
    prisma.exitDocument.update.mockResolvedValue({ id: 'doc-1' });

    await service.update(
      'doc-1',
      {
        resignationId: 'other-company-res',
        documentType: 'EXPERIENCE_LETTER',
        deliveryMode: 'Portal',
      } as any,
      'company-1'
    );

    const updateArg = prisma.exitDocument.update.mock.calls[0][0];
    expect(updateArg.where).toEqual({ id: 'doc-1' });
    expect(updateArg.data).not.toHaveProperty('resignationId');
    expect(updateArg.data).not.toHaveProperty('documentType');
    expect(updateArg.data).toEqual(expect.objectContaining({ deliveryMode: 'Portal' }));
  });

  it('rejects delivery before document generation', async () => {
    prisma.exitDocument.findUnique.mockResolvedValue({
      id: 'doc-1',
      isGenerated: false,
      fileUrl: null,
      resignation: { employee: {}, status: 'ACCEPTED' },
    });

    await expect(service.markAsDelivered('doc-1', 'Portal')).rejects.toThrow(
      new BadRequestException(
        'Exit document must be generated and stored before it can be marked as delivered'
      )
    );
  });
});

describe('ExitDocumentsService.assertActorContext (A0.2)', () => {
  const SIGNED_DOWNLOAD_MESSAGE = 'Authenticated user context is required for signed downloads';
  let service: ExitDocumentsService;
  let prisma: any;
  let fileUploadService: any;

  beforeEach(() => {
    prisma = {
      exitDocument: { findUnique: jest.fn(), update: jest.fn(), createMany: jest.fn() },
      resignation: { findUnique: jest.fn() },
    };
    fileUploadService = { uploadFile: jest.fn(), getSignedUrl: jest.fn(), fileExists: jest.fn() };
    service = new ExitDocumentsService(prisma, fileUploadService);
  });

  it.each([
    ['undefined context', undefined],
    ['empty context', {}],
    ['empty userId', { userId: '', companyId: 'company-1', sessionId: 'session-1' }],
    ['whitespace userId', { userId: '   ', companyId: 'company-1' }],
  ])('throws 400 with the signed-download message for %s', (_label, ctx) => {
    expect(() => service.assertActorContext(ctx as any)).toThrow(
      new BadRequestException(SIGNED_DOWNLOAD_MESSAGE)
    );
  });

  it('passes when userId is present and touches no storage or database', () => {
    expect(() =>
      service.assertActorContext({ userId: 'user-1', companyId: 'company-1', sessionId: 's-1' })
    ).not.toThrow();
    expect(() => service.assertActorContext({ userId: 'user-1' })).not.toThrow();
    expect(fileUploadService.getSignedUrl).not.toHaveBeenCalled();
    expect(fileUploadService.uploadFile).not.toHaveBeenCalled();
    expect(prisma.exitDocument.findUnique).not.toHaveBeenCalled();
    expect(prisma.exitDocument.update).not.toHaveBeenCalled();
  });

  it('gives the same 400 the signed-URL path raises after a write', async () => {
    // Same message as the existing failure inside withSecureDocument(): the
    // assertion moves the check earlier without changing what callers see.
    prisma.exitDocument.findUnique.mockResolvedValue({
      id: 'doc-1',
      isGenerated: true,
      fileUrl: 'exit-documents/emp-1/relieving.pdf',
      resignation: { employee: { companyId: 'company-1' }, status: 'ACCEPTED' },
    });
    prisma.exitDocument.update.mockResolvedValue({
      id: 'doc-1',
      fileUrl: 'exit-documents/emp-1/relieving.pdf',
    });
    fileUploadService.fileExists.mockResolvedValue(true);

    await expect(service.markAsDelivered('doc-1', 'Portal', 'company-1')).rejects.toThrow(
      new BadRequestException(SIGNED_DOWNLOAD_MESSAGE)
    );
    expect(() => service.assertActorContext(undefined)).toThrow(
      new BadRequestException(SIGNED_DOWNLOAD_MESSAGE)
    );
  });
});

describe('toExitDocumentActorContext (A0.2)', () => {
  it('maps userId, activeCompanyId and sessionId', () => {
    expect(
      toExitDocumentActorContext({
        id: 'user-1',
        email: 'hr@example.com',
        sessionId: 'session-1',
        activeCompanyId: 'company-active',
        companyId: 'company-home',
        employee: { id: 'emp-1', companyId: 'company-employee' },
      })
    ).toEqual({ userId: 'user-1', companyId: 'company-active', sessionId: 'session-1' });
  });

  it.each([
    [
      'activeCompanyId wins over employee and user company',
      { activeCompanyId: 'c-active', employee: { id: 'e', companyId: 'c-emp' }, companyId: 'c-user' },
      'c-active',
    ],
    [
      'falls back to employee.companyId when activeCompanyId is missing',
      { employee: { id: 'e', companyId: 'c-emp' }, companyId: 'c-user' },
      'c-emp',
    ],
    [
      'falls back to employee.companyId when activeCompanyId is empty',
      { activeCompanyId: '', employee: { id: 'e', companyId: 'c-emp' }, companyId: 'c-user' },
      'c-emp',
    ],
    [
      'falls back to employee.companyId when activeCompanyId is not a string',
      { activeCompanyId: 42, employee: { id: 'e', companyId: 'c-emp' }, companyId: 'c-user' },
      'c-emp',
    ],
    [
      'falls back to user.companyId when employee.companyId is null',
      { employee: { id: 'e', companyId: null }, companyId: 'c-user' },
      'c-user',
    ],
    ['falls back to user.companyId when there is no employee', { companyId: 'c-user' }, 'c-user'],
    ['is undefined when no company is known', {}, undefined],
    ['is undefined when every company field is empty', { activeCompanyId: '', companyId: '' }, undefined],
  ])('companyId %s', (_label, fields, expected) => {
    const ctx = toExitDocumentActorContext({ id: 'user-1', email: 'u@example.com', ...fields } as any);
    expect(ctx.companyId).toBe(expected);
    expect(ctx.userId).toBe('user-1');
  });

  it('leaves userId and sessionId undefined when they are missing or not strings', () => {
    expect(
      toExitDocumentActorContext({ id: 7, sessionId: 9, email: 'u@example.com' } as any)
    ).toEqual({ userId: undefined, companyId: undefined, sessionId: undefined });
  });

  it('returns an all-undefined context for a missing user', () => {
    expect(toExitDocumentActorContext(undefined)).toEqual({
      userId: undefined,
      companyId: undefined,
      sessionId: undefined,
    });
  });
});
