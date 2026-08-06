import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ComplianceFulfillmentService } from './compliance-fulfillment.service';

@Injectable()
export class ComplianceService extends ComplianceFulfillmentService {
  constructor(
    protected readonly prisma: PrismaService,
    protected readonly notificationsService: NotificationsService,
    protected readonly fileUploadService: FileUploadService
  ) {
    super(prisma, notificationsService, fileUploadService);
  }
}
