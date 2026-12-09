import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  Announcement,
  AnnouncementAudienceScope,
  AnnouncementType,
  MessageThreadType,
  Newsletter,
  NewsletterDeliveryStatus,
  NewsletterStatus,
  Prisma,
  ThreadVisibility,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { EmailService } from '../email/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { shouldRunBackgroundJob } from '../../common/utils/background-jobs.util';
import {
  AcknowledgeAnnouncementDto,
  CreateAnnouncementDto,
  CreateNewsletterDto,
  CreateNewsletterTemplateDto,
  CreateThreadDto,
  CreateThreadMessageDto,
  MarkNewsletterOpenDto,
  UpdateAnnouncementDto,
  UpdateNewsletterDto,
  UpdateNewsletterTemplateDto,
} from './dto';

export type CommunicationActorContext = {
  companyId: string;
  employeeId?: string;
  roleCode?: string | null;
  departmentId?: string;
  locationId?: string;
  isSuperAdmin?: boolean;
};

type AudienceEmployee = {
  id: string;
  companyId: string;
  departmentId: string | null;
  locationId: string | null;
  workEmail: string | null;
  personalEmail: string | null;
  mobileWork: string | null;
  employmentType: string;
  employmentStatus: string;
  businessUnit: string | null;
  businessUnitRef: { id: string; code: string; name: string } | null;
  department: { id: string; code: string; name: string } | null;
  location: { id: string; code: string; name: string } | null;
  user: {
    mobilePushTokens: Array<{ token: string; provider: string }>;
  } | null;
};

type DispatchSummary = {
  audienceSize: number;
  emailSent: number;
  smsSent: number;
  pushSent: number;
  errors: string[];
};

type NewsletterRecipient = {
  employeeId: string;
  email: string;
};

type AudienceTarget = {
  targetGroups?: string[];
  targetDepartmentIds?: string[];
  targetLocationIds?: string[];
  targetEmployeeIds?: string[];
};

type NewsletterTarget = {
  recipientGroups?: string[];
  recipientDepartmentIds?: string[];
  recipientLocationIds?: string[];
  recipientEmployeeIds?: string[];
};

type AnalyticsSnapshotValue = {
  audienceCount?: number;
  sentCount?: number;
  failedCount?: number;
  openedCount?: number;
  pendingCount?: number;
  updatedAt?: string;
};

@Injectable()
export class CommunicationHubService {
  private readonly logger = new Logger(CommunicationHubService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
    private readonly distributedJobLockService: DistributedJobLockService
  ) {}

  async createAnnouncement(dto: CreateAnnouncementDto, actor?: CommunicationActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const createdByEmployeeId = this.resolveActorEmployeeId(dto.createdByEmployeeId, actor);
    const scheduledAt = this.parseDateString(dto.scheduledAt, 'scheduledAt');
    const expiresAt = this.parseDateString(dto.expiresAt, 'expiresAt');
    const now = new Date();

    if (scheduledAt && expiresAt && expiresAt <= scheduledAt) {
      throw new BadRequestException('expiresAt must be later than scheduledAt');
    }

    let isPublished = dto.isPublished ?? false;
    if (scheduledAt && scheduledAt <= now && dto.isPublished !== false) {
      isPublished = true;
    }
    if (isPublished && scheduledAt && scheduledAt > now) {
      throw new BadRequestException('Cannot publish announcement before scheduledAt');
    }

    const targetDepartmentIds = this.deduplicateStringArray(dto.targetDepartmentIds);
    const targetLocationIds = this.deduplicateStringArray(dto.targetLocationIds);
    const targetEmployeeIds = this.deduplicateStringArray(dto.targetEmployeeIds);

    const announcement = await this.prisma.announcement.create({
      data: {
        companyId,
        title: this.sanitizeContent(dto.title),
        content: this.sanitizeContent(dto.content),
        type: dto.type ?? AnnouncementType.GENERAL,
        audienceScope: this.resolveAudienceScope(
          dto.audienceScope,
          targetDepartmentIds,
          targetLocationIds,
          targetEmployeeIds
        ),
        boardCategory: dto.boardCategory?.trim() || null,
        isPinned: dto.isPinned ?? false,
        isPublished,
        publishedAt: isPublished ? now : undefined,
        scheduledAt: scheduledAt ?? undefined,
        expiresAt: expiresAt ?? undefined,
        targetGroups: this.deduplicateStringArray(dto.targetGroups),
        targetDepartmentIds,
        targetLocationIds,
        targetEmployeeIds,
        mediaAttachments: this.normalizeAttachmentJson(dto.mediaAttachments),
        requiresAcknowledgement: dto.requiresAcknowledgement ?? false,
        createdByEmployeeId,
      },
    });

    const notificationDispatch = isPublished
      ? await this.dispatchAnnouncementNotifications(announcement)
      : undefined;

    return {
      ...announcement,
      notificationDispatch,
    };
  }

  async findAnnouncements(
    companyId: string,
    params?: {
      type?: AnnouncementType;
      isPublished?: boolean;
      isArchived?: boolean;
      employeeId?: string;
      departmentId?: string;
      locationId?: string;
      search?: string;
      boardCategory?: string;
      onlyActive?: boolean;
    },
    actor?: CommunicationActorContext
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const restrictToActorAudience = this.shouldRestrictAnnouncementAudience(actor);
    const where: Prisma.AnnouncementWhereInput = {
      companyId: resolvedCompanyId,
      ...(params?.type ? { type: params.type } : {}),
      ...(restrictToActorAudience
        ? { isPublished: true, isArchived: false }
        : {
            ...(params?.isPublished !== undefined ? { isPublished: params.isPublished } : {}),
            ...(params?.isArchived !== undefined ? { isArchived: params.isArchived } : {}),
          }),
      ...(params?.boardCategory
        ? { boardCategory: { equals: params.boardCategory.trim(), mode: 'insensitive' } }
        : {}),
    };

    const andClauses: Prisma.AnnouncementWhereInput[] = [];

    if (params?.onlyActive || restrictToActorAudience) {
      andClauses.push({
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      });
    }

    const search = (params?.search || '').trim();
    if (search) {
      andClauses.push({
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { content: { contains: search, mode: 'insensitive' } },
          { boardCategory: { contains: search, mode: 'insensitive' } },
        ],
      });
    }

    const allowAudiencePreview = !restrictToActorAudience;
    const hasAudienceFilters = Boolean(
      allowAudiencePreview && (params?.employeeId || params?.departmentId || params?.locationId)
    );
    if (hasAudienceFilters) {
      const audienceClauses: Prisma.AnnouncementWhereInput[] = [
        {
          AND: [
            { targetDepartmentIds: { isEmpty: true } },
            { targetLocationIds: { isEmpty: true } },
            { targetEmployeeIds: { isEmpty: true } },
          ],
        },
      ];

      if (params?.employeeId) {
        audienceClauses.push({ targetEmployeeIds: { has: params.employeeId } });
      }
      if (params?.departmentId) {
        audienceClauses.push({ targetDepartmentIds: { has: params.departmentId } });
      }
      if (params?.locationId) {
        audienceClauses.push({ targetLocationIds: { has: params.locationId } });
      }

      andClauses.push({ OR: audienceClauses });
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const announcements = await this.prisma.announcement.findMany({
      where,
      include: {
        _count: {
          select: {
            readReceipts: true,
            acknowledgements: true,
          },
        },
      },
      orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }, { createdAt: 'desc' }],
    });

    if (!restrictToActorAudience) {
      return announcements;
    }

    const employee = await this.getActorEmployeeProfileOrThrow(actor, resolvedCompanyId);
    return announcements.filter(announcement =>
      this.isAnnouncementVisibleToEmployee(announcement, employee)
    );
  }

  async findNoticeBoard(
    companyId: string,
    params?: {
      type?: AnnouncementType;
      search?: string;
      boardCategory?: string;
      includeArchived?: boolean;
      employeeId?: string;
      departmentId?: string;
      locationId?: string;
    },
    actor?: CommunicationActorContext
  ) {
    return this.findAnnouncements(
      companyId,
      {
        type: params?.type,
        search: params?.search,
        boardCategory: params?.boardCategory,
        isPublished: true,
        isArchived: params?.includeArchived ? undefined : false,
        employeeId: params?.employeeId,
        departmentId: params?.departmentId,
        locationId: params?.locationId,
        onlyActive: true,
      },
      actor
    );
  }

  async updateAnnouncement(
    id: string,
    dto: UpdateAnnouncementDto,
    actor?: CommunicationActorContext
  ) {
    const existing = await this.prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Announcement not found');
    }

    this.assertActorCompanyAccess(existing.companyId, actor);
    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed');
    }

    const now = new Date();
    const scheduledAt =
      dto.scheduledAt !== undefined
        ? this.parseDateString(dto.scheduledAt, 'scheduledAt')
        : existing.scheduledAt;
    const expiresAt =
      dto.expiresAt !== undefined
        ? this.parseDateString(dto.expiresAt, 'expiresAt')
        : existing.expiresAt;

    if (scheduledAt && expiresAt && expiresAt <= scheduledAt) {
      throw new BadRequestException('expiresAt must be later than scheduledAt');
    }

    let isPublished = dto.isPublished ?? existing.isPublished;
    if (scheduledAt && scheduledAt <= now && dto.isPublished !== false) {
      isPublished = true;
    }
    if (isPublished && scheduledAt && scheduledAt > now) {
      throw new BadRequestException('Cannot publish announcement before scheduledAt');
    }

    const publishTransition = !existing.isPublished && isPublished;

    const targetDepartmentIds =
      dto.targetDepartmentIds !== undefined
        ? this.deduplicateStringArray(dto.targetDepartmentIds)
        : existing.targetDepartmentIds;
    const targetLocationIds =
      dto.targetLocationIds !== undefined
        ? this.deduplicateStringArray(dto.targetLocationIds)
        : existing.targetLocationIds;
    const targetEmployeeIds =
      dto.targetEmployeeIds !== undefined
        ? this.deduplicateStringArray(dto.targetEmployeeIds)
        : existing.targetEmployeeIds;

    const announcement = await this.prisma.announcement.update({
      where: { id },
      data: {
        title: dto.title !== undefined ? this.sanitizeContent(dto.title) : undefined,
        content: dto.content !== undefined ? this.sanitizeContent(dto.content) : undefined,
        type: dto.type,
        audienceScope: this.resolveAudienceScope(
          dto.audienceScope,
          targetDepartmentIds,
          targetLocationIds,
          targetEmployeeIds,
          existing.audienceScope
        ),
        boardCategory:
          dto.boardCategory !== undefined ? dto.boardCategory.trim() || null : undefined,
        isPinned: dto.isPinned,
        isPublished,
        publishedAt: publishTransition ? now : dto.isPublished === false ? null : undefined,
        scheduledAt:
          dto.scheduledAt !== undefined
            ? (scheduledAt ?? null)
            : publishTransition
              ? null
              : undefined,
        expiresAt: dto.expiresAt !== undefined ? (expiresAt ?? null) : undefined,
        targetGroups:
          dto.targetGroups !== undefined
            ? this.deduplicateStringArray(dto.targetGroups)
            : undefined,
        targetDepartmentIds:
          dto.targetDepartmentIds !== undefined ? targetDepartmentIds : undefined,
        targetLocationIds: dto.targetLocationIds !== undefined ? targetLocationIds : undefined,
        targetEmployeeIds: dto.targetEmployeeIds !== undefined ? targetEmployeeIds : undefined,
        mediaAttachments:
          dto.mediaAttachments !== undefined
            ? this.normalizeAttachmentJson(dto.mediaAttachments)
            : undefined,
        requiresAcknowledgement: dto.requiresAcknowledgement,
      },
    });

    const notificationDispatch = publishTransition
      ? await this.dispatchAnnouncementNotifications(announcement)
      : undefined;

    return {
      ...announcement,
      notificationDispatch,
    };
  }

  async setAnnouncementArchiveState(
    id: string,
    isArchived: boolean,
    actor?: CommunicationActorContext
  ) {
    const existing = await this.prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Announcement not found');
    }

    this.assertActorCompanyAccess(existing.companyId, actor);

    return this.prisma.announcement.update({
      where: { id },
      data: {
        isArchived,
        archivedAt: isArchived ? new Date() : null,
      },
    });
  }

  async markAnnouncementRead(id: string, actor: CommunicationActorContext) {
    const announcement = await this.ensureAnnouncementReadable(id, actor);
    const employeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required to mark announcements as read'
    );

    return this.prisma.announcementReadReceipt.upsert({
      where: {
        announcementId_employeeId: {
          announcementId: announcement.id,
          employeeId,
        },
      },
      update: {
        readAt: new Date(),
      },
      create: {
        announcementId: announcement.id,
        employeeId,
        readAt: new Date(),
      },
    });
  }

  async acknowledgeAnnouncement(
    id: string,
    dto: AcknowledgeAnnouncementDto,
    actor: CommunicationActorContext
  ) {
    const announcement = await this.ensureAnnouncementReadable(id, actor);
    if (!announcement.requiresAcknowledgement) {
      throw new BadRequestException('Announcement does not require acknowledgement');
    }

    const employeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required to acknowledge announcements'
    );
    const now = new Date();
    return this.prisma.$transaction(async tx => {
      await tx.announcementReadReceipt.upsert({
        where: {
          announcementId_employeeId: {
            announcementId: announcement.id,
            employeeId,
          },
        },
        update: {
          readAt: now,
        },
        create: {
          announcementId: announcement.id,
          employeeId,
          readAt: now,
        },
      });

      return tx.announcementAcknowledgement.upsert({
        where: {
          announcementId_employeeId: {
            announcementId: announcement.id,
            employeeId,
          },
        },
        update: {
          note: dto.note?.trim() || null,
          acknowledgedAt: now,
        },
        create: {
          announcementId: announcement.id,
          employeeId,
          note: dto.note?.trim() || null,
          acknowledgedAt: now,
        },
      });
    });
  }

  async getAnnouncementStats(id: string, actor?: CommunicationActorContext) {
    const announcement = await this.prisma.announcement.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            readReceipts: true,
            acknowledgements: true,
          },
        },
      },
    });
    if (!announcement) {
      throw new NotFoundException('Announcement not found');
    }

    this.assertActorCompanyAccess(announcement.companyId, actor);

    const audience = await this.resolveAnnouncementAudience(announcement);
    const totalAudience = audience.length;
    const readCount = announcement._count.readReceipts;
    const acknowledgementCount = announcement._count.acknowledgements;

    const pendingReads = Math.max(0, totalAudience - readCount);
    const pendingAcknowledgements = announcement.requiresAcknowledgement
      ? Math.max(0, totalAudience - acknowledgementCount)
      : 0;

    return {
      announcementId: announcement.id,
      totalAudience,
      readCount,
      acknowledgementCount,
      pendingReads,
      pendingAcknowledgements,
      readRate: totalAudience > 0 ? Math.round((readCount / totalAudience) * 1000) / 10 : 0,
      acknowledgementRate:
        announcement.requiresAcknowledgement && totalAudience > 0
          ? Math.round((acknowledgementCount / totalAudience) * 1000) / 10
          : 0,
    };
  }

  async publishDueAnnouncements() {
    const now = new Date();
    const dueAnnouncements = await this.prisma.announcement.findMany({
      where: {
        isPublished: false,
        isArchived: false,
        scheduledAt: {
          lte: now,
        },
      },
    });

    const processedIds: string[] = [];
    for (const announcement of dueAnnouncements) {
      const published = await this.prisma.announcement.update({
        where: { id: announcement.id },
        data: {
          isPublished: true,
          publishedAt: now,
          scheduledAt: null,
        },
      });
      await this.dispatchAnnouncementNotifications(published);
      processedIds.push(published.id);
    }

    return {
      processedCount: processedIds.length,
      processedIds,
    };
  }

  async createNewsletterTemplate(
    dto: CreateNewsletterTemplateDto,
    actor?: CommunicationActorContext
  ) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const createdByEmployeeId = this.resolveActorEmployeeId(dto.createdByEmployeeId, actor);

    return this.prisma.newsletterTemplate.create({
      data: {
        companyId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        subjectTemplate: dto.subjectTemplate.trim(),
        contentTemplate: dto.contentTemplate.trim(),
        isActive: dto.isActive ?? true,
        createdByEmployeeId,
      },
    });
  }

  async findNewsletterTemplates(
    companyId: string,
    isActive?: boolean,
    search?: string,
    actor?: CommunicationActorContext
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const where: Prisma.NewsletterTemplateWhereInput = {
      companyId: resolvedCompanyId,
      ...(isActive !== undefined ? { isActive } : {}),
    };

    const searchValue = (search || '').trim();
    if (searchValue) {
      where.OR = [
        { name: { contains: searchValue, mode: 'insensitive' } },
        { description: { contains: searchValue, mode: 'insensitive' } },
        { subjectTemplate: { contains: searchValue, mode: 'insensitive' } },
      ];
    }

    return this.prisma.newsletterTemplate.findMany({
      where,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async updateNewsletterTemplate(
    id: string,
    dto: UpdateNewsletterTemplateDto,
    actor?: CommunicationActorContext
  ) {
    const template = await this.prisma.newsletterTemplate.findUnique({ where: { id } });
    if (!template) {
      throw new NotFoundException('Newsletter template not found');
    }

    this.assertActorCompanyAccess(template.companyId, actor);
    if (dto.companyId && dto.companyId !== template.companyId) {
      throw new BadRequestException('companyId cannot be changed');
    }

    return this.prisma.newsletterTemplate.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description !== undefined ? dto.description.trim() || null : undefined,
        subjectTemplate: dto.subjectTemplate?.trim(),
        contentTemplate: dto.contentTemplate?.trim(),
        isActive: dto.isActive,
      },
    });
  }

  async createNewsletter(dto: CreateNewsletterDto, actor?: CommunicationActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const createdByEmployeeId = this.resolveActorEmployeeId(dto.createdByEmployeeId, actor);
    const scheduledAt = this.parseDateString(dto.scheduledAt, 'scheduledAt');
    const requestedStatus = dto.status ?? NewsletterStatus.DRAFT;

    const template = dto.templateId
      ? await this.prisma.newsletterTemplate.findFirst({
          where: {
            id: dto.templateId,
            companyId,
            isActive: true,
          },
        })
      : null;

    if (dto.templateId && !template) {
      throw new BadRequestException('Newsletter template not found or inactive');
    }

    // Sanitize on write: newsletter content is later emailed as raw HTML
    // (distributeNewsletterInternal), so any stored markup would be delivered as
    // live HTML to every recipient. Strip/escape it here so the persisted and
    // emailed values are both safe.
    const subject = this.sanitizeContent(dto.subject || template?.subjectTemplate || '');
    const content = this.sanitizeContent(dto.content || template?.contentTemplate || '');
    if (!subject || !content) {
      throw new BadRequestException(
        'Newsletter subject and content are required (or provide a template with defaults)'
      );
    }
    if (requestedStatus === NewsletterStatus.SCHEDULED && !scheduledAt) {
      throw new BadRequestException('scheduledAt is required for SCHEDULED newsletters');
    }

    const now = new Date();
    const shouldDistributeImmediately =
      requestedStatus === NewsletterStatus.SENT ||
      (requestedStatus === NewsletterStatus.SCHEDULED && !!scheduledAt && scheduledAt <= now);

    const newsletter = await this.prisma.newsletter.create({
      data: {
        companyId,
        title: dto.title.trim(),
        subject,
        content,
        status: shouldDistributeImmediately ? NewsletterStatus.DRAFT : requestedStatus,
        templateId: template?.id,
        scheduledAt: scheduledAt ?? undefined,
        recipientGroups: this.deduplicateStringArray(dto.recipientGroups),
        recipientDepartmentIds: this.deduplicateStringArray(dto.recipientDepartmentIds),
        recipientLocationIds: this.deduplicateStringArray(dto.recipientLocationIds),
        recipientEmployeeIds: this.deduplicateStringArray(dto.recipientEmployeeIds),
        createdByEmployeeId,
      },
      include: {
        template: true,
      },
    });

    const distribution = shouldDistributeImmediately
      ? await this.distributeNewsletter(newsletter.id, actor)
      : undefined;

    return {
      ...newsletter,
      distribution,
    };
  }

  async findNewsletters(
    companyId: string,
    status?: NewsletterStatus,
    search?: string,
    actor?: CommunicationActorContext
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const restrictToActorAudience = this.shouldRestrictNewsletterAudience(actor);

    if (restrictToActorAudience && status && status !== NewsletterStatus.SENT) {
      return [];
    }

    const where: Prisma.NewsletterWhereInput = {
      companyId: resolvedCompanyId,
      status: restrictToActorAudience ? NewsletterStatus.SENT : status,
    };

    const searchValue = (search || '').trim();
    if (searchValue) {
      where.OR = [
        { title: { contains: searchValue, mode: 'insensitive' } },
        { subject: { contains: searchValue, mode: 'insensitive' } },
        { content: { contains: searchValue, mode: 'insensitive' } },
      ];
    }

    const newsletters = await this.prisma.newsletter.findMany({
      where,
      include: {
        template: true,
        _count: {
          select: {
            deliveries: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!restrictToActorAudience) {
      return newsletters;
    }

    const employee = await this.getActorEmployeeProfileOrThrow(actor, resolvedCompanyId);
    return newsletters.filter(newsletter =>
      this.isEmployeeInTargetAudience(employee, {
        targetGroups: newsletter.recipientGroups,
        targetDepartmentIds: newsletter.recipientDepartmentIds,
        targetLocationIds: newsletter.recipientLocationIds,
        targetEmployeeIds: newsletter.recipientEmployeeIds,
      })
    );
  }

  async updateNewsletter(id: string, dto: UpdateNewsletterDto, actor?: CommunicationActorContext) {
    const existing = await this.prisma.newsletter.findUnique({
      where: { id },
      include: { template: true },
    });
    if (!existing) {
      throw new NotFoundException('Newsletter not found');
    }

    this.assertActorCompanyAccess(existing.companyId, actor);
    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed');
    }

    const scheduledAt =
      dto.scheduledAt !== undefined
        ? this.parseDateString(dto.scheduledAt, 'scheduledAt')
        : existing.scheduledAt;
    const nextStatus = dto.status ?? existing.status;

    const template =
      dto.templateId !== undefined
        ? dto.templateId
          ? await this.prisma.newsletterTemplate.findFirst({
              where: {
                id: dto.templateId,
                companyId: existing.companyId,
                isActive: true,
              },
            })
          : null
        : existing.template;
    if (dto.templateId && !template) {
      throw new BadRequestException('Newsletter template not found or inactive');
    }

    // Sanitize on write: newsletter content is emailed as raw HTML on
    // distribution, so strip/escape any markup before persisting.
    const subject = this.sanitizeContent(dto.subject ?? template?.subjectTemplate ?? existing.subject);
    const content = this.sanitizeContent(dto.content ?? template?.contentTemplate ?? existing.content);
    if (!subject || !content) {
      throw new BadRequestException(
        'Newsletter subject and content are required (or provide a template with defaults)'
      );
    }
    if (nextStatus === NewsletterStatus.SCHEDULED && !scheduledAt) {
      throw new BadRequestException('scheduledAt is required for SCHEDULED newsletters');
    }

    const now = new Date();
    const shouldDistributeImmediately =
      (nextStatus === NewsletterStatus.SENT && existing.status !== NewsletterStatus.SENT) ||
      (nextStatus === NewsletterStatus.SCHEDULED &&
        existing.status !== NewsletterStatus.SENT &&
        !!scheduledAt &&
        scheduledAt <= now);

    const newsletter = await this.prisma.newsletter.update({
      where: { id },
      data: {
        title: dto.title?.trim(),
        subject,
        content,
        templateId: dto.templateId !== undefined ? (template?.id ?? null) : undefined,
        status: shouldDistributeImmediately ? NewsletterStatus.DRAFT : nextStatus,
        scheduledAt:
          dto.scheduledAt !== undefined
            ? (scheduledAt ?? null)
            : shouldDistributeImmediately
              ? null
              : undefined,
        recipientGroups:
          dto.recipientGroups !== undefined
            ? this.deduplicateStringArray(dto.recipientGroups)
            : undefined,
        recipientDepartmentIds:
          dto.recipientDepartmentIds !== undefined
            ? this.deduplicateStringArray(dto.recipientDepartmentIds)
            : undefined,
        recipientLocationIds:
          dto.recipientLocationIds !== undefined
            ? this.deduplicateStringArray(dto.recipientLocationIds)
            : undefined,
        recipientEmployeeIds:
          dto.recipientEmployeeIds !== undefined
            ? this.deduplicateStringArray(dto.recipientEmployeeIds)
            : undefined,
      },
      include: {
        template: true,
      },
    });

    const distribution = shouldDistributeImmediately
      ? await this.distributeNewsletter(newsletter.id, actor)
      : undefined;

    return {
      ...newsletter,
      distribution,
    };
  }

  async distributeNewsletter(
    id: string,
    actor?: CommunicationActorContext,
    options?: { resend?: boolean }
  ) {
    const newsletter = await this.prisma.newsletter.findUnique({
      where: { id },
      include: {
        template: true,
      },
    });
    if (!newsletter) {
      throw new NotFoundException('Newsletter not found');
    }

    this.assertActorCompanyAccess(newsletter.companyId, actor);

    if (newsletter.status === NewsletterStatus.SENT && options?.resend !== true) {
      throw new BadRequestException(
        'Newsletter has already been distributed. Pass resend=true to re-send it.'
      );
    }

    const summary = await this.distributeNewsletterInternal(newsletter);
    const updated = await this.prisma.newsletter.findUnique({
      where: { id },
      include: {
        template: true,
      },
    });

    return {
      newsletter: updated,
      distribution: summary,
    };
  }

  async distributeDueNewsletters() {
    const dueNewsletters = await this.prisma.newsletter.findMany({
      where: {
        status: NewsletterStatus.SCHEDULED,
        scheduledAt: {
          lte: new Date(),
        },
      },
      include: {
        template: true,
      },
    });

    const processed: Array<{ newsletterId: string; sent: number; failed: number }> = [];
    for (const newsletter of dueNewsletters) {
      const summary = await this.distributeNewsletterInternal(newsletter);
      processed.push({
        newsletterId: newsletter.id,
        sent: summary.sent,
        failed: summary.failed,
      });
    }

    return {
      processedCount: processed.length,
      processed,
    };
  }

  async markNewsletterOpened(
    id: string,
    _dto: MarkNewsletterOpenDto,
    actor: CommunicationActorContext
  ) {
    const newsletter = await this.prisma.newsletter.findUnique({ where: { id } });
    if (!newsletter) {
      throw new NotFoundException('Newsletter not found');
    }
    if (newsletter.status !== NewsletterStatus.SENT) {
      throw new BadRequestException('Newsletter is not currently openable');
    }

    this.assertActorCompanyAccess(newsletter.companyId, actor);

    const employee = await this.getActorEmployeeProfileOrThrow(actor, newsletter.companyId);
    const recipientEmails = Array.from(
      new Set(
        [employee.workEmail, employee.personalEmail]
          .map(value =>
            String(value || '')
              .trim()
              .toLowerCase()
          )
          .filter(Boolean)
      )
    );
    if (recipientEmails.length === 0) {
      throw new BadRequestException('Your employee profile does not have a valid email address');
    }

    const delivery = await this.prisma.newsletterDelivery.findFirst({
      where: {
        newsletterId: id,
        companyId: newsletter.companyId,
        OR: [{ employeeId: employee.id }, { recipientEmail: { in: recipientEmails } }],
      },
    });

    if (!delivery) {
      throw new NotFoundException('Newsletter delivery not found for the current user');
    }
    if (
      delivery.status !== NewsletterDeliveryStatus.SENT &&
      delivery.status !== NewsletterDeliveryStatus.OPENED
    ) {
      throw new BadRequestException('Newsletter delivery has not been sent successfully yet');
    }

    const updated = await this.prisma.newsletterDelivery.update({
      where: { id: delivery.id },
      data: {
        employeeId: employee.id,
        status: NewsletterDeliveryStatus.OPENED,
        openedAt: new Date(),
      },
    });

    await this.refreshNewsletterAnalyticsSnapshot(id);
    return updated;
  }

  async getNewsletterAnalytics(id: string, actor?: CommunicationActorContext) {
    const newsletter = await this.prisma.newsletter.findUnique({
      where: { id },
      include: {
        deliveries: true,
        template: true,
      },
    });
    if (!newsletter) {
      throw new NotFoundException('Newsletter not found');
    }

    this.assertActorCompanyAccess(newsletter.companyId, actor);

    const audience = await this.resolveNewsletterRecipients(newsletter);
    const audienceCount = audience.length;
    const sentCount = newsletter.deliveries.filter(
      item =>
        item.status === NewsletterDeliveryStatus.SENT ||
        item.status === NewsletterDeliveryStatus.OPENED
    ).length;
    const failedCount = newsletter.deliveries.filter(
      item => item.status === NewsletterDeliveryStatus.FAILED
    ).length;
    const openedCount = newsletter.deliveries.filter(
      item => item.status === NewsletterDeliveryStatus.OPENED
    ).length;
    const pendingCount = Math.max(0, audienceCount - sentCount - failedCount);

    return {
      newsletterId: newsletter.id,
      status: newsletter.status,
      audienceCount,
      sentCount,
      failedCount,
      openedCount,
      pendingCount,
      deliveryRate: audienceCount > 0 ? Math.round((sentCount / audienceCount) * 1000) / 10 : 0,
      openRate: sentCount > 0 ? Math.round((openedCount / sentCount) * 1000) / 10 : 0,
      lastDistributionAt: newsletter.lastDistributionAt,
      sentAt: newsletter.sentAt,
    };
  }

  async createThread(dto: CreateThreadDto, actor: CommunicationActorContext) {
    const companyId = this.resolveWriteCompanyId(dto.companyId, actor);
    const createdByEmployeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required to create message threads'
    );
    const threadType = dto.threadType ?? MessageThreadType.GROUP;
    const participantEmployeeIds = this.deduplicateStringArray([
      ...(dto.participantEmployeeIds ?? []),
      createdByEmployeeId,
    ]);

    if (threadType === MessageThreadType.DIRECT && participantEmployeeIds.length !== 2) {
      throw new BadRequestException('DIRECT conversations require exactly two participants');
    }
    if (threadType === MessageThreadType.GROUP && participantEmployeeIds.length < 2) {
      throw new BadRequestException('GROUP conversations require at least two participants');
    }

    const participants = await this.prisma.employee.findMany({
      where: {
        companyId,
        isActive: true,
        id: { in: participantEmployeeIds },
      },
      select: {
        id: true,
      },
    });

    if (participants.length !== participantEmployeeIds.length) {
      throw new BadRequestException(
        'One or more participants are invalid or belong to another company'
      );
    }

    const visibility =
      dto.visibility ??
      (threadType === MessageThreadType.DIRECT
        ? ThreadVisibility.PRIVATE
        : threadType === MessageThreadType.CHANNEL
          ? ThreadVisibility.COMPANY
          : ThreadVisibility.TEAM);

    return this.prisma.messageThread.create({
      data: {
        companyId,
        subject: dto.subject?.trim() || null,
        visibility,
        threadType,
        participantEmployeeIds,
        createdByEmployeeId,
      },
    });
  }

  async findThreads(
    companyId: string,
    actor: CommunicationActorContext,
    search?: string,
    participantEmployeeId?: string
  ) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const where: Prisma.MessageThreadWhereInput = {
      companyId: resolvedCompanyId,
      isArchived: false,
    };

    const andClauses: Prisma.MessageThreadWhereInput[] = [this.buildThreadAccessCondition(actor)];

    const participantFilter = (participantEmployeeId || '').trim();
    if (participantFilter) {
      andClauses.push({ participantEmployeeIds: { has: participantFilter } });
    }

    const searchValue = (search || '').trim();
    if (searchValue) {
      andClauses.push({
        OR: [
          { subject: { contains: searchValue, mode: 'insensitive' } },
          {
            messages: {
              some: {
                content: { contains: searchValue, mode: 'insensitive' },
              },
            },
          },
        ],
      });
    }

    where.AND = andClauses;

    return this.prisma.messageThread.findMany({
      where,
      include: {
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async searchThreads(
    companyId: string,
    query: string,
    actor: CommunicationActorContext,
    participantEmployeeId?: string
  ) {
    const searchValue = query.trim();
    if (!searchValue) {
      return [];
    }
    return this.findThreads(companyId, actor, searchValue, participantEmployeeId);
  }

  async addMessage(
    threadId: string,
    dto: CreateThreadMessageDto,
    actor: CommunicationActorContext
  ) {
    const thread = await this.ensureThreadAccessible(threadId, actor);
    const senderEmployeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required to send thread messages'
    );
    const content = dto.content?.trim() || null;
    const attachments = this.normalizeAttachmentJson(dto.attachments);
    const hasAttachments = Array.isArray(dto.attachments) && dto.attachments.length > 0;

    if (!content && !hasAttachments) {
      throw new BadRequestException('Either content or at least one attachment is required');
    }

    const now = new Date();
    return this.prisma.$transaction(async tx => {
      const message = await tx.threadMessage.create({
        data: {
          threadId,
          companyId: thread.companyId,
          senderEmployeeId,
          content,
          attachments,
        },
      });

      await tx.messageThread.update({
        where: { id: threadId },
        data: {
          updatedAt: now,
        },
      });

      return message;
    });
  }

  async findThreadMessages(
    threadId: string,
    actor: CommunicationActorContext,
    query?: string,
    pagination?: { limit?: number; offset?: number }
  ) {
    const thread = await this.ensureThreadAccessible(threadId, actor);
    const where: Prisma.ThreadMessageWhereInput = {
      threadId,
      companyId: thread.companyId,
      ...(query?.trim() ? { content: { contains: query.trim(), mode: 'insensitive' } } : {}),
    };

    const take = this.clampThreadMessageLimit(pagination?.limit);
    const skip =
      pagination?.offset !== undefined && Number.isFinite(pagination.offset)
        ? Math.max(0, Math.trunc(pagination.offset))
        : 0;

    // Fetch the most recent page (descending) so newly added messages are always
    // returned, then present them in chronological (ascending) order for the UI.
    const messages = await this.prisma.threadMessage.findMany({
      where,
      include: {
        senderEmployee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take,
      skip,
    });

    return messages.reverse();
  }

  private clampThreadMessageLimit(limit?: number): number {
    const DEFAULT_LIMIT = 50;
    const MAX_LIMIT = 100;
    if (limit === undefined || !Number.isFinite(limit)) {
      return DEFAULT_LIMIT;
    }
    const normalized = Math.trunc(limit);
    if (normalized <= 0) {
      return DEFAULT_LIMIT;
    }
    return Math.min(normalized, MAX_LIMIT);
  }

  async searchMessages(
    companyId: string,
    query: string,
    actor: CommunicationActorContext,
    threadId?: string,
    participantEmployeeId?: string
  ) {
    const searchValue = query.trim();
    if (!searchValue) {
      return [];
    }

    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    if (threadId) {
      await this.ensureThreadAccessible(threadId, actor);
    }

    const participantFilter = (participantEmployeeId || '').trim();
    const where: Prisma.ThreadMessageWhereInput = {
      companyId: resolvedCompanyId,
      content: { contains: searchValue, mode: 'insensitive' },
      ...(threadId ? { threadId } : {}),
      thread: {
        companyId: resolvedCompanyId,
        isArchived: false,
        ...this.buildThreadAccessCondition(actor),
        ...(participantFilter ? { participantEmployeeIds: { has: participantFilter } } : {}),
      },
    };

    return this.prisma.threadMessage.findMany({
      where,
      include: {
        thread: {
          select: {
            id: true,
            subject: true,
            visibility: true,
            threadType: true,
          },
        },
        senderEmployee: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async getDashboard(companyId: string, actor?: CommunicationActorContext) {
    const resolvedCompanyId = this.resolveReadCompanyId(companyId, actor);
    const [
      totalAnnouncements,
      publishedAnnouncements,
      archivedAnnouncements,
      totalNewsletters,
      sentNewsletters,
      activeThreads,
      totalMessages,
      mandatoryAnnouncements,
    ] = await Promise.all([
      this.prisma.announcement.count({ where: { companyId: resolvedCompanyId } }),
      this.prisma.announcement.count({
        where: { companyId: resolvedCompanyId, isPublished: true },
      }),
      this.prisma.announcement.count({ where: { companyId: resolvedCompanyId, isArchived: true } }),
      this.prisma.newsletter.count({ where: { companyId: resolvedCompanyId } }),
      this.prisma.newsletter.count({
        where: { companyId: resolvedCompanyId, status: NewsletterStatus.SENT },
      }),
      this.prisma.messageThread.count({
        where: { companyId: resolvedCompanyId, isArchived: false },
      }),
      this.prisma.threadMessage.count({ where: { companyId: resolvedCompanyId } }),
      this.prisma.announcement.findMany({
        where: {
          companyId: resolvedCompanyId,
          isPublished: true,
          isArchived: false,
          requiresAcknowledgement: true,
        },
      }),
    ]);

    const pendingAcknowledgements = await this.computePendingAcknowledgements(
      resolvedCompanyId,
      mandatoryAnnouncements
    );

    return {
      totalAnnouncements,
      publishedAnnouncements,
      archivedAnnouncements,
      pendingAcknowledgements,
      totalNewsletters,
      sentNewsletters,
      activeThreads,
      totalMessages,
    };
  }

  private async computePendingAcknowledgements(
    companyId: string,
    mandatoryAnnouncements: Array<
      Pick<
        Announcement,
        | 'id'
        | 'companyId'
        | 'targetGroups'
        | 'targetDepartmentIds'
        | 'targetLocationIds'
        | 'targetEmployeeIds'
      >
    >
  ): Promise<number> {
    if (mandatoryAnnouncements.length === 0) {
      return 0;
    }

    // Batch all acknowledgement counts into a single groupBy instead of one
    // count() query per announcement.
    const acknowledgementGroups = await this.prisma.announcementAcknowledgement.groupBy({
      by: ['announcementId'],
      where: {
        announcementId: { in: mandatoryAnnouncements.map(announcement => announcement.id) },
      },
      _count: { _all: true },
    });
    const acknowledgedCountByAnnouncement = new Map<string, number>();
    for (const group of acknowledgementGroups) {
      acknowledgedCountByAnnouncement.set(group.announcementId, group._count._all);
    }

    // Reuse a single company-wide active-employee count for COMPANY-scoped
    // announcements instead of re-scanning all employees per announcement.
    const hasCompanyWideAnnouncement = mandatoryAnnouncements.some(announcement =>
      this.isCompanyWideAudience(announcement)
    );
    let companyWideAudienceSize = 0;
    if (hasCompanyWideAnnouncement) {
      companyWideAudienceSize = await this.prisma.employee.count({
        where: { companyId, isActive: true },
      });
    }

    let pendingAcknowledgements = 0;
    for (const announcement of mandatoryAnnouncements) {
      const audienceSize = this.isCompanyWideAudience(announcement)
        ? companyWideAudienceSize
        : (await this.resolveAnnouncementAudience(announcement)).length;
      const acknowledgedCount = acknowledgedCountByAnnouncement.get(announcement.id) ?? 0;
      pendingAcknowledgements += Math.max(0, audienceSize - acknowledgedCount);
    }

    return pendingAcknowledgements;
  }

  private isCompanyWideAudience(
    announcement: Pick<
      Announcement,
      'targetGroups' | 'targetDepartmentIds' | 'targetLocationIds' | 'targetEmployeeIds'
    >
  ): boolean {
    const hasExplicitTargets =
      this.deduplicateStringArray(announcement.targetDepartmentIds).length > 0 ||
      this.deduplicateStringArray(announcement.targetLocationIds).length > 0 ||
      this.deduplicateStringArray(announcement.targetEmployeeIds).length > 0;
    if (hasExplicitTargets) {
      return false;
    }

    const normalizedGroups = this.deduplicateStringArray(announcement.targetGroups).map(value =>
      value.toUpperCase()
    );
    // No groups, or a group set that includes the all-employees marker, resolves
    // to the entire active company audience.
    return normalizedGroups.length === 0 || normalizedGroups.includes('ALL');
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async processScheduledCommunication() {
    if (!shouldRunBackgroundJob(this.logger, 'processScheduledCommunication')) {
      return;
    }
    await this.distributedJobLockService.runExclusive(
      'processScheduledCommunication',
      async () => {
        try {
          await Promise.all([this.publishDueAnnouncements(), this.distributeDueNewsletters()]);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.error(`Scheduled communication run failed: ${message}`);
        }
      },
      15 * 60 * 1000
    );
  }

  private parseDateString(value: string | undefined, fieldName: string): Date | undefined {
    if (!value) {
      return undefined;
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${fieldName} must be a valid ISO date string`);
    }
    return parsed;
  }

  private deduplicateStringArray(values?: string[]): string[] {
    return Array.from(
      new Set((values || []).map(value => String(value || '').trim()).filter(Boolean))
    );
  }

  private normalizeAttachmentJson(
    attachments:
      | Array<{
          fileName?: string;
          fileUrl?: string;
          mimeType?: string;
          fileType?: string;
          fileSizeBytes?: number;
        }>
      | undefined
  ): Prisma.InputJsonValue | undefined {
    if (!attachments || attachments.length === 0) {
      return undefined;
    }
    return attachments
      .map(item => ({
        fileName: String(item.fileName || '').trim(),
        fileUrl: String(item.fileUrl || '').trim(),
        ...(item.mimeType ? { mimeType: String(item.mimeType) } : {}),
        ...(item.fileType ? { fileType: String(item.fileType) } : {}),
        ...(item.fileSizeBytes !== undefined ? { fileSizeBytes: Number(item.fileSizeBytes) } : {}),
      }))
      .filter(item => item.fileName && item.fileUrl) as Prisma.InputJsonValue;
  }

  private resolveAudienceScope(
    explicitScope: AnnouncementAudienceScope | undefined,
    targetDepartmentIds: string[],
    targetLocationIds: string[],
    targetEmployeeIds: string[],
    fallbackScope: AnnouncementAudienceScope = AnnouncementAudienceScope.COMPANY
  ): AnnouncementAudienceScope {
    if (explicitScope) {
      return explicitScope;
    }
    if (targetEmployeeIds.length > 0) {
      return AnnouncementAudienceScope.CUSTOM;
    }
    if (targetDepartmentIds.length > 0 && targetLocationIds.length === 0) {
      return AnnouncementAudienceScope.DEPARTMENT;
    }
    if (targetLocationIds.length > 0 && targetDepartmentIds.length === 0) {
      return AnnouncementAudienceScope.LOCATION;
    }
    if (targetDepartmentIds.length > 0 || targetLocationIds.length > 0) {
      return AnnouncementAudienceScope.CUSTOM;
    }
    return fallbackScope;
  }

  private async ensureAnnouncementReadable(id: string, actor?: CommunicationActorContext) {
    const announcement = await this.prisma.announcement.findUnique({ where: { id } });
    if (!announcement) {
      throw new NotFoundException('Announcement not found');
    }

    this.assertActorCompanyAccess(announcement.companyId, actor);
    if (
      !announcement.isPublished ||
      announcement.isArchived ||
      this.isAnnouncementExpired(announcement)
    ) {
      throw new BadRequestException('Announcement is not currently readable');
    }

    if (!actor) {
      return announcement;
    }

    const employee = await this.getActorEmployeeProfileOrThrow(actor, announcement.companyId);
    if (!this.isAnnouncementVisibleToEmployee(announcement, employee)) {
      throw new ForbiddenException('You do not have access to this announcement');
    }

    return announcement;
  }

  private async resolveAnnouncementAudience(
    announcement: Pick<
      Announcement,
      | 'companyId'
      | 'targetGroups'
      | 'targetDepartmentIds'
      | 'targetLocationIds'
      | 'targetEmployeeIds'
    >
  ) {
    return this.getAudienceEmployees({
      companyId: announcement.companyId,
      targetGroups: announcement.targetGroups,
      targetDepartmentIds: announcement.targetDepartmentIds,
      targetLocationIds: announcement.targetLocationIds,
      targetEmployeeIds: announcement.targetEmployeeIds,
    });
  }

  private async resolveNewsletterRecipients(
    newsletter: Pick<
      Newsletter,
      | 'companyId'
      | 'recipientGroups'
      | 'recipientDepartmentIds'
      | 'recipientLocationIds'
      | 'recipientEmployeeIds'
    >
  ): Promise<NewsletterRecipient[]> {
    const audience = await this.getAudienceEmployees({
      companyId: newsletter.companyId,
      targetGroups: newsletter.recipientGroups,
      targetDepartmentIds: newsletter.recipientDepartmentIds,
      targetLocationIds: newsletter.recipientLocationIds,
      targetEmployeeIds: newsletter.recipientEmployeeIds,
    });

    const dedupedRecipients = new Map<string, NewsletterRecipient>();
    for (const employee of audience) {
      const email = (employee.workEmail || employee.personalEmail || '').trim().toLowerCase();
      if (!email) {
        continue;
      }
      if (!dedupedRecipients.has(email)) {
        dedupedRecipients.set(email, {
          employeeId: employee.id,
          email,
        });
      }
    }

    return Array.from(dedupedRecipients.values());
  }

  private async getAudienceEmployees(params: {
    companyId: string;
    targetGroups?: string[];
    targetDepartmentIds?: string[];
    targetLocationIds?: string[];
    targetEmployeeIds?: string[];
  }): Promise<AudienceEmployee[]> {
    const targetDepartmentIds = this.deduplicateStringArray(params.targetDepartmentIds);
    const targetLocationIds = this.deduplicateStringArray(params.targetLocationIds);
    const targetEmployeeIds = this.deduplicateStringArray(params.targetEmployeeIds);
    const normalizedGroups = new Set(
      this.deduplicateStringArray(params.targetGroups).map(value => value.toUpperCase())
    );

    const where: Prisma.EmployeeWhereInput = {
      companyId: params.companyId,
      isActive: true,
    };

    const explicitAudienceClauses: Prisma.EmployeeWhereInput[] = [];
    if (targetEmployeeIds.length > 0) {
      explicitAudienceClauses.push({ id: { in: targetEmployeeIds } });
    }
    if (targetDepartmentIds.length > 0) {
      explicitAudienceClauses.push({ departmentId: { in: targetDepartmentIds } });
    }
    if (targetLocationIds.length > 0) {
      explicitAudienceClauses.push({ locationId: { in: targetLocationIds } });
    }
    if (explicitAudienceClauses.length > 0) {
      where.AND = [{ OR: explicitAudienceClauses }];
    }

    const employees = await this.prisma.employee.findMany({
      where,
      select: {
        id: true,
        companyId: true,
        departmentId: true,
        locationId: true,
        workEmail: true,
        personalEmail: true,
        mobileWork: true,
        employmentType: true,
        employmentStatus: true,
        businessUnit: true,
        businessUnitRef: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        department: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        location: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        user: {
          select: {
            mobilePushTokens: {
              where: {
                isActive: true,
              },
              select: {
                token: true,
                provider: true,
              },
            },
          },
        },
      },
    });

    if (normalizedGroups.size === 0 || normalizedGroups.has('ALL')) {
      return employees as AudienceEmployee[];
    }

    return (employees as AudienceEmployee[]).filter(employee =>
      this.matchesTargetGroups(normalizedGroups, employee)
    );
  }

  private async dispatchAnnouncementNotifications(
    announcement: Announcement
  ): Promise<DispatchSummary> {
    const audience = await this.resolveAnnouncementAudience(announcement);
    const emailRecipients = Array.from(
      new Set(
        audience
          .map(employee =>
            (employee.workEmail || employee.personalEmail || '').trim().toLowerCase()
          )
          .filter(Boolean)
      )
    );
    const smsRecipients = Array.from(
      new Set(audience.map(employee => (employee.mobileWork || '').trim()).filter(Boolean))
    );
    const pushRecipients = Array.from(
      new Set(
        audience
          .flatMap(employee => employee.user?.mobilePushTokens || [])
          .map(token => token.token)
          .filter(Boolean)
      )
    );

    const notificationDispatch = await this.notificationsService.sendSystemNotification({
      subject: `Announcement: ${announcement.title}`,
      message: announcement.content,
      emailRecipients,
      smsRecipients,
      pushRecipients,
      companyId: announcement.companyId,
      channels: ['EMAIL', 'SMS', 'PUSH'],
      // General announcement: Bcc batches keep the audience hidden from each other.
      deliveryMode: 'BULK',
      context: {
        announcementId: announcement.id,
        type: announcement.type,
      },
    });

    await this.prisma.announcement.update({
      where: { id: announcement.id },
      data: {
        notificationSentAt: new Date(),
      },
    });

    return {
      audienceSize: audience.length,
      emailSent: notificationDispatch.emailSent,
      smsSent: notificationDispatch.smsSent,
      pushSent: notificationDispatch.pushSent,
      errors: notificationDispatch.errors,
    };
  }

  private async distributeNewsletterInternal(newsletter: Newsletter) {
    const recipients = await this.resolveNewsletterRecipients(newsletter);
    const distributionStartedAt = new Date();
    const errors: string[] = [];
    let sent = 0;
    let failed = 0;

    // Newsletter distribution runs inside the per-request RLS transaction (default 5s
    // Prisma timeout). Synchronous per-recipient SMTP is slow network I/O and, for any
    // non-trivial audience, blows that timeout -> the transaction closes mid-loop, the next
    // write throws, and the whole distribution 500s (and never flips the newsletter to SENT).
    // When the durable outbox is enabled, enqueue each email instead (a fast DB insert); the
    // scheduler worker performs the actual SMTP out-of-band. Falls back to synchronous send
    // only when the queue is disabled (small/test setups).
    const useQueue = this.emailService.isQueueEnabled();

    for (const recipient of recipients) {
      if (useQueue) {
        try {
          const jobId = await this.emailService.queueEmail(
            {
              to: recipient.email,
              subject: newsletter.subject,
              html: newsletter.content,
              text: this.stripHtml(newsletter.content),
            },
            newsletter.companyId
          );
          sent += 1;
          await this.prisma.newsletterDelivery.upsert({
            where: {
              newsletterId_recipientEmail: {
                newsletterId: newsletter.id,
                recipientEmail: recipient.email,
              },
            },
            update: {
              employeeId: recipient.employeeId,
              status: NewsletterDeliveryStatus.PENDING,
              sentAt: distributionStartedAt,
              failureReason: null,
              providerMessageId: jobId || null,
            },
            create: {
              newsletterId: newsletter.id,
              companyId: newsletter.companyId,
              employeeId: recipient.employeeId,
              recipientEmail: recipient.email,
              status: NewsletterDeliveryStatus.PENDING,
              sentAt: distributionStartedAt,
              providerMessageId: jobId || null,
            },
          });
        } catch (error) {
          failed += 1;
          const failureMessage =
            error instanceof Error ? error.message : 'Failed to queue newsletter email';
          errors.push(`${recipient.email}: ${failureMessage}`);
          await this.prisma.newsletterDelivery.upsert({
            where: {
              newsletterId_recipientEmail: {
                newsletterId: newsletter.id,
                recipientEmail: recipient.email,
              },
            },
            update: {
              employeeId: recipient.employeeId,
              status: NewsletterDeliveryStatus.FAILED,
              failureReason: failureMessage,
            },
            create: {
              newsletterId: newsletter.id,
              companyId: newsletter.companyId,
              employeeId: recipient.employeeId,
              recipientEmail: recipient.email,
              status: NewsletterDeliveryStatus.FAILED,
              failureReason: failureMessage,
            },
          });
        }
        continue;
      }

      const result = await this.emailService.sendEmail({
        to: recipient.email,
        subject: newsletter.subject,
        html: newsletter.content,
        text: this.stripHtml(newsletter.content),
      });

      if (result.success) {
        sent += 1;
        await this.prisma.newsletterDelivery.upsert({
          where: {
            newsletterId_recipientEmail: {
              newsletterId: newsletter.id,
              recipientEmail: recipient.email,
            },
          },
          update: {
            employeeId: recipient.employeeId,
            status: NewsletterDeliveryStatus.SENT,
            sentAt: distributionStartedAt,
            failureReason: null,
            providerMessageId: result.messageId || null,
          },
          create: {
            newsletterId: newsletter.id,
            companyId: newsletter.companyId,
            employeeId: recipient.employeeId,
            recipientEmail: recipient.email,
            status: NewsletterDeliveryStatus.SENT,
            sentAt: distributionStartedAt,
            providerMessageId: result.messageId || null,
          },
        });
      } else {
        failed += 1;
        const failureMessage = result.error || 'Unknown email provider error';
        errors.push(`${recipient.email}: ${failureMessage}`);
        await this.prisma.newsletterDelivery.upsert({
          where: {
            newsletterId_recipientEmail: {
              newsletterId: newsletter.id,
              recipientEmail: recipient.email,
            },
          },
          update: {
            employeeId: recipient.employeeId,
            status: NewsletterDeliveryStatus.FAILED,
            failureReason: failureMessage,
          },
          create: {
            newsletterId: newsletter.id,
            companyId: newsletter.companyId,
            employeeId: recipient.employeeId,
            recipientEmail: recipient.email,
            status: NewsletterDeliveryStatus.FAILED,
            failureReason: failureMessage,
          },
        });
      }
    }

    const audienceCount = recipients.length;
    const pendingCount = Math.max(0, audienceCount - sent - failed);
    const previousSnapshot = this.readAnalyticsSnapshot(newsletter.analyticsSnapshot);
    const preservedOpenedCount = Math.max(0, previousSnapshot.openedCount ?? 0);
    const analyticsSnapshot = {
      audienceCount,
      sentCount: sent,
      failedCount: failed,
      openedCount: preservedOpenedCount,
      pendingCount,
      sentAt: distributionStartedAt.toISOString(),
      errors,
    };

    await this.prisma.newsletter.update({
      where: { id: newsletter.id },
      data: {
        status: NewsletterStatus.SENT,
        sentAt: newsletter.sentAt ?? distributionStartedAt,
        scheduledAt: null,
        lastDistributionAt: distributionStartedAt,
        analyticsSnapshot: analyticsSnapshot as Prisma.InputJsonValue,
      },
    });

    return {
      audienceCount,
      sent,
      failed,
      pendingCount,
      errors,
    };
  }

  private async refreshNewsletterAnalyticsSnapshot(newsletterId: string) {
    const newsletter = await this.prisma.newsletter.findUnique({
      where: { id: newsletterId },
      include: { deliveries: true },
    });
    if (!newsletter) {
      return;
    }

    const sentCount = newsletter.deliveries.filter(
      item =>
        item.status === NewsletterDeliveryStatus.SENT ||
        item.status === NewsletterDeliveryStatus.OPENED
    ).length;
    const failedCount = newsletter.deliveries.filter(
      item => item.status === NewsletterDeliveryStatus.FAILED
    ).length;
    const openedCount = newsletter.deliveries.filter(
      item => item.status === NewsletterDeliveryStatus.OPENED
    ).length;
    const deliveryPendingCount = newsletter.deliveries.filter(
      item => item.status === NewsletterDeliveryStatus.PENDING
    ).length;
    const snapshot = this.readAnalyticsSnapshot(newsletter.analyticsSnapshot);
    const audienceCount = Math.max(
      snapshot.audienceCount || 0,
      sentCount + failedCount + deliveryPendingCount
    );
    const pendingCount = Math.max(0, audienceCount - sentCount - failedCount);

    await this.prisma.newsletter.update({
      where: { id: newsletterId },
      data: {
        analyticsSnapshot: {
          audienceCount,
          sentCount,
          failedCount,
          openedCount,
          pendingCount,
          updatedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
  }

  private stripHtml(value: string): string {
    return value
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Neutralize stored XSS in free-text content (Announcement.title/content,
   * Newsletter.subject/content). The project has no HTML-sanitizer dependency, so
   * we strip tags and HTML-escape residual angle brackets / entities. This is
   * especially important for newsletters, whose content is emailed as raw HTML on
   * distribution. Plain text is preserved verbatim apart from the encoding of
   * HTML-significant characters.
   */
  private sanitizeContent(input: string): string {
    return String(input ?? '')
      // Drop script/style blocks (and their contents) entirely.
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
      // Strip any remaining tags.
      .replace(/<\/?[^>]+(>|$)/g, '')
      // Escape HTML-significant characters that survive tag stripping.
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;')
      .trim();
  }

  private readAnalyticsSnapshot(value: unknown): AnalyticsSnapshotValue {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }

    const snapshot = value as Record<string, unknown>;
    return {
      audienceCount: this.toNumber(snapshot.audienceCount),
      sentCount: this.toNumber(snapshot.sentCount),
      failedCount: this.toNumber(snapshot.failedCount),
      openedCount: this.toNumber(snapshot.openedCount),
      pendingCount: this.toNumber(snapshot.pendingCount),
      updatedAt: typeof snapshot.updatedAt === 'string' ? snapshot.updatedAt : undefined,
    };
  }

  private toNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    return undefined;
  }

  private resolveWriteCompanyId(
    explicitCompanyId: string | undefined,
    actor?: CommunicationActorContext
  ): string {
    const companyId = String(explicitCompanyId || actor?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('companyId is required');
    }
    this.assertActorCompanyAccess(companyId, actor);
    return companyId;
  }

  private resolveReadCompanyId(companyId: string, actor?: CommunicationActorContext): string {
    const resolvedCompanyId = String(companyId || actor?.companyId || '').trim();
    if (!resolvedCompanyId) {
      throw new BadRequestException('companyId is required');
    }
    this.assertActorCompanyAccess(resolvedCompanyId, actor);
    return resolvedCompanyId;
  }

  private resolveActorEmployeeId(
    explicitEmployeeId: string | undefined,
    actor?: CommunicationActorContext
  ): string | undefined {
    const requestedEmployeeId = String(explicitEmployeeId || '').trim();
    const actorEmployeeId = String(actor?.employeeId || '').trim();

    if (actorEmployeeId && requestedEmployeeId && actorEmployeeId !== requestedEmployeeId) {
      throw new ForbiddenException('employeeId does not match your employee context');
    }

    return actorEmployeeId || requestedEmployeeId || undefined;
  }

  private requireActorEmployeeId(actor?: CommunicationActorContext, message?: string): string {
    const employeeId = String(actor?.employeeId || '').trim();
    if (!employeeId) {
      throw new BadRequestException(message || 'Employee profile is required for this operation');
    }
    return employeeId;
  }

  private assertActorCompanyAccess(companyId: string, actor?: CommunicationActorContext) {
    if (!actor) {
      return;
    }

    const actorCompanyId = String(actor.companyId || '').trim();
    if (!actor.isSuperAdmin && !actorCompanyId) {
      throw new ForbiddenException('Company context is required for this operation');
    }
    if (!actor.isSuperAdmin && actorCompanyId !== companyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }
  }

  private shouldRestrictAnnouncementAudience(actor?: CommunicationActorContext): boolean {
    return !this.canManageAnnouncements(actor);
  }

  private shouldRestrictNewsletterAudience(actor?: CommunicationActorContext): boolean {
    return !this.canManageAnnouncements(actor);
  }

  private canManageAnnouncements(actor?: CommunicationActorContext): boolean {
    const roleCode = String(actor?.roleCode || '')
      .trim()
      .toUpperCase();
    return actor?.isSuperAdmin === true || roleCode === 'HR_ADMIN' || roleCode === 'SUPER_ADMIN';
  }

  private async getActorEmployeeProfileOrThrow(
    actor: CommunicationActorContext | undefined,
    companyId: string
  ): Promise<AudienceEmployee> {
    const employeeId = this.requireActorEmployeeId(actor);
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        companyId,
        isActive: true,
      },
      select: {
        id: true,
        companyId: true,
        departmentId: true,
        locationId: true,
        workEmail: true,
        personalEmail: true,
        mobileWork: true,
        employmentType: true,
        employmentStatus: true,
        businessUnit: true,
        businessUnitRef: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        department: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        location: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        user: {
          select: {
            mobilePushTokens: {
              where: {
                isActive: true,
              },
              select: {
                token: true,
                provider: true,
              },
            },
          },
        },
      },
    });

    if (!employee) {
      throw new ForbiddenException('Employee profile not found in the current company');
    }

    return employee as AudienceEmployee;
  }

  private isAnnouncementVisibleToEmployee(
    announcement: Pick<
      Announcement,
      | 'isPublished'
      | 'isArchived'
      | 'expiresAt'
      | 'targetGroups'
      | 'targetDepartmentIds'
      | 'targetLocationIds'
      | 'targetEmployeeIds'
    >,
    employee: AudienceEmployee
  ): boolean {
    if (
      !announcement.isPublished ||
      announcement.isArchived ||
      this.isAnnouncementExpired(announcement)
    ) {
      return false;
    }

    return this.isEmployeeInTargetAudience(employee, {
      targetGroups: announcement.targetGroups,
      targetDepartmentIds: announcement.targetDepartmentIds,
      targetLocationIds: announcement.targetLocationIds,
      targetEmployeeIds: announcement.targetEmployeeIds,
    });
  }

  private isAnnouncementExpired(announcement: Pick<Announcement, 'expiresAt'>): boolean {
    return Boolean(announcement.expiresAt && announcement.expiresAt <= new Date());
  }

  private isEmployeeInTargetAudience(
    employee: AudienceEmployee,
    target: AudienceTarget | NewsletterTarget
  ): boolean {
    const normalizedTarget = target as AudienceTarget & NewsletterTarget;
    const targetEmployeeIds = this.deduplicateStringArray(
      normalizedTarget.targetEmployeeIds ?? normalizedTarget.recipientEmployeeIds
    );
    const targetDepartmentIds = this.deduplicateStringArray(
      normalizedTarget.targetDepartmentIds ?? normalizedTarget.recipientDepartmentIds
    );
    const targetLocationIds = this.deduplicateStringArray(
      normalizedTarget.targetLocationIds ?? normalizedTarget.recipientLocationIds
    );
    const targetGroups = this.deduplicateStringArray(
      normalizedTarget.targetGroups ?? normalizedTarget.recipientGroups
    );

    const hasExplicitAudience =
      targetEmployeeIds.length > 0 ||
      targetDepartmentIds.length > 0 ||
      targetLocationIds.length > 0;
    const matchesExplicitAudience =
      !hasExplicitAudience ||
      targetEmployeeIds.includes(employee.id) ||
      (employee.departmentId ? targetDepartmentIds.includes(employee.departmentId) : false) ||
      (employee.locationId ? targetLocationIds.includes(employee.locationId) : false);

    if (!matchesExplicitAudience) {
      return false;
    }

    const normalizedGroups = new Set(targetGroups.map(value => value.toUpperCase()));
    return this.matchesTargetGroups(normalizedGroups, employee);
  }

  private matchesTargetGroups(groups: Set<string>, employee: AudienceEmployee): boolean {
    if (groups.size === 0 || groups.has('ALL')) {
      return true;
    }

    const departmentCode = (employee.department?.code || '').toUpperCase();
    const departmentName = (employee.department?.name || '').toUpperCase();
    const locationCode = (employee.location?.code || '').toUpperCase();
    const locationName = (employee.location?.name || '').toUpperCase();
    const employmentType = (employee.employmentType || '').toUpperCase();
    const employmentStatus = (employee.employmentStatus || '').toUpperCase();
    const businessUnit = (employee.businessUnit || '').toUpperCase();
    const businessUnitCode = (employee.businessUnitRef?.code || '').toUpperCase();
    const businessUnitName = (employee.businessUnitRef?.name || '').toUpperCase();

    for (const group of groups) {
      if (
        group === departmentCode ||
        group === departmentName ||
        group === locationCode ||
        group === locationName ||
        group === employmentType ||
        group === employmentStatus ||
        group === businessUnitCode ||
        group === businessUnitName ||
        group === businessUnit
      ) {
        return true;
      }
    }

    return false;
  }

  private buildThreadAccessCondition(
    actor: CommunicationActorContext
  ): Prisma.MessageThreadWhereInput {
    const employeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required to access private message threads'
    );

    return {
      OR: [
        { visibility: ThreadVisibility.COMPANY },
        { participantEmployeeIds: { has: employeeId } },
        { createdByEmployeeId: employeeId },
      ],
    };
  }

  private async ensureThreadAccessible(threadId: string, actor: CommunicationActorContext) {
    const thread = await this.prisma.messageThread.findUnique({ where: { id: threadId } });
    if (!thread || thread.isArchived) {
      throw new NotFoundException('Message thread not found');
    }

    this.assertActorCompanyAccess(thread.companyId, actor);

    const employeeId = this.requireActorEmployeeId(
      actor,
      'Employee profile is required to access private message threads'
    );
    const canAccess =
      thread.visibility === ThreadVisibility.COMPANY ||
      thread.participantEmployeeIds.includes(employeeId) ||
      thread.createdByEmployeeId === employeeId;

    if (!canAccess) {
      throw new ForbiddenException('You do not have access to this thread');
    }

    return thread;
  }
}
