import { NotFoundException } from '@nestjs/common';
import { NotificationInboxService } from './notification-inbox.service';

const user = { id: 'user-1', companyId: 'co-1', employee: { companyId: 'co-1' } } as any;

describe('NotificationInboxService', () => {
  let prisma: any;
  let service: NotificationInboxService;

  beforeEach(() => {
    prisma = {
      inboxNotification: {
        findMany: jest.fn().mockResolvedValue([{ id: 'n-1', recipientUserId: 'user-1' }]),
        count: jest.fn().mockResolvedValue(1),
        findFirst: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      notificationPreference: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    service = new NotificationInboxService(prisma);
  });

  it('lists only the caller\'s notifications', async () => {
    await service.listMine(user, { page: 1, limit: 10 });
    expect(prisma.inboxNotification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ recipientUserId: 'user-1' }),
      })
    );
  });

  it('returns 404 when marking another user\'s notification', async () => {
    prisma.inboxNotification.findFirst.mockResolvedValue(null);
    await expect(service.markRead(user, 'n-other')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('marks the caller\'s own notification read', async () => {
    prisma.inboxNotification.findFirst.mockResolvedValue({ id: 'n-1', readAt: null });
    prisma.inboxNotification.update.mockResolvedValue({ id: 'n-1', readAt: new Date() });
    await service.markRead(user, 'n-1');
    expect(prisma.inboxNotification.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'n-1' } })
    );
  });
});
