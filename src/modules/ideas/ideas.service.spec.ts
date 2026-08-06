import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma/prisma.service';
import { IdeasService } from './ideas.service';

describe('IdeasService', () => {
  let service: IdeasService;

  const prisma = {
    idea: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    ideaVote: {
      aggregate: jest.fn(),
      groupBy: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
    },
    ideaComment: {
      create: jest.fn(),
      delete: jest.fn(),
      findUnique: jest.fn(),
    },
    rewardPoint: {
      create: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.employee.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id, isActive: true })
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IdeasService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<IdeasService>(IdeasService);
  });

  it('creates idea with normalized tags', async () => {
    prisma.idea.create.mockResolvedValue({ id: 'idea-1' });

    await expect(
      service.create({
        authorId: 'e1',
        title: 'Automate onboarding',
        description: 'Use checklist',
        category: 'PROCESS',
        tags: ['ops', 'ops', ' automation '],
      } as any)
    ).resolves.toEqual({ id: 'idea-1' });

    expect(prisma.idea.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tags: ['ops', 'automation'],
        }),
      })
    );
  });

  it('finds ideas with computed net votes from grouped query', async () => {
    prisma.idea.findMany.mockResolvedValue([{ id: 'i1' }, { id: 'i2' }]);
    prisma.idea.count.mockResolvedValue(2);
    prisma.ideaVote.groupBy.mockResolvedValue([
      { ideaId: 'i1', _sum: { value: 3 } },
      { ideaId: 'i2', _sum: { value: null } },
    ]);

    await expect(service.findAll({ skip: 0, take: 10 })).resolves.toEqual({
      data: [
        { id: 'i1', netVotes: 3 },
        { id: 'i2', netVotes: 0 },
      ],
      total: 2,
    });
  });

  it('throws on invalid status filter', async () => {
    await expect(service.findAll({ status: 'INVALID_STATUS' })).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('evaluates idea with valid transition and creates reward points delta', async () => {
    prisma.idea.findUnique.mockResolvedValue({
      id: 'i1',
      status: 'UNDER_REVIEW',
      authorId: 'e1',
      pointsAwarded: 0,
      implementationPlan: null,
    });
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        idea: { update: prisma.idea.update },
        rewardPoint: { create: prisma.rewardPoint.create },
      })
    );
    prisma.idea.update.mockResolvedValue({ id: 'i1', title: 'Idea', status: 'APPROVED' });
    prisma.rewardPoint.create.mockResolvedValue({ id: 'rp-1' });

    await expect(
      service.evaluate('i1', {
        status: 'APPROVED',
        evaluatorId: 'mgr-1',
        pointsAwarded: 50,
      } as any)
    ).resolves.toEqual({ id: 'i1', title: 'Idea', status: 'APPROVED' });

    expect(prisma.rewardPoint.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        employeeId: 'e1',
        points: 50,
        type: 'BONUS',
      }),
    });
  });

  it('rejects invalid evaluation transition', async () => {
    prisma.idea.findUnique.mockResolvedValue({
      id: 'i1',
      status: 'SUBMITTED',
      authorId: 'e1',
      pointsAwarded: 0,
      implementationPlan: null,
    });

    await expect(
      service.evaluate('i1', { status: 'IMPLEMENTED', evaluatorId: 'mgr-1' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('removes vote when same vote toggled and updates when changed', async () => {
    prisma.idea.findUnique.mockResolvedValue({ id: 'i1', status: 'APPROVED' });
    prisma.ideaVote.findUnique
      .mockResolvedValueOnce({ id: 'v1', value: 1 })
      .mockResolvedValueOnce({ id: 'v1', value: 1 });
    prisma.ideaVote.delete.mockResolvedValue({ id: 'v1' });
    prisma.ideaVote.update.mockResolvedValue({ id: 'v1', value: -1 });

    await expect(
      service.vote({ ideaId: 'i1', employeeId: 'e1', value: 1 } as any)
    ).resolves.toEqual({
      action: 'removed',
    });
    await expect(
      service.vote({ ideaId: 'i1', employeeId: 'e1', value: -1 } as any)
    ).resolves.toEqual({
      action: 'updated',
    });
  });

  it('rejects voting on archived idea', async () => {
    prisma.idea.findUnique.mockResolvedValue({ id: 'i1', status: 'ARCHIVED' });

    await expect(service.vote({ ideaId: 'i1', employeeId: 'e1' } as any)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('adds and deletes comments with strict entity checks', async () => {
    prisma.idea.findUnique.mockResolvedValue({ id: 'i1' });
    prisma.ideaComment.create.mockResolvedValue({ id: 'c1' });
    prisma.ideaComment.findUnique.mockResolvedValue({ id: 'c1' });
    prisma.ideaComment.delete.mockResolvedValue({ id: 'c1' });

    await expect(
      service.addComment({ ideaId: 'i1', authorId: 'e1', content: 'Nice one' } as any)
    ).resolves.toEqual({ id: 'c1' });
    await expect(service.deleteComment('c1')).resolves.toEqual({ id: 'c1' });
  });

  it('returns dashboard stats with pendingReview', async () => {
    prisma.idea.count
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(11)
      .mockResolvedValueOnce(2);
    prisma.ideaVote.count.mockResolvedValue(60);

    await expect(service.getDashboardStats()).resolves.toEqual({
      totalIdeas: 20,
      implementedIdeas: 4,
      activeIdeas: 11,
      totalVotes: 60,
      pendingReview: 2,
    });
  });

  it('throws not found for missing idea in findOne', async () => {
    prisma.idea.findUnique.mockResolvedValue(null);
    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('hides a cross-tenant idea on findOne (no existence leak)', async () => {
    prisma.idea.findUnique.mockResolvedValue({
      id: 'i1',
      author: { id: 'e1', companyId: 'other-co' },
      comments: [],
      votes: [],
      _count: { votes: 0, comments: 0 },
    });

    await expect(service.findOne('i1', 'company-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects evaluating a cross-tenant idea (no reward minted to its author)', async () => {
    prisma.idea.findUnique.mockResolvedValue({
      id: 'i1',
      status: 'UNDER_REVIEW',
      authorId: 'e1',
      pointsAwarded: 0,
      implementationPlan: null,
      author: { companyId: 'other-co' },
    });

    await expect(
      service.evaluate(
        'i1',
        { status: 'APPROVED', evaluatorId: 'mgr-1', pointsAwarded: 50 } as any,
        'company-1'
      )
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.rewardPoint.create).not.toHaveBeenCalled();
    expect(prisma.idea.update).not.toHaveBeenCalled();
  });

  it('rejects updating a cross-tenant idea with NotFound', async () => {
    prisma.idea.findUnique.mockResolvedValue({
      id: 'i1',
      status: 'SUBMITTED',
      author: { companyId: 'other-co' },
    });

    await expect(
      service.update('i1', { title: 'Hijack' } as any, 'company-1')
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.idea.update).not.toHaveBeenCalled();
  });

  it('scopes idea listing to the caller company via the author relation', async () => {
    prisma.idea.findMany.mockResolvedValue([]);
    prisma.idea.count.mockResolvedValue(0);
    prisma.ideaVote.groupBy.mockResolvedValue([]);

    await service.findAll({ skip: 0, take: 10 }, 'company-1');

    expect(prisma.idea.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ author: { companyId: 'company-1' } }),
      })
    );
  });
});
