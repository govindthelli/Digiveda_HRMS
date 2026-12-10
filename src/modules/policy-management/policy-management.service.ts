import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PolicyStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { SignedFileAccessContext } from '../file-upload/interfaces/file-upload.interface';
import {
  AcknowledgePolicyDto,
  CreatePolicyDto,
  CreatePolicyVersionDto,
  PublishPolicyDto,
  UpdatePolicyDto,
} from './dto';

type PolicyActorContext = {
  userId?: string;
  employeeId?: string;
  roleCode?: string;
  companyId?: string;
  sessionId?: string;
};

@Injectable()
export class PolicyManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly fileUploadService: FileUploadService
  ) {}

  async getMetadata(ctx?: PolicyActorContext) {
    const categories = await this.prisma.policyDocument.findMany({
      where: ctx?.companyId ? { companyId: ctx.companyId } : undefined,
      distinct: ['category'],
      select: { category: true },
      orderBy: { category: 'asc' },
    });

    return {
      statuses: Object.values(PolicyStatus),
      categories: categories.map(item => item.category).filter(Boolean),
    };
  }

  async createPolicy(dto: CreatePolicyDto, createdById: string, companyId: string) {
    return this.prisma.policyDocument.create({
      data: {
        companyId: this.requireCompanyId(companyId),
        policyCode: dto.policyCode,
        title: dto.title,
        description: dto.description,
        category: dto.category,
        version: 1,
        status: 'DRAFT',
        content: dto.content,
        fileUrl: dto.fileUrl ? this.normalizeStoredFilePath(dto.fileUrl) : undefined,
        tags: dto.tags ?? undefined,
        isMandatory: dto.isMandatory ?? true,
        effectiveDate: dto.effectiveDate ? new Date(dto.effectiveDate) : undefined,
        createdById,
      },
      include: {
        createdBy: true,
        publishedBy: true,
        _count: { select: { acknowledgements: true } },
      },
    });
  }

  async findPolicies(
    params: {
      status?: PolicyStatus | string;
      category?: string;
      search?: string;
      policyCode?: string;
      skip?: number;
      take?: number;
    },
    ctx: PolicyActorContext
  ) {
    const { status, category, search, policyCode, skip = 0, take = 20 } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20);

    const where: Prisma.PolicyDocumentWhereInput = this.buildCompanyScopedWhere(ctx.companyId);
    if (this.isPrivileged(ctx)) {
      if (status) where.status = status as PolicyStatus;
    } else {
      where.status = PolicyStatus.PUBLISHED;
    }
    if (category) where.category = category;
    if (policyCode) where.policyCode = policyCode;
    if (search) {
      where.OR = [
        { policyCode: { contains: search, mode: 'insensitive' } },
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { content: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.policyDocument.findMany({
        where,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: [{ policyCode: 'asc' }, { version: 'desc' }],
        include: {
          createdBy: true,
          publishedBy: true,
          _count: { select: { acknowledgements: true } },
        },
      }),
      this.prisma.policyDocument.count({ where }),
    ]);

    return {
      data: await Promise.all(data.map(item => this.withSecureFile(item, ctx))),
      total,
    };
  }

  async findOnePolicy(id: string, ctx: PolicyActorContext) {
    const policy = await this.prisma.policyDocument.findFirst({
      where: {
        id,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
      include: {
        createdBy: true,
        publishedBy: true,
        parentPolicy: true,
        versions: {
          orderBy: { version: 'asc' },
        },
        _count: { select: { acknowledgements: true } },
      },
    });
    if (!policy) {
      throw new NotFoundException('Policy not found');
    }
    if (!this.isPrivileged(ctx) && policy.status !== PolicyStatus.PUBLISHED) {
      throw new ForbiddenException('Policy is not published');
    }
    return this.withSecureFile(policy, ctx);
  }

  async updatePolicy(id: string, dto: UpdatePolicyDto, ctx: PolicyActorContext) {
    const existing = await this.findOnePolicy(id, {
      ...ctx,
      roleCode: ctx.roleCode || 'HR_ADMIN',
    });
    // State-machine guard: the generic update endpoint must never transition a policy to
    // PUBLISHED/ARCHIVED. Those transitions carry side effects (archiving prior PUBLISHED
    // versions of the same policyCode, stamping publishedAt/publishedById, clearing retiredAt,
    // and dispatching notifications) that only publishPolicy() performs. Allowing them here
    // would create two simultaneously-PUBLISHED versions and corrupt acknowledgement tracking.
    const status = this.resolveUpdatableStatus(dto.status);
    return this.prisma.policyDocument.update({
      where: { id },
      data: {
        title: dto.title,
        description: dto.description,
        category: dto.category ?? existing.category,
        content: dto.content,
        fileUrl: dto.fileUrl ? this.normalizeStoredFilePath(dto.fileUrl) : undefined,
        tags: dto.tags ?? undefined,
        isMandatory: dto.isMandatory,
        effectiveDate: dto.effectiveDate ? new Date(dto.effectiveDate) : undefined,
        status,
      },
      include: {
        createdBy: true,
        publishedBy: true,
      },
    });
  }

  private resolveUpdatableStatus(status?: PolicyStatus): PolicyStatus | undefined {
    if (status === undefined) {
      return undefined;
    }
    if (status === PolicyStatus.PUBLISHED || status === PolicyStatus.ARCHIVED) {
      throw new BadRequestException(
        'Publishing or archiving a policy must go through the publish endpoint, not the generic update'
      );
    }
    return status;
  }

  async createVersion(
    id: string,
    dto: CreatePolicyVersionDto,
    createdById: string,
    companyId: string,
    ctx?: PolicyActorContext
  ) {
    const resolvedCompanyId = this.requireCompanyId(companyId);
    // Spread the full actor context so userId/sessionId survive into
    // findOnePolicy → withSecureFile → toSignedDownloadAccess; otherwise a
    // file-backed policy fails with a 400 on the missing signed-download user.
    const existing = await this.findOnePolicy(id, {
      ...ctx,
      roleCode: 'HR_ADMIN',
      companyId: resolvedCompanyId,
    });
    const rootPolicyId = existing.parentPolicyId ?? existing.id;

    const latest = await this.prisma.policyDocument.findFirst({
      where: {
        companyId: resolvedCompanyId,
        OR: [{ id: rootPolicyId }, { parentPolicyId: rootPolicyId }],
      },
      orderBy: { version: 'desc' },
      select: { version: true },
    });

    const nextVersion = (latest?.version ?? existing.version) + 1;
    return this.prisma.policyDocument.create({
      data: {
        companyId: resolvedCompanyId,
        policyCode: existing.policyCode,
        title: dto.title ?? existing.title,
        description: dto.description ?? existing.description,
        category: existing.category,
        version: nextVersion,
        status: 'DRAFT',
        content: dto.content ?? existing.content,
        fileUrl: dto.fileUrl
          ? this.normalizeStoredFilePath(dto.fileUrl)
          : (existing.filePath ?? existing.fileUrl),
        tags: dto.tags ?? (existing.tags as Prisma.InputJsonValue | undefined),
        isMandatory: existing.isMandatory,
        effectiveDate: dto.effectiveDate ? new Date(dto.effectiveDate) : existing.effectiveDate,
        createdById,
        parentPolicyId: rootPolicyId,
      },
      include: { createdBy: true },
    });
  }

  async publishPolicy(
    id: string,
    dto: PublishPolicyDto,
    publishedById: string,
    ctx: PolicyActorContext
  ) {
    const resolvedCompanyId = this.requireCompanyId(ctx.companyId);
    const policy = await this.findOnePolicy(id, {
      ...ctx,
      roleCode: 'HR_ADMIN',
      companyId: resolvedCompanyId,
    });
    if (policy.status === 'ARCHIVED') {
      throw new BadRequestException('Archived policy cannot be published');
    }

    const publishedAt = new Date();
    const effectiveDate = dto.effectiveDate
      ? new Date(dto.effectiveDate)
      : (policy.effectiveDate ?? undefined);
    const published = await this.prisma.$transaction(async tx => {
      await tx.policyDocument.updateMany({
        where: {
          companyId: resolvedCompanyId,
          policyCode: policy.policyCode,
          status: PolicyStatus.PUBLISHED,
          id: { not: id },
        },
        data: {
          status: PolicyStatus.ARCHIVED,
          retiredAt: publishedAt,
        },
      });

      return tx.policyDocument.update({
        where: { id },
        data: {
          status: PolicyStatus.PUBLISHED,
          effectiveDate,
          publishedAt,
          retiredAt: null,
          publishedById,
        },
        include: {
          createdBy: true,
          publishedBy: true,
        },
      });
    });

    let notificationDispatch: { emailSent: number; smsSent: number; errors: string[] } | undefined;
    if (dto.notifyEmployees) {
      const employees = await this.prisma.employee.findMany({
        where: {
          companyId: resolvedCompanyId,
          isActive: true,
        },
        select: {
          workEmail: true,
          personalEmail: true,
        },
      });
      const recipients = employees
        .map(employee => employee.workEmail || employee.personalEmail)
        .filter((email): email is string => Boolean(email));

      if (recipients.length > 0) {
        notificationDispatch = await this.notificationsService.sendSystemNotification({
          subject: `Policy Update: ${published.title}`,
          message: [
            `${published.policyCode} v${published.version} has been published.`,
            published.effectiveDate
              ? `Effective Date: ${published.effectiveDate.toISOString().slice(0, 10)}`
              : '',
            'Please review and acknowledge in the HRMS policy portal.',
          ]
            .filter(Boolean)
            .join('\n'),
          emailRecipients: recipients,
          // Company-wide announcement: Bcc batches keep employees' addresses hidden.
          deliveryMode: 'BULK',
        });

        await this.prisma.policyDocument.update({
          where: { id },
          data: { notificationSentAt: new Date() },
        });
      }
    }

    return {
      ...published,
      notificationDispatch,
    };
  }

  async acknowledgePolicy(
    id: string,
    employeeId: string,
    dto: AcknowledgePolicyDto,
    ctx: PolicyActorContext
  ) {
    const resolvedCompanyId = this.requireCompanyId(ctx.companyId);
    // Spread the full actor context so userId/sessionId survive into
    // findOnePolicy → withSecureFile → toSignedDownloadAccess; otherwise an
    // employee acknowledging a file-backed policy fails with a 400 on the
    // missing signed-download user context.
    const policy = await this.findOnePolicy(id, {
      ...ctx,
      employeeId,
      roleCode: 'EMPLOYEE',
      companyId: resolvedCompanyId,
    });
    if (policy.status !== PolicyStatus.PUBLISHED) {
      throw new BadRequestException('Only published policies can be acknowledged');
    }
    return this.prisma.policyAcknowledgement.upsert({
      where: {
        policyId_employeeId: {
          policyId: id,
          employeeId,
        },
      },
      update: {
        acknowledgedAt: new Date(),
        ipAddress: dto.ipAddress,
        userAgent: dto.userAgent,
      },
      create: {
        companyId: resolvedCompanyId,
        policyId: id,
        employeeId,
        version: policy.version,
        acknowledgedAt: new Date(),
        ipAddress: dto.ipAddress,
        userAgent: dto.userAgent,
      },
      include: {
        policy: {
          select: {
            id: true,
            policyCode: true,
            title: true,
            version: true,
          },
        },
      },
    });
  }

  async getMyPendingPolicies(employeeId: string, ctx: PolicyActorContext) {
    const resolvedCompanyId = this.requireCompanyId(ctx.companyId);
    const publishedPolicies = await this.prisma.policyDocument.findMany({
      where: {
        companyId: resolvedCompanyId,
        status: 'PUBLISHED',
        isMandatory: true,
      },
      orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        acknowledgements: {
          where: { employeeId },
          select: { id: true },
        },
      },
    });

    const pendingPolicies = publishedPolicies.filter(
      policy => policy.acknowledgements.length === 0
    );
    return Promise.all(pendingPolicies.map(policy => this.withSecureFile(policy, ctx)));
  }

  async getAcknowledgementStats(policyId: string, ctx: PolicyActorContext) {
    const resolvedCompanyId = this.requireCompanyId(ctx.companyId);
    await this.findOnePolicy(policyId, {
      ...ctx,
      roleCode: 'HR_ADMIN',
      companyId: resolvedCompanyId,
    });
    const [totalEmployees, acknowledged] = await Promise.all([
      this.prisma.employee.count({
        where: {
          companyId: resolvedCompanyId,
          isActive: true,
        },
      }),
      this.prisma.policyAcknowledgement.count({
        where: {
          companyId: resolvedCompanyId,
          policyId,
        },
      }),
    ]);

    const pending = Math.max(0, totalEmployees - acknowledged);
    const acknowledgementRate =
      totalEmployees > 0 ? Math.round((acknowledged / totalEmployees) * 1000) / 10 : 0;

    return {
      totalEmployees,
      acknowledged,
      pending,
      acknowledgementRate,
    };
  }

  async getDashboardStats(ctx: PolicyActorContext) {
    const scopedWhere = this.buildCompanyScopedWhere(ctx.companyId);
    const [totalPolicies, publishedPolicies, draftPolicies, archivedPolicies, pendingAcks] =
      await Promise.all([
        this.prisma.policyDocument.count({ where: scopedWhere }),
        this.prisma.policyDocument.count({ where: { ...scopedWhere, status: 'PUBLISHED' } }),
        this.prisma.policyDocument.count({ where: { ...scopedWhere, status: 'DRAFT' } }),
        this.prisma.policyDocument.count({ where: { ...scopedWhere, status: 'ARCHIVED' } }),
        this.prisma.policyDocument.count({
          where: {
            ...scopedWhere,
            status: 'PUBLISHED',
            isMandatory: true,
            acknowledgements: { none: {} },
          },
        }),
      ]);

    return {
      totalPolicies,
      publishedPolicies,
      draftPolicies,
      archivedPolicies,
      policiesWithoutAcknowledgement: pendingAcks,
    };
  }

  private buildCompanyScopedWhere(companyId?: string): Prisma.PolicyDocumentWhereInput {
    if (!companyId) {
      return {};
    }
    return { companyId };
  }

  private isPrivileged(ctx: PolicyActorContext) {
    const role = String(ctx.roleCode || '').toUpperCase();
    // Keep this list aligned with the controller's class-level @Roles guard.
    // ADMIN is intentionally excluded: it cannot reach policy endpoints (not in
    // the guard's role list), so including it here was dead/misleading code.
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(role);
  }

  private requireCompanyId(companyId?: string) {
    const resolvedCompanyId = String(companyId || '').trim();
    if (!resolvedCompanyId) {
      throw new BadRequestException('Company context is required for policy operations');
    }
    return resolvedCompanyId;
  }

  private normalizePaginationNumber(value: number | string | undefined, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : fallback;
  }

  private normalizeStoredFilePath(value: string) {
    const storedPath = this.extractStoragePath(value);
    if (!storedPath) {
      throw new BadRequestException('Policy files must be uploaded through secure storage');
    }
    return storedPath;
  }

  private extractStoragePath(value?: string | null) {
    const raw = String(value || '').trim();
    if (!raw) {
      return null;
    }

    const uploadsSegment = '/uploads/';
    if (/^https?:\/\//i.test(raw)) {
      const index = raw.toLowerCase().indexOf(uploadsSegment);
      if (index < 0) {
        return null;
      }
      return raw.slice(index + uploadsSegment.length).replace(/^\/+/, '');
    }

    if (raw.startsWith(uploadsSegment)) {
      return raw.slice(uploadsSegment.length).replace(/^\/+/, '');
    }

    return raw.replace(/^\/+/, '');
  }

  private async withSecureFile<T extends { fileUrl?: string | null }>(
    policy: T,
    ctx: PolicyActorContext
  ) {
    const filePath = this.extractStoragePath(policy.fileUrl);
    if (!filePath) {
      return {
        ...policy,
        filePath: null,
        downloadUrl: null,
      };
    }

    const exists = await this.fileUploadService.fileExists(filePath);
    if (!exists) {
      return {
        ...policy,
        filePath,
        downloadUrl: null,
      };
    }

    const downloadUrl = await this.fileUploadService.getSignedUrl(
      filePath,
      3600,
      this.toSignedDownloadAccess(ctx)
    );
    return {
      ...policy,
      fileUrl: downloadUrl,
      filePath,
      downloadUrl,
    };
  }

  private toSignedDownloadAccess(ctx: PolicyActorContext): SignedFileAccessContext {
    const userId = String(ctx.userId || '').trim();
    if (!userId) {
      throw new BadRequestException('Authenticated user context is required for signed downloads');
    }

    return {
      userId,
      companyId: ctx.companyId,
      sessionId: ctx.sessionId,
    };
  }
}
