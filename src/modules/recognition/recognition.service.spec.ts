import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RecognitionService } from './recognition.service';
import { PrismaService } from '../../common/prisma/prisma.service';

describe('RecognitionService', () => {
  let service: RecognitionService;

  const prisma = {
    recognition: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
    },
    recognitionAutomationEvent: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    rewardPoint: {
      create: jest.fn(),
      groupBy: jest.fn(),
      aggregate: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    recognitionReaction: {
      upsert: jest.fn(),
      delete: jest.fn(),
      findUnique: jest.fn(),
    },
    recognitionComment: {
      create: jest.fn(),
    },
    rewardCatalogItem: {
      create: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
    },
    rewardRedemption: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    prisma.employee.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id, isActive: true })
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RecognitionService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<RecognitionService>(RecognitionService);
  });

  it('creates recognition and creates reward points in transaction', async () => {
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        recognition: { create: prisma.recognition.create },
        rewardPoint: { create: prisma.rewardPoint.create },
      })
    );
    prisma.recognition.create.mockResolvedValue({
      id: 'rec-1',
      title: 'Great work',
      pointsAwarded: 20,
    });
    prisma.rewardPoint.create.mockResolvedValue({ id: 'rp-1' });

    await expect(
      service.createRecognition({
        giverId: 'e1',
        receiverId: 'e2',
        type: 'PEER_TO_PEER',
        title: 'Great work',
        message: 'Solid delivery',
        pointsAwarded: 20,
      } as any)
    ).resolves.toEqual({ id: 'rec-1', title: 'Great work', pointsAwarded: 20 });

    expect(prisma.recognition.create).toHaveBeenCalled();
    expect(prisma.rewardPoint.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        employeeId: 'e2',
        points: 20,
        type: 'EARNED',
      }),
    });
  });

  it('forces pointsAwarded to 0 for a non-privileged (peer) recognition creator', async () => {
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        recognition: { create: prisma.recognition.create },
        rewardPoint: { create: prisma.rewardPoint.create },
      })
    );
    prisma.recognition.create.mockResolvedValue({
      id: 'rec-1',
      title: 'Great work',
      pointsAwarded: 0,
    });

    await service.createRecognition(
      {
        giverId: 'e1',
        receiverId: 'e2',
        type: 'PEER_TO_PEER',
        title: 'Great work',
        message: 'Solid delivery',
        pointsAwarded: 999999,
      } as any,
      { actorIsPrivileged: false }
    );

    expect(prisma.recognition.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ pointsAwarded: 0 }),
      })
    );
    // No reward-point ledger row may be minted for a non-privileged peer recognition.
    expect(prisma.rewardPoint.create).not.toHaveBeenCalled();
  });

  it('returns wall using strict recognition type filter', async () => {
    prisma.recognition.findMany.mockResolvedValue([{ id: 'rec-1' }]);
    prisma.recognition.count.mockResolvedValue(1);

    await expect(
      service.getRecognitionWall({ skip: 0, take: 20, type: 'MILESTONE' })
    ).resolves.toEqual({
      data: [{ id: 'rec-1' }],
      total: 1,
    });
    expect(prisma.recognition.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isPublic: true, type: 'MILESTONE' },
      })
    );
  });

  it('scopes the recognition wall to the caller company via the receiver relation', async () => {
    prisma.recognition.findMany.mockResolvedValue([]);
    prisma.recognition.count.mockResolvedValue(0);

    await service.getRecognitionWall({ skip: 0, take: 20 }, 'company-1');

    expect(prisma.recognition.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isPublic: true, receiver: { companyId: 'company-1' } },
      })
    );
  });

  it('hides a cross-tenant recognition on findOne (no existence leak)', async () => {
    prisma.recognition.findUnique.mockResolvedValue({
      id: 'rec-1',
      giver: { id: 'e1', companyId: 'other-co' },
      receiver: { id: 'e2', companyId: 'other-co' },
      reactions: [],
      comments: [],
    });

    await expect(service.findOneRecognition('rec-1', 'company-1')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('returns a recognition on findOne when the receiver is in the caller company', async () => {
    const recognition = {
      id: 'rec-1',
      giver: { id: 'e1', companyId: 'other-co' },
      receiver: { id: 'e2', companyId: 'company-1' },
      reactions: [],
      comments: [],
    };
    prisma.recognition.findUnique.mockResolvedValue(recognition);

    await expect(service.findOneRecognition('rec-1', 'company-1')).resolves.toBe(recognition);
  });

  it('builds leaderboard from grouped points and employee map', async () => {
    prisma.rewardPoint.groupBy.mockResolvedValue([{ employeeId: 'e1', _sum: { points: 35 } }]);
    prisma.employee.findMany.mockResolvedValue([
      { id: 'e1', firstName: 'A', lastName: 'B', employeeCode: 'E001' },
    ]);

    await expect(service.getLeaderboard('month')).resolves.toEqual([
      {
        employee: { id: 'e1', firstName: 'A', lastName: 'B', employeeCode: 'E001' },
        totalPoints: 35,
      },
    ]);
  });

  it('throws when redeeming out-of-stock reward', async () => {
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        rewardCatalogItem: {
          findUnique: prisma.rewardCatalogItem.findUnique,
          updateMany: prisma.rewardCatalogItem.updateMany,
        },
        rewardPoint: { aggregate: prisma.rewardPoint.aggregate, create: prisma.rewardPoint.create },
        rewardRedemption: { create: prisma.rewardRedemption.create },
      })
    );
    prisma.rewardCatalogItem.findUnique.mockResolvedValue({
      id: 'cat-1',
      name: 'Gift Card',
      pointsCost: 50,
      isActive: true,
      quantity: 0,
      companyId: 'company-1',
    });

    await expect(
      service.redeemReward({ employeeId: 'e1', catalogItemId: 'cat-1' }, 'company-1')
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('redeems reward and decrements stock when quantity is finite', async () => {
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        rewardCatalogItem: {
          findUnique: prisma.rewardCatalogItem.findUnique,
          updateMany: prisma.rewardCatalogItem.updateMany,
        },
        rewardPoint: { aggregate: prisma.rewardPoint.aggregate, create: prisma.rewardPoint.create },
        rewardRedemption: { create: prisma.rewardRedemption.create },
        $queryRaw: prisma.$queryRaw,
      })
    );
    prisma.rewardCatalogItem.findUnique.mockResolvedValue({
      id: 'cat-1',
      name: 'Gift Card',
      pointsCost: 50,
      isActive: true,
      quantity: 2,
      companyId: null,
    });
    // Balance is read from row-locked ledger rows (SELECT ... FOR UPDATE): 200 points.
    prisma.$queryRaw.mockResolvedValue([{ points: 120 }, { points: 80 }]);
    prisma.rewardRedemption.create.mockResolvedValue({ id: 'red-1' });
    prisma.rewardPoint.create.mockResolvedValue({ id: 'rp-1' });
    prisma.rewardCatalogItem.updateMany.mockResolvedValue({ count: 1 });

    // A company-scoped redeemer may redeem a global (companyId: null) item.
    await expect(
      service.redeemReward({ employeeId: 'e1', catalogItemId: 'cat-1' }, 'company-1')
    ).resolves.toEqual({ id: 'red-1' });
    expect(prisma.rewardCatalogItem.updateMany).toHaveBeenCalled();
    // Balance must be derived from the row-locked ledger (FOR UPDATE), not an unlocked aggregate.
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.rewardPoint.aggregate).not.toHaveBeenCalled();
  });

  it('rejects redemption when the locked ledger balance is insufficient', async () => {
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        rewardCatalogItem: {
          findUnique: prisma.rewardCatalogItem.findUnique,
          updateMany: prisma.rewardCatalogItem.updateMany,
        },
        rewardPoint: { aggregate: prisma.rewardPoint.aggregate, create: prisma.rewardPoint.create },
        rewardRedemption: { create: prisma.rewardRedemption.create },
        $queryRaw: prisma.$queryRaw,
      })
    );
    prisma.rewardCatalogItem.findUnique.mockResolvedValue({
      id: 'cat-1',
      name: 'Gift Card',
      pointsCost: 50,
      isActive: true,
      quantity: 2,
      companyId: null,
    });
    // Locked rows sum to 40, below the 50-point cost.
    prisma.$queryRaw.mockResolvedValue([{ points: 30 }, { points: 10 }]);

    await expect(
      service.redeemReward({ employeeId: 'e1', catalogItemId: 'cat-1' }, 'company-1')
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.rewardRedemption.create).not.toHaveBeenCalled();
  });

  it('blocks redeeming another company private catalog item with NotFound', async () => {
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        rewardCatalogItem: {
          findUnique: prisma.rewardCatalogItem.findUnique,
          updateMany: prisma.rewardCatalogItem.updateMany,
        },
        rewardPoint: { aggregate: prisma.rewardPoint.aggregate, create: prisma.rewardPoint.create },
        rewardRedemption: { create: prisma.rewardRedemption.create },
      })
    );
    prisma.rewardCatalogItem.findUnique.mockResolvedValue({
      id: 'cat-other',
      name: 'Other Co Gift Card',
      pointsCost: 50,
      isActive: true,
      quantity: 2,
      companyId: 'company-2',
    });

    await expect(
      service.redeemReward({ employeeId: 'e1', catalogItemId: 'cat-other' }, 'company-1')
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.rewardRedemption.create).not.toHaveBeenCalled();
  });

  it('scopes catalog list to own company plus global (null) items', async () => {
    prisma.rewardCatalogItem.findMany.mockResolvedValue([
      { id: 'cat-own', companyId: 'company-1' },
      { id: 'cat-global', companyId: null },
    ]);

    await service.findAllCatalogItems({}, 'company-1');

    expect(prisma.rewardCatalogItem.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        isActive: true,
        OR: [{ companyId: 'company-1' }, { companyId: null }],
      }),
      orderBy: { pointsCost: 'asc' },
    });
  });

  it('applies no company filter to catalog list for a super-admin (null scope)', async () => {
    prisma.rewardCatalogItem.findMany.mockResolvedValue([]);

    await service.findAllCatalogItems({}, null);

    const callArg = prisma.rewardCatalogItem.findMany.mock.calls[0][0];
    expect(callArg.where.OR).toBeUndefined();
    expect(callArg.where).toEqual({ isActive: true });
  });

  it('stamps the actor company on catalog item create', async () => {
    prisma.rewardCatalogItem.create.mockResolvedValue({ id: 'cat-new' });

    await service.createCatalogItem(
      { name: 'Coffee Mug', category: 'MERCHANDISE', pointsCost: 10 } as any,
      'company-1'
    );

    expect(prisma.rewardCatalogItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ companyId: 'company-1' }),
    });
  });

  it('forbids a company actor from editing a global catalog item', async () => {
    prisma.rewardCatalogItem.findUnique.mockResolvedValue({ id: 'cat-global', companyId: null });

    await expect(
      service.updateCatalogItem('cat-global', { name: 'x' } as any, 'company-1')
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.rewardCatalogItem.update).not.toHaveBeenCalled();
  });

  it('hides another company private item from update with NotFound', async () => {
    prisma.rewardCatalogItem.findUnique.mockResolvedValue({
      id: 'cat-other',
      companyId: 'company-2',
    });

    await expect(
      service.updateCatalogItem('cat-other', { name: 'x' } as any, 'company-1')
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.rewardCatalogItem.update).not.toHaveBeenCalled();
  });

  it('updates redemption status and refunds points on cancel', async () => {
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        rewardRedemption: { update: prisma.rewardRedemption.update },
        rewardPoint: { create: prisma.rewardPoint.create },
      })
    );
    prisma.rewardRedemption.findUnique.mockResolvedValue({
      id: 'red-1',
      status: 'APPROVED',
      employeeId: 'e1',
      pointsSpent: 30,
      fulfilledAt: null,
      catalogItem: { name: 'Gift Card' },
    });
    prisma.rewardRedemption.update.mockResolvedValue({ id: 'red-1', status: 'CANCELLED' });
    prisma.rewardPoint.create.mockResolvedValue({ id: 'refund-1' });

    await expect(
      service.updateRedemption('red-1', { status: 'CANCELLED', notes: 'Cancelled by admin' })
    ).resolves.toEqual({ id: 'red-1', status: 'CANCELLED' });

    expect(prisma.rewardPoint.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        employeeId: 'e1',
        points: 30,
        type: 'REFUND',
      }),
    });
  });

  it('throws not found for invalid employee in strict checks', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce(null);

    await expect(service.getRecognitionsGiven('missing-emp')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('creates idempotent automated birthday, anniversary and tenure milestone recognitions', async () => {
    const runDate = new Date(2026, 4, 3);
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        firstName: 'Ava',
        lastName: 'Singh',
        dateOfBirth: new Date(1990, 4, 3),
        dateOfJoining: new Date(2021, 4, 3),
        showBirthdayInDirectory: true,
        showWorkAnniversaryInDirectory: true,
      },
    ]);
    prisma.recognitionAutomationEvent.findUnique.mockResolvedValue(null);
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        recognition: { create: prisma.recognition.create },
        recognitionAutomationEvent: { create: prisma.recognitionAutomationEvent.create },
      })
    );
    prisma.recognition.create
      .mockResolvedValueOnce({ id: 'rec-birthday' })
      .mockResolvedValueOnce({ id: 'rec-anniversary' })
      .mockResolvedValueOnce({ id: 'rec-milestone' });
    prisma.recognitionAutomationEvent.create.mockResolvedValue({ id: 'event-1' });

    await expect(service.createAutomatedCelebrationRecognitions(runDate)).resolves.toEqual({
      eventDate: new Date(2026, 4, 3),
      birthdayRecognitions: 1,
      workAnniversaryRecognitions: 1,
      tenureMilestoneRecognitions: 1,
      skippedExisting: 0,
    });

    expect(prisma.recognition.create).toHaveBeenCalledTimes(3);
    expect(prisma.recognition.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        giverId: null,
        receiverId: 'emp-1',
        type: 'BIRTHDAY',
      }),
    });
    expect(prisma.recognitionAutomationEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        employeeId: 'emp-1',
        eventKey: 'TENURE:5:2026',
        yearsOfService: 5,
      }),
    });
  });
});
