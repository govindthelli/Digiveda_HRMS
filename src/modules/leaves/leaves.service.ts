import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DomainEventsService } from '../notifications/domain-events.service';
import { AuthorizationService } from '../../common/authorization/authorization.service';
import { Optional } from '@nestjs/common';
import { WebhooksService } from '../webhooks/webhooks.service';
import { LeavesExtendedService } from './leaves-extended.service';

@Injectable()
export class LeavesService extends LeavesExtendedService {
  constructor(
    protected prisma: PrismaService,
    protected readonly adminConfigService: AdminConfigService,
    protected readonly notificationsService: NotificationsService,
    protected readonly webhooksService: WebhooksService,
    @Optional() domainEvents?: DomainEventsService,
    @Optional() authorization?: AuthorizationService
  ) {
    super(
      prisma,
      adminConfigService,
      notificationsService,
      webhooksService,
      domainEvents,
      authorization
    );
  }
}
