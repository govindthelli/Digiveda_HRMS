import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CreateLateRequestDto, ApprovalDto, BulkApprovalDto } from './dto';
import { Prisma, LateReasonCategory, RequestStatus } from '@prisma/client';

const PRIVILEGED_REQUEST_ROLES = new Set(['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN']);

@Injectable()
export class LateRequestsService {
  constructor(
    private prisma: PrismaService,
    private adminConfigService: AdminConfigService
  ) {}

  private readonly systemReasonCategories = Object.values(LateReasonCategory);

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
   * Resolve the approver id for an approval action from the JWT (body value ignored),
   * after verifying the actor manages the request's employee.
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
      throw new NotFoundException('Late arrival request not found');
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

    throw new NotFoundException('Late arrival request not found');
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
    alertType: 'LIMIT_EXHAUSTED' | 'REPEAT_LATE' | 'LATE_PATTERN_DETECTED',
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

  private asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, unknown>;
  }

  private normalizeCategory(value: string): string {
    return value.trim().toUpperCase().replace(/\s+/g, '_');
  }

  private resolveReasonCategory(
    inputCategory: string,
    policyRules: Record<string, unknown>
  ): {
    storedCategory: LateReasonCategory;
    customCategoryLabel: string | null;
    normalizedInputCategory: string;
  } {
    const normalizedInputCategory = this.normalizeCategory(inputCategory);

    const configuredCategories = Array.isArray(policyRules.allowedReasonCategories)
      ? policyRules.allowedReasonCategories
          .map(value => this.normalizeCategory(String(value)))
          .filter(Boolean)
      : [];

    const allowedCategories = new Set<string>([
      ...this.systemReasonCategories,
      ...configuredCategories,
    ]);

    if (allowedCategories.size > 0 && !allowedCategories.has(normalizedInputCategory)) {
      throw new BadRequestException(
        `Reason category "${inputCategory}" is not allowed by attendance policy`
      );
    }

    const mappingRules = this.asRecord(policyRules.reasonCategoryMappings);
    const mappedCategoryRaw = mappingRules[normalizedInputCategory];
    const mappedCategory = mappedCategoryRaw
      ? this.normalizeCategory(String(mappedCategoryRaw))
      : normalizedInputCategory;

    if (this.systemReasonCategories.includes(mappedCategory as LateReasonCategory)) {
      return {
        storedCategory: mappedCategory as LateReasonCategory,
        customCategoryLabel: null,
        normalizedInputCategory,
      };
    }

    return {
      storedCategory: 'OTHER',
      customCategoryLabel: normalizedInputCategory === 'OTHER' ? null : normalizedInputCategory,
      normalizedInputCategory,
    };
  }

  private calculatePerformanceImpact(
    policyRules: Record<string, unknown>,
    monthlyRequestCount: number,
    monthlyLateMinutes: number
  ): {
    score: number;
    band: 'LOW' | 'MEDIUM' | 'HIGH';
    thresholds: {
      monthlyIncidentThreshold: number;
      monthlyLateMinutesThreshold: number;
      mediumImpactThreshold: number;
      highImpactThreshold: number;
    };
  } {
    const performanceRules = this.asRecord(policyRules.performanceImpactRules);
    const monthlyIncidentThreshold = this.getNumericRule(
      performanceRules,
      'monthlyIncidentThreshold',
      4
    );
    const monthlyLateMinutesThreshold = this.getNumericRule(
      performanceRules,
      'monthlyLateMinutesThreshold',
      120
    );
    const incidentWeight = this.getNumericRule(performanceRules, 'incidentWeight', 1.25);
    const lateMinutesWeight = this.getNumericRule(performanceRules, 'lateMinutesWeight', 0.02);
    const mediumImpactThreshold = this.getNumericRule(performanceRules, 'mediumImpactThreshold', 3);
    const highImpactThreshold = this.getNumericRule(performanceRules, 'highImpactThreshold', 6);

    const incidentDelta = Math.max(0, monthlyRequestCount - monthlyIncidentThreshold + 1);
    const minutesDelta = Math.max(0, monthlyLateMinutes - monthlyLateMinutesThreshold);
    const rawScore = incidentDelta * incidentWeight + minutesDelta * lateMinutesWeight;
    const score = Math.round(rawScore * 100) / 100;
    const band: 'LOW' | 'MEDIUM' | 'HIGH' =
      score >= highImpactThreshold ? 'HIGH' : score >= mediumImpactThreshold ? 'MEDIUM' : 'LOW';

    return {
      score,
      band,
      thresholds: {
        monthlyIncidentThreshold,
        monthlyLateMinutesThreshold,
        mediumImpactThreshold,
        highImpactThreshold,
      },
    };
  }

  private getNumericRule(source: Record<string, unknown>, key: string, fallback: number): number {
    const candidate = source[key];
    const parsed = Number(candidate);
    if (!Number.isFinite(parsed)) return fallback;
    return parsed;
  }

  private async fetchEmployeeContext(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        departmentId: true,
        gradeId: true,
        firstName: true,
        lastName: true,
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return employee;
  }

  private async fetchPolicy(companyId: string) {
    return this.prisma.attendancePolicy.findUnique({
      where: { companyId },
    });
  }

  async create(createDto: CreateLateRequestDto, actor?: AuthenticatedUser) {
    // Bind to an authorized subject; never trust the body-supplied employeeId.
    const subjectEmployeeId = actor
      ? await this.resolveRequestSubject(actor, createDto.employeeId)
      : createDto.employeeId;

    // Calculate late minutes
    const [expectedHour, expectedMinute] = createDto.expectedTime.split(':').map(Number);
    const [actualHour, actualMinute] = createDto.actualTime.split(':').map(Number);

    const MINUTES_PER_DAY = 24 * 60;
    // Upper bound on a single late-arrival window. Mirrors the DTO's @Max(480)
    // (8 hours) cap on lateMinutes; used to disambiguate a genuine cross-midnight
    // night-shift arrival from an "actual is simply before expected" data error.
    const MAX_LATE_MINUTES = 480;

    const expectedMinutes = expectedHour * 60 + expectedMinute;
    let actualMinutes = actualHour * 60 + actualMinute;

    // Cross-midnight (night-shift) handling: when the actual arrival wall-clock
    // is earlier than the expected wall-clock, the arrival may have rolled past
    // midnight relative to the shift start (e.g. expected 23:30, actual 00:15 =>
    // 45 min late). Only treat it as cross-midnight when rolling the actual time
    // into the next day yields a plausible lateness window (<= MAX_LATE_MINUTES);
    // otherwise (e.g. expected 09:00, actual 08:55) it is a real "not late"
    // case and must still be rejected below.
    if (actualMinutes < expectedMinutes) {
      const crossMidnightLateMinutes = actualMinutes + MINUTES_PER_DAY - expectedMinutes;
      if (crossMidnightLateMinutes > 0 && crossMidnightLateMinutes <= MAX_LATE_MINUTES) {
        actualMinutes += MINUTES_PER_DAY;
      }
    }
    const lateMinutes = actualMinutes - expectedMinutes;

    if (lateMinutes <= 0) {
      throw new BadRequestException('Actual time must be after expected time');
    }

    const employee = await this.fetchEmployeeContext(subjectEmployeeId);
    const policy = await this.fetchPolicy(employee.companyId);

    const startOfMonth = new Date(
      new Date(createDto.date).getFullYear(),
      new Date(createDto.date).getMonth(),
      1
    );
    const endOfMonth = new Date(
      new Date(createDto.date).getFullYear(),
      new Date(createDto.date).getMonth() + 1,
      0
    );
    const startOfYear = new Date(new Date(createDto.date).getFullYear(), 0, 1);
    const endOfYear = new Date(new Date(createDto.date).getFullYear(), 11, 31);

    const [monthlyApproved, yearlyApproved] = await Promise.all([
      this.prisma.lateArrivalRequest.count({
        where: {
          employeeId: employee.id,
          status: 'APPROVED',
          date: { gte: startOfMonth, lte: endOfMonth },
        },
      }),
      this.prisma.lateArrivalRequest.count({
        where: {
          employeeId: employee.id,
          status: 'APPROVED',
          date: { gte: startOfYear, lte: endOfYear },
        },
      }),
    ]);

    const policyRules = this.asRecord(policy?.latePenaltyRules);
    const monthlyLimit = policy?.lateMonthlyLimit ?? null;
    const yearlyLimit = policy?.lateYearlyLimit ?? null;
    const repeatThreshold = this.getNumericRule(policyRules, 'repeatOffenderThreshold', 3);
    const amountPerMinute = this.getNumericRule(policyRules, 'amountPerMinute', 0);
    const deductionPerMinute = this.getNumericRule(policyRules, 'deductionPerMinute', 1);
    const reasonCategoryResolution = this.resolveReasonCategory(
      createDto.reasonCategory,
      policyRules
    );

    if (
      (monthlyLimit !== null && monthlyApproved >= monthlyLimit) ||
      (yearlyLimit !== null && yearlyApproved >= yearlyLimit)
    ) {
      await this.createAlert(
        employee.companyId,
        employee.id,
        'LIMIT_EXHAUSTED',
        'Late arrival limit exhausted for employee.',
        {
          monthlyApproved,
          monthlyLimit,
          yearlyApproved,
          yearlyLimit,
        },
        'HIGH'
      );
      throw new BadRequestException('Late arrival limit exhausted for this employee');
    }

    const autoDeductedMinutes = policy?.autoDeductionEnabled
      ? Math.round(lateMinutes * deductionPerMinute)
      : null;
    const penaltyAmount =
      amountPerMinute > 0 ? Number((lateMinutes * amountPerMinute).toFixed(2)) : null;

    const workflowRules = await this.adminConfigService.resolveWorkflowRules(employee.companyId, [
      'LATE_ARRIVAL_REQUESTS',
      'LATE_REQUESTS',
    ]);
    const escalationRules = {
      ...this.asRecord(policy?.autoEscalationRules),
      ...this.asRecord(workflowRules.escalationRule),
    };
    const escalationThresholdMinutes = this.getNumericRule(
      escalationRules,
      'lateMinutesThreshold',
      60
    );
    const escalationLevel = lateMinutes >= escalationThresholdMinutes ? 1 : 0;

    const created = await this.prisma.lateArrivalRequest.create({
      data: {
        employeeId: employee.id,
        date: new Date(createDto.date),
        expectedTime: createDto.expectedTime,
        actualTime: createDto.actualTime,
        lateMinutes,
        reasonCategory: reasonCategoryResolution.storedCategory,
        reason:
          reasonCategoryResolution.customCategoryLabel !== null
            ? `[${reasonCategoryResolution.customCategoryLabel}] ${createDto.reason}`
            : createDto.reason,
        attachments: createDto.attachments,
        autoDeductedMinutes,
        penaltyAmount: penaltyAmount !== null ? new Prisma.Decimal(penaltyAmount) : null,
        escalationLevel,
        escalatedAt: escalationLevel > 0 ? new Date() : null,
      },
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });

    const monthWindowCount = await this.prisma.lateArrivalRequest.count({
      where: {
        employeeId: employee.id,
        date: { gte: startOfMonth, lte: endOfMonth },
      },
    });
    const monthLateMinutesAggregate = await this.prisma.lateArrivalRequest.aggregate({
      where: {
        employeeId: employee.id,
        date: { gte: startOfMonth, lte: endOfMonth },
      },
      _sum: {
        lateMinutes: true,
      },
    });
    const monthlyLateMinutes = Number(monthLateMinutesAggregate._sum.lateMinutes || 0);
    const performanceImpact = this.calculatePerformanceImpact(
      policyRules,
      monthWindowCount,
      monthlyLateMinutes
    );

    if (monthWindowCount >= repeatThreshold) {
      await this.createAlert(
        employee.companyId,
        employee.id,
        'REPEAT_LATE',
        `${employee.firstName} ${employee.lastName} crossed repeat late threshold.`,
        {
          threshold: repeatThreshold,
          monthWindowCount,
          month: startOfMonth.getMonth() + 1,
          year: startOfMonth.getFullYear(),
        },
        'MEDIUM'
      );
    }

    if (performanceImpact.band !== 'LOW') {
      await this.createAlert(
        employee.companyId,
        employee.id,
        'LATE_PATTERN_DETECTED',
        `Late arrival pattern impact flagged as ${performanceImpact.band}.`,
        {
          performanceImpact,
          monthWindowCount,
          monthlyLateMinutes,
        },
        performanceImpact.band === 'HIGH' ? 'HIGH' : 'MEDIUM'
      );
    }

    return {
      ...created,
      reasonCategoryLabel:
        reasonCategoryResolution.customCategoryLabel ||
        reasonCategoryResolution.normalizedInputCategory,
      performanceImpact,
    };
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

    // A plain (non-privileged) employee may only ever list their own late-arrival
    // requests: the requested employeeId filter is forced to self.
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

    const where: Prisma.LateArrivalRequestWhereInput = {
      ...(effectiveEmployeeId && { employeeId: effectiveEmployeeId }),
      ...(requestStatus ? { status: requestStatus } : {}),
      // Column-less model: scope cross-tenant reads via the employee relation, and
      // (for managers) confine the result set to managed reportees.
      ...(Object.keys(employeeRelationFilter).length ? { employee: employeeRelationFilter } : {}),
    };

    const page = Math.max(1, Math.trunc(Number(pagination?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(pagination?.limit) || 50)));

    return this.prisma.lateArrivalRequest.findMany({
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

    return this.prisma.lateArrivalRequest.findMany({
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
    const request = await this.prisma.lateArrivalRequest.findUnique({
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
      throw new NotFoundException(`Late arrival request with ID ${id} not found`);
    }

    this.assertCanReadRequest(request, actor);

    return request;
  }

  async approve(id: string, approvalDto: ApprovalDto, actor?: AuthenticatedUser) {
    const request = await this.findOne(id, actor);

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Request is not pending');
    }

    const approverId = await this.resolveApprover(
      actor,
      request.employeeId,
      approvalDto.approverId
    );

    return this.prisma.$transaction(async tx => {
      const updated = await tx.lateArrivalRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approverId,
          approvedAt: new Date(),
          approverComments: approvalDto.comments,
        },
      });

      // Approving the late request waives the late mark/penalty for that day.
      await tx.attendance.updateMany({
        where: { employeeId: request.employeeId, date: request.date, isLateArrival: true },
        data: { isLateArrival: false },
      });

      return updated;
    });
  }

  async bulkApprove(dto: BulkApprovalDto, actor?: AuthenticatedUser) {
    const companyId = this.tenantScope(actor);
    const pendingRequests = await this.prisma.lateArrivalRequest.findMany({
      where: {
        id: { in: dto.requestIds },
        status: 'PENDING',
        // Tenant scope: a privileged actor cannot bulk-approve another company's requests.
        ...(companyId ? { employee: { companyId } } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            reportingManagerId: true,
            secondaryManagerId: true,
            hrPartnerId: true,
            skipLevelManagerId: true,
          },
        },
      },
    });

    // Approver identity from the JWT; for MANAGER, restrict to genuinely managed reportees.
    const roleCode = this.roleCode(actor);
    const actorEmployeeId = String(actor?.employee?.id || '').trim() || null;
    const approverId = actor ? actorEmployeeId || dto.approverId : dto.approverId;

    const authorizedRequests =
      actor && roleCode === 'MANAGER' && actorEmployeeId
        ? pendingRequests.filter(request =>
            [
              request.employee?.reportingManagerId,
              request.employee?.secondaryManagerId,
              request.employee?.hrPartnerId,
              request.employee?.skipLevelManagerId,
            ].includes(actorEmployeeId)
          )
        : pendingRequests;

    if (authorizedRequests.length === 0) {
      return {
        requested: dto.requestIds.length,
        approved: 0,
        skipped: dto.requestIds.length,
      };
    }

    await this.prisma.$transaction(async tx => {
      await tx.lateArrivalRequest.updateMany({
        where: {
          id: { in: authorizedRequests.map(request => request.id) },
        },
        data: {
          status: 'APPROVED',
          approverId,
          approvedAt: new Date(),
          approverComments: dto.comments,
        },
      });

      // Waive the late mark for each approved request's attendance day.
      for (const request of authorizedRequests) {
        await tx.attendance.updateMany({
          where: { employeeId: request.employeeId, date: request.date, isLateArrival: true },
          data: { isLateArrival: false },
        });
      }
    });

    return {
      requested: dto.requestIds.length,
      approved: authorizedRequests.length,
      skipped: dto.requestIds.length - authorizedRequests.length,
    };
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

    return this.prisma.lateArrivalRequest.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approverId,
        approvedAt: new Date(),
        approverComments: approvalDto.comments,
      },
    });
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

    return this.prisma.lateArrivalRequest.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
  }

  async getMonthlyCount(
    employeeId: string,
    year: number,
    month: number,
    actor?: AuthenticatedUser
  ) {
    if (actor) {
      await this.assertManagesEmployee(actor, employeeId);
    }

    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const count = await this.prisma.lateArrivalRequest.count({
      where: {
        employeeId,
        date: { gte: startDate, lte: endDate },
        status: 'APPROVED',
      },
    });

    return { employeeId, year, month, approvedLateArrivals: count };
  }

  async autoEscalatePending(companyId: string, actor?: AuthenticatedUser) {
    this.assertCompanyScope(actor, companyId);
    const policy = await this.fetchPolicy(companyId);
    const workflowRules = await this.adminConfigService.resolveWorkflowRules(companyId, [
      'LATE_ARRIVAL_REQUESTS',
      'LATE_REQUESTS',
    ]);
    const escalationRules = {
      ...this.asRecord(policy?.autoEscalationRules),
      ...this.asRecord(workflowRules.escalationRule),
    };
    const pendingHours = this.getNumericRule(escalationRules, 'pendingHoursThreshold', 24);
    const levelIncrement = this.getNumericRule(escalationRules, 'levelIncrement', 1);

    const cutoff = new Date(Date.now() - pendingHours * 60 * 60 * 1000);
    const pending = await this.prisma.lateArrivalRequest.findMany({
      where: {
        status: 'PENDING',
        createdAt: { lte: cutoff },
        employee: { companyId },
      },
      select: {
        id: true,
        escalationLevel: true,
      },
    });

    if (pending.length === 0) {
      return { escalated: 0 };
    }

    await Promise.all(
      pending.map(request =>
        this.prisma.lateArrivalRequest.update({
          where: { id: request.id },
          data: {
            escalationLevel: request.escalationLevel + levelIncrement,
            escalatedAt: new Date(),
          },
        })
      )
    );

    return { escalated: pending.length };
  }

  async getLateInsights(companyId: string, year: number, month: number, actor?: AuthenticatedUser) {
    this.assertCompanyScope(actor, companyId);
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const requests = await this.prisma.lateArrivalRequest.findMany({
      where: {
        employee: { companyId },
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
    });

    const byEmployee = new Map<
      string,
      {
        employee: {
          id: string;
          employeeCode: string;
          firstName: string;
          lastName: string;
          department: { id: string; name: string } | null;
        };
        requests: number;
        lateMinutes: number;
      }
    >();
    const policy = await this.fetchPolicy(companyId);
    const policyRules = this.asRecord(policy?.latePenaltyRules);

    for (const request of requests) {
      const current = byEmployee.get(request.employeeId) ?? {
        employee: request.employee,
        requests: 0,
        lateMinutes: 0,
      };
      current.requests += 1;
      current.lateMinutes += request.lateMinutes;
      byEmployee.set(request.employeeId, current);
    }

    const repeatOffenders = Array.from(byEmployee.values())
      .filter(entry => entry.requests >= 3)
      .sort((a, b) => b.requests - a.requests)
      .map(entry => ({
        ...entry.employee,
        lateRequests: entry.requests,
        totalLateMinutes: entry.lateMinutes,
        performanceImpact: this.calculatePerformanceImpact(
          policyRules,
          entry.requests,
          entry.lateMinutes
        ),
      }));

    if (repeatOffenders.length > 0) {
      // This is a read-only (GET) insights endpoint hit by dashboards/polling, so
      // de-duplicate the alert: only raise a LATE_PATTERN_DETECTED row when there is
      // no unresolved alert already covering the same company + year/month window.
      const existingAlert = await this.prisma.attendanceAlert.findFirst({
        where: {
          companyId,
          alertType: 'LATE_PATTERN_DETECTED',
          isResolved: false,
          AND: [
            { metadata: { path: ['year'], equals: year } },
            { metadata: { path: ['month'], equals: month } },
          ],
        },
        select: { id: true },
      });

      if (!existingAlert) {
        await this.createAlert(
          companyId,
          null,
          'LATE_PATTERN_DETECTED',
          'Late pattern detected for repeat offenders.',
          {
            year,
            month,
            offenders: repeatOffenders.map(offender => ({
              employeeId: offender.id,
              lateRequests: offender.lateRequests,
            })),
          },
          'MEDIUM'
        );
      }
    }

    const lateByDepartment = requests.reduce<Record<string, { department: string; count: number }>>(
      (acc, request) => {
        const key = request.employee.department?.id || 'UNASSIGNED';
        const name = request.employee.department?.name || 'Unassigned';
        if (!acc[key]) {
          acc[key] = { department: name, count: 0 };
        }
        acc[key].count += 1;
        return acc;
      },
      {}
    );

    return {
      year,
      month,
      totalRequests: requests.length,
      repeatOffenders,
      departmentPattern: Object.values(lateByDepartment).sort((a, b) => b.count - a.count),
    };
  }
}
