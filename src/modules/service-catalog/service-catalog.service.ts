import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, ServiceItemStatus, ServiceRequestStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DistributedJobLockService } from '../../common/services/distributed-job-lock.service';
import { shouldRunBackgroundJob } from '../../common/utils/background-jobs.util';
import {
  ApproveServiceRequestDto,
  AssignServiceRequestDto,
  CloseServiceRequestDto,
  CreateServiceCatalogItemDto,
  CreateServiceRequestDto,
  FulfillServiceRequestDto,
  UpdateServiceCatalogItemDto,
  UpdateServiceRequestStatusDto,
} from './dto';

type Module18ActorContext = {
  employeeId?: string | null;
  companyId?: string | null;
  roleCode?: string | null;
};

@Injectable()
export class ServiceCatalogService {
  private readonly logger = new Logger(ServiceCatalogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly distributedJobLockService: DistributedJobLockService
  ) {}

  async createServiceItem(
    dto: CreateServiceCatalogItemDto,
    createdById: string,
    actor?: Module18ActorContext
  ) {
    const companyId = this.requireCompanyId(
      actor,
      'Company context is required to create service catalog items'
    );
    this.validateRequestFormSchema(dto.requestFormSchema);
    if (dto.ownerId) {
      await this.ensureEmployeeBelongsToCompany(dto.ownerId, companyId, 'ownerId');
    }
    const lifecycle = this.resolveServiceItemLifecycle({
      status:
        dto.status ??
        (dto.isActive === false ? ServiceItemStatus.INACTIVE : ServiceItemStatus.ACTIVE),
      isActive: dto.isActive,
    });
    if (
      lifecycle.status === ServiceItemStatus.ACTIVE &&
      (dto.requiresApproval ?? true) &&
      !dto.ownerId
    ) {
      throw new BadRequestException('ownerId is required when approval workflow is enabled');
    }

    return this.prisma.serviceCatalogItem.create({
      data: {
        companyId,
        serviceCode: dto.serviceCode?.trim() || this.generateServiceCode(),
        name: this.requireText(dto.name, 'name'),
        description: dto.description?.trim(),
        category: this.requireText(dto.category, 'category'),
        requestFormSchema: dto.requestFormSchema ?? undefined,
        requiresApproval: dto.requiresApproval ?? true,
        slaHours: dto.slaHours,
        ownerId: dto.ownerId,
        status: lifecycle.status,
        isActive: lifecycle.isActive,
        createdById,
      },
      include: {
        owner: true,
        createdBy: true,
        _count: { select: { requests: true } },
      },
    });
  }

  async findServiceItems(
    params: {
      status?: ServiceItemStatus | string;
      category?: string;
      search?: string;
      isActive?: string;
      skip?: number;
      take?: number;
    },
    actor?: Module18ActorContext
  ) {
    const { status, category, search, isActive, skip = 0, take = 20 } = params;
    const pagination = this.normalizePagination(skip, take);
    const where: Prisma.ServiceCatalogItemWhereInput = actor?.companyId
      ? { companyId: actor.companyId }
      : {};
    const isAdmin = this.isModule18AdminRole(actor?.roleCode);

    if (status && isAdmin) where.status = status as ServiceItemStatus;
    if (category) where.category = category;
    if (isActive !== undefined && isAdmin) {
      where.isActive = isActive === 'true';
    }
    if (!isAdmin) {
      where.isActive = true;
      where.status = ServiceItemStatus.ACTIVE;
    }
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { serviceCode: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.serviceCatalogItem.findMany({
        where,
        skip: pagination.skip,
        take: pagination.take,
        orderBy: { createdAt: 'desc' },
        include: {
          owner: true,
          createdBy: true,
          _count: { select: { requests: true } },
        },
      }),
      this.prisma.serviceCatalogItem.count({ where }),
    ]);

    return { data, total };
  }

  async findOneServiceItem(id: string, actor?: Module18ActorContext) {
    const item = await this.prisma.serviceCatalogItem.findUnique({
      where: { id },
      include: {
        owner: true,
        createdBy: true,
        _count: { select: { requests: true } },
      },
    });
    if (!item) {
      throw new NotFoundException('Service catalog item not found');
    }

    this.assertServiceItemReadAccess(item, actor);
    return item;
  }

  async updateServiceItem(
    id: string,
    dto: UpdateServiceCatalogItemDto,
    actor?: Module18ActorContext
  ) {
    const existing = await this.ensureServiceItemExists(id);
    if (dto.requestFormSchema !== undefined) {
      this.validateRequestFormSchema(dto.requestFormSchema);
    }

    const nextOwnerId = dto.ownerId !== undefined ? dto.ownerId : existing.ownerId;
    const nextRequiresApproval =
      dto.requiresApproval !== undefined ? dto.requiresApproval : existing.requiresApproval;
    const lifecycle = this.resolveServiceItemLifecycle(
      {
        status: dto.status,
        isActive: dto.isActive,
      },
      {
        status: existing.status,
        isActive: existing.isActive,
      }
    );
    if (nextOwnerId) {
      await this.ensureEmployeeBelongsToCompany(nextOwnerId, existing.companyId, 'ownerId');
    }
    if (lifecycle.status === ServiceItemStatus.ACTIVE && nextRequiresApproval && !nextOwnerId) {
      throw new BadRequestException('ownerId is required when approval workflow is enabled');
    }
    if (actor?.companyId && actor.companyId !== existing.companyId) {
      throw new NotFoundException('Service catalog item not found');
    }

    return this.prisma.serviceCatalogItem.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        category: dto.category?.trim(),
        requestFormSchema: dto.requestFormSchema ?? undefined,
        requiresApproval: dto.requiresApproval,
        slaHours: dto.slaHours,
        ownerId: dto.ownerId,
        status: dto.status !== undefined ? lifecycle.status : undefined,
        isActive: dto.status !== undefined ? lifecycle.isActive : dto.isActive,
      },
      include: {
        owner: true,
        createdBy: true,
        _count: { select: { requests: true } },
      },
    });
  }

  async deactivateServiceItem(id: string, actor?: Module18ActorContext) {
    const existing = await this.ensureServiceItemExists(id);
    if (actor?.companyId && actor.companyId !== existing.companyId) {
      throw new NotFoundException('Service catalog item not found');
    }

    return this.prisma.serviceCatalogItem.update({
      where: { id },
      data: {
        isActive: false,
        status: ServiceItemStatus.INACTIVE,
      },
    });
  }

  async createServiceRequest(
    serviceId: string,
    dto: CreateServiceRequestDto,
    requesterId: string,
    actor?: Module18ActorContext
  ) {
    const service = await this.ensureServiceItemExists(serviceId);
    this.assertServiceItemReadAccess(service, actor);
    this.validateRequestFormData(service.requestFormSchema, dto.formData);
    const requestedAt = new Date();
    const slaDeadline = service.slaHours
      ? new Date(requestedAt.getTime() + service.slaHours * 60 * 60 * 1000)
      : undefined;
    const requiresApproval = service.requiresApproval;
    const approverId = requiresApproval ? (service.ownerId ?? undefined) : undefined;

    return this.prisma.serviceRequest.create({
      data: {
        companyId: service.companyId,
        requestNumber: this.generateRequestNumber(),
        serviceId,
        requesterId,
        formData: dto.formData ?? undefined,
        status: requiresApproval ? ServiceRequestStatus.SUBMITTED : ServiceRequestStatus.APPROVED,
        requestedAt,
        approverId,
        slaDeadline,
      },
      include: {
        service: true,
        requester: true,
        approver: true,
        assignedTo: true,
      },
    });
  }

  async findServiceRequests(
    params: {
      serviceId?: string;
      requesterId?: string;
      approverId?: string;
      status?: ServiceRequestStatus | string;
      skip?: number;
      take?: number;
    },
    actor?: Module18ActorContext
  ) {
    const { serviceId, requesterId, approverId, status, skip = 0, take = 20 } = params;
    const pagination = this.normalizePagination(skip, take);
    const where: Prisma.ServiceRequestWhereInput = actor?.companyId
      ? { companyId: actor.companyId }
      : {};

    if (serviceId) where.serviceId = serviceId;
    if (requesterId) where.requesterId = requesterId;
    if (approverId) where.approverId = approverId;
    if (status) where.status = status as ServiceRequestStatus;

    const scopedWhere = this.scopeServiceRequestWhere(where, actor);
    const [data, total] = await Promise.all([
      this.prisma.serviceRequest.findMany({
        where: scopedWhere,
        skip: pagination.skip,
        take: pagination.take,
        orderBy: { createdAt: 'desc' },
        include: {
          service: {
            include: {
              owner: true,
            },
          },
          requester: true,
          approver: true,
          assignedTo: true,
        },
      }),
      this.prisma.serviceRequest.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async findOneServiceRequest(id: string, actor?: Module18ActorContext) {
    const request = await this.loadServiceRequestForAction(id);
    this.assertServiceRequestViewAccess(request, actor);
    return request;
  }

  async approveServiceRequest(
    id: string,
    dto: ApproveServiceRequestDto,
    approverId: string,
    actor?: Module18ActorContext
  ) {
    const request = await this.loadServiceRequestForAction(id);
    if (
      dto.status !== ServiceRequestStatus.APPROVED &&
      dto.status !== ServiceRequestStatus.REJECTED
    ) {
      throw new BadRequestException('Status must be APPROVED or REJECTED');
    }
    if (
      request.status !== ServiceRequestStatus.SUBMITTED &&
      request.status !== ServiceRequestStatus.PENDING_APPROVAL
    ) {
      throw new BadRequestException(
        'Only SUBMITTED or PENDING_APPROVAL requests can be approved or rejected'
      );
    }
    this.assertServiceRequestApprovalAccess(request, approverId, actor);

    return this.prisma.serviceRequest.update({
      where: { id },
      data: {
        status: dto.status,
        approverId,
        approvedAt: new Date(),
        approverComments: dto.approverComments?.trim(),
        closedAt: dto.status === ServiceRequestStatus.REJECTED ? new Date() : undefined,
      },
      include: {
        service: true,
        requester: true,
        approver: true,
        assignedTo: true,
      },
    });
  }

  async assignServiceRequest(
    id: string,
    dto: AssignServiceRequestDto,
    actor?: Module18ActorContext
  ) {
    const request = await this.loadServiceRequestForAction(id);
    if (
      request.status !== ServiceRequestStatus.APPROVED &&
      request.status !== ServiceRequestStatus.IN_PROGRESS
    ) {
      throw new BadRequestException('Only APPROVED or IN_PROGRESS requests can be assigned');
    }
    this.assertServiceRequestManagementAccess(request, actor, 'assign');
    await this.ensureEmployeeBelongsToCompany(dto.assignedToId, request.companyId, 'assignedToId');

    return this.prisma.serviceRequest.update({
      where: { id },
      data: {
        assignedToId: dto.assignedToId,
        status: ServiceRequestStatus.IN_PROGRESS,
        startedAt: new Date(),
      },
      include: {
        service: true,
        requester: true,
        approver: true,
        assignedTo: true,
      },
    });
  }

  async updateServiceRequestStatus(
    id: string,
    dto: UpdateServiceRequestStatusDto,
    actor?: Module18ActorContext
  ) {
    const request = await this.loadServiceRequestForAction(id);
    if (!this.isValidServiceRequestStatusTransition(request.status, dto.status)) {
      throw new BadRequestException(
        `Invalid status transition: ${request.status} -> ${dto.status}`
      );
    }
    this.assertServiceRequestManagementAccess(request, actor, 'update');

    const now = new Date();
    const data: Prisma.ServiceRequestUpdateInput = {
      status: dto.status,
      startedAt: dto.status === ServiceRequestStatus.IN_PROGRESS ? now : undefined,
      fulfilledAt: dto.status === ServiceRequestStatus.FULFILLED ? now : undefined,
      closedAt:
        dto.status === ServiceRequestStatus.CLOSED ||
        dto.status === ServiceRequestStatus.CANCELLED ||
        dto.status === ServiceRequestStatus.REJECTED
          ? now
          : undefined,
    };

    return this.prisma.serviceRequest.update({
      where: { id },
      data,
      include: {
        service: true,
        requester: true,
        approver: true,
        assignedTo: true,
      },
    });
  }

  async fulfillServiceRequest(
    id: string,
    dto: FulfillServiceRequestDto,
    actor?: Module18ActorContext
  ) {
    const request = await this.loadServiceRequestForAction(id);
    if (request.status !== ServiceRequestStatus.IN_PROGRESS) {
      throw new BadRequestException('Only IN_PROGRESS requests can be fulfilled');
    }
    this.assertServiceRequestManagementAccess(request, actor, 'fulfill');

    const now = new Date();
    return this.prisma.serviceRequest.update({
      where: { id },
      data: {
        status: ServiceRequestStatus.FULFILLED,
        fulfilledAt: now,
        slaBreached: request.slaDeadline ? request.slaDeadline < now : request.slaBreached,
        resolutionNotes: dto.resolutionNotes?.trim(),
      },
      include: {
        service: true,
        requester: true,
        approver: true,
        assignedTo: true,
      },
    });
  }

  async closeServiceRequest(id: string, dto: CloseServiceRequestDto, actor?: Module18ActorContext) {
    const request = await this.loadServiceRequestForAction(id);
    if (
      request.status !== ServiceRequestStatus.FULFILLED &&
      request.status !== ServiceRequestStatus.CLOSED
    ) {
      throw new BadRequestException('Only FULFILLED requests can be closed');
    }
    this.assertServiceRequestRequesterAccess(request, actor, 'close');

    return this.prisma.serviceRequest.update({
      where: { id },
      data: {
        status: ServiceRequestStatus.CLOSED,
        closedAt: new Date(),
        satisfactionRating: dto.satisfactionRating,
        satisfactionFeedback: dto.satisfactionFeedback?.trim(),
      },
      include: {
        service: true,
        requester: true,
        approver: true,
        assignedTo: true,
      },
    });
  }

  async getDashboardStats(actor?: Module18ActorContext) {
    const now = new Date();
    const scoped = actor?.companyId ? { companyId: actor.companyId } : {};

    const [
      totalServices,
      activeServices,
      totalRequests,
      pendingApproval,
      inProgress,
      fulfilled,
      closed,
      overdue,
      byCategory,
      byStatus,
    ] = await Promise.all([
      this.prisma.serviceCatalogItem.count({ where: scoped }),
      this.prisma.serviceCatalogItem.count({ where: { ...scoped, isActive: true } }),
      this.prisma.serviceRequest.count({ where: scoped }),
      this.prisma.serviceRequest.count({
        where: {
          ...scoped,
          status: {
            in: [ServiceRequestStatus.SUBMITTED, ServiceRequestStatus.PENDING_APPROVAL],
          },
        },
      }),
      this.prisma.serviceRequest.count({
        where: { ...scoped, status: ServiceRequestStatus.IN_PROGRESS },
      }),
      this.prisma.serviceRequest.count({
        where: { ...scoped, status: ServiceRequestStatus.FULFILLED },
      }),
      this.prisma.serviceRequest.count({
        where: { ...scoped, status: ServiceRequestStatus.CLOSED },
      }),
      this.prisma.serviceRequest.count({
        where: {
          ...scoped,
          status: {
            in: [
              ServiceRequestStatus.SUBMITTED,
              ServiceRequestStatus.PENDING_APPROVAL,
              ServiceRequestStatus.APPROVED,
              ServiceRequestStatus.IN_PROGRESS,
            ],
          },
          slaDeadline: { lt: now },
        },
      }),
      this.prisma.serviceCatalogItem.groupBy({
        by: ['category'],
        where: scoped,
        _count: { id: true },
      }),
      this.prisma.serviceRequest.groupBy({
        by: ['status'],
        where: scoped,
        _count: { id: true },
      }),
    ]);

    return {
      totalServices,
      activeServices,
      totalRequests,
      pendingApproval,
      inProgress,
      fulfilled,
      closed,
      overdue,
      servicesByCategory: byCategory.map(entry => ({
        category: entry.category,
        count: entry._count.id,
      })),
      requestsByStatus: byStatus.map(entry => ({
        status: entry.status,
        count: entry._count.id,
      })),
    };
  }

  async getServiceAnalytics(actor?: Module18ActorContext) {
    const scoped = actor?.companyId ? { companyId: actor.companyId } : {};
    const companyScope = actor?.companyId
      ? Prisma.sql`AND "companyId" = ${actor.companyId}`
      : Prisma.empty;
    const now = new Date();
    const openSlaStatuses: ServiceRequestStatus[] = [
      ServiceRequestStatus.SUBMITTED,
      ServiceRequestStatus.PENDING_APPROVAL,
      ServiceRequestStatus.APPROVED,
      ServiceRequestStatus.IN_PROGRESS,
    ];
    // Aggregate DB-side (groupBy / AVG) instead of pulling every request row into Node,
    // so the analytics scale for large tenants.
    const [
      services,
      statusCounts,
      slaBreachedCounts,
      overdueOpenCounts,
      satisfactionAvgs,
      fulfillmentAvgs,
    ] = await Promise.all([
      this.prisma.serviceCatalogItem.findMany({
        where: scoped,
        select: {
          id: true,
          serviceCode: true,
          name: true,
          category: true,
          slaHours: true,
          isActive: true,
          _count: {
            select: {
              requests: true,
            },
          },
        },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.serviceRequest.groupBy({
        by: ['serviceId', 'status'],
        where: scoped,
        _count: { id: true },
      }),
      this.prisma.serviceRequest.groupBy({
        by: ['serviceId'],
        where: { ...scoped, slaBreached: true },
        _count: { id: true },
      }),
      this.prisma.serviceRequest.groupBy({
        by: ['serviceId'],
        where: {
          ...scoped,
          slaDeadline: { lt: now },
          status: { in: openSlaStatuses },
        },
        _count: { id: true },
      }),
      this.prisma.serviceRequest.groupBy({
        by: ['serviceId'],
        where: { ...scoped, satisfactionRating: { not: null } },
        _avg: { satisfactionRating: true },
      }),
      // Average fulfillment duration (hours) per service, computed DB-side from the
      // requestedAt/fulfilledAt timestamps since there is no precomputed duration column.
      this.prisma.$queryRaw<Array<{ serviceId: string; avg_hours: number | null }>>(Prisma.sql`
        SELECT "serviceId",
               AVG(EXTRACT(EPOCH FROM ("fulfilledAt" - "requestedAt")) / 3600) AS avg_hours
        FROM "service_requests"
        WHERE "fulfilledAt" IS NOT NULL
        ${companyScope}
        GROUP BY "serviceId"
      `),
    ]);

    const byService = new Map<
      string,
      {
        serviceId: string;
        serviceCode: string;
        serviceName: string;
        category: string;
        isActive: boolean;
        slaHours: number | null;
        totalRequests: number;
        pendingApproval: number;
        approved: number;
        rejected: number;
        inProgress: number;
        fulfilled: number;
        closed: number;
        overdueOpen: number;
        slaBreached: number;
      }
    >();

    services.forEach(service => {
      byService.set(service.id, {
        serviceId: service.id,
        serviceCode: service.serviceCode,
        serviceName: service.name,
        category: service.category,
        isActive: service.isActive,
        slaHours: service.slaHours ?? null,
        totalRequests: 0,
        pendingApproval: 0,
        approved: 0,
        rejected: 0,
        inProgress: 0,
        fulfilled: 0,
        closed: 0,
        overdueOpen: 0,
        slaBreached: 0,
      });
    });

    // Fold the DB-side status group counts back into the per-service buckets.
    statusCounts.forEach(group => {
      const entry = byService.get(group.serviceId);
      if (!entry) return;
      const count = group._count.id;
      entry.totalRequests += count;
      if (
        group.status === ServiceRequestStatus.SUBMITTED ||
        group.status === ServiceRequestStatus.PENDING_APPROVAL
      ) {
        entry.pendingApproval += count;
      }
      if (group.status === ServiceRequestStatus.APPROVED) entry.approved += count;
      if (group.status === ServiceRequestStatus.REJECTED) entry.rejected += count;
      if (group.status === ServiceRequestStatus.IN_PROGRESS) entry.inProgress += count;
      if (group.status === ServiceRequestStatus.FULFILLED) entry.fulfilled += count;
      if (group.status === ServiceRequestStatus.CLOSED) entry.closed += count;
    });

    slaBreachedCounts.forEach(group => {
      const entry = byService.get(group.serviceId);
      if (entry) entry.slaBreached = group._count.id;
    });

    overdueOpenCounts.forEach(group => {
      const entry = byService.get(group.serviceId);
      if (entry) entry.overdueOpen = group._count.id;
    });

    const satisfactionByService = new Map<string, number | null>(
      satisfactionAvgs.map(group => [group.serviceId, group._avg.satisfactionRating])
    );
    const fulfillmentHoursByService = new Map<string, number | null>(
      fulfillmentAvgs.map(group => [group.serviceId, group.avg_hours])
    );

    const servicesAnalytics = Array.from(byService.values()).map(entry => {
      const avgFulfillmentRaw = fulfillmentHoursByService.get(entry.serviceId);
      const avgFulfillmentHours =
        avgFulfillmentRaw != null ? Math.round(Number(avgFulfillmentRaw) * 10) / 10 : 0;
      const avgSatisfactionRaw = satisfactionByService.get(entry.serviceId);
      const avgSatisfaction =
        avgSatisfactionRaw != null ? Math.round(Number(avgSatisfactionRaw) * 10) / 10 : 0;
      const closedOrFulfilled = entry.closed + entry.fulfilled;
      const slaCompliance =
        closedOrFulfilled > 0
          ? Math.round(((closedOrFulfilled - entry.slaBreached) / closedOrFulfilled) * 1000) / 10
          : 100;

      return {
        serviceId: entry.serviceId,
        serviceCode: entry.serviceCode,
        serviceName: entry.serviceName,
        category: entry.category,
        isActive: entry.isActive,
        slaHours: entry.slaHours,
        totalRequests: entry.totalRequests,
        pendingApproval: entry.pendingApproval,
        approved: entry.approved,
        rejected: entry.rejected,
        inProgress: entry.inProgress,
        fulfilled: entry.fulfilled,
        closed: entry.closed,
        overdueOpen: entry.overdueOpen,
        slaBreached: entry.slaBreached,
        avgFulfillmentHours,
        avgSatisfaction,
        slaCompliance,
      };
    });

    return {
      totalServices: servicesAnalytics.length,
      activeServices: servicesAnalytics.filter(item => item.isActive).length,
      services: servicesAnalytics,
    };
  }

  async runServiceRequestSlaProcessing(actor?: Module18ActorContext) {
    const now = new Date();
    const result = await this.prisma.serviceRequest.updateMany({
      where: {
        ...(actor?.companyId ? { companyId: actor.companyId } : {}),
        slaBreached: false,
        slaDeadline: { lt: now },
        status: {
          in: [
            ServiceRequestStatus.SUBMITTED,
            ServiceRequestStatus.PENDING_APPROVAL,
            ServiceRequestStatus.APPROVED,
            ServiceRequestStatus.IN_PROGRESS,
          ],
        },
      },
      data: {
        slaBreached: true,
      },
    });

    return {
      slaBreachedUpdated: result.count,
    };
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async processServiceRequestSla() {
    if (!shouldRunBackgroundJob(this.logger, 'processServiceRequestSla')) {
      return;
    }
    await this.distributedJobLockService.runExclusive(
      'processServiceRequestSla',
      async () => {
        try {
          await this.runServiceRequestSlaProcessing();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.error(`Service request SLA processing failed: ${message}`);
        }
      },
      15 * 60 * 1000
    );
  }

  private async ensureServiceItemExists(id: string) {
    const item = await this.prisma.serviceCatalogItem.findUnique({ where: { id } });
    if (!item) {
      throw new NotFoundException('Service catalog item not found');
    }
    return item;
  }

  private async loadServiceRequestForAction(id: string) {
    const request = await this.prisma.serviceRequest.findUnique({
      where: { id },
      include: {
        service: {
          include: {
            owner: true,
            createdBy: true,
          },
        },
        requester: true,
        approver: true,
        assignedTo: true,
      },
    });
    if (!request) {
      throw new NotFoundException('Service request not found');
    }
    return request;
  }

  private scopeServiceRequestWhere(
    where: Prisma.ServiceRequestWhereInput,
    actor?: Module18ActorContext
  ) {
    if (!actor) {
      return where;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (this.isModule18AdminRole(actor.roleCode)) {
      return where;
    }
    if (!employeeId) {
      return {
        AND: [where, { id: '__forbidden__' }],
      } satisfies Prisma.ServiceRequestWhereInput;
    }

    return {
      AND: [
        where,
        {
          OR: [
            { requesterId: employeeId },
            { approverId: employeeId },
            { assignedToId: employeeId },
          ],
        },
      ],
    } satisfies Prisma.ServiceRequestWhereInput;
  }

  private assertServiceItemReadAccess(
    item: {
      companyId?: string | null;
      isActive?: boolean | null;
      status?: ServiceItemStatus | null;
    },
    actor?: Module18ActorContext
  ) {
    if (actor?.companyId && actor.companyId !== item.companyId) {
      throw new NotFoundException('Service catalog item not found');
    }
    if (this.isModule18AdminRole(actor?.roleCode)) {
      return;
    }
    if (item.isActive && item.status === ServiceItemStatus.ACTIVE) {
      return;
    }
    throw new NotFoundException('Service catalog item not found');
  }

  private assertServiceRequestViewAccess(
    request: {
      companyId?: string | null;
      requesterId?: string | null;
      approverId?: string | null;
      assignedToId?: string | null;
    },
    actor?: Module18ActorContext
  ) {
    if (!actor) {
      return;
    }
    if (actor.companyId && actor.companyId !== request.companyId) {
      throw new NotFoundException('Service request not found');
    }
    if (this.isModule18AdminRole(actor.roleCode)) {
      return;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (
      employeeId &&
      (request.requesterId === employeeId ||
        request.approverId === employeeId ||
        request.assignedToId === employeeId)
    ) {
      return;
    }

    throw new ForbiddenException('You do not have permission to view this service request');
  }

  private assertServiceRequestApprovalAccess(
    request: {
      requesterId?: string | null;
      approverId?: string | null;
      companyId?: string | null;
      service?: { ownerId?: string | null };
    },
    approverId: string,
    actor?: Module18ActorContext
  ) {
    if (actor?.companyId && actor.companyId !== request.companyId) {
      throw new NotFoundException('Service request not found');
    }
    if (this.isModule18AdminRole(actor?.roleCode)) {
      return;
    }
    if (request.approverId === approverId || request.service?.ownerId === approverId) {
      return;
    }
    throw new ForbiddenException('You do not have permission to approve this service request');
  }

  private assertServiceRequestManagementAccess(
    request: {
      companyId?: string | null;
      approverId?: string | null;
      assignedToId?: string | null;
      service?: { ownerId?: string | null };
    },
    actor: Module18ActorContext | undefined,
    action: 'assign' | 'update' | 'fulfill'
  ) {
    if (!actor) {
      return;
    }
    if (actor.companyId && actor.companyId !== request.companyId) {
      throw new NotFoundException('Service request not found');
    }
    if (this.isModule18AdminRole(actor.roleCode)) {
      return;
    }

    const employeeId = String(actor.employeeId || '').trim();
    if (
      employeeId &&
      (request.approverId === employeeId ||
        request.assignedToId === employeeId ||
        request.service?.ownerId === employeeId)
    ) {
      return;
    }

    throw new ForbiddenException(`You do not have permission to ${action} this service request`);
  }

  private assertServiceRequestRequesterAccess(
    request: {
      companyId?: string | null;
      requesterId?: string | null;
    },
    actor: Module18ActorContext | undefined,
    action: 'close'
  ) {
    if (!actor) {
      return;
    }
    if (actor.companyId && actor.companyId !== request.companyId) {
      throw new NotFoundException('Service request not found');
    }
    if (this.isModule18AdminRole(actor.roleCode)) {
      return;
    }
    if (String(actor.employeeId || '').trim() === request.requesterId) {
      return;
    }

    throw new ForbiddenException(`You do not have permission to ${action} this service request`);
  }

  private validateRequestFormSchema(schema: Prisma.InputJsonValue | undefined) {
    if (schema === undefined || schema === null) {
      return;
    }
    if (typeof schema !== 'object' || Array.isArray(schema)) {
      throw new BadRequestException('requestFormSchema must be a JSON object');
    }

    const record = schema as Record<string, unknown>;
    if (record.fields === undefined) {
      return;
    }
    if (!Array.isArray(record.fields)) {
      throw new BadRequestException('requestFormSchema.fields must be an array');
    }

    for (const field of record.fields) {
      if (!field || typeof field !== 'object' || Array.isArray(field)) {
        throw new BadRequestException('Each request form field must be an object');
      }
      const fieldRecord = field as Record<string, unknown>;
      if (typeof fieldRecord.key !== 'string' || fieldRecord.key.trim().length === 0) {
        throw new BadRequestException('Each request form field requires a non-empty "key"');
      }
      if (
        fieldRecord.type !== undefined &&
        !['string', 'number', 'boolean', 'array', 'object'].includes(String(fieldRecord.type))
      ) {
        throw new BadRequestException(
          `Unsupported field type "${String(fieldRecord.type)}" for key "${fieldRecord.key}"`
        );
      }
      if (fieldRecord.options !== undefined && !Array.isArray(fieldRecord.options)) {
        throw new BadRequestException(
          `Field "${String(fieldRecord.key)}" options must be an array`
        );
      }
    }
  }

  private validateRequestFormData(
    schema: Prisma.JsonValue | null | undefined,
    formData: Prisma.InputJsonValue | undefined
  ) {
    if (!schema) {
      return;
    }

    const schemaRecord = schema as Record<string, unknown>;
    const fields = Array.isArray(schemaRecord.fields) ? schemaRecord.fields : [];
    if (fields.length === 0) {
      return;
    }

    const requiredFields = fields.filter(
      field =>
        field &&
        typeof field === 'object' &&
        !Array.isArray(field) &&
        Boolean((field as Record<string, unknown>).required)
    );
    if (!formData) {
      if (requiredFields.length > 0) {
        throw new BadRequestException('formData is required for this service request');
      }
      return;
    }
    if (typeof formData !== 'object' || Array.isArray(formData)) {
      throw new BadRequestException('formData must be a JSON object');
    }

    const dataRecord = formData as Record<string, unknown>;
    for (const field of fields) {
      if (!field || typeof field !== 'object' || Array.isArray(field)) {
        continue;
      }
      const fieldRecord = field as Record<string, unknown>;
      const key = String(fieldRecord.key || '');
      if (!key) {
        continue;
      }
      const value = dataRecord[key];
      const required = Boolean(fieldRecord.required);
      if (required && (value === undefined || value === null || value === '')) {
        throw new BadRequestException(`Missing required form field: ${key}`);
      }
      if (value === undefined || value === null || value === '') {
        continue;
      }

      const type = fieldRecord.type ? String(fieldRecord.type) : '';
      if (type && !this.isValueMatchingType(value, type)) {
        throw new BadRequestException(`Invalid type for form field "${key}". Expected ${type}`);
      }

      if (Array.isArray(fieldRecord.options) && fieldRecord.options.length > 0) {
        const allowed = fieldRecord.options.map(option => String(option));
        if (!allowed.includes(String(value))) {
          throw new BadRequestException(
            `Invalid value for form field "${key}". Allowed values: ${allowed.join(', ')}`
          );
        }
      }
    }
  }

  private isValueMatchingType(value: unknown, type: string) {
    switch (type) {
      case 'string':
        return typeof value === 'string';
      case 'number':
        return typeof value === 'number' && Number.isFinite(value);
      case 'boolean':
        return typeof value === 'boolean';
      case 'array':
        return Array.isArray(value);
      case 'object':
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      default:
        return true;
    }
  }

  private isValidServiceRequestStatusTransition(
    currentStatus: ServiceRequestStatus,
    nextStatus: ServiceRequestStatus
  ) {
    const allowedTransitions: Record<ServiceRequestStatus, ServiceRequestStatus[]> = {
      SUBMITTED: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'],
      PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CANCELLED'],
      APPROVED: ['IN_PROGRESS', 'CANCELLED'],
      REJECTED: [],
      IN_PROGRESS: ['FULFILLED', 'CANCELLED'],
      FULFILLED: ['CLOSED'],
      CLOSED: [],
      CANCELLED: [],
    } as Record<ServiceRequestStatus, ServiceRequestStatus[]>;

    if (currentStatus === nextStatus) {
      return true;
    }
    return allowedTransitions[currentStatus]?.includes(nextStatus) ?? false;
  }

  private resolveServiceItemLifecycle(
    input: {
      status?: ServiceItemStatus;
      isActive?: boolean;
    },
    existing?: {
      status: ServiceItemStatus;
      isActive: boolean;
    }
  ) {
    const status = input.status ?? existing?.status ?? ServiceItemStatus.ACTIVE;

    if (status === ServiceItemStatus.ACTIVE && input.isActive === false) {
      throw new BadRequestException('ACTIVE services must remain active');
    }
    if (
      (status === ServiceItemStatus.DRAFT || status === ServiceItemStatus.INACTIVE) &&
      input.isActive === true
    ) {
      throw new BadRequestException(`${status} services cannot be marked active`);
    }

    if (input.status !== undefined) {
      return {
        status,
        isActive: status === ServiceItemStatus.ACTIVE,
      };
    }

    return {
      status,
      isActive: input.isActive ?? existing?.isActive ?? true,
    };
  }

  private async ensureEmployeeBelongsToCompany(
    employeeId: string,
    companyId: string,
    fieldName: string
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        companyId,
      },
      select: { id: true },
    });

    if (!employee) {
      throw new BadRequestException(`${fieldName} must reference an employee in the same company`);
    }
  }

  private requireCompanyId(actor: Module18ActorContext | undefined, message: string) {
    const companyId = String(actor?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException(message);
    }
    return companyId;
  }

  private normalizePagination(skipRaw: number | undefined, takeRaw: number | undefined) {
    const skip = Number.isFinite(skipRaw) && Number(skipRaw) >= 0 ? Number(skipRaw) : 0;
    const take = Number.isFinite(takeRaw) && Number(takeRaw) > 0 ? Number(takeRaw) : 20;
    return { skip, take };
  }

  private requireText(value: string, fieldName: string) {
    const trimmed = String(value || '').trim();
    if (!trimmed) {
      throw new BadRequestException(`${fieldName} is required`);
    }
    return trimmed;
  }

  private normalizeRoleCode(roleCode?: string | null) {
    return String(roleCode || '')
      .trim()
      .toUpperCase();
  }

  private isModule18AdminRole(roleCode?: string | null) {
    return ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(
      this.normalizeRoleCode(roleCode)
    );
  }

  private generateServiceCode() {
    return `SVC-${randomUUID().slice(0, 8).toUpperCase()}`;
  }

  private generateRequestNumber() {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `SRQ-${datePart}-${randomUUID().slice(0, 6).toUpperCase()}`;
  }
}
