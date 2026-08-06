import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import {
  normalizeOptionalCurrencyCode,
  resolveCompanyDefaultCurrency,
} from '../../common/utils/locale.util';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  CreateOvertimeDto,
  UpdateOvertimeDto,
  ApprovalDto,
  HrApprovalDto,
  ProcessPayoutDto,
} from './dto';
import { Prisma, RequestStatus, CompOffStatus } from '@prisma/client';

/** Default validity window for a comp-off granted in lieu of overtime payment (mirrors comp-off policy default). */
const OVERTIME_COMP_OFF_VALIDITY_DAYS = 90;

const PRIVILEGED_REQUEST_ROLES = new Set(['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN']);

@Injectable()
export class OvertimeService {
  constructor(private prisma: PrismaService) {}

  private roleCode(actor?: AuthenticatedUser): string {
    return String(actor?.role?.code || actor?.roleCode || '')
      .trim()
      .toUpperCase();
  }

  /**
   * Resolve the employee a self-service write should be attributed to. Non-privileged
   * actors are always bound to their own employee profile; privileged actors (manager/HR)
   * may target a managed reportee/another employee within their tenant.
   */
  private async resolveRequestSubject(
    actor: AuthenticatedUser,
    requestedEmployeeId?: string | null
  ): Promise<string> {
    const roleCode = this.roleCode(actor);
    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    const requested = String(requestedEmployeeId || '').trim() || null;

    if (!PRIVILEGED_REQUEST_ROLES.has(roleCode)) {
      if (!actorEmployeeId) {
        throw new ForbiddenException('Authenticated employee profile is required');
      }
      if (requested && requested !== actorEmployeeId) {
        throw new ForbiddenException('You can only create requests for yourself');
      }
      return actorEmployeeId;
    }

    if (!requested || requested === actorEmployeeId) {
      if (actorEmployeeId) {
        return actorEmployeeId;
      }
      if (!requested) {
        throw new BadRequestException('Employee ID is required');
      }
    }

    await this.assertManagesEmployee(actor, requested as string);
    return requested as string;
  }

  /**
   * Verify the actor may approve/reject/manage a request belonging to `employeeId`:
   * SUPER_ADMIN anywhere; HR within the same company; a MANAGER only for their own
   * reportees (reporting/secondary/HR-partner/skip-level). Throws otherwise.
   */
  private async assertManagesEmployee(actor: AuthenticatedUser, employeeId: string): Promise<void> {
    const roleCode = this.roleCode(actor);
    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    const actorCompanyId = resolveTenantScopeCompanyId(actor);

    // Only a PLATFORM-global super admin (tenant-unbound; scope === null) may act across tenants.
    // A tenant-bound SUPER_ADMIN must still pass the company check below — the old unconditional
    // `roleCode === 'SUPER_ADMIN'` short-circuit let it act on any tenant's employee (cross-tenant
    // leak via getMonthlySummary, which omits the employee-join RLS guard). CWE-639.
    if (roleCode === 'SUPER_ADMIN' && actorCompanyId === null) {
      return;
    }

    const target = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        reportingManagerId: true,
        secondaryManagerId: true,
        hrPartnerId: true,
        skipLevelManagerId: true,
      },
    });

    if (!target) {
      throw new NotFoundException('Employee not found');
    }

    if (actorCompanyId && target.companyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }

    if (actorEmployeeId && target.id === actorEmployeeId) {
      return;
    }

    // A tenant-bound SUPER_ADMIN / HR may manage anyone within their (now company-verified) tenant.
    if (roleCode === 'SUPER_ADMIN' || roleCode === 'HR_ADMIN' || roleCode === 'HR_MANAGER') {
      return;
    }

    if (
      roleCode === 'MANAGER' &&
      actorEmployeeId &&
      [
        target.reportingManagerId,
        target.secondaryManagerId,
        target.hrPartnerId,
        target.skipLevelManagerId,
      ].includes(actorEmployeeId)
    ) {
      return;
    }

    throw new ForbiddenException('You are not allowed to act on this employee request');
  }

  /**
   * Resolve the company id a list/find must be scoped to (null = super-admin/global).
   */
  private tenantScope(actor?: AuthenticatedUser): string | null {
    return resolveTenantScopeCompanyId(actor);
  }

  /**
   * Validate a client-supplied companyId on report/analytics endpoints against the
   * authenticated actor's tenant. Super-admins (null scope) may target any company.
   */
  private assertCompanyScope(actor: AuthenticatedUser | undefined, companyId: string): void {
    if (!actor) {
      return;
    }
    const scope = this.tenantScope(actor);
    if (scope && companyId !== scope) {
      throw new ForbiddenException('You cannot access reports for another company');
    }
  }

  /**
   * Resolve the approver/HR-approver employee id for an approval action. The id is
   * taken from the authenticated actor (the body value is ignored) and the actor is
   * verified to manage the request's employee. Falls back to the supplied id only
   * when no actor context is available (e.g. internal/legacy callers).
   */
  private async resolveApprover(
    actor: AuthenticatedUser | undefined,
    requestEmployeeId: string,
    fallbackId: string
  ): Promise<string> {
    if (!actor) {
      return fallbackId;
    }
    await this.assertManagesEmployee(actor, requestEmployeeId);
    const actorEmployeeId = String(actor?.employee?.id || '').trim();
    if (!actorEmployeeId) {
      throw new ForbiddenException('Authenticated employee profile is required to approve');
    }
    return actorEmployeeId;
  }

  /**
   * Resolve the acting employee id for an audit-bearing action (e.g. payout
   * processing) from the authenticated principal. The actor must manage the
   * request's employee (or be HR/SUPER_ADMIN in-tenant), the returned id is always
   * the JWT actor's own employee id, and any client-supplied id that does not match
   * is rejected (so the audit log can never be attributed to an arbitrary employee).
   * Falls back to the supplied id only when no actor context is available
   * (internal/legacy callers).
   */
  private async resolveActor(
    actor: AuthenticatedUser | undefined,
    requestEmployeeId: string,
    suppliedId?: string | null
  ): Promise<string> {
    if (!actor) {
      const fallback = String(suppliedId || '').trim();
      if (!fallback) {
        throw new BadRequestException('Processing employee id is required');
      }
      return fallback;
    }
    await this.assertManagesEmployee(actor, requestEmployeeId);
    const actorEmployeeId = String(actor?.employee?.id || '').trim();
    if (!actorEmployeeId) {
      throw new ForbiddenException('Authenticated employee profile is required');
    }
    const supplied = String(suppliedId || '').trim();
    if (supplied && supplied !== actorEmployeeId) {
      throw new ForbiddenException('Processing actor must match the authenticated user');
    }
    return actorEmployeeId;
  }

  private validateHours(label: 'planned' | 'actual', hours: number) {
    if (!Number.isFinite(hours)) {
      throw new BadRequestException(`${label} hours must be a valid number`);
    }
    if (label === 'planned' && hours <= 0) {
      throw new BadRequestException('Planned overtime hours must be greater than 0');
    }
    if (label === 'actual' && hours < 0) {
      throw new BadRequestException('Actual overtime hours cannot be negative');
    }
    if (hours > 24) {
      throw new BadRequestException(`${label} overtime hours cannot exceed 24`);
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

  private asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return value as Record<string, unknown>;
  }

  private async createOvertimeAuditLog(payload: {
    action:
      | 'CREATE'
      | 'UPDATE'
      | 'APPROVE'
      | 'HR_APPROVE'
      | 'REJECT'
      | 'CANCEL'
      | 'PAYOUT_PROCESSED';
    actorEmployeeId: string;
    entityId: string;
    oldValue?: unknown;
    newValue?: unknown;
  }) {
    const actor = await this.prisma.employee.findUnique({
      where: { id: payload.actorEmployeeId },
      select: { userId: true, companyId: true },
    });

    await this.prisma.auditLog.create({
      data: {
        companyId: actor?.companyId || undefined,
        userId: actor?.userId || undefined,
        action: payload.action,
        module: 'overtime',
        entityId: payload.entityId,
        entityType: 'OvertimeRequest',
        oldValue: this.toJsonValue(payload.oldValue),
        newValue: this.toJsonValue(payload.newValue),
      },
    });
  }

  private async createAlert(
    companyId: string,
    employeeId: string,
    message: string,
    metadata: unknown
  ) {
    await this.prisma.attendanceAlert.create({
      data: {
        companyId,
        employeeId,
        alertType: 'OVERTIME_LIMIT_EXCEEDED',
        severity: 'HIGH',
        alertDate: new Date(),
        message,
        metadata: this.toJsonValue(metadata),
      },
    });
  }

  async create(createDto: CreateOvertimeDto, actor?: AuthenticatedUser) {
    // Bind the request to an authorized subject (self for employees; a managed
    // reportee for privileged actors). Never trust the body-supplied employeeId.
    const employeeId = actor
      ? await this.resolveRequestSubject(actor, createDto.employeeId)
      : createDto.employeeId;

    // Check for existing OT request for same date
    const existing = await this.prisma.overtimeRequest.findFirst({
      where: {
        employeeId,
        date: new Date(createDto.date),
        status: { not: 'CANCELLED' },
      },
    });

    if (existing) {
      throw new BadRequestException('Overtime request already exists for this date');
    }

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const policy = await this.prisma.attendancePolicy.findUnique({
      where: { companyId: employee.companyId },
    });
    const policyRule = this.asRecord(policy?.overtimeEligibilityRules);
    const allowedPreApprovalOnly = Boolean(policyRule.preApprovalOnly);
    if (allowedPreApprovalOnly && createDto.isPreApproval === false) {
      throw new BadRequestException('Post-facto OT claims are disabled by policy');
    }

    const requestedHours = Number(createDto.plannedHours);
    this.validateHours('planned', requestedHours);
    if (policy?.overtimeMaxHoursPerDay && requestedHours > Number(policy.overtimeMaxHoursPerDay)) {
      await this.createAlert(employee.companyId, employee.id, 'Daily overtime limit exceeded.', {
        requestedHours,
        maxPerDay: Number(policy.overtimeMaxHoursPerDay),
        date: createDto.date,
      });
      throw new BadRequestException('Requested OT exceeds daily policy limit');
    }

    const targetDate = new Date(createDto.date);
    const monthStart = new Date(targetDate.getFullYear(), targetDate.getMonth(), 1);
    const monthEnd = new Date(targetDate.getFullYear(), targetDate.getMonth() + 1, 0);
    const monthApprovedHours = await this.prisma.overtimeRequest.aggregate({
      where: {
        employeeId: employee.id,
        status: { in: ['APPROVED', 'PENDING'] },
        date: { gte: monthStart, lte: monthEnd },
      },
      _sum: {
        plannedHours: true,
      },
    });
    const monthTotalWithCurrent =
      Number(monthApprovedHours._sum.plannedHours || 0) + requestedHours;
    if (
      policy?.overtimeMaxHoursPerMonth &&
      monthTotalWithCurrent > Number(policy.overtimeMaxHoursPerMonth)
    ) {
      await this.createAlert(employee.companyId, employee.id, 'Monthly overtime limit exceeded.', {
        requestedHours,
        monthTotalWithCurrent,
        maxPerMonth: Number(policy.overtimeMaxHoursPerMonth),
      });
      throw new BadRequestException('Requested OT exceeds monthly policy limit');
    }

    const dayOfWeek = targetDate.getDay();
    const weekStart = new Date(targetDate);
    weekStart.setDate(targetDate.getDate() - dayOfWeek);
    weekStart.setHours(0, 0, 0, 0);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    const weekHours = await this.prisma.overtimeRequest.aggregate({
      where: {
        employeeId: employee.id,
        status: { in: ['APPROVED', 'PENDING'] },
        date: { gte: weekStart, lte: weekEnd },
      },
      _sum: {
        plannedHours: true,
      },
    });
    const weekTotalWithCurrent = Number(weekHours._sum.plannedHours || 0) + requestedHours;
    if (
      policy?.overtimeMaxHoursPerWeek &&
      weekTotalWithCurrent > Number(policy.overtimeMaxHoursPerWeek)
    ) {
      await this.createAlert(employee.companyId, employee.id, 'Weekly overtime limit exceeded.', {
        requestedHours,
        weekTotalWithCurrent,
        maxPerWeek: Number(policy.overtimeMaxHoursPerWeek),
      });
      throw new BadRequestException('Requested OT exceeds weekly policy limit');
    }

    const thresholdHours = policy?.overtimeApprovalThresholdHours
      ? Number(policy.overtimeApprovalThresholdHours)
      : 0;
    const requiresHrApproval = thresholdHours > 0 ? requestedHours > thresholdHours : false;

    // The findFirst existence check above is racy (two concurrent requests for the
    // same employee/date can both pass it). The robust guard is a DB unique
    // constraint on (employeeId, date) for non-cancelled overtime — see schema note
    // in the audit; once present, the duplicate insert fails with P2002 and is
    // translated into the same BadRequestException below so concurrent duplicates
    // cannot both persist.
    let created;
    try {
      created = await this.prisma.overtimeRequest.create({
        data: {
          employeeId: employee.id,
          date: new Date(createDto.date),
          plannedHours: new Prisma.Decimal(createDto.plannedHours),
          reason: createDto.reason,
          projectCode: createDto.projectCode,
          isPreApproval: createDto.isPreApproval ?? true,
          compOffRequested: createDto.compOffRequested ?? false,
          calculationMethod: createDto.calculationMethod || null,
          rateMultiplier:
            createDto.rateMultiplier !== undefined
              ? new Prisma.Decimal(createDto.rateMultiplier)
              : null,
          requiresHrApproval,
        },
        include: {
          employee: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new BadRequestException('Overtime request already exists for this date');
      }
      throw error;
    }

    await this.createOvertimeAuditLog({
      action: 'CREATE',
      actorEmployeeId: employee.id,
      entityId: created.id,
      newValue: {
        status: created.status,
        plannedHours: Number(created.plannedHours),
        requiresHrApproval: created.requiresHrApproval,
      },
    });

    return created;
  }

  async findAll(
    employeeId?: string,
    status?: string,
    month?: number,
    year?: number,
    actor?: AuthenticatedUser,
    pagination?: { page?: number; limit?: number }
  ) {
    const requestStatus = this.parseRequestStatus(status);
    const companyId = this.tenantScope(actor);
    const roleCode = this.roleCode(actor);

    // A plain (non-privileged) employee may only ever list their own requests:
    // the requested employeeId filter is forced to self so colleagues' records
    // cannot be read.
    let effectiveEmployeeId = employeeId;
    if (actor && !PRIVILEGED_REQUEST_ROLES.has(roleCode)) {
      const actorEmployeeId = String(actor?.employee?.id || '').trim();
      if (!actorEmployeeId) {
        throw new ForbiddenException('Authenticated employee profile is required');
      }
      effectiveEmployeeId = actorEmployeeId;
    }

    // A MANAGER is privileged but must NOT see the whole tenant's history: restrict
    // the list to their direct reportees (reporting/secondary/HR-partner/skip-level)
    // plus themselves, mirroring findPendingForApproval / assertManagesEmployee. If a
    // specific employeeId is requested it is still subject to this reportee filter, so
    // a manager cannot read peers/superiors by passing their id. HR roles keep the
    // broad in-tenant view; super-admins (null scope) are unrestricted.
    let managerScope: Prisma.EmployeeWhereInput | undefined;
    if (actor && roleCode === 'MANAGER') {
      const actorEmployeeId = String(actor?.employee?.id || '').trim();
      if (!actorEmployeeId) {
        throw new ForbiddenException('Authenticated employee profile is required');
      }
      managerScope = {
        OR: [
          { id: actorEmployeeId },
          { reportingManagerId: actorEmployeeId },
          { secondaryManagerId: actorEmployeeId },
          { hrPartnerId: actorEmployeeId },
          { skipLevelManagerId: actorEmployeeId },
        ],
      };
    }

    const employeeRelationFilter: Prisma.EmployeeWhereInput = {
      ...(companyId ? { companyId } : {}),
      ...(managerScope || {}),
    };

    const where: Prisma.OvertimeRequestWhereInput = {
      ...(effectiveEmployeeId && { employeeId: effectiveEmployeeId }),
      ...(requestStatus ? { status: requestStatus } : {}),
      // Column-less model: scope cross-tenant reads via the employee relation, and
      // (for managers) confine the result set to managed reportees.
      ...(Object.keys(employeeRelationFilter).length ? { employee: employeeRelationFilter } : {}),
    };

    if (month && year) {
      const startDate = new Date(year, month - 1, 1);
      const endDate = new Date(year, month, 0);
      where.date = { gte: startDate, lte: endDate };
    }

    const page = Math.max(1, Math.trunc(Number(pagination?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(pagination?.limit) || 50)));

    return this.prisma.overtimeRequest.findMany({
      where,
      orderBy: { date: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        approver: {
          select: { id: true, firstName: true, lastName: true },
        },
        hrApprover: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });
  }

  async findPendingForApproval(actor: AuthenticatedUser) {
    const roleCode = this.roleCode(actor);
    const actorEmployeeId = String(actor?.employee?.id || '').trim();
    const companyId = this.tenantScope(actor);

    if (roleCode === 'MANAGER' && !actorEmployeeId) {
      throw new ForbiddenException('Authenticated employee profile is required');
    }

    return this.prisma.overtimeRequest.findMany({
      where: {
        status: 'PENDING',
        employee: {
          ...(companyId ? { companyId } : {}),
          ...(roleCode === 'MANAGER'
            ? {
                OR: [
                  { reportingManagerId: actorEmployeeId },
                  { secondaryManagerId: actorEmployeeId },
                  { hrPartnerId: actorEmployeeId },
                  { skipLevelManagerId: actorEmployeeId },
                ],
              }
            : {}),
        },
      },
      orderBy: { date: 'asc' },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
          },
        },
      },
    });
  }

  async findOne(id: string, actor?: AuthenticatedUser) {
    const request = await this.prisma.overtimeRequest.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            companyId: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            reportingManagerId: true,
            secondaryManagerId: true,
            hrPartnerId: true,
            skipLevelManagerId: true,
          },
        },
        approver: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(`Overtime request with ID ${id} not found`);
    }

    this.assertCanReadRequest(request, actor);

    return request;
  }

  /**
   * Authorize a read of a single request: enforce tenant boundary, and for
   * non-privileged actors require ownership. Throw NotFound (not Forbidden) so
   * existence is not leaked across tenants.
   */
  private assertCanReadRequest(
    request: {
      employeeId: string;
      employee?: {
        companyId?: string | null;
        reportingManagerId?: string | null;
        secondaryManagerId?: string | null;
        hrPartnerId?: string | null;
        skipLevelManagerId?: string | null;
      } | null;
    },
    actor?: AuthenticatedUser
  ): void {
    if (!actor) {
      return;
    }
    const roleCode = this.roleCode(actor);
    const companyId = this.tenantScope(actor);
    // Platform-global super admin only (tenant-unbound) bypasses the tenant check.
    if (roleCode === 'SUPER_ADMIN' && companyId === null) {
      return;
    }

    if (companyId && request.employee?.companyId && request.employee.companyId !== companyId) {
      throw new NotFoundException('Overtime request not found');
    }

    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    if (actorEmployeeId && request.employeeId === actorEmployeeId) {
      return;
    }

    // Tenant-bound SUPER_ADMIN / HR may read anyone within their (now company-verified) tenant.
    if (roleCode === 'SUPER_ADMIN' || roleCode === 'HR_ADMIN' || roleCode === 'HR_MANAGER') {
      return;
    }

    if (
      roleCode === 'MANAGER' &&
      actorEmployeeId &&
      [
        request.employee?.reportingManagerId,
        request.employee?.secondaryManagerId,
        request.employee?.hrPartnerId,
        request.employee?.skipLevelManagerId,
      ].includes(actorEmployeeId)
    ) {
      return;
    }

    throw new NotFoundException('Overtime request not found');
  }

  async update(id: string, updateDto: UpdateOvertimeDto, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Only pending requests can be updated');
    }

    if (updateDto.actualHours !== undefined) {
      this.validateHours('actual', Number(updateDto.actualHours));
    }

    const updated = await this.prisma.overtimeRequest.update({
      where: { id },
      data: {
        ...(updateDto.actualHours !== undefined
          ? { actualHours: new Prisma.Decimal(updateDto.actualHours) }
          : {}),
        ...(updateDto.reason && { reason: updateDto.reason }),
        ...(updateDto.projectCode && { projectCode: updateDto.projectCode }),
      },
    });

    await this.createOvertimeAuditLog({
      action: 'UPDATE',
      actorEmployeeId: request.employeeId,
      entityId: id,
      oldValue: {
        actualHours: request.actualHours ? Number(request.actualHours) : null,
        reason: request.reason,
        projectCode: request.projectCode,
      },
      newValue: {
        actualHours: updated.actualHours ? Number(updated.actualHours) : null,
        reason: updated.reason,
        projectCode: updated.projectCode,
      },
    });

    return updated;
  }

  async approve(id: string, approvalDto: ApprovalDto, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Request is not pending');
    }

    if (request.requiresHrApproval && !request.hrApprovedAt) {
      throw new BadRequestException('HR approval is required before manager approval');
    }

    // Approver identity always comes from the JWT, never the client body, and the
    // actor must manage the request's employee (or be HR/SUPER_ADMIN in-tenant).
    const approverId = await this.resolveApprover(
      actor,
      request.employeeId,
      approvalDto.approverId
    );

    const updated = await this.prisma.$transaction(async tx => {
      const approvedRequest = await tx.overtimeRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approverId,
          approvedAt: new Date(),
          approverComments: approvalDto.comments,
          compOffGranted: request.compOffRequested,
        },
      });

      // Update attendance record with overtime
      if (request.actualHours || request.plannedHours) {
        const overtimeMinutes = Math.round(
          Number(request.actualHours || request.plannedHours) * 60
        );

        await tx.attendance.updateMany({
          where: {
            employeeId: request.employeeId,
            date: request.date,
          },
          data: {
            overtimeMinutes,
          },
        });
      }

      // Comp-off in lieu of payment: actually credit an AVAILABLE comp-off so the
      // employee's balance reflects the granted comp-off (instead of only flipping a flag).
      if (request.compOffRequested) {
        const earnedDate = request.date;
        const existingCompOff = await tx.compOff.findFirst({
          where: {
            employeeId: request.employeeId,
            earnedDate,
            status: {
              in: [CompOffStatus.AVAILABLE, CompOffStatus.UTILIZED, CompOffStatus.EXPIRED],
            },
          },
          select: { id: true },
        });

        if (!existingCompOff) {
          const expiryDate = new Date(earnedDate);
          expiryDate.setDate(expiryDate.getDate() + OVERTIME_COMP_OFF_VALIDITY_DAYS);
          // The findFirst check above is racy: two concurrent approvals for the same
          // employee/earnedDate can both miss it and double-credit the balance. The
          // robust guard is a DB unique constraint on CompOff (employeeId, earnedDate)
          // for non-cancelled rows (schema change, out of scope for this module).
          // Once present, the duplicate insert fails with P2002, which we swallow so
          // the existing AVAILABLE comp-off (created by the racing approval) stands
          // instead of inflating the accrual.
          try {
            await tx.compOff.create({
              data: {
                employeeId: request.employeeId,
                earnedDate,
                workReason: request.reason || 'Overtime work',
                hoursWorked: Number(request.actualHours ?? request.plannedHours ?? 0),
                expiryDate,
                status: CompOffStatus.AVAILABLE,
                approvedById: approverId,
                approvedAt: new Date(),
                approvalComments:
                  'Auto-granted for approved overtime (comp-off in lieu of payment).',
              },
            });
          } catch (error) {
            if (
              !(
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002'
              )
            ) {
              throw error;
            }
          }
        }
      }

      return approvedRequest;
    });

    await this.createOvertimeAuditLog({
      action: 'APPROVE',
      actorEmployeeId: approverId,
      entityId: id,
      oldValue: { status: request.status },
      newValue: {
        status: updated.status,
        compOffGranted: updated.compOffGranted,
        approvedAt: updated.approvedAt?.toISOString() || null,
      },
    });

    return updated;
  }

  async hrApprove(id: string, dto: HrApprovalDto, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);
    if (request.status !== 'PENDING') {
      throw new BadRequestException('Request is not pending');
    }
    if (!request.requiresHrApproval) {
      throw new BadRequestException('This overtime request does not require HR approval');
    }

    const hrApproverId = await this.resolveApprover(actor, request.employeeId, dto.hrApproverId);

    const updated = await this.prisma.overtimeRequest.update({
      where: { id },
      data: {
        hrApproverId,
        hrApprovedAt: new Date(),
        approverComments: dto.comments || request.approverComments,
      },
    });

    await this.createOvertimeAuditLog({
      action: 'HR_APPROVE',
      actorEmployeeId: hrApproverId,
      entityId: id,
      oldValue: {
        hrApprovedAt: request.hrApprovedAt?.toISOString() || null,
      },
      newValue: {
        hrApprovedAt: updated.hrApprovedAt?.toISOString() || null,
      },
    });

    return updated;
  }

  async reject(id: string, approvalDto: ApprovalDto, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Request is not pending');
    }

    const approverId = await this.resolveApprover(
      actor,
      request.employeeId,
      approvalDto.approverId
    );

    const updated = await this.prisma.overtimeRequest.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approverId,
        approvedAt: new Date(),
        approverComments: approvalDto.comments,
      },
    });

    await this.createOvertimeAuditLog({
      action: 'REJECT',
      actorEmployeeId: approverId,
      entityId: id,
      oldValue: { status: request.status },
      newValue: {
        status: updated.status,
        approvedAt: updated.approvedAt?.toISOString() || null,
      },
    });

    return updated;
  }

  async cancel(id: string, employeeId: string, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);

    // Ownership is established from the authenticated principal, not a body value.
    const cancellingEmployeeId = actor
      ? String(actor?.employee?.id || '').trim() || employeeId
      : employeeId;

    if (request.employeeId !== cancellingEmployeeId) {
      throw new BadRequestException('You can only cancel your own requests');
    }

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Only pending requests can be cancelled');
    }

    const updated = await this.prisma.overtimeRequest.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });

    await this.createOvertimeAuditLog({
      action: 'CANCEL',
      actorEmployeeId: cancellingEmployeeId,
      entityId: id,
      oldValue: { status: request.status },
      newValue: { status: updated.status },
    });

    return updated;
  }

  async processPayout(id: string, dto: ProcessPayoutDto, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);

    // Attribute the payout to the authenticated actor, never a client-supplied id.
    // resolveApprover both enforces the actor manages the request's employee and
    // returns the actor's own employee id; any supplied processedById that does not
    // match the authenticated actor is rejected. With no actor (internal/legacy
    // callers, e.g. tests) we fall back to the supplied processedById.
    const processedById = await this.resolveActor(actor, request.employeeId, dto.processedById);

    if (request.status !== 'APPROVED') {
      throw new BadRequestException('Only approved overtime requests are eligible for payout');
    }

    if (request.payoutProcessed) {
      throw new BadRequestException('Payout already processed for this overtime request');
    }

    if (request.compOffGranted && dto.payoutAmount === undefined) {
      throw new BadRequestException(
        'Comp-off is already granted for this request. Provide payoutAmount only if override payout is intended.'
      );
    }

    const approvedHours = Number(request.actualHours || request.plannedHours || 0);
    if (approvedHours <= 0) {
      throw new BadRequestException('Approved overtime hours are invalid for payout processing');
    }

    const multiplier = Number(request.rateMultiplier || 1);
    const derivedAmount = Number((approvedHours * multiplier).toFixed(2));
    const payoutAmount = dto.payoutAmount !== undefined ? dto.payoutAmount : derivedAmount;
    const payoutCurrency =
      normalizeOptionalCurrencyCode(dto.currency) ??
      (await resolveCompanyDefaultCurrency(
        this.prisma,
        (
          await this.prisma.employee.findUnique({
            where: { id: request.employeeId },
            select: { companyId: true },
          })
        )?.companyId
      ));
    if (!payoutCurrency) {
      throw new BadRequestException(
        'Company default currency is not configured for overtime payouts'
      );
    }
    const payoutSummary = {
      approvedHours,
      multiplier,
      payoutAmount,
      currency: payoutCurrency,
      payoutReference: dto.payoutReference,
    };

    const updated = await this.prisma.overtimeRequest.update({
      where: { id },
      data: {
        payoutProcessed: true,
        payoutReference: dto.payoutReference,
        approverComments: dto.comments
          ? `${request.approverComments ? `${request.approverComments}\n` : ''}[PAYOUT] ${dto.comments}`
          : request.approverComments,
      },
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });

    await this.createOvertimeAuditLog({
      action: 'PAYOUT_PROCESSED',
      actorEmployeeId: processedById,
      entityId: id,
      oldValue: {
        payoutProcessed: request.payoutProcessed,
        payoutReference: request.payoutReference,
      },
      newValue: {
        payoutProcessed: updated.payoutProcessed,
        payoutReference: updated.payoutReference,
        payoutSummary,
      },
    });

    return {
      request: updated,
      payoutSummary,
    };
  }

  async getPendingPayouts(
    companyId: string,
    year: number,
    month: number,
    actor?: AuthenticatedUser
  ) {
    this.assertCompanyScope(actor, companyId);
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const requests = await this.prisma.overtimeRequest.findMany({
      where: {
        employee: { companyId },
        status: 'APPROVED',
        payoutProcessed: false,
        compOffGranted: false,
        date: { gte: startDate, lte: endDate },
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ date: 'asc' }],
    });

    const totalEstimatedPayout = requests.reduce((sum, request) => {
      const approvedHours = Number(request.actualHours || request.plannedHours || 0);
      const multiplier = Number(request.rateMultiplier || 1);
      return sum + approvedHours * multiplier;
    }, 0);

    return {
      year,
      month,
      totalRequests: requests.length,
      totalEstimatedPayout: Math.round(totalEstimatedPayout * 100) / 100,
      requests,
    };
  }

  async getMonthlySummary(
    employeeId: string,
    year: number,
    month: number,
    actor?: AuthenticatedUser
  ) {
    // The employeeId is a path param; ensure the subject is within the actor's tenant
    // and (for non-privileged actors) is the actor themselves or a managed reportee.
    if (actor) {
      await this.assertManagesEmployee(actor, employeeId);
    }

    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const requests = await this.prisma.overtimeRequest.findMany({
      where: {
        employeeId,
        date: { gte: startDate, lte: endDate },
        status: 'APPROVED',
      },
    });

    const totalPlannedHours = requests.reduce((sum, r) => sum + Number(r.plannedHours), 0);
    const totalActualHours = requests.reduce(
      (sum, r) => sum + (r.actualHours ? Number(r.actualHours) : 0),
      0
    );
    const compOffDays = requests.filter(r => r.compOffGranted).length;

    return {
      employeeId,
      year,
      month,
      totalRequests: requests.length,
      totalPlannedHours: Math.round(totalPlannedHours * 10) / 10,
      totalActualHours: Math.round(totalActualHours * 10) / 10,
      compOffDaysEarned: compOffDays,
    };
  }

  async getCompanyOvertimeReport(
    companyId: string | undefined,
    year: number,
    month: number,
    actor?: AuthenticatedUser
  ) {
    // companyId is optional in the query; a tenant-scoped actor (HR_ADMIN/HR_MANAGER)
    // defaults to their own company so the endpoint is usable without restating it.
    const targetCompanyId = companyId || this.tenantScope(actor) || undefined;
    this.assertCompanyScope(actor, targetCompanyId as string);
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const requests = await this.prisma.overtimeRequest.findMany({
      where: {
        employee: { companyId: targetCompanyId },
        date: { gte: startDate, lte: endDate },
        status: 'APPROVED',
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
          },
        },
      },
    });

    // Group by employee
    const employeeSummary = requests.reduce(
      (acc, req) => {
        const empId = req.employeeId;
        if (!acc[empId]) {
          acc[empId] = {
            employee: req.employee,
            totalHours: 0,
            totalRequests: 0,
          };
        }
        acc[empId].totalHours += Number(req.actualHours || req.plannedHours);
        acc[empId].totalRequests += 1;
        return acc;
      },
      {} as Record<string, any>
    );

    const totalHours = requests.reduce(
      (sum, r) => sum + Number(r.actualHours || r.plannedHours),
      0
    );

    return {
      year,
      month,
      totalOvertimeHours: Math.round(totalHours * 10) / 10,
      totalRequests: requests.length,
      employeeSummary: Object.values(employeeSummary),
    };
  }

  async getPolicyInsights(
    companyId: string,
    year: number,
    month: number,
    actor?: AuthenticatedUser
  ) {
    this.assertCompanyScope(actor, companyId);
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);
    const policy = await this.prisma.attendancePolicy.findUnique({
      where: { companyId },
    });

    const requests = await this.prisma.overtimeRequest.findMany({
      where: {
        employee: { companyId },
        date: { gte: startDate, lte: endDate },
      },
      select: {
        id: true,
        employeeId: true,
        plannedHours: true,
        requiresHrApproval: true,
        hrApprovedAt: true,
        status: true,
      },
    });

    const hrPending = requests.filter(
      request => request.requiresHrApproval && !request.hrApprovedAt
    ).length;
    const hrApproved = requests.filter(
      request => request.requiresHrApproval && request.hrApprovedAt
    ).length;
    const totalHours = requests.reduce((sum, request) => sum + Number(request.plannedHours), 0);

    return {
      year,
      month,
      policy: {
        overtimeMaxHoursPerDay: policy?.overtimeMaxHoursPerDay
          ? Number(policy.overtimeMaxHoursPerDay)
          : null,
        overtimeMaxHoursPerWeek: policy?.overtimeMaxHoursPerWeek
          ? Number(policy.overtimeMaxHoursPerWeek)
          : null,
        overtimeMaxHoursPerMonth: policy?.overtimeMaxHoursPerMonth
          ? Number(policy.overtimeMaxHoursPerMonth)
          : null,
        overtimeApprovalThresholdHours: policy?.overtimeApprovalThresholdHours
          ? Number(policy.overtimeApprovalThresholdHours)
          : null,
      },
      requests: {
        total: requests.length,
        totalPlannedHours: Math.round(totalHours * 10) / 10,
        requiresHrApproval: requests.filter(request => request.requiresHrApproval).length,
        hrPending,
        hrApproved,
      },
    };
  }
}
