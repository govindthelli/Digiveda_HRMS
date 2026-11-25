import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { ASSIGNMENT_EVENT_KEYS } from './domain-event.types';
import { InboxQueryDto, UpdateNotificationPreferencesDto } from './dto';
import { asNotificationDb } from './notification-db';

@Injectable()
export class NotificationInboxService {
  constructor(private readonly prisma: PrismaService) {}

  async listMine(user: AuthenticatedUser, query: InboxQueryDto) {
    const recipientUserId = user.id;
    const page = query.page || 1;
    const limit = query.limit || 10;
    const skip = (page - 1) * limit;
    const db = asNotificationDb(this.prisma);
    const where = {
      recipientUserId,
      ...(query.unreadOnly ? { readAt: null } : {}),
      ...(query.eventKey ? { eventKey: query.eventKey } : {}),
    };
    const [rows, total] = await Promise.all([
      db.inboxNotification.findMany({
        where,
        orderBy: { createdAt: query.sortOrder || 'desc' },
        skip,
        take: limit,
      }),
      db.inboxNotification.count?.({ where }) ?? Promise.resolve(0),
    ]);
    return {
      data: rows,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async unreadCount(user: AuthenticatedUser) {
    const db = asNotificationDb(this.prisma);
    const count =
      (await db.inboxNotification.count?.({
        where: { recipientUserId: user.id, readAt: null },
      })) ?? 0;
    return { unread: count };
  }

  async markRead(user: AuthenticatedUser, id: string) {
    const db = asNotificationDb(this.prisma);
    const existing = (await db.inboxNotification.findFirst?.({
      where: { id, recipientUserId: user.id },
      select: { id: true, readAt: true },
    })) as { id: string; readAt: Date | null } | null;
    if (!existing) {
      throw new NotFoundException('Notification not found');
    }
    if (existing.readAt) {
      return existing;
    }
    return db.inboxNotification.update({
      where: { id: existing.id },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(user: AuthenticatedUser) {
    const db = asNotificationDb(this.prisma);
    const result = await db.inboxNotification.updateMany({
      where: { recipientUserId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  async getPreferences(user: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user) || user.companyId;
    const db = asNotificationDb(this.prisma);
    const rows = companyId
      ? ((await db.notificationPreference.findMany({
          where: { userId: user.id, companyId },
        })) as Array<{ eventKey: string; inApp: boolean; email: boolean; push: boolean }>)
      : [];
    const byKey = new Map(rows.map(row => [row.eventKey, row]));
    return {
      data: ASSIGNMENT_EVENT_KEYS.map(eventKey => {
        const row = byKey.get(eventKey);
        return {
          eventKey,
          inApp: row?.inApp ?? true,
          email: row?.email ?? true,
          push: row?.push ?? false,
        };
      }),
    };
  }

  async updatePreferences(user: AuthenticatedUser, dto: UpdateNotificationPreferencesDto) {
    const companyId = resolveTenantScopeCompanyId(user) || user.companyId;
    if (!companyId) {
      throw new NotFoundException('Company not found');
    }
    const db = asNotificationDb(this.prisma);
    for (const item of dto.items) {
      const existing = (await db.notificationPreference.findFirst?.({
        where: { userId: user.id, companyId, eventKey: item.eventKey },
        select: { id: true },
      })) as { id: string } | null;
      if (existing) {
        await db.notificationPreference.update({
          where: { id: existing.id },
          data: { inApp: item.inApp, email: item.email, push: item.push },
        });
      } else {
        await db.notificationPreference.create({
          data: {
            userId: user.id,
            companyId,
            eventKey: item.eventKey,
            inApp: item.inApp,
            email: item.email,
            push: item.push,
          },
        });
      }
    }
    return this.getPreferences(user);
  }

  async listTemplates(user: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user) || user.companyId;
    const db = asNotificationDb(this.prisma);
    const rows = await db.notificationTemplate.findMany({
      where: {
        isActive: true,
        OR: companyId ? [{ companyId }, { companyId: null }] : [{ companyId: null }],
      },
      orderBy: [{ eventKey: 'asc' }, { channel: 'asc' }],
    });
    return { data: rows };
  }
}
