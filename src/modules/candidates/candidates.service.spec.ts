import { ConflictException } from '@nestjs/common';
import { CandidatesService } from './candidates.service';

describe('CandidatesService', () => {
  let service: CandidatesService;
  let prisma: {
    candidate: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
    jobApplication: {
      findUnique: jest.Mock;
    };
  };
  let configService: { get: jest.Mock };

  beforeEach(() => {
    prisma = {
      candidate: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      jobApplication: {
        findUnique: jest.fn(),
      },
    };

    configService = {
      get: jest.fn(),
    };

    service = new CandidatesService(prisma as any, configService as any);
  });

  it('normalizes candidate email addresses and rejects duplicates', async () => {
    // Duplicate check is now tenant-scoped via findFirst (email is unique per tenant).
    prisma.candidate.findFirst
      .mockResolvedValueOnce({ id: 'candidate-existing' })
      .mockResolvedValueOnce(null);
    prisma.candidate.create.mockResolvedValue({ id: 'candidate-1' });

    await expect(
      service.create({
        firstName: 'Jane',
        lastName: 'Doe',
        email: ' Jane.Doe@example.com ',
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    await service.create({
      firstName: 'Jane',
      lastName: 'Doe',
      email: ' Jane.Doe@example.com ',
    } as any);

    expect(prisma.candidate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'jane.doe@example.com',
        }),
      })
    );
  });

  it('anonymizes only expired candidates during retention runs', async () => {
    prisma.candidate.findMany.mockResolvedValue([{ id: 'candidate-1' }, { id: 'candidate-2' }]);
    const anonymizeSpy = jest
      .spyOn(service, 'anonymize')
      .mockResolvedValue({ id: 'candidate-1' } as any);

    const result = await service.runRetentionPolicy('2026-03-18T00:00:00.000Z');

    expect(prisma.candidate.findMany).toHaveBeenCalledWith({
      where: {
        anonymizedAt: null,
        gdprRetentionUntil: { lte: new Date('2026-03-18T00:00:00.000Z') },
      },
      select: { id: true },
    });
    expect(anonymizeSpy).toHaveBeenNthCalledWith(
      1,
      'candidate-1',
      'Retention policy auto-anonymization'
    );
    expect(anonymizeSpy).toHaveBeenNthCalledWith(
      2,
      'candidate-2',
      'Retention policy auto-anonymization'
    );
    expect(result.processed).toBe(2);
  });

  it('scopes findAll to the actor company', async () => {
    prisma.candidate.findMany.mockResolvedValue([]);
    prisma.candidate.count.mockResolvedValue(0);

    await service.findAll(
      { page: 1, limit: 20 } as any,
      { id: 'user-1', companyId: 'company-1', employee: { companyId: 'company-1' } } as any
    );

    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('loads an application for offer creation from the owning module', async () => {
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      requisition: { companyId: 'company-1' },
    });

    const result = await service.getApplicationForOffer('app-1', {
      id: 'user-1',
      companyId: 'company-1',
      employee: { companyId: 'company-1' },
    } as any);

    expect(result.id).toBe('app-1');
  });
});
