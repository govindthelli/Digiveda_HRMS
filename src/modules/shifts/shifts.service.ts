import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  resolveTenantScopeCompanyId,
  resolveScopedCompanyId,
} from '../../common/utils/tenant-scope.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CreateShiftDto, UpdateShiftDto, AssignShiftDto } from './dto';
import { Prisma } from '@prisma/client';

@Injectable()
export class ShiftsService {
  constructor(private prisma: PrismaService) {}

  private roleCode(actor?: AuthenticatedUser): string {
    return String(actor?.role?.code || actor?.roleCode || '')
      .trim()
      .toUpperCase();
  }

  private tenantScope(actor?: AuthenticatedUser): string | null {
    return resolveTenantScopeCompanyId(actor);
  }

  /**
   * Resolve the approving employee id for a swap/bid action from the authenticated
   * actor (the body value is ignored). Verifies (1) the requester's company matches
   * the actor's tenant and (2) the actor manages the requester or is HR/SUPER_ADMIN.
   */
  private async resolveShiftApprover(
    actor: AuthenticatedUser | undefined,
    requesterEmployeeId: string,
    fallbackApproverId: string
  ): Promise<string> {
    if (!actor) {
      return fallbackApproverId;
    }

    const roleCode = this.roleCode(actor);
    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    const actorCompanyId = this.tenantScope(actor);

    // Only a PLATFORM-global super admin (tenant-unbound; scope null) may cross tenants.
    // A tenant-bound SUPER_ADMIN must still pass the company check below (CWE-639).
    if (roleCode === 'SUPER_ADMIN' && actorCompanyId === null) {
      return actorEmployeeId || fallbackApproverId;
    }

    const requester = await this.prisma.employee.findUnique({
      where: { id: requesterEmployeeId },
      select: {
        id: true,
        companyId: true,
        reportingManagerId: true,
        secondaryManagerId: true,
        hrPartnerId: true,
        skipLevelManagerId: true,
      },
    });

    if (!requester) {
      throw new NotFoundException('Shift request employee not found');
    }

    if (actorCompanyId && requester.companyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company shift approval is not allowed');
    }

    if (roleCode === 'SUPER_ADMIN' || roleCode === 'HR_ADMIN' || roleCode === 'HR_MANAGER') {
      if (!actorEmployeeId) {
        throw new ForbiddenException('Authenticated employee profile is required to approve');
      }
      return actorEmployeeId;
    }

    if (
      roleCode === 'MANAGER' &&
      actorEmployeeId &&
      [
        requester.reportingManagerId,
        requester.secondaryManagerId,
        requester.hrPartnerId,
        requester.skipLevelManagerId,
      ].includes(actorEmployeeId)
    ) {
      return actorEmployeeId;
    }

    throw new ForbiddenException('You are not allowed to approve this shift request');
  }

  /**
   * Resolve the subject employee for a self-service shift request. Non-privileged
   * actors are always bound to their own employee profile (any requested id is
   * rejected); privileged actors (manager/HR/super-admin) may target another
   * employee, which is later tenant-verified by the caller.
   */
  private resolveRequestSubject(
    actor: AuthenticatedUser | undefined,
    requestedEmployeeId?: string | null
  ): string {
    const requested = String(requestedEmployeeId || '').trim() || null;
    if (!actor) {
      if (!requested) {
        throw new BadRequestException('Employee ID is required');
      }
      return requested;
    }

    const roleCode = this.roleCode(actor);
    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    const privileged = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(roleCode);

    if (!privileged) {
      if (!actorEmployeeId) {
        throw new ForbiddenException('Authenticated employee profile is required');
      }
      if (requested && requested !== actorEmployeeId) {
        throw new ForbiddenException('You can only create shift requests for yourself');
      }
      return actorEmployeeId;
    }

    return (
      requested ||
      actorEmployeeId ||
      (() => {
        throw new BadRequestException('Employee ID is required');
      })()
    );
  }

  /**
   * Verify every supplied employeeId and shiftId belongs to the actor's tenant.
   * Super-admins (null scope) pass. Cross-tenant references are reported as
   * not-found to avoid leaking existence.
   */
  private async assertShiftRequestInTenant(
    actor: AuthenticatedUser | undefined,
    employeeIds: Array<string | null | undefined>,
    shiftIds: Array<string | null | undefined>
  ): Promise<void> {
    const companyId = this.tenantScope(actor);
    if (companyId === null) {
      return;
    }

    const uniqueEmployeeIds = [
      ...new Set(employeeIds.map(id => String(id || '').trim()).filter(Boolean)),
    ];
    for (const employeeId of uniqueEmployeeIds) {
      const employee = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { id: true, companyId: true },
      });
      if (!employee || employee.companyId !== companyId) {
        throw new NotFoundException('Shift request employee not found');
      }
    }

    const uniqueShiftIds = [
      ...new Set(shiftIds.map(id => String(id || '').trim()).filter(Boolean)),
    ];
    for (const shiftId of uniqueShiftIds) {
      const shift = await this.prisma.shift.findUnique({
        where: { id: shiftId },
        select: { id: true, companyId: true },
      });
      if (!shift || shift.companyId !== companyId) {
        throw new NotFoundException('Shift not found');
      }
    }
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

  async create(createShiftDto: CreateShiftDto) {
    // Check for duplicate code within company
    const existing = await this.prisma.shift.findUnique({
      where: {
        code_companyId: {
          code: createShiftDto.code,
          companyId: createShiftDto.companyId,
        },
      },
    });

    if (existing) {
      throw new ConflictException(`Shift with code ${createShiftDto.code} already exists`);
    }

    // Map DTO fields explicitly into the Prisma input rather than spreading the
    // whole DTO, so the persisted shape is decoupled from DTO membership and a
    // future DTO field can never silently become a persisted column.
    const data: Prisma.ShiftUncheckedCreateInput = {
      name: createShiftDto.name,
      code: createShiftDto.code,
      startTime: createShiftDto.startTime,
      endTime: createShiftDto.endTime,
      gracePeriodMinutes: createShiftDto.gracePeriodMinutes,
      breakDurationMinutes: createShiftDto.breakDurationMinutes,
      shiftType: createShiftDto.shiftType,
      isFlexible: createShiftDto.isFlexible,
      isNightShift: createShiftDto.isNightShift,
      isCrossDayShift: createShiftDto.isCrossDayShift,
      minimumWorkingHours: createShiftDto.minimumWorkingHours,
      isOvertimeEligible: createShiftDto.isOvertimeEligible,
      overtimeRateMultiplier: createShiftDto.overtimeRateMultiplier,
      nightShiftAllowance: createShiftDto.nightShiftAllowance,
      shiftAllowance: createShiftDto.shiftAllowance,
      shiftDifferentialMultiplier: createShiftDto.shiftDifferentialMultiplier,
      weekendPremiumMultiplier: createShiftDto.weekendPremiumMultiplier,
      holidayPremiumMultiplier: createShiftDto.holidayPremiumMultiplier,
      companyId: createShiftDto.companyId,
      splitShiftConfig: this.toJsonValue(createShiftDto.splitShiftConfig),
      rotationPattern: this.toJsonValue(createShiftDto.rotationPattern),
      weekendRule: this.toJsonValue(createShiftDto.weekendRule),
    };

    return this.prisma.shift.create({ data });
  }

  async findAll(companyId: string) {
    return this.prisma.shift.findMany({
      where: { companyId, isActive: true },
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: { employeeShifts: true },
        },
      },
    });
  }

  async findOne(id: string) {
    const shift = await this.prisma.shift.findUnique({
      where: { id },
      include: {
        employeeShifts: {
          where: { isActive: true },
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    });

    if (!shift) {
      throw new NotFoundException(`Shift with ID ${id} not found`);
    }

    return shift;
  }

  async update(id: string, updateShiftDto: UpdateShiftDto) {
    await this.findOne(id);

    // Map DTO fields explicitly (companyId is intentionally omitted from
    // UpdateShiftDto and never re-mapped here, so a shift can never be moved
    // across tenants). Undefined fields are skipped by Prisma, preserving the
    // partial-update semantics.
    const data: Prisma.ShiftUncheckedUpdateInput = {
      name: updateShiftDto.name,
      code: updateShiftDto.code,
      startTime: updateShiftDto.startTime,
      endTime: updateShiftDto.endTime,
      gracePeriodMinutes: updateShiftDto.gracePeriodMinutes,
      breakDurationMinutes: updateShiftDto.breakDurationMinutes,
      shiftType: updateShiftDto.shiftType,
      isFlexible: updateShiftDto.isFlexible,
      isNightShift: updateShiftDto.isNightShift,
      isCrossDayShift: updateShiftDto.isCrossDayShift,
      minimumWorkingHours: updateShiftDto.minimumWorkingHours,
      isOvertimeEligible: updateShiftDto.isOvertimeEligible,
      overtimeRateMultiplier: updateShiftDto.overtimeRateMultiplier,
      nightShiftAllowance: updateShiftDto.nightShiftAllowance,
      shiftAllowance: updateShiftDto.shiftAllowance,
      shiftDifferentialMultiplier: updateShiftDto.shiftDifferentialMultiplier,
      weekendPremiumMultiplier: updateShiftDto.weekendPremiumMultiplier,
      holidayPremiumMultiplier: updateShiftDto.holidayPremiumMultiplier,
      splitShiftConfig: this.toJsonValue(updateShiftDto.splitShiftConfig),
      rotationPattern: this.toJsonValue(updateShiftDto.rotationPattern),
      weekendRule: this.toJsonValue(updateShiftDto.weekendRule),
    };

    return this.prisma.shift.update({ where: { id }, data });
  }

  async remove(id: string) {
    await this.findOne(id);

    // Soft delete by setting isActive to false
    return this.prisma.shift.update({
      where: { id },
      data: { isActive: false },
    });
  }

  // Assign shift to employee
  async assignToEmployee(assignShiftDto: AssignShiftDto, actor?: AuthenticatedUser) {
    // Verify the target employee and shift belong to the actor's tenant before
    // mutating roster state (super-admins pass).
    await this.assertShiftRequestInTenant(
      actor,
      [assignShiftDto.employeeId],
      [assignShiftDto.shiftId]
    );

    return this.assignToEmployeeWithClient(this.prisma, assignShiftDto);
  }

  /**
   * Deactivate the employee's current active assignment and create the new one.
   * Accepts either the root PrismaService or a transaction client so callers can
   * compose multiple assignments atomically (see bulkAssignShift). The tenant
   * check is the caller's responsibility.
   */
  private async assignToEmployeeWithClient(
    client: Prisma.TransactionClient | PrismaService,
    assignShiftDto: AssignShiftDto
  ) {
    // effectiveFrom/effectiveTo are @IsDateString() (documented as YYYY-MM-DD) and the
    // global ValidationPipe runs with enableImplicitConversion:false, so they arrive as
    // raw strings. EmployeeShift.effective* are Prisma DateTime columns which reject a
    // bare date-only string -> coerce to Date here (covers both assign and bulk-assign).
    const effectiveFrom = new Date(assignShiftDto.effectiveFrom);
    const effectiveTo = assignShiftDto.effectiveTo
      ? new Date(assignShiftDto.effectiveTo)
      : undefined;

    // Deactivate current active shift for employee if exists
    await client.employeeShift.updateMany({
      where: {
        employeeId: assignShiftDto.employeeId,
        isActive: true,
      },
      data: {
        isActive: false,
        effectiveTo: effectiveFrom,
      },
    });

    return client.employeeShift.create({
      data: {
        employeeId: assignShiftDto.employeeId,
        shiftId: assignShiftDto.shiftId,
        effectiveFrom,
        effectiveTo,
        rotationPattern: assignShiftDto.rotationPattern,
        isActive: true,
      },
      include: {
        shift: true,
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });
  }

  /**
   * Roster reads are self-or-reportee-or-HR. The tenant check alone is not enough: the route
   * @Roles includes EMPLOYEE, so without this gate any employee could enumerate a same-tenant
   * colleague's shift/schedule by employeeId (horizontal IDOR). Mirrors overtime.assertManagesEmployee.
   */
  private async assertCanReadEmployeeRoster(
    actor: AuthenticatedUser | undefined,
    employeeId: string
  ) {
    if (!actor) {
      return; // internal/system callers
    }
    const roleCode = this.roleCode(actor);
    if (['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(roleCode)) {
      return; // privileged tenant roles may view any roster within their (already-verified) tenant
    }
    const actorEmployeeId = String(actor?.employee?.id || '').trim();
    if (actorEmployeeId && actorEmployeeId === employeeId) {
      return; // self
    }
    if (roleCode === 'MANAGER' && actorEmployeeId) {
      const target = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: {
          reportingManagerId: true,
          secondaryManagerId: true,
          hrPartnerId: true,
          skipLevelManagerId: true,
        },
      });
      if (
        target &&
        [
          target.reportingManagerId,
          target.secondaryManagerId,
          target.hrPartnerId,
          target.skipLevelManagerId,
        ].includes(actorEmployeeId)
      ) {
        return; // manager of the target
      }
    }
    throw new ForbiddenException("You can only view your own or your reports' shift roster");
  }

  // Get current shift for employee
  async getEmployeeCurrentShift(employeeId: string, actor?: AuthenticatedUser) {
    // Tenant-verify the target before reading their roster (super-admins pass).
    await this.assertShiftRequestInTenant(actor, [employeeId], []);
    // Then enforce per-record ownership (self / reportee / HR), not just tenant membership.
    await this.assertCanReadEmployeeRoster(actor, employeeId);

    const employeeShift = await this.prisma.employeeShift.findFirst({
      where: {
        employeeId,
        isActive: true,
      },
      include: {
        shift: true,
      },
    });

    return employeeShift?.shift || null;
  }

  /**
   * Execute rotating-shift assignments. For every active EmployeeShift carrying a
   * rotationPattern (e.g. { "week1": "MORNING", "week2": "EVENING" }), determine
   * the rotation slot for `referenceDate` based on whole weeks elapsed since
   * effectiveFrom, resolve the target shift (by code or name within the employee's
   * company) and switch the assignment's active shift when it differs. Invoked
   * weekly by the scheduler so rotation patterns are actually applied rather than
   * being dead configuration.
   */
  async applyShiftRotations(
    referenceDate: Date = new Date()
  ): Promise<{ evaluated: number; rotated: number }> {
    const assignments = await this.prisma.employeeShift.findMany({
      where: {
        isActive: true,
        rotationPattern: { not: Prisma.DbNull },
        effectiveFrom: { lte: referenceDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: referenceDate } }],
      },
      include: {
        shift: { select: { id: true, companyId: true } },
      },
    });

    let rotated = 0;
    for (const assignment of assignments) {
      const pattern = assignment.rotationPattern;
      if (!pattern || typeof pattern !== 'object' || Array.isArray(pattern)) {
        continue;
      }

      const weekKeys = Object.keys(pattern as Record<string, unknown>)
        .filter(key => /^week\s*\d+$/i.test(key.trim()))
        .sort((a, b) => this.extractWeekNumber(a) - this.extractWeekNumber(b));
      if (weekKeys.length === 0) {
        continue;
      }

      const weeksElapsed = Math.floor(
        (referenceDate.getTime() - new Date(assignment.effectiveFrom).getTime()) /
          (7 * 24 * 60 * 60 * 1000)
      );
      const slot = ((weeksElapsed % weekKeys.length) + weekKeys.length) % weekKeys.length;
      const targetRef = String((pattern as Record<string, unknown>)[weekKeys[slot]] ?? '').trim();
      if (!targetRef) {
        continue;
      }

      const companyId = assignment.shift?.companyId;
      if (!companyId) {
        continue;
      }

      const targetShift = await this.prisma.shift.findFirst({
        where: {
          companyId,
          isActive: true,
          OR: [{ code: targetRef }, { name: targetRef }],
        },
        select: { id: true },
      });

      if (!targetShift || targetShift.id === assignment.shiftId) {
        continue;
      }

      await this.prisma.employeeShift.update({
        where: { id: assignment.id },
        data: { shiftId: targetShift.id },
      });
      rotated += 1;
    }

    return { evaluated: assignments.length, rotated };
  }

  private extractWeekNumber(key: string): number {
    const match = key.match(/(\d+)/);
    return match ? Number(match[1]) : 0;
  }

  // Get all employees in a shift
  async getShiftEmployees(shiftId: string, actor?: AuthenticatedUser) {
    // Tenant-verify the shift before exposing its roster (super-admins pass).
    await this.assertShiftRequestInTenant(actor, [], [shiftId]);

    return this.prisma.employeeShift.findMany({
      where: {
        shiftId,
        isActive: true,
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
      },
    });
  }

  // Bulk assign shifts
  async bulkAssignShift(
    shiftId: string,
    employeeIds: string[],
    effectiveFrom: Date,
    actor?: AuthenticatedUser
  ) {
    // Tenant-verify the shift and all target employees up-front before any write.
    await this.assertShiftRequestInTenant(actor, employeeIds, [shiftId]);

    // Apply every assignment inside one transaction so the roster is updated
    // atomically: a mid-loop failure rolls back all moves rather than leaving a
    // partially-applied roster.
    return this.prisma.$transaction(async tx => {
      const results = [];
      for (const employeeId of employeeIds) {
        const result = await this.assignToEmployeeWithClient(tx, {
          shiftId,
          employeeId,
          effectiveFrom,
        });
        results.push(result);
      }
      return results;
    });
  }

  async createSwapRequest(
    dto: {
      requesterEmployeeId: string;
      targetEmployeeId?: string;
      fromShiftId: string;
      toShiftId: string;
      swapDate: Date;
      reason?: string;
    },
    actor?: AuthenticatedUser
  ) {
    if (dto.fromShiftId === dto.toShiftId) {
      throw new BadRequestException('From shift and to shift cannot be the same');
    }

    // Bind the requester to the authenticated actor for non-privileged roles, and
    // verify every referenced employee/shift is within the actor's tenant.
    const requesterEmployeeId = this.resolveRequestSubject(actor, dto.requesterEmployeeId);
    const targetEmployeeId = dto.targetEmployeeId || null;
    await this.assertShiftRequestInTenant(
      actor,
      [requesterEmployeeId, targetEmployeeId],
      [dto.fromShiftId, dto.toShiftId]
    );

    return this.prisma.shiftSwapRequest.create({
      data: {
        requesterEmployeeId,
        targetEmployeeId,
        fromShiftId: dto.fromShiftId,
        toShiftId: dto.toShiftId,
        swapDate: dto.swapDate,
        reason: dto.reason,
      },
      include: {
        requesterEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        targetEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        fromShift: { select: { id: true, name: true, code: true } },
        toShift: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async approveSwapRequest(
    id: string,
    approverId: string,
    comments?: string,
    actor?: AuthenticatedUser
  ) {
    const request = await this.prisma.shiftSwapRequest.findUnique({
      where: { id },
    });

    if (!request) {
      throw new NotFoundException(`Shift swap request with ID ${id} not found`);
    }

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Shift swap request is not pending');
    }

    // Approver from the JWT; verifies tenant + management of the requester.
    const resolvedApproverId = await this.resolveShiftApprover(
      actor,
      request.requesterEmployeeId,
      approverId
    );

    await this.prisma.$transaction(async tx => {
      await tx.shiftSwapRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approverId: resolvedApproverId,
          approverComments: comments,
          approvedAt: new Date(),
        },
      });

      await tx.employeeShift.updateMany({
        where: {
          employeeId: request.requesterEmployeeId,
          isActive: true,
        },
        data: {
          isActive: false,
          effectiveTo: request.swapDate,
        },
      });

      await tx.employeeShift.create({
        data: {
          employeeId: request.requesterEmployeeId,
          shiftId: request.toShiftId,
          effectiveFrom: request.swapDate,
          isActive: true,
        },
      });

      // Bilateral swap: when a specific peer is named, move them onto the requester's
      // original (from) shift so both rosters reflect the agreed swap.
      if (request.targetEmployeeId) {
        await tx.employeeShift.updateMany({
          where: { employeeId: request.targetEmployeeId, isActive: true },
          data: { isActive: false, effectiveTo: request.swapDate },
        });

        await tx.employeeShift.create({
          data: {
            employeeId: request.targetEmployeeId,
            shiftId: request.fromShiftId,
            effectiveFrom: request.swapDate,
            isActive: true,
          },
        });
      }
    });

    return this.prisma.shiftSwapRequest.findUnique({ where: { id } });
  }

  async rejectSwapRequest(
    id: string,
    approverId: string,
    comments?: string,
    actor?: AuthenticatedUser
  ) {
    const request = await this.prisma.shiftSwapRequest.findUnique({
      where: { id },
    });

    if (!request) {
      throw new NotFoundException(`Shift swap request with ID ${id} not found`);
    }
    if (request.status !== 'PENDING') {
      throw new BadRequestException('Shift swap request is not pending');
    }

    const resolvedApproverId = await this.resolveShiftApprover(
      actor,
      request.requesterEmployeeId,
      approverId
    );

    return this.prisma.shiftSwapRequest.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approverId: resolvedApproverId,
        approverComments: comments,
        approvedAt: new Date(),
      },
    });
  }

  async findSwapRequests(
    filters?: {
      companyId?: string;
      requesterEmployeeId?: string;
      status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
    },
    actor?: AuthenticatedUser
  ) {
    // Derive the tenant from the authenticated actor — never trust the query param.
    // A tenant-bound actor ALWAYS gets their own company (and a mismatching explicit
    // companyId is rejected); a super-admin may target a company or all.
    const scopedCompanyId = resolveScopedCompanyId(actor, filters?.companyId);

    return this.prisma.shiftSwapRequest.findMany({
      where: {
        ...(filters?.requesterEmployeeId
          ? { requesterEmployeeId: filters.requesterEmployeeId }
          : {}),
        ...(filters?.status ? { status: filters.status } : {}),
        ...(scopedCompanyId
          ? {
              fromShift: { companyId: scopedCompanyId },
            }
          : {}),
      },
      include: {
        requesterEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        targetEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        fromShift: { select: { id: true, name: true, code: true } },
        toShift: { select: { id: true, name: true, code: true } },
        approver: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async createBidRequest(
    dto: {
      employeeId: string;
      shiftId: string;
      bidDate: Date;
      bidPriority?: number;
      reason?: string;
    },
    actor?: AuthenticatedUser
  ) {
    // Bind the bidder to the authenticated actor for non-privileged roles, and
    // verify the employee/shift is within the actor's tenant.
    const employeeId = this.resolveRequestSubject(actor, dto.employeeId);
    await this.assertShiftRequestInTenant(actor, [employeeId], [dto.shiftId]);

    // The tenant assertion above only validates the shift when the actor is
    // tenant-scoped (super-admins / null scope return early), so a shiftId that
    // does not reference any shift would otherwise reach the insert and trip the
    // shift_bid_requests_shiftId_fkey foreign key (Prisma P2003 → 500). Verify
    // the referenced shift exists up front and surface a clean 404 instead.
    const shiftId = String(dto.shiftId || '').trim();
    if (!shiftId) {
      throw new BadRequestException('Shift ID is required');
    }
    const shift = await this.prisma.shift.findUnique({
      where: { id: shiftId },
      select: { id: true },
    });
    if (!shift) {
      throw new NotFoundException('Shift not found');
    }

    try {
      return await this.prisma.shiftBidRequest.create({
        data: {
          employeeId,
          shiftId,
          bidDate: dto.bidDate,
          bidPriority: dto.bidPriority ?? 1,
          reason: dto.reason,
        },
        include: {
          employee: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          shift: {
            select: { id: true, name: true, code: true },
          },
        },
      });
    } catch (error) {
      // Defensive translation: a concurrently deleted employee/shift would still
      // produce a foreign key violation. Report it as not-found rather than 500.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw new NotFoundException('Shift not found');
      }
      throw error;
    }
  }

  async approveBidRequest(
    id: string,
    approverId: string,
    comments?: string,
    actor?: AuthenticatedUser
  ) {
    const request = await this.prisma.shiftBidRequest.findUnique({ where: { id } });
    if (!request) {
      throw new NotFoundException(`Shift bid request with ID ${id} not found`);
    }
    if (request.status !== 'PENDING') {
      throw new BadRequestException('Shift bid request is not pending');
    }

    const resolvedApproverId = await this.resolveShiftApprover(
      actor,
      request.employeeId,
      approverId
    );

    await this.prisma.$transaction(async tx => {
      await tx.shiftBidRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approverId: resolvedApproverId,
          approverComments: comments,
          approvedAt: new Date(),
        },
      });

      // Approving a bid must actually place the employee on the bid shift.
      await tx.employeeShift.updateMany({
        where: { employeeId: request.employeeId, isActive: true },
        data: { isActive: false, effectiveTo: request.bidDate },
      });

      await tx.employeeShift.create({
        data: {
          employeeId: request.employeeId,
          shiftId: request.shiftId,
          effectiveFrom: request.bidDate,
          isActive: true,
        },
      });
    });

    return this.prisma.shiftBidRequest.findUnique({ where: { id } });
  }

  async rejectBidRequest(
    id: string,
    approverId: string,
    comments?: string,
    actor?: AuthenticatedUser
  ) {
    const request = await this.prisma.shiftBidRequest.findUnique({ where: { id } });
    if (!request) {
      throw new NotFoundException(`Shift bid request with ID ${id} not found`);
    }
    if (request.status !== 'PENDING') {
      throw new BadRequestException('Shift bid request is not pending');
    }

    const resolvedApproverId = await this.resolveShiftApprover(
      actor,
      request.employeeId,
      approverId
    );

    return this.prisma.shiftBidRequest.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approverId: resolvedApproverId,
        approverComments: comments,
        approvedAt: new Date(),
      },
    });
  }

  async findBidRequests(
    filters?: {
      companyId?: string;
      employeeId?: string;
      status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
    },
    actor?: AuthenticatedUser
  ) {
    // Derive the tenant from the authenticated actor — never trust the query param.
    const scopedCompanyId = resolveScopedCompanyId(actor, filters?.companyId);

    return this.prisma.shiftBidRequest.findMany({
      where: {
        ...(filters?.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
        ...(scopedCompanyId ? { shift: { companyId: scopedCompanyId } } : {}),
      },
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        shift: {
          select: {
            id: true,
            name: true,
            code: true,
            shiftType: true,
            startTime: true,
            endTime: true,
          },
        },
        approver: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async getShiftCalendar(
    companyId: string,
    startDate: Date,
    endDate: Date,
    actor?: AuthenticatedUser
  ) {
    // Never trust the client-supplied companyId: a tenant-bound actor is forced to
    // their own company (mismatch -> 403), and an omitted param can never widen the
    // query to all tenants. Super-admins (null scope) may target a company or all.
    const scopedCompanyId = resolveScopedCompanyId(actor, companyId);

    const assignments = await this.prisma.employeeShift.findMany({
      where: {
        ...(scopedCompanyId ? { shift: { companyId: scopedCompanyId } } : {}),
        effectiveFrom: { lte: endDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: startDate } }],
      },
      include: {
        shift: {
          select: {
            id: true,
            name: true,
            code: true,
            shiftType: true,
            startTime: true,
            endTime: true,
            isNightShift: true,
            isCrossDayShift: true,
          },
        },
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
          },
        },
      },
      orderBy: [{ effectiveFrom: 'asc' }],
    });

    return {
      startDate,
      endDate,
      assignments,
      totalAssignments: assignments.length,
    };
  }
}
