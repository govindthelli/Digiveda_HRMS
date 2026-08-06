import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AssetCondition,
  AssetLifecycleEventType,
  AssetRequestActivityType,
  AssetRequestUrgency,
  AssetMaintenancePriority,
  AssetMaintenanceStatus,
  AssetRequestStatus,
  AssetStatus,
  AssetType,
  DepreciationMethod,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AcknowledgeAllocationDto,
  AllocateAssetDto,
  ApproveAssetRequestDto,
  CreateAssetDto,
  CreateAssetMaintenanceRequestDto,
  CreateAssetRequestDto,
  FulfillAssetRequestDto,
  ReturnAssetDto,
  UpdateAssetDto,
  UpdateAssetMaintenanceRequestStatusDto,
} from './dto';

const ASSET_ADMIN_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER'] as const;
// Line managers are route-authorized on team-read endpoints but are NOT asset
// admins. They may view asset data for their direct reportees only.
const ASSET_MANAGER_ROLES = ['MANAGER'] as const;
const FACILITY_ASSET_TYPES: AssetType[] = [
  'FURNITURE',
  'PARKING_SLOT',
  'LOCKER',
  'ACCESS_CARD',
  'KEY',
];
const ACTIVE_MAINTENANCE_STATUSES: AssetMaintenanceStatus[] = ['OPEN', 'APPROVED', 'IN_PROGRESS'];

export interface AssetActorContext {
  employeeId?: string;
  roleCode?: string;
  companyId?: string;
}

@Injectable()
export class AssetsService {
  constructor(private readonly prisma: PrismaService) {}

  // ===== Asset Master =====

  getModuleMetadata() {
    return {
      assetTypes: Object.values(AssetType),
      assetStatuses: Object.values(AssetStatus),
      requestStatuses: Object.values(AssetRequestStatus),
      requestActivityTypes: Object.values(AssetRequestActivityType),
      requestUrgencies: Object.values(AssetRequestUrgency),
      maintenanceStatuses: Object.values(AssetMaintenanceStatus),
      maintenancePriorities: Object.values(AssetMaintenancePriority),
      lifecycleEventTypes: Object.values(AssetLifecycleEventType),
      depreciationMethods: Object.values(DepreciationMethod),
      facilityAssetTypes: FACILITY_ASSET_TYPES,
      itAssetTypes: Object.values(AssetType).filter(
        assetType => !FACILITY_ASSET_TYPES.includes(assetType)
      ),
      conditionOptions: Object.values(AssetCondition),
      adminRoleCodes: [...ASSET_ADMIN_ROLES],
    };
  }

  async createAsset(dto: CreateAssetDto, actorEmployeeId?: string, actorCompanyId?: string) {
    const assetCode = this.generateAssetCode();
    // Attribute the asset to a tenant via its location. A supplied location must
    // belong to the actor's company; when none is supplied, default to one of the
    // company's locations so the company-less Asset stays scopable. A super-admin
    // (no bound company) may create unattributed/global assets.
    const locationId = await this.resolveOwningLocationId(dto.locationId, actorCompanyId);
    const created = await this.prisma.asset.create({
      data: {
        assetCode,
        name: dto.name,
        description: dto.description,
        assetType: dto.assetType,
        status: dto.status ?? 'AVAILABLE',
        brand: dto.brand,
        model: dto.model,
        serialNumber: dto.serialNumber,
        specifications: dto.specifications ?? undefined,
        purchaseDate: dto.purchaseDate ? new Date(dto.purchaseDate) : undefined,
        purchasePrice: dto.purchasePrice,
        vendor: dto.vendor,
        invoiceNumber: dto.invoiceNumber,
        invoiceUrl: dto.invoiceUrl,
        warrantyExpiry: dto.warrantyExpiry ? new Date(dto.warrantyExpiry) : undefined,
        warrantyVendor: dto.warrantyVendor,
        amcExpiry: dto.amcExpiry ? new Date(dto.amcExpiry) : undefined,
        amcVendor: dto.amcVendor,
        locationId,
        currentLocation: dto.currentLocation,
        licenseKey: dto.licenseKey,
        licenseExpiry: dto.licenseExpiry ? new Date(dto.licenseExpiry) : undefined,
        licensedSeats: dto.licensedSeats,
        depreciationMethod: dto.depreciationMethod,
        depreciationRate: dto.depreciationRate,
        salvageValue: dto.salvageValue,
        usefulLifeMonths: dto.usefulLifeMonths,
        currentValue: dto.currentValue,
        depreciationStartDate: dto.depreciationStartDate
          ? new Date(dto.depreciationStartDate)
          : undefined,
        condition: dto.condition,
        conditionNotes: dto.conditionNotes,
      },
    });

    await this.logLifecycleEvent({
      assetId: created.id,
      eventType: 'PROCURED',
      actorEmployeeId,
      notes: 'Asset procurement recorded',
      metadata: {
        purchaseDate: created.purchaseDate?.toISOString() ?? null,
        purchasePrice: created.purchasePrice?.toString() ?? null,
        vendor: created.vendor ?? null,
        invoiceNumber: created.invoiceNumber ?? null,
      },
    });

    await this.logLifecycleEvent({
      assetId: created.id,
      eventType: 'REGISTERED',
      actorEmployeeId,
      notes: 'Asset registered',
      metadata: {
        assetCode: created.assetCode,
        assetType: created.assetType,
        status: created.status,
      },
    });

    return created;
  }

  async findAllAssets(
    params: {
      type?: AssetType | string;
      status?: AssetStatus | string;
      search?: string;
      skip?: number;
      take?: number;
    },
    actor?: AssetActorContext
  ) {
    const { type, status, search, skip = 0, take = 20 } = params;
    const where: Prisma.AssetWhereInput = {};

    if (type) where.assetType = type as AssetType;
    if (status) where.status = status as AssetStatus;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { assetCode: { contains: search, mode: 'insensitive' } },
        { brand: { contains: search, mode: 'insensitive' } },
        { serialNumber: { contains: search, mode: 'insensitive' } },
      ];
    }

    const scopedWhere = await this.scopeAssetWhere(where, actor, true);

    const [data, total] = await Promise.all([
      this.prisma.asset.findMany({
        where: scopedWhere,
        skip: Number(skip),
        take: Number(take),
        orderBy: { createdAt: 'desc' },
        include: {
          allocations: {
            where: { isActive: true },
            include: { employee: true },
          },
          maintenanceRequests: {
            where: { status: { in: ['OPEN', 'APPROVED', 'IN_PROGRESS'] } },
            orderBy: { requestedDate: 'desc' },
            take: 1,
          },
        },
      }),
      this.prisma.asset.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async findOneAsset(id: string, actor?: AssetActorContext) {
    const asset = await this.prisma.asset.findUnique({
      where: { id },
      include: {
        allocations: {
          orderBy: { allocatedDate: 'desc' },
          include: { employee: true },
        },
        maintenanceRequests: {
          orderBy: { requestedDate: 'desc' },
          include: {
            requester: true,
            approver: true,
            resolvedBy: true,
          },
        },
      },
    });
    if (!asset) throw new NotFoundException('Asset not found');
    await this.assertAssetAccess(asset, actor);
    return asset;
  }

  async updateAsset(id: string, dto: UpdateAssetDto, actor?: AssetActorContext) {
    const existing = await this.prisma.asset.findUnique({
      where: { id },
      include: { allocations: { select: { employeeId: true } } },
    });
    if (!existing) throw new NotFoundException('Asset not found');
    await this.assertAssetAccess(existing, actor);

    const data: Prisma.AssetUpdateInput = { ...dto };
    if (Object.prototype.hasOwnProperty.call(dto, 'locationId')) {
      data.locationId = await this.resolveOwningLocationId(dto.locationId, actor?.companyId);
    }
    if (dto.purchaseDate) data.purchaseDate = new Date(dto.purchaseDate);
    if (dto.warrantyExpiry) data.warrantyExpiry = new Date(dto.warrantyExpiry);
    if (dto.amcExpiry) data.amcExpiry = new Date(dto.amcExpiry);
    if (dto.licenseExpiry) data.licenseExpiry = new Date(dto.licenseExpiry);
    if (dto.depreciationStartDate) {
      data.depreciationStartDate = new Date(dto.depreciationStartDate);
    }

    const updated = await this.prisma.asset.update({
      where: { id },
      data,
    });

    await this.logLifecycleEvent({
      assetId: updated.id,
      eventType: 'UPDATED',
      actorEmployeeId: actor?.employeeId,
      notes: 'Asset record updated',
      metadata: {
        beforeStatus: existing.status,
        afterStatus: updated.status,
        updatedFields: Object.keys(dto),
      },
    });

    if (existing.status !== updated.status) {
      await this.logLifecycleEvent({
        assetId: updated.id,
        eventType: 'STATUS_CHANGED',
        actorEmployeeId: actor?.employeeId,
        notes: `Asset status changed from ${existing.status} to ${updated.status}`,
        metadata: { beforeStatus: existing.status, afterStatus: updated.status },
      });

      if (updated.status === 'DISPOSED') {
        await this.logLifecycleEvent({
          assetId: updated.id,
          eventType: 'DISPOSED',
          actorEmployeeId: actor?.employeeId,
          notes: 'Asset disposed',
          metadata: { beforeStatus: existing.status, afterStatus: updated.status },
        });
      }

      if (updated.status === 'RETIRED') {
        await this.logLifecycleEvent({
          assetId: updated.id,
          eventType: 'RETIRED',
          actorEmployeeId: actor?.employeeId,
          notes: 'Asset retired via status update',
          metadata: { beforeStatus: existing.status, afterStatus: updated.status },
        });
      }
    }

    return updated;
  }

  async deleteAsset(id: string, actor?: AssetActorContext) {
    const existing = await this.prisma.asset.findUnique({
      where: { id },
      include: { allocations: { select: { employeeId: true } } },
    });
    if (!existing) throw new NotFoundException('Asset not found');
    await this.assertAssetAccess(existing, actor);

    const retired = await this.prisma.asset.update({
      where: { id },
      data: { status: 'RETIRED' },
    });

    await this.logLifecycleEvent({
      assetId: retired.id,
      eventType: 'RETIRED',
      actorEmployeeId: actor?.employeeId,
      notes: 'Asset retired',
      metadata: { beforeStatus: existing.status, afterStatus: retired.status },
    });

    return retired;
  }

  async getDashboardStats(actor?: AssetActorContext) {
    const activeAllocationWhere: Prisma.AssetWhereInput = this.isAdminActor(actor)
      ? // Admin actors are confined to their own tenant; a super-admin (no company)
        // sees everything.
        ((await this.companyAssetScope(actor?.companyId)) ?? {})
      : actor?.employeeId
        ? { allocations: { some: { employeeId: actor.employeeId, isActive: true } } }
        : {};
    const requestWhere = this.scopeAssetRequestWhere({}, actor);
    const maintenanceWhere = this.scopeMaintenanceWhere({}, actor);
    const [total, allocated, available, inMaintenance, byType, openRequests, activeMaintenance] =
      await Promise.all([
        this.prisma.asset.count({ where: activeAllocationWhere }),
        this.prisma.asset.count({
          where: this.andAssetWhere(activeAllocationWhere, { status: 'ALLOCATED' }),
        }),
        this.prisma.asset.count({
          where: this.andAssetWhere(activeAllocationWhere, { status: 'AVAILABLE' }),
        }),
        this.prisma.asset.count({
          where: this.andAssetWhere(activeAllocationWhere, { status: 'IN_MAINTENANCE' }),
        }),
        this.prisma.asset.groupBy({
          by: ['assetType'],
          where: activeAllocationWhere,
          _count: { id: true },
        }),
        this.prisma.assetRequest.count({
          where: this.andRequestWhere(requestWhere, { status: 'PENDING' }),
        }),
        this.prisma.assetMaintenanceRequest.count({
          where: this.andMaintenanceWhere(maintenanceWhere, {
            status: { in: ACTIVE_MAINTENANCE_STATUSES },
          }),
        }),
      ]);

    return {
      total,
      allocated,
      available,
      inMaintenance,
      openRequests,
      activeMaintenance,
      byType: byType.map(item => ({
        type: item.assetType,
        count: item._count.id,
      })),
    };
  }

  async getExpiringWarranty(days = 30, actor?: AssetActorContext) {
    const now = new Date();
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + days);

    return this.prisma.asset.findMany({
      where: await this.scopeAssetWhere(
        {
          warrantyExpiry: {
            gte: now,
            lte: futureDate,
          },
          status: { notIn: ['DISPOSED', 'RETIRED'] },
        },
        actor,
        true
      ),
      orderBy: { warrantyExpiry: 'asc' },
    });
  }

  async getExpiringAmc(days = 30, actor?: AssetActorContext) {
    const now = new Date();
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + days);

    return this.prisma.asset.findMany({
      where: await this.scopeAssetWhere(
        {
          amcExpiry: {
            gte: now,
            lte: futureDate,
          },
          status: { notIn: ['DISPOSED', 'RETIRED'] },
        },
        actor,
        true
      ),
      orderBy: { amcExpiry: 'asc' },
    });
  }

  // ===== Allocations =====

  async allocateAsset(dto: AllocateAssetDto, allocatedById: string, actor?: AssetActorContext) {
    const [asset, employee] = await Promise.all([
      this.prisma.asset.findUnique({
        where: { id: dto.assetId },
        include: {
          allocations: {
            where: { isActive: true },
            take: 1,
          },
        },
      }),
      this.prisma.employee.findUnique({
        where: { id: dto.employeeId },
        select: { id: true, companyId: true },
      }),
    ]);

    if (!asset) throw new NotFoundException('Asset not found');
    if (!employee) throw new NotFoundException('Employee not found');
    if (asset.status !== 'AVAILABLE') {
      throw new BadRequestException('Only available assets can be allocated');
    }
    if (asset.allocations.length > 0) {
      throw new BadRequestException('Asset already has an active allocation');
    }

    // Tenant safety: a bound admin may only allocate within their own company, and
    // the asset and the target employee must belong to the same company. The asset
    // has no companyId, so it is matched via its company scope (allocation/location).
    const actorCompanyId = String(actor?.companyId || '').trim();
    if (actorCompanyId && employee.companyId !== actorCompanyId) {
      throw new ForbiddenException('You cannot allocate assets to employees of another company');
    }
    const targetCompanyId = employee.companyId;
    if (targetCompanyId) {
      const companyScope = await this.companyAssetScope(targetCompanyId);
      if (companyScope) {
        const inCompany = await this.prisma.asset.count({
          where: { AND: [{ id: dto.assetId }, companyScope] },
        });
        // An asset that has never been allocated and has no (or a foreign) location
        // is not yet attributable to any company — allocating it here binds it to the
        // target employee's company, which is allowed. Only reject when the asset is
        // already attributable to a DIFFERENT company.
        if (inCompany === 0 && (await this.assetHasCompanyAttribution(dto.assetId))) {
          throw new BadRequestException('Asset belongs to a different company');
        }
      }
    }

    return this.prisma.$transaction(async tx => {
      const allocation = await tx.assetAllocation.create({
        data: {
          assetId: dto.assetId,
          employeeId: dto.employeeId,
          allocatedById,
          allocatedDate: dto.allocatedDate ? new Date(dto.allocatedDate) : new Date(),
          expectedReturn: dto.expectedReturn ? new Date(dto.expectedReturn) : undefined,
          handoverNotes: dto.handoverNotes,
          isActive: true,
        },
        include: { asset: true, employee: true },
      });

      await tx.asset.update({
        where: { id: dto.assetId },
        data: { status: 'ALLOCATED' },
      });

      await tx.assetLifecycleEvent.create({
        data: {
          assetId: dto.assetId,
          eventType: 'ALLOCATED',
          actorEmployeeId: allocatedById,
          allocationId: allocation.id,
          notes: 'Asset allocated to employee',
          metadata: {
            employeeId: dto.employeeId,
            expectedReturn: dto.expectedReturn,
            handoverNotes: dto.handoverNotes,
          },
        },
      });

      await tx.assetLifecycleEvent.create({
        data: {
          assetId: dto.assetId,
          eventType: 'HANDOVER',
          actorEmployeeId: allocatedById,
          allocationId: allocation.id,
          notes: 'Asset handover completed',
          metadata: {
            employeeId: dto.employeeId,
            handoverNotes: dto.handoverNotes,
          },
        },
      });

      return allocation;
    });
  }

  async acknowledgeAllocation(
    id: string,
    dto: AcknowledgeAllocationDto,
    actor?: AssetActorContext
  ) {
    const allocation = await this.prisma.assetAllocation.findUnique({
      where: { id },
      select: { id: true, assetId: true, employeeId: true, isActive: true },
    });
    if (!allocation) throw new NotFoundException('Allocation not found');
    if (!allocation.isActive) {
      throw new BadRequestException('Cannot acknowledge an inactive allocation');
    }
    await this.assertAllocationAccess(allocation, actor);

    const updated = await this.prisma.assetAllocation.update({
      where: { id },
      data: {
        acknowledgement: dto.acknowledgement,
        acknowledgedAt: dto.acknowledgement ? new Date() : null,
      },
    });

    if (dto.acknowledgement) {
      await this.logLifecycleEvent({
        assetId: allocation.assetId,
        eventType: 'ACKNOWLEDGED',
        actorEmployeeId: actor?.employeeId,
        allocationId: allocation.id,
        notes: 'Asset handover digitally acknowledged',
      });
    }

    return updated;
  }

  async returnAsset(id: string, dto: ReturnAssetDto, actor?: AssetActorContext) {
    const allocation = await this.prisma.assetAllocation.findUnique({
      where: { id },
      include: { asset: true },
    });

    if (!allocation) throw new NotFoundException('Allocation not found');
    if (!allocation.isActive) {
      throw new BadRequestException('Allocation is already returned/inactive');
    }
    await this.assertAllocationAccess(allocation, actor);

    return this.prisma.$transaction(async tx => {
      const updatedAllocation = await tx.assetAllocation.update({
        where: { id },
        data: {
          returnDate: new Date(),
          returnCondition: dto.returnCondition,
          returnNotes: dto.returnNotes,
          returnAcceptedById: actor?.employeeId,
          isActive: false,
        },
        include: { asset: true, employee: true },
      });

      const nextStatus =
        dto.returnCondition === 'DAMAGED'
          ? 'DAMAGED'
          : dto.returnCondition === 'NEEDS_REPAIR'
            ? 'IN_MAINTENANCE'
            : 'AVAILABLE';
      await tx.asset.update({
        where: { id: allocation.assetId },
        data: {
          status: nextStatus,
          condition: dto.returnCondition ?? allocation.asset.condition ?? undefined,
        },
      });

      await tx.assetLifecycleEvent.create({
        data: {
          assetId: allocation.assetId,
          eventType: 'RETURNED',
          actorEmployeeId: actor?.employeeId,
          allocationId: allocation.id,
          notes: 'Allocated asset returned',
          metadata: {
            returnCondition: dto.returnCondition,
            returnNotes: dto.returnNotes,
            resultingAssetStatus: nextStatus,
          },
        },
      });

      const relatedRequest = await tx.assetRequest.findFirst({
        where: {
          employeeId: allocation.employeeId,
          fulfilledAssetId: allocation.assetId,
          status: 'FULFILLED',
        },
        orderBy: { fulfilledAt: 'desc' },
        select: { id: true },
      });

      if (relatedRequest) {
        await tx.assetRequest.update({
          where: { id: relatedRequest.id },
          data: { status: 'RETURNED' },
        });
        await tx.assetRequestActivity.create({
          data: {
            assetRequestId: relatedRequest.id,
            actorEmployeeId: actor?.employeeId,
            activityType: 'RETURNED',
            notes: 'Fulfilled asset returned',
            metadata: {
              allocationId: allocation.id,
              returnCondition: dto.returnCondition,
              resultingAssetStatus: nextStatus,
            },
          },
        });
      }

      return updatedAllocation;
    });
  }

  async getEmployeeAllocations(employeeId: string, actor?: AssetActorContext) {
    await this.assertEmployeeScope(employeeId, actor);
    return this.prisma.assetAllocation.findMany({
      where: { employeeId, isActive: true },
      include: { asset: true },
      orderBy: { allocatedDate: 'desc' },
    });
  }

  async getAllocationHistory(assetId: string, actor?: AssetActorContext) {
    await this.ensureAssetAccess(assetId, actor);
    return this.prisma.assetAllocation.findMany({
      where: { assetId },
      include: {
        employee: true,
      },
      orderBy: { allocatedDate: 'desc' },
    });
  }

  async getAssetHistory(assetId: string, take = 50, actor?: AssetActorContext) {
    await this.ensureAssetAccess(assetId, actor);
    return this.prisma.assetLifecycleEvent.findMany({
      where: { assetId },
      take: Number(take),
      orderBy: { eventAt: 'desc' },
      include: {
        actorEmployee: true,
        allocation: { include: { employee: true } },
        assetRequest: true,
        maintenanceRequest: true,
      },
    });
  }

  // ===== Asset Requests =====

  async createAssetRequest(dto: CreateAssetRequestDto, employeeId: string) {
    const request = await this.prisma.assetRequest.create({
      data: {
        employeeId,
        assetType: dto.assetType,
        justification: dto.justification,
        urgency: dto.urgency ?? AssetRequestUrgency.NORMAL,
        specifications: dto.specifications,
        status: 'PENDING',
      },
      include: { employee: true },
    });

    await this.createRequestActivity({
      assetRequestId: request.id,
      activityType: 'CREATED',
      actorEmployeeId: employeeId,
      notes: 'Asset request created',
      metadata: {
        assetType: request.assetType,
        urgency: request.urgency,
      },
    });

    return request;
  }

  async findAllAssetRequests(
    params: {
      status?: AssetRequestStatus | string;
      assetType?: AssetType | string;
      employeeId?: string;
      skip?: number;
      take?: number;
    },
    actor?: AssetActorContext
  ) {
    const { status, assetType, employeeId, skip = 0, take = 20 } = params;
    const where: Prisma.AssetRequestWhereInput = {};

    if (status) where.status = status as AssetRequestStatus;
    if (assetType) where.assetType = assetType as AssetType;
    if (employeeId) where.employeeId = employeeId;

    const scopedWhere = this.scopeAssetRequestWhere(where, actor);

    const [data, total] = await Promise.all([
      this.prisma.assetRequest.findMany({
        where: scopedWhere,
        skip: Number(skip),
        take: Number(take),
        orderBy: { createdAt: 'desc' },
        include: { employee: true, approver: true, fulfilledAsset: true },
      }),
      this.prisma.assetRequest.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async getMyAssetRequests(employeeId: string) {
    return this.prisma.assetRequest.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
      include: { approver: true, fulfilledAsset: true },
    });
  }

  async getPendingRequests(actor?: AssetActorContext) {
    return this.prisma.assetRequest.findMany({
      where: this.scopeAssetRequestWhere({ status: 'PENDING' }, actor),
      orderBy: { createdAt: 'asc' },
      include: { employee: true },
    });
  }

  async findOneAssetRequest(id: string, actor?: AssetActorContext) {
    const request = await this.prisma.assetRequest.findUnique({
      where: { id },
      include: {
        employee: true,
        approver: true,
        fulfilledAsset: true,
        activities: {
          orderBy: { createdAt: 'asc' },
          include: {
            actorEmployee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
              },
            },
          },
        },
      },
    });
    if (!request) throw new NotFoundException('Asset request not found');
    this.assertRequestAccess(request, actor);
    return request;
  }

  async getAssetRequestActivity(id: string, actor?: AssetActorContext) {
    const request = await this.findOneAssetRequest(id, actor);
    return request.activities;
  }

  async approveAssetRequest(
    id: string,
    dto: ApproveAssetRequestDto,
    approverId: string,
    actor?: AssetActorContext
  ) {
    const request = await this.prisma.assetRequest.findUnique({
      where: { id },
      include: { employee: { select: { id: true, companyId: true } } },
    });
    if (!request) throw new NotFoundException('Asset request not found');
    this.assertRequestAccess(request, actor);
    if (request.status !== 'PENDING') {
      throw new BadRequestException('Only pending asset requests can be approved/rejected');
    }
    if (!['APPROVED', 'REJECTED'].includes(dto.status)) {
      throw new BadRequestException('Asset request approval status must be APPROVED or REJECTED');
    }

    const updated = await this.prisma.assetRequest.update({
      where: { id },
      data: {
        status: dto.status,
        approverId,
        approvedAt: new Date(),
        approverComments: dto.approverComments,
      },
      include: { employee: true, approver: true, fulfilledAsset: true },
    });

    await this.createRequestActivity({
      assetRequestId: id,
      activityType: dto.status === 'APPROVED' ? 'APPROVED' : 'REJECTED',
      actorEmployeeId: approverId,
      notes: `Asset request ${dto.status.toLowerCase()}`,
      metadata: { approverComments: dto.approverComments, status: dto.status },
    });

    return updated;
  }

  async fulfillAssetRequest(
    id: string,
    dto: FulfillAssetRequestDto,
    fulfilledByEmployeeId: string,
    actor?: AssetActorContext
  ) {
    const request = await this.prisma.assetRequest.findUnique({
      where: { id },
      include: { employee: { select: { id: true, companyId: true } } },
    });
    if (!request) throw new NotFoundException('Asset request not found');
    this.assertRequestAccess(request, actor);
    if (request.status !== 'APPROVED') {
      throw new BadRequestException('Only approved asset requests can be fulfilled');
    }

    const asset = await this.prisma.asset.findUnique({
      where: { id: dto.fulfilledAssetId },
      include: { allocations: { where: { isActive: true }, take: 1 } },
    });
    if (!asset) throw new NotFoundException('Fulfillment asset not found');
    if (asset.status !== 'AVAILABLE') {
      throw new BadRequestException('Fulfillment asset must be available');
    }
    if (asset.assetType !== request.assetType) {
      throw new BadRequestException('Fulfillment asset type must match requested asset type');
    }
    if (asset.allocations.length > 0) {
      throw new BadRequestException('Fulfillment asset already has an active allocation');
    }
    await this.assertAssetAssignableToCompany(asset.id, request.employee.companyId);

    return this.prisma.$transaction(async tx => {
      const allocation = await tx.assetAllocation.create({
        data: {
          assetId: asset.id,
          employeeId: request.employeeId,
          allocatedById: fulfilledByEmployeeId,
          allocatedDate: new Date(),
          expectedReturn: dto.expectedReturn ? new Date(dto.expectedReturn) : undefined,
          handoverNotes: dto.handoverNotes,
          isActive: true,
        },
      });

      await tx.asset.update({
        where: { id: asset.id },
        data: { status: 'ALLOCATED' },
      });

      const fulfilled = await tx.assetRequest.update({
        where: { id },
        data: {
          status: 'FULFILLED',
          fulfilledAssetId: dto.fulfilledAssetId,
          fulfilledAt: new Date(),
        },
        include: { employee: true, approver: true, fulfilledAsset: true },
      });

      await tx.assetLifecycleEvent.createMany({
        data: [
          {
            assetId: asset.id,
            eventType: 'REQUEST_FULFILLED',
            actorEmployeeId: fulfilledByEmployeeId,
            assetRequestId: request.id,
            allocationId: allocation.id,
            notes: 'Asset request fulfilled and allocated',
            metadata: {
              employeeId: request.employeeId,
              expectedReturn: dto.expectedReturn,
            },
          },
          {
            assetId: asset.id,
            eventType: 'ALLOCATED',
            actorEmployeeId: fulfilledByEmployeeId,
            allocationId: allocation.id,
            assetRequestId: request.id,
            notes: 'Asset allocated via approved request fulfillment',
            metadata: {
              employeeId: request.employeeId,
              handoverNotes: dto.handoverNotes,
            },
          },
          {
            assetId: asset.id,
            eventType: 'HANDOVER',
            actorEmployeeId: fulfilledByEmployeeId,
            allocationId: allocation.id,
            assetRequestId: request.id,
            notes: 'Asset handover completed via approved request fulfillment',
            metadata: {
              employeeId: request.employeeId,
              handoverNotes: dto.handoverNotes,
            },
          },
        ],
      });

      await tx.assetRequestActivity.create({
        data: {
          assetRequestId: request.id,
          actorEmployeeId: fulfilledByEmployeeId,
          activityType: 'FULFILLED',
          notes: 'Asset request fulfilled',
          metadata: {
            fulfilledAssetId: asset.id,
            allocationId: allocation.id,
            expectedReturn: dto.expectedReturn,
            handoverNotes: dto.handoverNotes,
          },
        },
      });

      return fulfilled;
    });
  }

  // ===== Maintenance Requests =====

  async createMaintenanceRequest(
    dto: CreateAssetMaintenanceRequestDto,
    requesterId: string,
    actor?: AssetActorContext
  ) {
    const asset = await this.prisma.asset.findUnique({
      where: { id: dto.assetId },
      include: {
        allocations: {
          select: { employeeId: true },
        },
      },
    });
    if (!asset) throw new NotFoundException('Asset not found');
    await this.assertAssetAccess(asset, actor);
    if (['DISPOSED', 'RETIRED'].includes(asset.status)) {
      throw new BadRequestException(
        'Maintenance request cannot be created for disposed/retired asset'
      );
    }

    const openCount = await this.prisma.assetMaintenanceRequest.count({
      where: {
        assetId: dto.assetId,
        status: { in: ['OPEN', 'APPROVED', 'IN_PROGRESS'] },
      },
    });
    if (openCount > 0) {
      throw new BadRequestException('Asset already has an active maintenance request');
    }

    const request = await this.prisma.assetMaintenanceRequest.create({
      data: {
        assetId: dto.assetId,
        requesterId,
        priority: dto.priority ?? 'NORMAL',
        issueType: dto.issueType,
        description: dto.description,
        scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : undefined,
        vendorName: dto.vendorName,
        conditionBefore: asset.condition ?? undefined,
        metadata: dto.metadata as Prisma.InputJsonValue,
      },
      include: {
        asset: true,
        requester: true,
        approver: true,
        resolvedBy: true,
      },
    });

    await this.logLifecycleEvent({
      assetId: dto.assetId,
      eventType: 'MAINTENANCE_REQUESTED',
      actorEmployeeId: requesterId,
      maintenanceRequestId: request.id,
      notes: 'Maintenance request created',
      metadata: {
        priority: request.priority,
        issueType: request.issueType,
      },
    });

    return request;
  }

  async listMaintenanceRequests(
    params: {
      status?: AssetMaintenanceStatus | string;
      priority?: AssetMaintenancePriority | string;
      assetId?: string;
      assetType?: AssetType | string;
      skip?: number;
      take?: number;
    },
    actor?: AssetActorContext
  ) {
    const { status, priority, assetId, assetType, skip = 0, take = 20 } = params;

    const where: Prisma.AssetMaintenanceRequestWhereInput = {};
    if (status) where.status = status as AssetMaintenanceStatus;
    if (priority) where.priority = priority as AssetMaintenancePriority;
    if (assetId) where.assetId = assetId;
    if (assetType) where.asset = { assetType: assetType as AssetType };

    const scopedWhere = this.scopeMaintenanceWhere(where, actor);

    const [data, total] = await Promise.all([
      this.prisma.assetMaintenanceRequest.findMany({
        where: scopedWhere,
        skip: Number(skip),
        take: Number(take),
        orderBy: { requestedDate: 'desc' },
        include: {
          asset: true,
          requester: true,
          approver: true,
          resolvedBy: true,
        },
      }),
      this.prisma.assetMaintenanceRequest.count({ where: scopedWhere }),
    ]);

    return { data, total };
  }

  async findOneMaintenanceRequest(id: string, actor?: AssetActorContext) {
    const request = await this.prisma.assetMaintenanceRequest.findUnique({
      where: { id },
      include: {
        asset: {
          include: {
            allocations: {
              where: { isActive: true },
              select: { employeeId: true },
            },
          },
        },
        requester: true,
        approver: true,
        resolvedBy: true,
      },
    });
    if (!request) throw new NotFoundException('Maintenance request not found');
    this.assertMaintenanceAccess(request, actor);
    return request;
  }

  async updateMaintenanceRequestStatus(
    id: string,
    dto: UpdateAssetMaintenanceRequestStatusDto,
    actorEmployeeId: string,
    actor?: AssetActorContext
  ) {
    const request = await this.prisma.assetMaintenanceRequest.findUnique({
      where: { id },
      include: {
        requester: { select: { id: true, companyId: true } },
        asset: {
          include: {
            allocations: {
              where: { isActive: true },
              select: { employeeId: true },
            },
          },
        },
      },
    });
    if (!request) throw new NotFoundException('Maintenance request not found');
    this.assertMaintenanceAccess(request, actor);

    this.assertMaintenanceTransition(request.status, dto.status);

    // Separation of duties: the actor approving/rejecting a maintenance request
    // must not be the same person who raised it.
    if (
      (dto.status === 'APPROVED' || dto.status === 'REJECTED') &&
      request.requesterId === actorEmployeeId
    ) {
      throw new ForbiddenException(
        'You cannot approve or reject your own maintenance request; a different approver is required'
      );
    }

    return this.prisma.$transaction(async tx => {
      const updateData: Prisma.AssetMaintenanceRequestUpdateInput = {
        status: dto.status,
        scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : undefined,
        rejectReason: dto.rejectReason,
        resolutionNotes: dto.resolutionNotes,
        vendorName: dto.vendorName,
        maintenanceCost: dto.maintenanceCost,
        conditionAfter: dto.conditionAfter,
        resultingAssetStatus: dto.resultingAssetStatus,
        metadata: dto.metadata as Prisma.InputJsonValue,
      };

      if (dto.status === 'APPROVED') {
        updateData.approver = { connect: { id: actorEmployeeId } };
      }
      if (dto.status === 'IN_PROGRESS') {
        updateData.approver = {
          connect: { id: request.approverId ?? actorEmployeeId },
        };
        updateData.startedAt = new Date();
      }
      if (dto.status === 'COMPLETED') {
        updateData.resolvedBy = { connect: { id: actorEmployeeId } };
        updateData.completedAt = new Date();
      }
      if (dto.status === 'REJECTED') {
        if (!dto.rejectReason && !dto.resolutionNotes) {
          throw new BadRequestException(
            'Reject reason or resolution notes are required for rejection'
          );
        }
        updateData.approver = { connect: { id: actorEmployeeId } };
      }

      const updated = await tx.assetMaintenanceRequest.update({
        where: { id },
        data: updateData,
        include: {
          asset: true,
          requester: true,
          approver: true,
          resolvedBy: true,
        },
      });

      if (dto.status === 'IN_PROGRESS') {
        await tx.asset.update({
          where: { id: updated.assetId },
          data: { status: 'IN_MAINTENANCE' },
        });
      }

      if (dto.status === 'COMPLETED') {
        const resultingStatus = dto.resultingAssetStatus ?? 'AVAILABLE';
        await tx.asset.update({
          where: { id: updated.assetId },
          data: {
            status: resultingStatus,
            condition: dto.conditionAfter ?? undefined,
          },
        });
      }

      if (dto.status === 'CANCELLED') {
        const hasAnotherActive = await tx.assetMaintenanceRequest.count({
          where: {
            assetId: request.assetId,
            status: { in: ['OPEN', 'APPROVED', 'IN_PROGRESS'] },
            id: { not: request.id },
          },
        });
        if (hasAnotherActive === 0) {
          await tx.asset.updateMany({
            where: {
              id: request.assetId,
              status: 'IN_MAINTENANCE',
            },
            data: { status: 'AVAILABLE' },
          });
        }
      }

      await tx.assetLifecycleEvent.create({
        data: {
          assetId: updated.assetId,
          actorEmployeeId,
          maintenanceRequestId: updated.id,
          eventType: this.mapMaintenanceStatusToLifecycleEvent(dto.status),
          notes: `Maintenance request status changed from ${request.status} to ${dto.status}`,
          metadata: {
            fromStatus: request.status,
            toStatus: dto.status,
            rejectReason: dto.rejectReason,
            resolutionNotes: dto.resolutionNotes,
            resultingAssetStatus: dto.resultingAssetStatus,
          },
        },
      });

      return updated;
    });
  }

  private assertMaintenanceTransition(from: AssetMaintenanceStatus, to: AssetMaintenanceStatus) {
    if (from === to) {
      throw new BadRequestException(`Maintenance request is already in status ${to}`);
    }

    const validTransitions: Record<AssetMaintenanceStatus, AssetMaintenanceStatus[]> = {
      OPEN: ['APPROVED', 'REJECTED', 'IN_PROGRESS', 'CANCELLED'],
      APPROVED: ['IN_PROGRESS', 'CANCELLED'],
      REJECTED: [],
      IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
      COMPLETED: [],
      CANCELLED: [],
    };

    if (!validTransitions[from].includes(to)) {
      throw new BadRequestException(`Invalid maintenance status transition from ${from} to ${to}`);
    }
  }

  private mapMaintenanceStatusToLifecycleEvent(
    status: AssetMaintenanceStatus
  ): AssetLifecycleEventType {
    switch (status) {
      case 'APPROVED':
        return 'MAINTENANCE_APPROVED';
      case 'REJECTED':
        return 'MAINTENANCE_REJECTED';
      case 'IN_PROGRESS':
        return 'MAINTENANCE_STARTED';
      case 'COMPLETED':
        return 'MAINTENANCE_COMPLETED';
      case 'CANCELLED':
        return 'MAINTENANCE_CANCELLED';
      case 'OPEN':
      default:
        return 'MAINTENANCE_REQUESTED';
    }
  }

  private isAdminActor(actor?: AssetActorContext) {
    const roleCode = String(actor?.roleCode || '')
      .trim()
      .toUpperCase();
    return ASSET_ADMIN_ROLES.includes(roleCode as (typeof ASSET_ADMIN_ROLES)[number]);
  }

  private isManagerActor(actor?: AssetActorContext) {
    const roleCode = String(actor?.roleCode || '')
      .trim()
      .toUpperCase();
    return ASSET_MANAGER_ROLES.includes(roleCode as (typeof ASSET_MANAGER_ROLES)[number]);
  }

  // True when `employeeId` is a direct reportee (primary or secondary) of the actor.
  private async isDirectReportOf(employeeId: string, managerEmployeeId: string): Promise<boolean> {
    if (employeeId === managerEmployeeId) {
      return false;
    }
    const reportee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        OR: [{ reportingManagerId: managerEmployeeId }, { secondaryManagerId: managerEmployeeId }],
      },
      select: { id: true },
    });
    return Boolean(reportee);
  }

  private andAssetWhere(...filters: Prisma.AssetWhereInput[]) {
    const effectiveFilters = filters.filter(filter => Object.keys(filter).length > 0);
    if (effectiveFilters.length <= 1) {
      return effectiveFilters[0] ?? {};
    }
    return { AND: effectiveFilters };
  }

  private andRequestWhere(...filters: Prisma.AssetRequestWhereInput[]) {
    const effectiveFilters = filters.filter(filter => Object.keys(filter).length > 0);
    if (effectiveFilters.length <= 1) {
      return effectiveFilters[0] ?? {};
    }
    return { AND: effectiveFilters };
  }

  private andMaintenanceWhere(...filters: Prisma.AssetMaintenanceRequestWhereInput[]) {
    const effectiveFilters = filters.filter(filter => Object.keys(filter).length > 0);
    if (effectiveFilters.length <= 1) {
      return effectiveFilters[0] ?? {};
    }
    return { AND: effectiveFilters };
  }

  private async scopeAssetWhere(
    where: Prisma.AssetWhereInput,
    actor?: AssetActorContext,
    currentOnly = false
  ): Promise<Prisma.AssetWhereInput> {
    if (this.isAdminActor(actor)) {
      // Admin actors are confined to their own tenant. Assets have no companyId, so
      // attribute them either by an allocation to a company employee or by a
      // location belonging to the company. A super-admin (no bound company) is
      // unscoped.
      const companyScope = await this.companyAssetScope(actor?.companyId);
      return companyScope ? this.andAssetWhere(where, companyScope) : where;
    }
    if (!actor?.employeeId) {
      return where;
    }

    return this.andAssetWhere(where, {
      allocations: {
        some: {
          employeeId: actor.employeeId,
          ...(currentOnly ? { isActive: true } : {}),
        },
      },
    });
  }

  /**
   * Build a tenant filter for the company-less Asset model. An asset belongs to a
   * company when it is (a) allocated — currently or historically — to an employee of
   * that company, or (b) physically located at one of the company's locations.
   * Returns `null` for an unbound (super-admin) actor so the query stays global.
   */
  private async companyAssetScope(
    companyId?: string | null
  ): Promise<Prisma.AssetWhereInput | null> {
    const scopeCompanyId = String(companyId || '').trim();
    if (!scopeCompanyId) {
      return null;
    }

    const locations = await this.prisma.location.findMany({
      where: { companyId: scopeCompanyId },
      select: { id: true },
    });
    const locationIds = locations.map(location => location.id);

    return {
      OR: [
        { allocations: { some: { employee: { companyId: scopeCompanyId } } } },
        ...(locationIds.length ? [{ locationId: { in: locationIds } }] : []),
      ],
    } satisfies Prisma.AssetWhereInput;
  }

  /**
   * True when an asset is already attributable to a company — i.e. it has a location
   * tied to a company, or any (current or historical) allocation. Such an asset must
   * not be re-bound to a different company.
   */
  private async assetHasCompanyAttribution(assetId: string): Promise<boolean> {
    const asset = await this.prisma.asset.findUnique({
      where: { id: assetId },
      select: { locationId: true, _count: { select: { allocations: true } } },
    });
    if (!asset) {
      return false;
    }
    if (asset._count.allocations > 0) {
      return true;
    }
    if (asset.locationId) {
      const location = await this.prisma.location.findUnique({
        where: { id: asset.locationId },
        select: { id: true },
      });
      return Boolean(location);
    }
    return false;
  }

  /**
   * Resolve the location an asset should be attributed to on creation. A supplied
   * location must belong to the actor's company (else 400). When none is supplied
   * and the actor is tenant-bound, default to one of the company's locations so the
   * company-less Asset remains attributable. A super-admin (no company) is honoured
   * verbatim.
   */
  private async resolveOwningLocationId(
    requestedLocationId?: string | null,
    actorCompanyId?: string | null
  ): Promise<string | undefined> {
    const scopeCompanyId = String(actorCompanyId || '').trim();
    const requested = String(requestedLocationId || '').trim();

    if (requested) {
      if (!scopeCompanyId) {
        return requested;
      }
      const location = await this.prisma.location.findFirst({
        where: { id: requested, companyId: scopeCompanyId },
        select: { id: true },
      });
      if (!location) {
        throw new BadRequestException('Location does not belong to your company');
      }
      return location.id;
    }

    if (!scopeCompanyId) {
      return undefined;
    }

    const fallbackLocation = await this.prisma.location.findFirst({
      where: { companyId: scopeCompanyId, isActive: true },
      orderBy: [{ isHeadOffice: 'desc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    return fallbackLocation?.id ?? undefined;
  }

  private scopeAssetRequestWhere(where: Prisma.AssetRequestWhereInput, actor?: AssetActorContext) {
    if (this.isAdminActor(actor)) {
      const companyId = String(actor?.companyId || '').trim();
      return companyId ? this.andRequestWhere(where, { employee: { companyId } }) : where;
    }
    if (!actor?.employeeId) {
      return this.andRequestWhere(where, { id: '__forbidden__' });
    }
    return this.andRequestWhere(where, { employeeId: actor.employeeId });
  }

  private scopeMaintenanceWhere(
    where: Prisma.AssetMaintenanceRequestWhereInput,
    actor?: AssetActorContext
  ) {
    if (this.isAdminActor(actor)) {
      const companyId = String(actor?.companyId || '').trim();
      return companyId ? this.andMaintenanceWhere(where, { requester: { companyId } }) : where;
    }
    if (!actor?.employeeId) {
      return this.andMaintenanceWhere(where, { id: '__forbidden__' });
    }

    return this.andMaintenanceWhere(where, {
      OR: [
        { requesterId: actor.employeeId },
        {
          asset: {
            allocations: {
              some: {
                employeeId: actor.employeeId,
                isActive: true,
              },
            },
          },
        },
      ],
    });
  }

  private async assertEmployeeScope(employeeId: string, actor?: AssetActorContext) {
    if (this.isAdminActor(actor)) {
      const companyId = String(actor?.companyId || '').trim();
      if (!companyId) {
        return;
      }
      const employee = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { companyId: true },
      });
      if (!employee || employee.companyId !== companyId) {
        throw new NotFoundException('Employee not found');
      }
      return;
    }
    if (!actor?.employeeId) {
      return;
    }
    if (actor.employeeId === employeeId) {
      return;
    }
    // A line manager may view asset data for their direct reportees, matching the
    // controller-level role grant for team-read routes. Everyone else is self-only.
    if (this.isManagerActor(actor) && (await this.isDirectReportOf(employeeId, actor.employeeId))) {
      return;
    }
    throw new ForbiddenException('You do not have access to this employee asset data');
  }

  private async assertAllocationAccess(
    allocation: { employeeId: string },
    actor?: AssetActorContext
  ) {
    if (this.isAdminActor(actor)) {
      const companyId = String(actor?.companyId || '').trim();
      if (!companyId) {
        return;
      }
      const employee = await this.prisma.employee.findUnique({
        where: { id: allocation.employeeId },
        select: { companyId: true },
      });
      if (!employee || employee.companyId !== companyId) {
        throw new NotFoundException('Allocation not found');
      }
      return;
    }
    if (!actor?.employeeId || actor.employeeId !== allocation.employeeId) {
      throw new ForbiddenException('You do not have access to this allocation');
    }
  }

  private async assertAssetAccess(
    asset: { id: string; allocations?: Array<{ employeeId: string }> | null },
    actor?: AssetActorContext
  ) {
    if (this.isAdminActor(actor)) {
      // Admin actors are confined to their own tenant. The asset has no companyId,
      // so confirm it is attributable to the company (via allocation or location). A
      // super-admin (no bound company) passes. A cross-tenant id is surfaced as Not
      // Found to avoid leakage.
      await this.assertAssetInActorCompany(asset.id, actor?.companyId);
      return;
    }
    if (!actor?.employeeId) {
      return;
    }

    const hasAccess =
      Array.isArray(asset.allocations) &&
      asset.allocations.some(allocation => allocation.employeeId === actor.employeeId);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this asset');
    }
  }

  /**
   * Confirm an asset belongs to the admin actor's tenant. Throws NotFound on a
   * cross-tenant id; a super-admin (no bound company) passes.
   */
  private async assertAssetInActorCompany(assetId: string, companyId?: string | null) {
    const companyScope = await this.companyAssetScope(companyId);
    if (!companyScope) {
      return;
    }
    const match = await this.prisma.asset.count({
      where: { AND: [{ id: assetId }, companyScope] },
    });
    if (match === 0) {
      throw new NotFoundException('Asset not found');
    }
  }

  private assertRequestAccess(
    request: { employeeId: string; employee?: { companyId?: string | null } | null },
    actor?: AssetActorContext
  ) {
    if (this.isAdminActor(actor)) {
      const companyId = String(actor?.companyId || '').trim();
      if (companyId && request.employee?.companyId !== companyId) {
        throw new NotFoundException('Asset request not found');
      }
      return;
    }
    if (!actor?.employeeId) {
      return;
    }
    if (request.employeeId !== actor.employeeId) {
      throw new ForbiddenException('You do not have access to this asset request');
    }
  }

  private assertMaintenanceAccess(
    request: {
      requesterId: string;
      asset?: { allocations?: Array<{ employeeId: string }> | null } | null;
      requester?: { companyId?: string | null } | null;
    },
    actor?: AssetActorContext
  ) {
    if (this.isAdminActor(actor)) {
      const companyId = String(actor?.companyId || '').trim();
      if (companyId && request.requester?.companyId !== companyId) {
        throw new NotFoundException('Maintenance request not found');
      }
      return;
    }
    if (!actor?.employeeId) {
      return;
    }

    const isRequester = request.requesterId === actor.employeeId;
    const isCurrentAssignee =
      Array.isArray(request.asset?.allocations) &&
      request.asset?.allocations.some(allocation => allocation.employeeId === actor.employeeId);

    if (!isRequester && !isCurrentAssignee) {
      throw new ForbiddenException('You do not have access to this maintenance request');
    }
  }

  private async ensureAssetAccess(assetId: string, actor?: AssetActorContext) {
    const asset = await this.prisma.asset.findUnique({
      where: { id: assetId },
      include: {
        allocations: {
          select: { employeeId: true },
        },
      },
    });
    if (!asset) {
      throw new NotFoundException('Asset not found');
    }
    await this.assertAssetAccess(asset, actor);
    return asset;
  }

  private async assertAssetAssignableToCompany(assetId: string, companyId?: string | null) {
    const targetCompanyId = String(companyId || '').trim();
    if (!targetCompanyId) {
      return;
    }
    const companyScope = await this.companyAssetScope(targetCompanyId);
    if (!companyScope) {
      return;
    }
    const inCompany = await this.prisma.asset.count({
      where: { AND: [{ id: assetId }, companyScope] },
    });
    if (inCompany === 0 && (await this.assetHasCompanyAttribution(assetId))) {
      throw new BadRequestException('Asset belongs to a different company');
    }
  }

  private async createRequestActivity(params: {
    assetRequestId: string;
    activityType: AssetRequestActivityType;
    actorEmployeeId?: string;
    notes?: string;
    metadata?: Record<string, unknown>;
  }) {
    await this.prisma.assetRequestActivity.create({
      data: {
        assetRequestId: params.assetRequestId,
        activityType: params.activityType,
        actorEmployeeId: params.actorEmployeeId,
        notes: params.notes,
        metadata: params.metadata as Prisma.InputJsonValue,
      },
    });
  }

  private async logLifecycleEvent(params: {
    assetId?: string;
    eventType: AssetLifecycleEventType;
    actorEmployeeId?: string;
    allocationId?: string;
    assetRequestId?: string;
    maintenanceRequestId?: string;
    notes?: string;
    metadata?: Record<string, unknown>;
  }) {
    let resolvedAssetId = params.assetId;

    if (!resolvedAssetId && params.assetRequestId) {
      const request = await this.prisma.assetRequest.findUnique({
        where: { id: params.assetRequestId },
        select: { fulfilledAssetId: true },
      });
      resolvedAssetId = request?.fulfilledAssetId ?? undefined;
    }

    if (!resolvedAssetId) return;

    await this.prisma.assetLifecycleEvent.create({
      data: {
        assetId: resolvedAssetId,
        eventType: params.eventType,
        actorEmployeeId: params.actorEmployeeId,
        allocationId: params.allocationId,
        assetRequestId: params.assetRequestId,
        maintenanceRequestId: params.maintenanceRequestId,
        notes: params.notes,
        metadata: params.metadata as Prisma.InputJsonValue,
      },
    });
  }

  private generateAssetCode() {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomPart = randomUUID().slice(0, 8).toUpperCase();
    return `AST-${datePart}-${randomPart}`;
  }
}
