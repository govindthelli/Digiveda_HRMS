import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CreateRegularizationDto, ApprovalDto } from './dto';
import { Prisma, RequestStatus } from '@prisma/client';

const PRIVILEGED_REQUEST_ROLES = new Set(['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN']);

type RegularizationAbuseFactor = {
  code: string;
  weight: number;
  evidence: Record<string, unknown>;
};

type RegularizationAbuseAssessment = {
  score: number;
  factors: RegularizationAbuseFactor[];
  metrics: Record<string, unknown>;
};

@Injectable()
export class RegularizationsService {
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
   * Bind a self-service create to an authorized subject: own profile for non-privileged
   * actors; a managed reportee for privileged actors. Never trust the body employeeId.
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
   * Verify the actor may approve/manage a request for `employeeId`: SUPER_ADMIN anywhere;
   * HR in the same company; MANAGER only for their reportees. Throws otherwise.
   */
  private async assertManagesEmployee(actor: AuthenticatedUser, employeeId: string): Promise<void> {
    const roleCode = this.roleCode(actor);
    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    const actorCompanyId = this.tenantScope(actor);

    // Only a PLATFORM-global super admin (tenant-unbound; scope null) may cross tenants.
    // A tenant-bound SUPER_ADMIN must still pass the company check below (CWE-639).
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
   * Resolve the approver id from the JWT (body value ignored), after verifying the actor
   * manages the request's employee.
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

  /** Validate a client-supplied companyId on report endpoints against the actor's tenant. */
  private assertCompanyScope(actor: AuthenticatedUser | undefined, companyId: string): void {
    if (!actor) {
      return;
    }
    const scope = this.tenantScope(actor);
    if (scope && companyId !== scope) {
      throw new ForbiddenException('You cannot access reports for another company');
    }
  }

  /** Authorize a single-request read; throw NotFound (not Forbidden) to avoid existence leaks. */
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

    // PLATFORM-global super admin (tenant-unbound) only; tenant-bound passes the company check below.
    if (roleCode === 'SUPER_ADMIN' && companyId === null) {
      return;
    }

    if (companyId && request.employee?.companyId && request.employee.companyId !== companyId) {
      throw new NotFoundException('Regularization request not found');
    }

    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    if (actorEmployeeId && request.employeeId === actorEmployeeId) {
      return;
    }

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

    throw new NotFoundException('Regularization request not found');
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

  private async createAlert(
    companyId: string,
    employeeId: string | null,
    alertType:
      | 'MISSING_CHECK_IN'
      | 'MISSING_CHECK_OUT'
      | 'INCOMPLETE_ATTENDANCE'
      | 'LIMIT_EXHAUSTED'
      | 'REGULARIZATION_ABUSE',
    message: string,
    metadata: unknown,
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' = 'MEDIUM'
  ) {
    await this.prisma.attendanceAlert.create({
      data: {
        companyId,
        employeeId,
        alertType,
        severity,
        alertDate: new Date(),
        message,
        metadata: this.toJsonValue(metadata),
      },
    });
  }

  private async getEmployeeAuditContext(
    employeeId: string
  ): Promise<{ userId: string | null; companyId: string | null }> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { userId: true, companyId: true },
    });
    return {
      userId: employee?.userId || null,
      companyId: employee?.companyId || null,
    };
  }

  private async createRegularizationAuditLog(payload: {
    action: 'CREATE' | 'APPROVE' | 'REJECT' | 'CANCEL';
    actorEmployeeId: string;
    entityId: string;
    oldValue?: unknown;
    newValue?: unknown;
  }) {
    const actor = await this.getEmployeeAuditContext(payload.actorEmployeeId);
    await this.prisma.auditLog.create({
      data: {
        companyId: actor.companyId || undefined,
        userId: actor.userId || undefined,
        action: payload.action,
        module: 'attendance_regularizations',
        entityId: payload.entityId,
        entityType: 'AttendanceRegularization',
        oldValue: this.toJsonValue(payload.oldValue),
        newValue: this.toJsonValue(payload.newValue),
      },
    });
  }

  private async getEmployeeContext(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        firstName: true,
        lastName: true,
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return employee;
  }

  private normalizeReasonCategory(value?: string | null) {
    return String(value || '')
      .trim()
      .toLowerCase();
  }

  private hasEvidenceAttachments(value: unknown): boolean {
    if (Array.isArray(value)) {
      return value.length > 0;
    }
    if (typeof value === 'string') {
      return value.trim().length > 0;
    }
    if (value && typeof value === 'object') {
      return Object.keys(value).length > 0;
    }
    return false;
  }

  private isWeekendAdjacent(date: Date) {
    const day = date.getDay();
    return day === 1 || day === 5;
  }

  private addAbuseFactor(
    factors: RegularizationAbuseFactor[],
    code: string,
    weight: number,
    evidence: Record<string, unknown>
  ) {
    if (weight <= 0) return;
    factors.push({ code, weight, evidence });
  }

  private async assessRegularizationAbusePattern(
    createDto: CreateRegularizationDto,
    limitContext: { limitReached: boolean; monthCount: number; limit: number | null },
    now = new Date()
  ): Promise<RegularizationAbuseAssessment> {
    const targetDate = new Date(createDto.date);
    targetDate.setHours(0, 0, 0, 0);

    const thirtyDayStart = new Date(now);
    thirtyDayStart.setDate(thirtyDayStart.getDate() - 30);
    const ninetyDayStart = new Date(now);
    ninetyDayStart.setDate(ninetyDayStart.getDate() - 90);

    const history =
      (await this.prisma.attendanceRegularization.findMany({
        where: {
          employeeId: createDto.employeeId,
          createdAt: { gte: ninetyDayStart },
          status: { not: RequestStatus.CANCELLED },
        },
        select: {
          id: true,
          date: true,
          type: true,
          status: true,
          autoRejected: true,
          reasonCategory: true,
          evidenceType: true,
          evidenceAttachments: true,
          createdAt: true,
          patternScore: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      })) ?? [];

    const normalizedReasonCategory = this.normalizeReasonCategory(createDto.reasonCategory);
    const thirtyDayCount = history.filter(record => record.createdAt >= thirtyDayStart).length;
    const ninetyDayCount = history.length;
    const rejectedCount = history.filter(record => record.status === RequestStatus.REJECTED).length;
    const autoRejectedCount = history.filter(record => record.autoRejected).length;
    const sameTypeCount = history.filter(record => record.type === createDto.type).length;
    const sameWeekdayCount = history.filter(
      record => record.date.getDay() === targetDate.getDay()
    ).length;
    const sameReasonCategoryCount =
      normalizedReasonCategory.length > 0
        ? history.filter(
            record =>
              this.normalizeReasonCategory(record.reasonCategory) === normalizedReasonCategory
          ).length
        : 0;
    const missingEvidence =
      !createDto.evidenceType && !this.hasEvidenceAttachments(createDto.evidenceAttachments);
    const submissionDay = new Date(now);
    submissionDay.setHours(0, 0, 0, 0);
    const daysAfterAttendance = Math.max(
      0,
      Math.floor((submissionDay.getTime() - targetDate.getTime()) / (24 * 60 * 60 * 1000))
    );
    const weekendAdjacent = this.isWeekendAdjacent(targetDate);

    const factors: RegularizationAbuseFactor[] = [];
    this.addAbuseFactor(factors, 'recent_frequency_30d', Math.min(30, thirtyDayCount * 8), {
      thirtyDayCount,
    });
    this.addAbuseFactor(
      factors,
      'recent_frequency_90d',
      Math.min(18, Math.max(0, ninetyDayCount - 3) * 4),
      { ninetyDayCount }
    );
    this.addAbuseFactor(
      factors,
      'prior_rejections',
      Math.min(25, rejectedCount * 10 + autoRejectedCount * 15),
      { rejectedCount, autoRejectedCount }
    );
    this.addAbuseFactor(factors, 'same_type_repeat', Math.min(18, sameTypeCount * 5), {
      sameTypeCount,
      type: createDto.type,
    });
    this.addAbuseFactor(
      factors,
      'same_weekday_pattern',
      sameWeekdayCount >= 2 ? Math.min(15, sameWeekdayCount * 5) : 0,
      { sameWeekdayCount, weekday: targetDate.getDay() }
    );
    this.addAbuseFactor(
      factors,
      'same_reason_category_repeat',
      sameReasonCategoryCount >= 2 ? Math.min(12, sameReasonCategoryCount * 4) : 0,
      { sameReasonCategoryCount, reasonCategory: normalizedReasonCategory || null }
    );
    this.addAbuseFactor(factors, 'missing_evidence', missingEvidence ? 15 : 0, {
      evidenceType: createDto.evidenceType ?? null,
      hasAttachments: this.hasEvidenceAttachments(createDto.evidenceAttachments),
    });
    this.addAbuseFactor(
      factors,
      'late_submission',
      daysAfterAttendance > 14 ? 20 : daysAfterAttendance > 7 ? 12 : 0,
      { daysAfterAttendance }
    );
    this.addAbuseFactor(factors, 'weekend_adjacent', weekendAdjacent ? 8 : 0, {
      weekday: targetDate.getDay(),
    });
    this.addAbuseFactor(factors, 'monthly_limit_reached', limitContext.limitReached ? 15 : 0, {
      monthCount: limitContext.monthCount,
      limit: limitContext.limit,
    });

    const score = Math.min(
      100,
      factors.reduce((sum, factor) => sum + factor.weight, 0)
    );

    return {
      score,
      factors,
      metrics: {
        thirtyDayCount,
        ninetyDayCount,
        rejectedCount,
        autoRejectedCount,
        sameTypeCount,
        sameWeekdayCount,
        sameReasonCategoryCount,
        missingEvidence,
        daysAfterAttendance,
        weekendAdjacent,
        monthCount: limitContext.monthCount,
        limit: limitContext.limit,
      },
    };
  }

  async create(createDto: CreateRegularizationDto, actor?: AuthenticatedUser) {
    // Bind to an authorized subject; never trust the body-supplied employeeId.
    const subjectEmployeeId = actor
      ? await this.resolveRequestSubject(actor, createDto.employeeId)
      : createDto.employeeId;
    // Use a normalized DTO whose employeeId is the authorized subject for all
    // downstream reads/writes (duplicate-check, abuse scoring, create, audit).
    const scopedDto: CreateRegularizationDto = { ...createDto, employeeId: subjectEmployeeId };

    // Check if regularization already exists for this date
    const existing = await this.prisma.attendanceRegularization.findFirst({
      where: {
        employeeId: subjectEmployeeId,
        date: new Date(createDto.date),
        status: { not: 'CANCELLED' },
      },
    });

    if (existing) {
      throw new BadRequestException('Regularization request already exists for this date');
    }

    const employee = await this.getEmployeeContext(subjectEmployeeId);
    const policy = await this.prisma.attendancePolicy.findUnique({
      where: { companyId: employee.companyId },
    });

    const monthStart = new Date(
      new Date(createDto.date).getFullYear(),
      new Date(createDto.date).getMonth(),
      1
    );
    const monthEnd = new Date(
      new Date(createDto.date).getFullYear(),
      new Date(createDto.date).getMonth() + 1,
      0
    );

    const monthCount = await this.prisma.attendanceRegularization.count({
      where: {
        employeeId: subjectEmployeeId,
        date: { gte: monthStart, lte: monthEnd },
        status: { not: 'CANCELLED' },
      },
    });

    const limit = policy?.regularizationMonthlyLimit ?? null;
    const limitReached = limit !== null && monthCount >= limit;

    if (limitReached) {
      await this.createAlert(
        employee.companyId,
        employee.id,
        'LIMIT_EXHAUSTED',
        'Regularization monthly limit exhausted.',
        {
          monthCount,
          limit,
          month: monthStart.getMonth() + 1,
          year: monthStart.getFullYear(),
        },
        'HIGH'
      );
    }

    const autoReject = Boolean(limitReached && policy?.regularizationAutoRejectBeyondLimit);
    const abuseAssessment = await this.assessRegularizationAbusePattern(scopedDto, {
      limitReached,
      monthCount,
      limit,
    });

    const created = await this.prisma.attendanceRegularization.create({
      data: {
        employeeId: subjectEmployeeId,
        date: new Date(createDto.date),
        type: createDto.type,
        requestedCheckIn: createDto.requestedCheckIn ? new Date(createDto.requestedCheckIn) : null,
        requestedCheckOut: createDto.requestedCheckOut
          ? new Date(createDto.requestedCheckOut)
          : null,
        reasonCategory: createDto.reasonCategory,
        reason: createDto.reason,
        evidenceType: createDto.evidenceType,
        evidenceAttachments: createDto.evidenceAttachments,
        status: autoReject ? 'REJECTED' : 'PENDING',
        autoRejected: autoReject,
        approverComments: autoReject
          ? 'Auto-rejected: monthly regularization limit exceeded'
          : null,
        patternScore: new Prisma.Decimal(abuseAssessment.score.toFixed(2)),
      },
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });

    if (abuseAssessment.score >= 70) {
      await this.createAlert(
        employee.companyId,
        employee.id,
        'REGULARIZATION_ABUSE',
        'Potential regularization abuse detected from multi-factor pattern scoring.',
        {
          regularizationId: created.id,
          patternScore: abuseAssessment.score,
          factors: abuseAssessment.factors,
          metrics: abuseAssessment.metrics,
        },
        abuseAssessment.score >= 90 ? 'CRITICAL' : 'HIGH'
      );
    }

    await this.createRegularizationAuditLog({
      action: 'CREATE',
      actorEmployeeId: subjectEmployeeId,
      entityId: created.id,
      newValue: {
        status: created.status,
        type: created.type,
        date: created.date.toISOString(),
        autoRejected: created.autoRejected,
      },
    });

    return created;
  }

  async findAll(
    employeeId?: string,
    status?: string,
    actor?: AuthenticatedUser,
    pagination?: { page?: number; limit?: number }
  ) {
    const requestStatus = this.parseRequestStatus(status);
    const companyId = this.tenantScope(actor);
    const roleCode = this.roleCode(actor);

    // A plain (non-privileged) employee may only ever list their own
    // regularizations: the requested employeeId filter is forced to self.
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

    const where: Prisma.AttendanceRegularizationWhereInput = {
      ...(effectiveEmployeeId && { employeeId: effectiveEmployeeId }),
      ...(requestStatus ? { status: requestStatus } : {}),
      // Column-less model: scope cross-tenant reads via the employee relation, and
      // (for managers) confine the result set to managed reportees.
      ...(Object.keys(employeeRelationFilter).length ? { employee: employeeRelationFilter } : {}),
    };

    const page = Math.max(1, Math.trunc(Number(pagination?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(pagination?.limit) || 50)));

    return this.prisma.attendanceRegularization.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        approver: {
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

    return this.prisma.attendanceRegularization.findMany({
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
      orderBy: { createdAt: 'asc' },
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
    const request = await this.prisma.attendanceRegularization.findUnique({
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
      throw new NotFoundException(`Regularization request with ID ${id} not found`);
    }

    this.assertCanReadRequest(request, actor);

    return request;
  }

  async approve(id: string, approvalDto: ApprovalDto, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Request is not pending');
    }

    // Approver identity is taken from the JWT, never the body, and the actor must
    // manage the request's employee before their attendance can be rewritten.
    const approverId = await this.resolveApprover(
      actor,
      request.employeeId,
      approvalDto.approverId
    );

    // Use transaction to approve regularization and update attendance atomically
    const updated = await this.prisma.$transaction(async tx => {
      // Update regularization status
      const updated = await tx.attendanceRegularization.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approverId,
          approvedAt: new Date(),
          approverComments: approvalDto.comments,
          isHrOverride: Boolean(approvalDto.comments?.toLowerCase().includes('hr override')),
        },
      });

      // `request.date` already came out of a @db.Date column, i.e. UTC midnight of the
      // stored calendar day. Re-normalising it with setHours(0,0,0,0) re-anchored it to
      // the SERVER's midnight and shifted it a day back in any UTC+ deployment, so the
      // approval wrote attendance against the wrong day. Use the stored value as-is.
      const attendanceDate = request.date;

      await tx.attendance.upsert({
        where: {
          employeeId_date: {
            employeeId: request.employeeId,
            date: attendanceDate,
          },
        },
        create: {
          employeeId: request.employeeId,
          date: attendanceDate,
          checkInTime: request.requestedCheckIn,
          checkOutTime: request.requestedCheckOut,
          status: 'PRESENT',
          isRegularized: true,
          regularizationId: id,
          checkInMethod: 'MANUAL',
          checkOutMethod: 'MANUAL',
        },
        update: {
          ...(request.requestedCheckIn && { checkInTime: request.requestedCheckIn }),
          ...(request.requestedCheckOut && { checkOutTime: request.requestedCheckOut }),
          isRegularized: true,
          regularizationId: id,
        },
      });

      return updated;
    });

    await this.createRegularizationAuditLog({
      action: 'APPROVE',
      actorEmployeeId: approverId,
      entityId: id,
      oldValue: {
        status: request.status,
        requestedCheckIn: request.requestedCheckIn?.toISOString() || null,
        requestedCheckOut: request.requestedCheckOut?.toISOString() || null,
      },
      newValue: {
        status: updated.status,
        approvedAt: updated.approvedAt?.toISOString() || null,
        isHrOverride: updated.isHrOverride,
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

    const updated = await this.prisma.attendanceRegularization.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approverId,
        approvedAt: new Date(),
        approverComments: approvalDto.comments,
      },
    });

    await this.createRegularizationAuditLog({
      action: 'REJECT',
      actorEmployeeId: approverId,
      entityId: id,
      oldValue: {
        status: request.status,
      },
      newValue: {
        status: updated.status,
        approvedAt: updated.approvedAt?.toISOString() || null,
      },
    });

    return updated;
  }

  async cancel(id: string, employeeId: string, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);

    const cancellingEmployeeId = actor
      ? String(actor?.employee?.id || '').trim() || employeeId
      : employeeId;

    if (request.employeeId !== cancellingEmployeeId) {
      throw new BadRequestException('You can only cancel your own requests');
    }

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Only pending requests can be cancelled');
    }

    const updated = await this.prisma.attendanceRegularization.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });

    await this.createRegularizationAuditLog({
      action: 'CANCEL',
      actorEmployeeId: cancellingEmployeeId,
      entityId: id,
      oldValue: {
        status: request.status,
      },
      newValue: {
        status: updated.status,
      },
    });

    return updated;
  }

  async detectMissingAttendance(companyId: string, date: string, actor?: AuthenticatedUser) {
    this.assertCompanyScope(actor, companyId);
    const targetDate = new Date(date);
    targetDate.setHours(0, 0, 0, 0);

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        isActive: true,
      },
      select: { id: true, firstName: true, lastName: true },
    });

    const attendances = await this.prisma.attendance.findMany({
      where: {
        date: targetDate,
        employee: { companyId },
      },
      select: {
        employeeId: true,
        checkInTime: true,
        checkOutTime: true,
      },
    });

    const attendanceMap = new Map(
      attendances.map(attendance => [attendance.employeeId, attendance])
    );

    let missingCheckIn = 0;
    let missingCheckOut = 0;
    let missingBoth = 0;

    for (const employee of employees) {
      const attendance = attendanceMap.get(employee.id);

      if (!attendance) {
        missingBoth += 1;
        await this.createAlert(
          companyId,
          employee.id,
          'INCOMPLETE_ATTENDANCE',
          `${employee.firstName} ${employee.lastName} has no attendance marked for ${date}.`,
          { date, issue: 'MISSING_BOTH' },
          'MEDIUM'
        );
        continue;
      }

      if (!attendance.checkInTime && attendance.checkOutTime) {
        missingCheckIn += 1;
        await this.createAlert(
          companyId,
          employee.id,
          'MISSING_CHECK_IN',
          `${employee.firstName} ${employee.lastName} is missing check-in for ${date}.`,
          { date },
          'MEDIUM'
        );
      } else if (attendance.checkInTime && !attendance.checkOutTime) {
        missingCheckOut += 1;
        await this.createAlert(
          companyId,
          employee.id,
          'MISSING_CHECK_OUT',
          `${employee.firstName} ${employee.lastName} is missing check-out for ${date}.`,
          { date },
          'MEDIUM'
        );
      }
    }

    return {
      date: targetDate,
      scannedEmployees: employees.length,
      missingCheckIn,
      missingCheckOut,
      missingBoth,
      totalAlertsCreated: missingCheckIn + missingCheckOut + missingBoth,
    };
  }

  async getRegularizationReport(
    companyId: string,
    startDate: string,
    endDate: string,
    actor?: AuthenticatedUser
  ) {
    this.assertCompanyScope(actor, companyId);
    const from = new Date(startDate);
    const to = new Date(endDate);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('startDate and endDate must be valid dates');
    }

    const records = await this.prisma.attendanceRegularization.findMany({
      where: {
        employee: { companyId },
        date: { gte: from, lte: to },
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
      orderBy: { date: 'desc' },
    });

    const summary = {
      total: records.length,
      pending: records.filter(record => record.status === 'PENDING').length,
      approved: records.filter(record => record.status === 'APPROVED').length,
      rejected: records.filter(record => record.status === 'REJECTED').length,
      autoRejected: records.filter(record => record.autoRejected).length,
    };

    return {
      startDate: from,
      endDate: to,
      summary,
      records,
    };
  }

  /**
   * Read-only abuse-detection report. NOTE: this MUST NOT create alerts as a
   * side effect — it is a GET consumed by dashboards/polling, so writing alerts
   * here produced unbounded duplicate REGULARIZATION_ABUSE rows. Alert creation
   * lives in the explicit `runAbuseDetection` (POST) path instead.
   */
  async getAbuseDetectionReport(
    companyId: string,
    startDate: string,
    endDate: string,
    actor?: AuthenticatedUser
  ) {
    this.assertCompanyScope(actor, companyId);
    const { from, to, suspiciousEmployees } = await this.computeAbuseAssessment(
      companyId,
      startDate,
      endDate,
      actor
    );

    return {
      startDate: from,
      endDate: to,
      suspiciousEmployees,
    };
  }

  /**
   * Explicit write path: compute the abuse assessment and raise alerts for
   * suspicious employees. De-duplicated against any existing unresolved
   * REGULARIZATION_ABUSE alert for the same employee, so repeated runs over the
   * same window do not spam the alert store.
   */
  async runAbuseDetection(
    companyId: string,
    startDate: string,
    endDate: string,
    actor?: AuthenticatedUser
  ) {
    this.assertCompanyScope(actor, companyId);
    const { from, to, suspiciousEmployees } = await this.computeAbuseAssessment(
      companyId,
      startDate,
      endDate,
      actor
    );

    let alertsCreated = 0;
    for (const employee of suspiciousEmployees) {
      const created = await this.createAbuseAlertIfAbsent(companyId, employee, startDate, endDate);
      if (created) {
        alertsCreated += 1;
      }
    }

    return {
      startDate: from,
      endDate: to,
      suspiciousEmployees,
      alertsCreated,
    };
  }

  private async computeAbuseAssessment(
    companyId: string,
    startDate: string,
    endDate: string,
    actor?: AuthenticatedUser
  ) {
    const report = await this.getRegularizationReport(companyId, startDate, endDate, actor);

    const byEmployee = new Map<
      string,
      {
        employee: any;
        total: number;
        rejected: number;
        autoRejected: number;
        missingEvidence: number;
        weekendAdjacent: number;
        patternScores: number[];
        reasonCategories: Map<string, number>;
        types: Map<string, number>;
      }
    >();
    for (const record of report.records) {
      const current = byEmployee.get(record.employeeId) ?? {
        employee: record.employee,
        total: 0,
        rejected: 0,
        autoRejected: 0,
        missingEvidence: 0,
        weekendAdjacent: 0,
        patternScores: [],
        reasonCategories: new Map<string, number>(),
        types: new Map<string, number>(),
      };
      current.total += 1;
      if (record.status === 'REJECTED') current.rejected += 1;
      if (record.autoRejected) current.autoRejected += 1;
      if (!record.evidenceType && !this.hasEvidenceAttachments(record.evidenceAttachments)) {
        current.missingEvidence += 1;
      }
      if (this.isWeekendAdjacent(record.date)) {
        current.weekendAdjacent += 1;
      }
      current.patternScores.push(Number(record.patternScore ?? 0));
      const reasonCategory = this.normalizeReasonCategory(record.reasonCategory) || 'uncategorized';
      current.reasonCategories.set(
        reasonCategory,
        (current.reasonCategories.get(reasonCategory) || 0) + 1
      );
      current.types.set(record.type, (current.types.get(record.type) || 0) + 1);
      byEmployee.set(record.employeeId, current);
    }

    const suspiciousEmployees = Array.from(byEmployee.values())
      .map(entry => ({
        ...entry.employee,
        totalRequests: entry.total,
        rejectedRequests: entry.rejected,
        autoRejectedRequests: entry.autoRejected,
        missingEvidenceRequests: entry.missingEvidence,
        weekendAdjacentRequests: entry.weekendAdjacent,
        maxPatternScore: Math.max(0, ...entry.patternScores),
        averagePatternScore:
          entry.patternScores.length > 0
            ? Math.round(
                (entry.patternScores.reduce((sum, score) => sum + score, 0) /
                  entry.patternScores.length) *
                  100
              ) / 100
            : 0,
        repeatedReasonCategories: Array.from(entry.reasonCategories.entries())
          .filter(([, count]) => count >= 2)
          .map(([reasonCategory, count]) => ({ reasonCategory, count })),
        repeatedTypes: Array.from(entry.types.entries())
          .filter(([, count]) => count >= 2)
          .map(([type, count]) => ({ type, count })),
      }))
      .map(employee => ({
        ...employee,
        riskScore: Math.min(
          100,
          Math.max(
            employee.maxPatternScore,
            employee.totalRequests * 12 +
              employee.rejectedRequests * 12 +
              employee.autoRejectedRequests * 15 +
              employee.missingEvidenceRequests * 8 +
              employee.weekendAdjacentRequests * 5 +
              employee.repeatedReasonCategories.length * 8 +
              employee.repeatedTypes.length * 6
          )
        ),
      }))
      .filter(
        employee =>
          employee.riskScore >= 70 ||
          employee.maxPatternScore >= 70 ||
          employee.totalRequests >= 3 ||
          employee.rejectedRequests >= 2
      )
      .sort((a, b) => b.riskScore - a.riskScore);

    return {
      from: report.startDate,
      to: report.endDate,
      suspiciousEmployees,
    };
  }

  /**
   * Idempotently raise a REGULARIZATION_ABUSE alert for an employee. Skips
   * creation when an unresolved alert of the same type already exists for that
   * employee (read-then-write de-duplication). NOTE: AttendanceAlert has no
   * unique constraint for an atomic upsert, so a concurrent-call race can still
   * create a duplicate — closing that fully requires a DB unique constraint
   * (schema change out of scope for this module).
   */
  private async createAbuseAlertIfAbsent(
    companyId: string,
    employee: {
      id: string;
      riskScore: number;
      maxPatternScore: number;
      averagePatternScore: number;
      totalRequests: number;
      rejectedRequests: number;
      autoRejectedRequests: number;
      missingEvidenceRequests: number;
      weekendAdjacentRequests: number;
      repeatedReasonCategories: unknown;
      repeatedTypes: unknown;
    },
    startDate: string,
    endDate: string
  ): Promise<boolean> {
    const existing = await this.prisma.attendanceAlert.findFirst({
      where: {
        companyId,
        employeeId: employee.id,
        alertType: 'REGULARIZATION_ABUSE',
        isResolved: false,
      },
      select: { id: true },
    });
    if (existing) {
      return false;
    }

    await this.createAlert(
      companyId,
      employee.id,
      'REGULARIZATION_ABUSE',
      'Potential regularization abuse detected.',
      {
        riskScore: employee.riskScore,
        maxPatternScore: employee.maxPatternScore,
        averagePatternScore: employee.averagePatternScore,
        totalRequests: employee.totalRequests,
        rejectedRequests: employee.rejectedRequests,
        autoRejectedRequests: employee.autoRejectedRequests,
        missingEvidenceRequests: employee.missingEvidenceRequests,
        weekendAdjacentRequests: employee.weekendAdjacentRequests,
        repeatedReasonCategories: employee.repeatedReasonCategories,
        repeatedTypes: employee.repeatedTypes,
        window: { startDate, endDate },
      },
      employee.riskScore >= 90 ? 'CRITICAL' : 'HIGH'
    );
    return true;
  }
}
