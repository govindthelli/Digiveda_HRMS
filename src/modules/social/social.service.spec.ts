import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SocialService } from './social.service';

describe('SocialService', () => {
  let service: SocialService;

  const notificationsService = {
    sendSystemNotification: jest.fn(),
  };

  const prisma = {
    socialPost: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    socialComment: {
      create: jest.fn(),
      delete: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    socialLike: {
      findUnique: jest.fn(),
      delete: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
    },
    socialPollVote: {
      findUnique: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      groupBy: jest.fn(),
    },
    socialGroup: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    socialGroupMember: {
      create: jest.fn(),
      delete: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.employee.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id, isActive: true })
    );
    prisma.socialPost.findUnique.mockResolvedValue({ id: 'post-1' });
    prisma.$transaction.mockImplementation((cb: any) => cb(prisma));

    notificationsService.sendSystemNotification.mockResolvedValue({
      emailSent: 0,
      smsSent: 0,
      pushSent: 0,
      errors: [],
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SocialService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: NotificationsService,
          useValue: notificationsService,
        },
      ],
    }).compile();

    service = module.get<SocialService>(SocialService);
  });

  it('creates poll post with strict validations and normalized hashtags', async () => {
    prisma.socialPost.create.mockResolvedValue({ id: 'post-1' });
    prisma.employee.findMany.mockResolvedValue([]);

    await expect(
      service.createPost({
        authorId: 'e1',
        content: 'Vote now #Townhall',
        postType: 'POLL',
        pollOptions: ['Yes', 'No'],
        pollEndsAt: '2099-01-01T00:00:00.000Z',
      } as any)
    ).resolves.toEqual({ id: 'post-1' });

    const data = prisma.socialPost.create.mock.calls[0][0].data;
    expect(data.hashtags).toEqual(['Townhall']);
  });

  it('notifies mentioned employees (excluding the author) when a post has mentions', async () => {
    prisma.socialPost.create.mockResolvedValue({
      id: 'post-1',
      authorId: 'e1',
      author: { id: 'e1', firstName: 'Ada', lastName: 'Lovelace' },
    });
    prisma.employee.findMany.mockResolvedValue([
      { id: 'e2', workEmail: 'e2@corp.com', personalEmail: null, companyId: 'c1' },
      { id: 'e1', workEmail: 'e1@corp.com', personalEmail: null, companyId: 'c1' },
    ]);

    await service.createPost({
      authorId: 'e1',
      content: 'Welcome aboard!',
      mentions: ['e2', 'e1'],
    } as any);

    expect(notificationsService.sendSystemNotification).toHaveBeenCalledTimes(1);
    const payload = notificationsService.sendSystemNotification.mock.calls[0][0];
    expect(payload.emailRecipients).toEqual(['e2@corp.com']);
    expect(payload.message).toContain('Ada Lovelace');
  });

  it('does not dispatch notifications when a post has no mentions', async () => {
    prisma.socialPost.create.mockResolvedValue({
      id: 'post-1',
      authorId: 'e1',
      author: { id: 'e1', firstName: 'Ada', lastName: 'Lovelace' },
    });
    prisma.employee.findMany.mockResolvedValue([]);

    await service.createPost({ authorId: 'e1', content: 'No mentions here' } as any);

    expect(notificationsService.sendSystemNotification).not.toHaveBeenCalled();
  });

  it('rejects media post without media urls', async () => {
    await expect(
      service.createPost({
        authorId: 'e1',
        content: 'Photo update',
        postType: 'PHOTO',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('gets feed with pagination and optional group filter', async () => {
    prisma.socialPost.findMany.mockResolvedValue([{ id: 'post-1' }]);
    prisma.socialPost.count.mockResolvedValue(1);

    await expect(service.getActivityFeed({ skip: 5, take: 10, groupId: 'g1' })).resolves.toEqual({
      data: [{ id: 'post-1' }],
      total: 1,
    });
  });

  it('scopes the activity feed to the caller company via the author relation', async () => {
    prisma.socialPost.findMany.mockResolvedValue([]);
    prisma.socialPost.count.mockResolvedValue(0);

    await service.getActivityFeed({ skip: 0, take: 10 }, 'company-1');

    expect(prisma.socialPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { author: { companyId: 'company-1' } },
      })
    );
  });

  it('hides a cross-tenant post on findOnePost (no existence leak)', async () => {
    prisma.socialPost.findUnique.mockResolvedValueOnce({
      id: 'post-1',
      author: { id: 'e1', companyId: 'other-co' },
      comments: [],
      likes: [],
      pollVotes: [],
      group: null,
      _count: { comments: 0, likes: 0 },
    });

    await expect(service.findOnePost('post-1', 'company-1')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('toggles like off and on', async () => {
    prisma.socialLike.findUnique
      .mockResolvedValueOnce({ id: 'like-1' })
      .mockResolvedValueOnce(null);
    prisma.socialLike.delete.mockResolvedValue({ id: 'like-1' });
    prisma.socialLike.create.mockResolvedValue({ id: 'like-2' });

    await expect(
      service.toggleLike({ postId: 'post-1', employeeId: 'e1' } as any)
    ).resolves.toEqual({
      liked: false,
    });
    await expect(
      service.toggleLike({ postId: 'post-1', employeeId: 'e1' } as any)
    ).resolves.toEqual({
      liked: true,
    });
  });

  it('casts a poll vote and recomputes persisted option counters', async () => {
    prisma.socialPost.findUnique.mockResolvedValueOnce({
      id: 'post-1',
      postType: 'POLL',
      pollEndsAt: new Date('2099-01-01T00:00:00.000Z'),
      pollOptions: [
        { text: 'Yes', votes: 0 },
        { text: 'No', votes: 0 },
      ],
    });
    prisma.socialPollVote.findUnique.mockResolvedValueOnce(null);
    prisma.socialPollVote.create.mockResolvedValueOnce({ id: 'vote-1', optionIndex: 1 });
    prisma.socialPollVote.groupBy.mockResolvedValueOnce([
      { optionIndex: 1, _count: { optionIndex: 1 } },
    ]);
    prisma.socialPost.update.mockResolvedValueOnce({ id: 'post-1' });

    await expect(
      service.votePoll({ postId: 'post-1', employeeId: 'e1', optionIndex: 1 } as any)
    ).resolves.toEqual({
      postId: 'post-1',
      employeeId: 'e1',
      optionIndex: 1,
      pollOptions: [
        { text: 'Yes', votes: 0 },
        { text: 'No', votes: 1 },
      ],
    });

    expect(prisma.socialPollVote.create).toHaveBeenCalledWith({
      data: { postId: 'post-1', employeeId: 'e1', optionIndex: 1 },
    });
    expect(prisma.socialPost.update).toHaveBeenCalledWith({
      where: { id: 'post-1' },
      data: {
        pollOptions: [
          { text: 'Yes', votes: 0 },
          { text: 'No', votes: 1 },
        ],
      },
    });
  });

  it('rejects votes outside the configured poll options', async () => {
    prisma.socialPost.findUnique.mockResolvedValueOnce({
      id: 'post-1',
      postType: 'POLL',
      pollEndsAt: new Date('2099-01-01T00:00:00.000Z'),
      pollOptions: [
        { text: 'Yes', votes: 0 },
        { text: 'No', votes: 0 },
      ],
    });

    await expect(
      service.votePoll({ postId: 'post-1', employeeId: 'e1', optionIndex: 5 } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates group and auto-adds creator as admin', async () => {
    prisma.socialGroup.findFirst.mockResolvedValue(null);
    prisma.socialGroup.create.mockResolvedValue({ id: 'g1' });
    prisma.socialGroupMember.create.mockResolvedValue({ id: 'gm1' });

    await expect(
      service.createGroup({
        name: 'Knowledge Hub',
        category: 'KNOWLEDGE',
        createdById: 'e1',
      } as any)
    ).resolves.toEqual({ id: 'g1' });

    expect(prisma.socialGroupMember.create).toHaveBeenCalledWith({
      data: { groupId: 'g1', employeeId: 'e1', role: 'ADMIN' },
    });
  });

  it('rejects duplicate group names', async () => {
    prisma.socialGroup.findFirst.mockResolvedValue({ id: 'existing' });

    await expect(
      service.createGroup({ name: 'Knowledge Hub', createdById: 'e1' } as any)
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects joining private group without admin invitation', async () => {
    prisma.socialGroup.findUnique.mockResolvedValue({ id: 'g1', isPublic: false });
    prisma.socialGroupMember.findUnique.mockResolvedValue(null);

    await expect(
      service.joinGroup({ groupId: 'g1', employeeId: 'e2', role: 'MEMBER' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents last admin from leaving group', async () => {
    prisma.socialGroupMember.findUnique.mockResolvedValue({ id: 'm1', role: 'ADMIN' });
    prisma.socialGroupMember.count.mockResolvedValue(1);

    await expect(service.leaveGroup('g1', 'e1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns dashboard stats including likes', async () => {
    prisma.socialPost.count.mockResolvedValue(100);
    prisma.socialGroup.count.mockResolvedValue(12);
    prisma.socialComment.count.mockResolvedValue(250);
    prisma.socialLike.count.mockResolvedValue(900);

    await expect(service.getDashboardStats()).resolves.toEqual({
      totalPosts: 100,
      totalGroups: 12,
      totalComments: 250,
      totalLikes: 900,
    });
  });
});
