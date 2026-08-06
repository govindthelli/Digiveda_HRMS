import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ExitDocumentsService } from './exit-documents.service';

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
