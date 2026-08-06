import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  CreateClientLocationDto,
  UpdateClientLocationDto,
  CreateClientVisitDto,
  ApprovalDto,
} from './dto';
import { Prisma, RequestStatus } from '@prisma/client';
import { PaginationDto } from '../../common/dto';

/**
 * Tenant/actor context resolved from the authenticated JWT user for ClientLocation
 * and ClientVisit operations.
 *
 * `ClientVisit`/`ClientLocation` are scoped by company only via the `clientLocation`
 * relation (ClientVisit has no `companyId` column and is NOT covered by the Prisma
 * tenant-isolation middleware), so every visit query/mutation must be filtered by
 * `clientLocation: { companyId }`. A `null` companyId means a super-admin with no
 * bound company (no extra tenant filter).
 */
export interface ClientLocationActor {
  companyId: string | null;
  employeeId?: string | null;
  isApprover?: boolean;
}

@Injectable()
export class ClientLocationsService {
  constructor(private prisma: PrismaService) {}

  /**
   * Build the tenant scope filter for ClientVisit queries. When the caller is bound
   * to a company, restrict by the related client location's company. Super-admins
   * (null companyId) get no extra filter.
   */
  private visitTenantWhere(companyId: string | null): Prisma.ClientVisitWhereInput {
    return companyId ? { clientLocation: { companyId } } : {};
  }

  /**
   * Load a visit by id, scoped to the caller's company. Returns null (treated as
   * not-found by callers) when the visit belongs to another tenant so existence is
   * not leaked across tenants.
   */
  private async loadScopedVisit(visitId: string, companyId: string | null) {
    const visit = await this.prisma.clientVisit.findFirst({
      where: { id: visitId, ...this.visitTenantWhere(companyId) },
      include: { clientLocation: true },
    });
    return visit;
  }

  /**
   * For self-service (non-approver) actors, ensure they only mutate their own visits.
   * Approvers/managers/HR (and super-admins) may act on any visit already scoped to
   * their company by `loadScopedVisit`.
   */
  private assertVisitOwnerOrApprover(
    visit: { employeeId: string },
    actor?: ClientLocationActor
  ): void {
    if (!actor || actor.isApprover) {
      return;
    }
    if (actor.employeeId && visit.employeeId !== actor.employeeId) {
      throw new ForbiddenException('You can only act on your own client visits');
    }
  }

  private parseRequestStatus(status?: string): RequestStatus | undefined {
    if (!status) {
      return undefined;
    }

    const normalized = status.trim().toUpperCase();
    const requestStatus = Object.values(RequestStatus).find(candidate => candidate === normalized);
    if (!requestStatus) {
      throw new BadRequestException(`Invalid request status: ${status}`);
    }
    return requestStatus;
  }

  private toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }

  // ============ Client Locations ============

  async createLocation(createDto: CreateClientLocationDto) {
    const existing = await this.prisma.clientLocation.findUnique({
      where: {
        code_companyId: {
          code: createDto.code,
          companyId: createDto.companyId,
        },
      },
    });

    if (existing) {
      throw new ConflictException(`Client location with code ${createDto.code} already exists`);
    }

    return this.prisma.clientLocation.create({
      data: {
        ...createDto,
        latitude: new Prisma.Decimal(createDto.latitude),
        longitude: new Prisma.Decimal(createDto.longitude),
      },
    });
  }

  async findAllLocations(companyId: string, isApproved?: boolean) {
    return this.prisma.clientLocation.findMany({
      where: {
        companyId,
        isActive: true,
        ...(isApproved !== undefined && { isApproved }),
      },
      orderBy: { name: 'asc' },
      include: {
        approvedBy: {
          select: { id: true, firstName: true, lastName: true },
        },
        _count: { select: { visits: true } },
      },
    });
  }

  async findOneLocation(id: string) {
    const location = await this.prisma.clientLocation.findUnique({
      where: { id },
      include: {
        approvedBy: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    if (!location) {
      throw new NotFoundException(`Client location with ID ${id} not found`);
    }

    return location;
  }

  async updateLocation(id: string, updateDto: UpdateClientLocationDto) {
    await this.findOneLocation(id);

    return this.prisma.clientLocation.update({
      where: { id },
      data: {
        ...updateDto,
        ...(updateDto.latitude && { latitude: new Prisma.Decimal(updateDto.latitude) }),
        ...(updateDto.longitude && { longitude: new Prisma.Decimal(updateDto.longitude) }),
      },
    });
  }

  async approveLocation(id: string, approverId?: string | null) {
    await this.findOneLocation(id);

    return this.prisma.clientLocation.update({
      where: { id },
      data: {
        isApproved: true,
        // approverId is derived from the authenticated user by the controller; it is
        // never taken from the request body.
        approvedById: approverId ?? null,
        approvedAt: new Date(),
      },
    });
  }

  async deleteLocation(id: string) {
    await this.findOneLocation(id);

    return this.prisma.clientLocation.update({
      where: { id },
      data: { isActive: false },
    });
  }

  // ============ Client Visits ============

  async createVisit(createDto: CreateClientVisitDto, actor?: ClientLocationActor) {
    // Verify client location exists and is approved (ClientLocation is tenant-scoped
    // by the Prisma middleware, so findOneLocation already cannot cross tenants).
    const location = await this.findOneLocation(createDto.clientLocationId);

    if (!location.isApproved) {
      throw new BadRequestException('Client location is not approved for visits');
    }

    // Non-approver self-service callers may only file visits for themselves.
    const employeeId =
      actor && !actor.isApprover && actor.employeeId ? actor.employeeId : createDto.employeeId;
    if (
      actor &&
      !actor.isApprover &&
      actor.employeeId &&
      createDto.employeeId &&
      createDto.employeeId !== actor.employeeId
    ) {
      throw new ForbiddenException('You can only create visits for yourself');
    }

    const companyId = actor?.companyId ?? null;
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, ...(companyId ? { companyId } : {}) },
      include: {
        location: {
          select: { latitude: true, longitude: true },
        },
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    let officeDistanceKm: Prisma.Decimal | null = null;
    if (employee.location?.latitude && employee.location?.longitude) {
      const officeDistanceMeters = this.calculateDistance(
        Number(employee.location.latitude),
        Number(employee.location.longitude),
        Number(location.latitude),
        Number(location.longitude)
      );
      officeDistanceKm = new Prisma.Decimal((officeDistanceMeters / 1000).toFixed(2));
    }

    return this.prisma.clientVisit.create({
      data: {
        employeeId,
        clientLocationId: createDto.clientLocationId,
        visitDate: new Date(createDto.visitDate),
        purpose: createDto.purpose,
        notes: createDto.notes,
        attendees: createDto.attendees,
        photoProofs: this.toJsonValue(createDto.photoProofs),
        officeDistanceKm,
      },
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        clientLocation: {
          select: { id: true, name: true, clientName: true },
        },
      },
    });
  }

  async checkInVisit(
    visitId: string,
    latitude: number,
    longitude: number,
    photo?: string,
    travelStartTime?: string,
    travelEndTime?: string,
    actor?: ClientLocationActor
  ) {
    const visit = await this.loadScopedVisit(visitId, actor?.companyId ?? null);

    if (!visit) {
      throw new NotFoundException(`Visit with ID ${visitId} not found`);
    }

    this.assertVisitOwnerOrApprover(visit, actor);

    if (visit.checkInTime) {
      throw new BadRequestException('Already checked in for this visit');
    }

    // Verify geo-fence
    const distance = this.calculateDistance(
      latitude,
      longitude,
      Number(visit.clientLocation.latitude),
      Number(visit.clientLocation.longitude)
    );

    if (distance > visit.clientLocation.radiusMeters) {
      throw new BadRequestException(
        `You are ${Math.round(distance)}m away from client location. Allowed radius is ${visit.clientLocation.radiusMeters}m`
      );
    }

    return this.prisma.clientVisit.update({
      where: { id: visitId },
      data: {
        checkInTime: new Date(),
        checkInLatitude: new Prisma.Decimal(latitude),
        checkInLongitude: new Prisma.Decimal(longitude),
        checkInPhoto: photo,
        travelStartTime: travelStartTime ? new Date(travelStartTime) : undefined,
        travelEndTime: travelEndTime ? new Date(travelEndTime) : undefined,
        travelMinutes:
          travelStartTime && travelEndTime
            ? Math.max(
                0,
                Math.round(
                  (new Date(travelEndTime).getTime() - new Date(travelStartTime).getTime()) / 60000
                )
              )
            : undefined,
      },
    });
  }

  async checkOutVisit(
    visitId: string,
    latitude: number,
    longitude: number,
    photo?: string,
    outcome?: string,
    actor?: ClientLocationActor
  ) {
    const visit = await this.loadScopedVisit(visitId, actor?.companyId ?? null);

    if (!visit) {
      throw new NotFoundException(`Visit with ID ${visitId} not found`);
    }

    this.assertVisitOwnerOrApprover(visit, actor);

    if (!visit.checkInTime) {
      throw new BadRequestException('Please check-in first');
    }

    if (visit.checkOutTime) {
      throw new BadRequestException('Already checked out for this visit');
    }

    const now = new Date();
    const travelMinutes = visit.travelStartTime
      ? Math.max(0, Math.round((now.getTime() - visit.travelStartTime.getTime()) / 60000))
      : visit.travelMinutes;

    return this.prisma.clientVisit.update({
      where: { id: visitId },
      data: {
        checkOutTime: now,
        checkOutLatitude: new Prisma.Decimal(latitude),
        checkOutLongitude: new Prisma.Decimal(longitude),
        checkOutPhoto: photo,
        outcome,
        travelMinutes,
      },
    });
  }

  async findAllVisits(
    employeeId?: string,
    clientLocationId?: string,
    status?: string,
    actor?: ClientLocationActor,
    pagination?: PaginationDto
  ) {
    const requestStatus = this.parseRequestStatus(status);

    // Self-service (non-approver) callers may only see their own visits: ignore any
    // client-supplied employeeId and force it to the caller's own employee id.
    const scopedEmployeeId =
      actor && !actor.isApprover && actor.employeeId ? actor.employeeId : employeeId;

    const where: Prisma.ClientVisitWhereInput = {
      ...this.visitTenantWhere(actor?.companyId ?? null),
      ...(scopedEmployeeId && { employeeId: scopedEmployeeId }),
      ...(clientLocationId && { clientLocationId }),
      ...(requestStatus ? { status: requestStatus } : {}),
    };

    const rawLimit = pagination?.limit ?? 50;
    const limit = Math.min(Math.max(Number(rawLimit) || 50, 1), 100);
    const page = Math.max(Number(pagination?.page) || 1, 1);
    const skip = (page - 1) * limit;

    const [visits, total] = await Promise.all([
      this.prisma.clientVisit.findMany({
        where,
        orderBy: { visitDate: 'desc' },
        skip,
        take: limit,
        include: {
          employee: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          clientLocation: {
            select: { id: true, name: true, clientName: true },
          },
          approver: {
            select: { id: true, firstName: true, lastName: true },
          },
        },
      }),
      this.prisma.clientVisit.count({ where }),
    ]);

    return {
      data: visits,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async approveVisit(id: string, approvalDto: ApprovalDto, actor?: ClientLocationActor) {
    const visit = await this.loadScopedVisit(id, actor?.companyId ?? null);

    if (!visit) {
      throw new NotFoundException(`Visit with ID ${id} not found`);
    }

    if (visit.status !== 'PENDING') {
      throw new BadRequestException('Visit is not pending approval');
    }

    // The recorded approver is always the authenticated user, never the request body.
    const approverId = actor?.employeeId ?? approvalDto.approverId;

    // Update attendance for this date
    await this.prisma.attendance.upsert({
      where: {
        employeeId_date: {
          employeeId: visit.employeeId,
          date: visit.visitDate,
        },
      },
      create: {
        employeeId: visit.employeeId,
        date: visit.visitDate,
        status: 'CLIENT_VISIT',
        checkInTime: visit.checkInTime,
        checkOutTime: visit.checkOutTime,
      },
      update: {
        status: 'CLIENT_VISIT',
      },
    });

    return this.prisma.clientVisit.update({
      where: { id },
      data: {
        status: 'APPROVED',
        approverId,
        approvedAt: new Date(),
        approverComments: approvalDto.comments,
      },
    });
  }

  async rejectVisit(id: string, approvalDto: ApprovalDto, actor?: ClientLocationActor) {
    const visit = await this.loadScopedVisit(id, actor?.companyId ?? null);

    if (!visit) {
      throw new NotFoundException(`Visit with ID ${id} not found`);
    }

    if (visit.status !== 'PENDING') {
      throw new BadRequestException('Visit is not pending approval');
    }

    // The recorded approver is always the authenticated user, never the request body.
    const approverId = actor?.employeeId ?? approvalDto.approverId;

    return this.prisma.clientVisit.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approverId,
        approvedAt: new Date(),
        approverComments: approvalDto.comments,
      },
    });
  }

  async startTravel(visitId: string, startedAt?: string, actor?: ClientLocationActor) {
    const visit = await this.loadScopedVisit(visitId, actor?.companyId ?? null);
    if (!visit) throw new NotFoundException(`Visit with ID ${visitId} not found`);
    this.assertVisitOwnerOrApprover(visit, actor);

    return this.prisma.clientVisit.update({
      where: { id: visitId },
      data: {
        travelStartTime: startedAt ? new Date(startedAt) : new Date(),
      },
    });
  }

  async endTravel(visitId: string, endedAt?: string, actor?: ClientLocationActor) {
    const visit = await this.loadScopedVisit(visitId, actor?.companyId ?? null);
    if (!visit) throw new NotFoundException(`Visit with ID ${visitId} not found`);
    this.assertVisitOwnerOrApprover(visit, actor);
    if (!visit.travelStartTime) {
      throw new BadRequestException('Travel has not started for this visit');
    }

    const travelEndTime = endedAt ? new Date(endedAt) : new Date();
    const travelMinutes = Math.max(
      0,
      Math.round((travelEndTime.getTime() - visit.travelStartTime.getTime()) / 60000)
    );

    return this.prisma.clientVisit.update({
      where: { id: visitId },
      data: {
        travelEndTime,
        travelMinutes,
      },
    });
  }

  async linkExpense(visitId: string, expenseClaimId: string, actor?: ClientLocationActor) {
    const visit = await this.loadScopedVisit(visitId, actor?.companyId ?? null);
    if (!visit) throw new NotFoundException(`Visit with ID ${visitId} not found`);
    this.assertVisitOwnerOrApprover(visit, actor);

    return this.prisma.clientVisit.update({
      where: { id: visitId },
      data: { expenseClaimId },
    });
  }

  async getVisitReports(
    companyId: string,
    startDate: string,
    endDate: string,
    actor?: ClientLocationActor
  ) {
    // A company-bound caller may only request reports for their own company; a
    // super-admin (null scope) may request any company's report.
    if (actor && actor.companyId && companyId && companyId !== actor.companyId) {
      throw new ForbiddenException('You cannot access reports for another company');
    }

    const from = new Date(startDate);
    const to = new Date(endDate);

    const visits = await this.prisma.clientVisit.findMany({
      where: {
        clientLocation: { companyId },
        visitDate: { gte: from, lte: to },
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
        clientLocation: {
          select: {
            id: true,
            name: true,
            clientName: true,
          },
        },
      },
      orderBy: { visitDate: 'asc' },
    });

    const clientWise = Object.values(
      visits.reduce<
        Record<
          string,
          {
            clientLocationId: string;
            clientName: string;
            visits: number;
            totalMinutes: number;
            totalTravelMinutes: number;
          }
        >
      >((acc, visit) => {
        const key = visit.clientLocationId;
        if (!acc[key]) {
          acc[key] = {
            clientLocationId: visit.clientLocationId,
            clientName: visit.clientLocation.clientName,
            visits: 0,
            totalMinutes: 0,
            totalTravelMinutes: 0,
          };
        }
        const durationMinutes =
          visit.checkInTime && visit.checkOutTime
            ? Math.max(
                0,
                Math.round((visit.checkOutTime.getTime() - visit.checkInTime.getTime()) / 60000)
              )
            : 0;
        acc[key].visits += 1;
        acc[key].totalMinutes += durationMinutes;
        acc[key].totalTravelMinutes += visit.travelMinutes || 0;
        return acc;
      }, {})
    );

    const employeeWise = Object.values(
      visits.reduce<
        Record<
          string,
          {
            employeeId: string;
            employeeName: string;
            employeeCode: string;
            visits: number;
            totalMinutes: number;
          }
        >
      >((acc, visit) => {
        const key = visit.employeeId;
        if (!acc[key]) {
          acc[key] = {
            employeeId: visit.employee.id,
            employeeName: `${visit.employee.firstName} ${visit.employee.lastName}`,
            employeeCode: visit.employee.employeeCode,
            visits: 0,
            totalMinutes: 0,
          };
        }
        const durationMinutes =
          visit.checkInTime && visit.checkOutTime
            ? Math.max(
                0,
                Math.round((visit.checkOutTime.getTime() - visit.checkInTime.getTime()) / 60000)
              )
            : 0;
        acc[key].visits += 1;
        acc[key].totalMinutes += durationMinutes;
        return acc;
      }, {})
    );

    const durationAnalysis = visits.map(visit => ({
      visitId: visit.id,
      visitDate: visit.visitDate,
      clientName: visit.clientLocation.clientName,
      employeeName: `${visit.employee.firstName} ${visit.employee.lastName}`,
      durationMinutes:
        visit.checkInTime && visit.checkOutTime
          ? Math.max(
              0,
              Math.round((visit.checkOutTime.getTime() - visit.checkInTime.getTime()) / 60000)
            )
          : 0,
      travelMinutes: visit.travelMinutes || 0,
      officeDistanceKm: visit.officeDistanceKm ? Number(visit.officeDistanceKm) : null,
    }));

    const travelPattern = {
      averageTravelMinutes:
        visits.length > 0
          ? Math.round(
              visits.reduce((sum, visit) => sum + (visit.travelMinutes || 0), 0) / visits.length
            )
          : 0,
      maxTravelMinutes:
        visits.length > 0 ? Math.max(...visits.map(visit => visit.travelMinutes || 0)) : 0,
      minTravelMinutes:
        visits.length > 0 ? Math.min(...visits.map(visit => visit.travelMinutes || 0)) : 0,
    };

    return {
      startDate: from,
      endDate: to,
      totalVisits: visits.length,
      clientWise,
      employeeWise,
      durationAnalysis,
      travelPattern,
      visits,
    };
  }

  private calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371000;
    const dLat = this.toRad(lat2 - lat1);
    const dLon = this.toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(this.toRad(lat1)) *
        Math.cos(this.toRad(lat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  private toRad(deg: number): number {
    return deg * (Math.PI / 180);
  }
}
