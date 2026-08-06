import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { LeavesExtendedService } from './leaves-extended.service';

@Injectable()
export class LeavesService extends LeavesExtendedService {
  constructor(
    protected prisma: PrismaService,
    protected readonly adminConfigService: AdminConfigService,
    protected readonly notificationsService: NotificationsService,
    protected readonly webhooksService: WebhooksService
  ) {
    super(prisma, adminConfigService, notificationsService, webhooksService);
  }
}
