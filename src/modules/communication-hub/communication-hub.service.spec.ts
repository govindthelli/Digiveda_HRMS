import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  NotFoundException as NestNotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NewsletterStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { EmailService } from '../email/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CommunicationHubService } from './communication-hub.service';

describe('CommunicationHubService', () => {
  let service: CommunicationHubService;

  const prismaMock: any = {
    announcement: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    announcementReadReceipt: {
      upsert: jest.fn(),
    },
    announcementAcknowledgement: {
      count: jest.fn(),
      groupBy: jest.fn(),
      upsert: jest.fn(),
    },
    newsletterTemplate: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    newsletter: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    newsletterDelivery: {
      upsert: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    messageThread: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    threadMessage: {
      findMany: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
    },
    employee: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
    },
    $transaction: jest.fn(async (value: any) => {
      if (typeof value === 'function') {
        return value({
          announcementReadReceipt: prismaMock.announcementReadReceipt,
          announcementAcknowledgement: prismaMock.announcementAcknowledgement,
          threadMessage: prismaMock.threadMessage,
          messageThread: prismaMock.messageThread,
        });
      }
      return Promise.all(value);
    }),
  };

  const notificationsMock = {
    sendSystemNotification: jest.fn().mockResolvedValue({
      emailSent: 0,
      smsSent: 0,
      pushSent: 0,
      errors: [],
    }),
  };

  const emailMock = {
    sendEmail: jest.fn().mockResolvedValue({ success: true, messageId: 'msg-1' }),
    // Default to the synchronous path so the existing assertions (status SENT via sendEmail)
    // hold; the queue path is covered by its own test which flips this to true.
    isQueueEnabled: jest.fn().mockReturnValue(false),
    queueEmail: jest.fn().mockResolvedValue('outbox-job-1'),
  };

  const configMock = {
    get: jest.fn().mockReturnValue(undefined),
  };
  const distributedJobLockServiceMock = {
    runExclusive: jest.fn(async (_jobName: string, callback: () => Promise<void>) => callback()),
  };

  const actor = {
    companyId: 'company-1',
    employeeId: 'e1',
    roleCode: 'EMPLOYEE',
    departmentId: 'department-1',
    locationId: 'location-1',
    isSuperAdmin: false,
  };

  const actorProfile = {
    id: 'e1',
    companyId: 'company-1',
    departmentId: 'department-1',
    locationId: 'location-1',
    workEmail: 'one@example.com',
    personalEmail: null,
    mobileWork: '+911234567890',
    employmentType: 'FULL_TIME',
    employmentStatus: 'ACTIVE',
    businessUnit: 'HQ',
    department: { id: 'department-1', code: 'ENG', name: 'Engineering' },
    location: { id: 'location-1', code: 'BLR', name: 'Bangalore' },
    user: null,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CommunicationHubService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
        { provide: EmailService, useValue: emailMock },
        { provide: ConfigService, useValue: configMock },
        { provide: DistributedJobLockService, useValue: distributedJobLockServiceMock },
      ],
    }).compile();

    service = module.get<CommunicationHubService>(CommunicationHubService);
    jest.clearAllMocks();
  });

  it('findAnnouncements should filter results to the authenticated employee audience', async () => {
    prismaMock.announcement.findMany.mockResolvedValue([
      {
        id: 'a1',
        companyId: 'company-1',
        title: 'All Hands',
        content: 'Visible to everyone',
        isPublished: true,
        isArchived: false,
        expiresAt: null,
        targetGroups: [],
        targetDepartmentIds: [],
        targetLocationIds: [],
        targetEmployeeIds: [],
        _count: { readReceipts: 0, acknowledgements: 0 },
      },
      {
        id: 'a2',
        companyId: 'company-1',
        title: 'Finance Only',
        content: 'Restricted',
        isPublished: true,
        isArchived: false,
        expiresAt: null,
        targetGroups: [],
        targetDepartmentIds: ['department-2'],
        targetLocationIds: [],
        targetEmployeeIds: [],
        _count: { readReceipts: 0, acknowledgements: 0 },
      },
    ]);
    prismaMock.employee.findFirst.mockResolvedValue(actorProfile);

    const result = await service.findAnnouncements('company-1', undefined, actor);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a1');
  });

  it('updateAnnouncement should throw when announcement does not exist', async () => {
    prismaMock.announcement.findUnique.mockResolvedValue(null);

    await expect(
      service.updateAnnouncement('announcement-1', { title: 'Updated' }, actor)
    ).rejects.toThrow(NestNotFoundException);
  });

  it('acknowledgeAnnouncement should reject when acknowledgement is not required', async () => {
    prismaMock.announcement.findUnique.mockResolvedValue({
      id: 'a1',
      companyId: 'company-1',
      isPublished: true,
      isArchived: false,
      expiresAt: null,
      requiresAcknowledgement: false,
      targetGroups: [],
      targetDepartmentIds: [],
      targetLocationIds: [],
      targetEmployeeIds: [],
    });
    prismaMock.employee.findFirst.mockResolvedValue(actorProfile);

    await expect(service.acknowledgeAnnouncement('a1', {}, actor)).rejects.toThrow(
      BadRequestException
    );
  });

  it('markNewsletterOpened should reject when no delivery exists for the authenticated employee', async () => {
    prismaMock.newsletter.findUnique.mockResolvedValue({
      id: 'n1',
      companyId: 'company-1',
      status: NewsletterStatus.SENT,
    });
    prismaMock.employee.findFirst.mockResolvedValue(actorProfile);
    prismaMock.newsletterDelivery.findFirst.mockResolvedValue(null);

    await expect(service.markNewsletterOpened('n1', {}, actor)).rejects.toThrow(NotFoundException);
  });

  it('findThreadMessages should reject access to private threads outside the participant list', async () => {
    prismaMock.messageThread.findUnique.mockResolvedValue({
      id: 't1',
      companyId: 'company-1',
      visibility: 'PRIVATE',
      participantEmployeeIds: ['e2'],
      createdByEmployeeId: 'e2',
      isArchived: false,
    });

    await expect(service.findThreadMessages('t1', actor)).rejects.toThrow(ForbiddenException);
  });

  it('addMessage should enforce content or attachment', async () => {
    prismaMock.messageThread.findUnique.mockResolvedValue({
      id: 't1',
      companyId: 'company-1',
      visibility: 'TEAM',
      participantEmployeeIds: ['e1'],
      createdByEmployeeId: 'e1',
      isArchived: false,
    });

    await expect(service.addMessage('t1', {} as any, actor)).rejects.toThrow(BadRequestException);
  });

  it('getDashboard should return communication totals including pending acknowledgements', async () => {
    prismaMock.announcement.count
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(1);
    prismaMock.newsletter.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    prismaMock.messageThread.count.mockResolvedValue(5);
    prismaMock.threadMessage.count.mockResolvedValue(8);
    prismaMock.announcement.findMany.mockResolvedValue([
      {
        id: 'a1',
        companyId: 'company-1',
        targetGroups: [],
        targetDepartmentIds: [],
        targetLocationIds: [],
        targetEmployeeIds: [],
      },
    ]);
    // Company-wide announcement reuses a single active-employee count instead of
    // re-resolving the full audience per announcement.
    prismaMock.employee.count.mockResolvedValue(2);
    prismaMock.announcementAcknowledgement.groupBy.mockResolvedValue([
      { announcementId: 'a1', _count: { _all: 1 } },
    ]);

    const result = await service.getDashboard('company-1', {
      companyId: 'company-1',
      employeeId: 'manager-1',
      roleCode: 'MANAGER',
      isSuperAdmin: false,
    });

    expect(result).toEqual({
      totalAnnouncements: 4,
      publishedAnnouncements: 3,
      archivedAnnouncements: 1,
      pendingAcknowledgements: 1,
      totalNewsletters: 2,
      sentNewsletters: 1,
      activeThreads: 5,
      totalMessages: 8,
    });
    // Batched: a single groupBy + a single company-wide employee count, no per-announcement count().
    expect(prismaMock.announcementAcknowledgement.groupBy).toHaveBeenCalledTimes(1);
    expect(prismaMock.employee.count).toHaveBeenCalledTimes(1);
  });

  it('distributeNewsletter should reject re-distributing an already SENT newsletter without resend', async () => {
    prismaMock.newsletter.findUnique.mockResolvedValue({
      id: 'n1',
      companyId: 'company-1',
      status: NewsletterStatus.SENT,
      subject: 'Monthly',
      content: '<p>Hi</p>',
      analyticsSnapshot: { openedCount: 7 },
    });

    await expect(service.distributeNewsletter('n1', actor)).rejects.toThrow(BadRequestException);
    expect(emailMock.sendEmail).not.toHaveBeenCalled();
  });

  it('distributeNewsletter should preserve prior openedCount when resending', async () => {
    prismaMock.newsletter.findUnique.mockResolvedValue({
      id: 'n1',
      companyId: 'company-1',
      status: NewsletterStatus.SENT,
      subject: 'Monthly',
      content: '<p>Hi</p>',
      sentAt: new Date('2026-01-01T00:00:00.000Z'),
      analyticsSnapshot: { openedCount: 7 },
      recipientGroups: [],
      recipientDepartmentIds: [],
      recipientLocationIds: [],
      recipientEmployeeIds: [],
    });
    prismaMock.employee.findMany.mockResolvedValue([actorProfile]);
    prismaMock.newsletterDelivery.upsert.mockResolvedValue({});
    prismaMock.newsletter.update.mockResolvedValue({});

    await service.distributeNewsletter('n1', actor, { resend: true });

    const updateCall = prismaMock.newsletter.update.mock.calls.find(
      (call: any[]) => call[0]?.where?.id === 'n1'
    );
    expect(updateCall?.[0]?.data?.analyticsSnapshot?.openedCount).toBe(7);
  });

  it('distributeNewsletter enqueues emails (no synchronous SMTP) when the outbox is enabled', async () => {
    // Regression: synchronous per-recipient SMTP inside the request RLS transaction blew the
    // 5s timeout and 500'd. With the outbox on, distribution must enqueue (fast) instead.
    emailMock.isQueueEnabled.mockReturnValue(true);
    emailMock.sendEmail.mockClear();
    emailMock.queueEmail.mockClear();
    prismaMock.newsletter.findUnique.mockResolvedValue({
      id: 'n2',
      companyId: 'company-1',
      status: NewsletterStatus.DRAFT,
      subject: 'Launch',
      content: '<p>Hi</p>',
      sentAt: null,
      analyticsSnapshot: null,
      recipientGroups: [],
      recipientDepartmentIds: [],
      recipientLocationIds: [],
      recipientEmployeeIds: [],
    });
    prismaMock.employee.findMany.mockResolvedValue([actorProfile]);
    prismaMock.newsletterDelivery.upsert.mockResolvedValue({});
    prismaMock.newsletter.update.mockResolvedValue({});

    await service.distributeNewsletter('n2', actor);

    expect(emailMock.queueEmail).toHaveBeenCalled();
    expect(emailMock.sendEmail).not.toHaveBeenCalled();
    const deliveryCreate = prismaMock.newsletterDelivery.upsert.mock.calls[0]?.[0];
    expect(deliveryCreate?.create?.status).toBe('PENDING');
    const updateCall = prismaMock.newsletter.update.mock.calls.find(
      (call: any[]) => call[0]?.where?.id === 'n2'
    );
    expect(updateCall?.[0]?.data?.status).toBe(NewsletterStatus.SENT);

    emailMock.isQueueEnabled.mockReturnValue(false);
  });

  it('findThreads should apply the participantEmployeeId filter when supplied', async () => {
    prismaMock.messageThread.findMany.mockResolvedValue([]);

    await service.findThreads('company-1', actor, undefined, 'e9');

    const whereArg = prismaMock.messageThread.findMany.mock.calls[0][0].where;
    const hasParticipantFilter = (whereArg.AND as any[]).some(
      clause => clause?.participantEmployeeIds?.has === 'e9'
    );
    expect(hasParticipantFilter).toBe(true);
  });

  it('findThreadMessages should cap the page size and return chronological order', async () => {
    prismaMock.messageThread.findUnique.mockResolvedValue({
      id: 't1',
      companyId: 'company-1',
      visibility: 'COMPANY',
      participantEmployeeIds: [],
      createdByEmployeeId: 'e2',
      isArchived: false,
    });
    prismaMock.threadMessage.findMany.mockResolvedValue([
      { id: 'm2', createdAt: new Date('2026-01-02T00:00:00.000Z') },
      { id: 'm1', createdAt: new Date('2026-01-01T00:00:00.000Z') },
    ]);

    const result = await service.findThreadMessages('t1', actor, undefined, { limit: 1000 });

    const queryArg = prismaMock.threadMessage.findMany.mock.calls[0][0];
    expect(queryArg.take).toBe(100);
    expect(queryArg.orderBy).toEqual({ createdAt: 'desc' });
    expect(result.map((m: any) => m.id)).toEqual(['m1', 'm2']);
  });
});
