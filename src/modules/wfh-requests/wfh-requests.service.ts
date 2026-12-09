import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { CreateWfhRequestDto, ApprovalDto, WfhActivitySampleDto } from './dto';
import { Prisma, RequestStatus, WfhLocationChallengeStatus } from '@prisma/client';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '@common/utils/tenant-scope.util';
import {
  DEFAULT_ATTENDANCE_TIME_ZONE,
  resolveEmployeeCalendarTimeZone,
  toCalendarDate,
} from '../../common/utils/calendar-date.util';

const HR_ROLE_CODES = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'];

type ActiveWfhSession = {
  request: {
    id: string;
    employeeId: string;
    fromDate: Date;
    toDate: Date;
    periodicVerificationIntervalMinutes: number | null;
    activityTrackingEnabled: boolean;
    activityTrackingIntervalMinutes: number;
    employee: {
      id: string;
      companyId: string;
      firstName: string;
      lastName: string;
    };
  };
  attendance: {
    id: string;
    employeeId: string;
    date: Date;
    checkInTime: Date | null;
    checkOutTime: Date | null;
    locationVerificationLogs: Prisma.JsonValue | null;
  };
};

@Injectable()
export class WfhRequestsService {
  constructor(private prisma: PrismaService) {}

  /**
   * Resolve the acting employee (id + company) from the JWT-authenticated user.
   * Never trust an employeeId supplied in the request body for authorization.
   */
  private async resolveActingEmployee(
    user: AuthenticatedUser
  ): Promise<{ id: string; companyId: string }> {
    const employee = await this.prisma.employee.findFirst({
      where: { userId: user.id },
      select: { id: true, companyId: true },
    });
    if (!employee) {
      throw new ForbiddenException('Employee record not found for the authenticated user');
    }
    return employee;
  }

  private roleCode(user: AuthenticatedUser): string {
    return String(user.role?.code ?? '')
      .trim()
      .toUpperCase();
  }

  private isHrRole(user: AuthenticatedUser): boolean {
    return HR_ROLE_CODES.includes(this.roleCode(user));
  }

  /**
   * Load a WFH request and verify the acting user is allowed to act on it as an
   * approver: tenant-scoped to the actor's company, and either the request
   * owner's reporting manager or an HR/super-admin role.
   * Throws NotFoundException (not Forbidden) for cross-tenant ids to avoid
   * leaking existence.
   */
  private async loadRequestForApproval(id: string, user: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const request = await this.prisma.wfhRequest.findUnique({
      where: { id },
      include: {
        employee: {
          select: { id: true, companyId: true, reportingManagerId: true },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(`WFH request with ID ${id} not found`);
    }

    if (companyId !== null && request.employee.companyId !== companyId) {
      // Different tenant: do not reveal that the record exists.
      throw new NotFoundException(`WFH request with ID ${id} not found`);
    }

    const actingEmployee = await this.resolveActingEmployee(user);
    const isReportingManager = request.employee.reportingManagerId === actingEmployee.id;
    if (!isReportingManager && !this.isHrRole(user)) {
      throw new ForbiddenException('You are not authorized to action this WFH request');
    }

    return { request, approverEmployeeId: actingEmployee.id };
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

  private parseRules(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return value as Record<string, unknown>;
  }

  private async createAlert(
    companyId: string,
    employeeId: string | null,
    alertType:
      | 'WFH_POLICY_VIOLATION'
      | 'WFH_TAX_ALERT'
      | 'LIMIT_EXHAUSTED'
      | 'WFH_LOCATION_VERIFICATION_DUE'
      | 'WFH_ACTIVITY_GAP',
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

  private getApplicableDates(
    fromDate: Date,
    toDate: Date,
    recurringDays?: string[] | null
  ): Date[] {
    const output: Date[] = [];
    const dayNames = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
    const cursor = new Date(fromDate);

    while (cursor <= toDate) {
      const dayName = dayNames[cursor.getDay()];
      const isWeekend = dayName === 'SATURDAY' || dayName === 'SUNDAY';
      const allowedRecurring =
        recurringDays && recurringDays.length > 0 ? recurringDays.includes(dayName) : true;

      if (!isWeekend && allowedRecurring) {
        output.push(new Date(cursor));
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    return output;
  }

  private normalizeWorkDate(date?: string | Date): Date {
    // setHours(0,0,0,0) means "midnight in the SERVER's timezone", which lands on the
    // previous UTC day for any UTC+ deployment and is then truncated by the @db.Date
    // column — the attendance off-by-one. Resolve the calendar day explicitly.
    try {
      return toCalendarDate(date ?? new Date(), DEFAULT_ATTENDANCE_TIME_ZONE);
    } catch {
      throw new BadRequestException('Invalid WFH date');
    }
  }

  private getLastVerificationLogAt(logs: Prisma.JsonValue | null): Date | null {
    if (!Array.isArray(logs)) {
      return null;
    }

    return logs.reduce<Date | null>((latest, log) => {
      if (!log || typeof log !== 'object' || Array.isArray(log)) {
        return latest;
      }
      const recordedAt = (log as Record<string, unknown>).recordedAt;
      const parsed = typeof recordedAt === 'string' ? new Date(recordedAt) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        return latest;
      }
      return !latest || parsed > latest ? parsed : latest;
    }, null);
  }

  private async findActiveWfhSession(
    employeeId: string,
    date: string | Date,
    options?: { requireOpenCheckIn?: boolean; requireActivityTracking?: boolean }
  ): Promise<ActiveWfhSession> {
    const workDate = this.normalizeWorkDate(date);
    const request = await this.prisma.wfhRequest.findFirst({
      where: {
        employeeId,
        status: RequestStatus.APPROVED,
        fromDate: { lte: workDate },
        toDate: { gte: workDate },
        ...(options?.requireActivityTracking ? { activityTrackingEnabled: true } : {}),
      },
      include: {
        employee: {
          select: { id: true, companyId: true, firstName: true, lastName: true },
        },
      },
    });

    if (!request) {
      throw new BadRequestException('No approved WFH request for selected date');
    }

    const attendance = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId,
          date: workDate,
        },
      },
      select: {
        id: true,
        employeeId: true,
        date: true,
        checkInTime: true,
        checkOutTime: true,
        locationVerificationLogs: true,
      },
    });

    if (!attendance) {
      throw new NotFoundException('Attendance record not found for active WFH session');
    }

    if (options?.requireOpenCheckIn && (!attendance.checkInTime || attendance.checkOutTime)) {
      throw new BadRequestException('WFH session is not currently checked in');
    }

    return { request, attendance };
  }

  async create(createDto: CreateWfhRequestDto, user: AuthenticatedUser) {
    // Self-service: bind the request to the authenticated employee, ignoring any
    // employeeId supplied in the body (horizontal privilege escalation guard).
    const actingEmployee = await this.resolveActingEmployee(user);
    const targetEmployeeId =
      this.isHrRole(user) && createDto.employeeId ? createDto.employeeId : actingEmployee.id;

    const employee = await this.prisma.employee.findUnique({
      where: { id: targetEmployeeId },
      select: {
        id: true,
        companyId: true,
        departmentId: true,
        gradeId: true,
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    // HR acting on behalf of another employee must stay within their own tenant.
    if (employee.id !== actingEmployee.id && employee.companyId !== actingEmployee.companyId) {
      throw new ForbiddenException(
        'Cannot create a WFH request for an employee in another company'
      );
    }

    const policy = await this.prisma.attendancePolicy.findUnique({
      where: { companyId: employee.companyId },
    });
    const eligibilityRules = this.parseRules(policy?.wfhEligibilityRules);
    const allowedDepartments = Array.isArray(eligibilityRules.allowedDepartmentIds)
      ? (eligibilityRules.allowedDepartmentIds as string[])
      : null;
    const allowedGrades = Array.isArray(eligibilityRules.allowedGradeIds)
      ? (eligibilityRules.allowedGradeIds as string[])
      : null;

    if (
      allowedDepartments &&
      allowedDepartments.length > 0 &&
      (!employee.departmentId || !allowedDepartments.includes(employee.departmentId))
    ) {
      await this.createAlert(
        employee.companyId,
        employee.id,
        'WFH_POLICY_VIOLATION',
        'WFH request blocked by department eligibility policy.',
        { employeeDepartmentId: employee.departmentId, allowedDepartments },
        'HIGH'
      );
      throw new BadRequestException('WFH not allowed for this department');
    }

    if (
      allowedGrades &&
      allowedGrades.length > 0 &&
      (!employee.gradeId || !allowedGrades.includes(employee.gradeId))
    ) {
      await this.createAlert(
        employee.companyId,
        employee.id,
        'WFH_POLICY_VIOLATION',
        'WFH request blocked by grade eligibility policy.',
        { employeeGradeId: employee.gradeId, allowedGrades },
        'HIGH'
      );
      throw new BadRequestException('WFH not allowed for this grade');
    }

    if (policy?.wfhAgreementUrl && !createDto.agreementAccepted) {
      throw new BadRequestException('WFH agreement must be accepted before submitting request');
    }

    // Check for overlapping WFH requests
    const overlapping = await this.prisma.wfhRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: { not: 'CANCELLED' },
        OR: [
          {
            fromDate: { lte: new Date(createDto.toDate) },
            toDate: { gte: new Date(createDto.fromDate) },
          },
        ],
      },
    });

    if (overlapping) {
      throw new BadRequestException('WFH request overlaps with existing request');
    }

    const fromDate = new Date(createDto.fromDate);
    const toDate = new Date(createDto.toDate);
    const requestedDates = this.getApplicableDates(fromDate, toDate, createDto.recurringDays);

    if (policy?.maxWfhDaysPerMonth) {
      const byMonth = requestedDates.reduce<Record<string, number>>((acc, day) => {
        const key = `${day.getFullYear()}-${day.getMonth() + 1}`;
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {});

      for (const [key, requestedCount] of Object.entries(byMonth)) {
        const [year, month] = key.split('-').map(Number);
        const monthStart = new Date(year, month - 1, 1);
        const monthEnd = new Date(year, month, 0);
        const existingCount = await this.prisma.attendance.count({
          where: {
            employeeId: employee.id,
            status: 'WFH',
            date: { gte: monthStart, lte: monthEnd },
          },
        });
        if (existingCount + requestedCount > policy.maxWfhDaysPerMonth) {
          await this.createAlert(
            employee.companyId,
            employee.id,
            'LIMIT_EXHAUSTED',
            'WFH monthly limit exhausted.',
            { year, month, existingCount, requestedCount, limit: policy.maxWfhDaysPerMonth },
            'HIGH'
          );
          throw new BadRequestException('WFH monthly limit exhausted');
        }
      }
    }

    if (policy?.maxWfhDaysPerWeek) {
      const byWeek = requestedDates.reduce<Record<string, number>>((acc, day) => {
        const weekKey = `${day.getFullYear()}-${Math.ceil((day.getDate() + new Date(day.getFullYear(), day.getMonth(), 1).getDay()) / 7)}`;
        acc[weekKey] = (acc[weekKey] || 0) + 1;
        return acc;
      }, {});

      for (const requestedCount of Object.values(byWeek)) {
        if (requestedCount > policy.maxWfhDaysPerWeek) {
          throw new BadRequestException('WFH weekly limit exhausted');
        }
      }
    }

    if (createDto.isInternational && !createDto.taxImplicationAlerted) {
      await this.createAlert(
        employee.companyId,
        employee.id,
        'WFH_TAX_ALERT',
        'International remote work request needs tax implication acknowledgement.',
        {
          destinationCountry: createDto.destinationCountry,
        },
        'HIGH'
      );
    }

    return this.prisma.wfhRequest.create({
      data: {
        employeeId: employee.id,
        requestType: createDto.requestType,
        fromDate,
        toDate,
        reason: createDto.reason,
        recurringDays: createDto.recurringDays,
        workFromAnywhere: createDto.workFromAnywhere ?? false,
        isInternational: createDto.isInternational ?? false,
        destinationCountry: createDto.destinationCountry,
        taxImplicationAlerted: createDto.taxImplicationAlerted ?? false,
        equipmentRequests: this.toJsonValue(createDto.equipmentRequests),
        agreementAccepted: createDto.agreementAccepted ?? false,
        periodicVerificationIntervalMinutes: createDto.periodicVerificationIntervalMinutes,
        activityTrackingEnabled: createDto.activityTrackingEnabled ?? false,
        activityTrackingIntervalMinutes: createDto.activityTrackingIntervalMinutes ?? 15,
      },
      include: {
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });
  }

  async findAll(user: AuthenticatedUser, employeeId?: string, status?: string) {
    const requestStatus = this.parseRequestStatus(status);
    const companyId = resolveTenantScopeCompanyId(user);
    const roleCode = this.roleCode(user);

    // Non-privileged (plain employee) callers may only ever see their own
    // requests — the requested employeeId is ignored and forced to self.
    let effectiveEmployeeId = employeeId;
    if (!this.isHrRole(user) && roleCode !== 'MANAGER') {
      const actingEmployee = await this.resolveActingEmployee(user);
      effectiveEmployeeId = actingEmployee.id;
    }

    // A MANAGER is privileged but must NOT see the whole tenant's history: restrict
    // the list to their direct reportees (reporting/secondary/HR-partner/skip-level)
    // plus themselves, mirroring findPendingForApproval / assertManagesEmployee. If a
    // specific employeeId is requested it is still subject to this reportee filter, so
    // a manager cannot read peers/superiors by passing their id. HR roles keep the
    // broad in-tenant view; super-admins (null scope) are unrestricted.
    let managerScope: Prisma.EmployeeWhereInput | undefined;
    if (roleCode === 'MANAGER') {
      const actingEmployee = await this.resolveActingEmployee(user);
      managerScope = {
        OR: [
          { id: actingEmployee.id },
          { reportingManagerId: actingEmployee.id },
          { secondaryManagerId: actingEmployee.id },
          { hrPartnerId: actingEmployee.id },
          { skipLevelManagerId: actingEmployee.id },
        ],
      };
    }

    const employeeRelationFilter: Prisma.EmployeeWhereInput = {
      ...(companyId ? { companyId } : {}),
      ...(managerScope || {}),
    };

    const where: Prisma.WfhRequestWhereInput = {
      ...(effectiveEmployeeId ? { employeeId: effectiveEmployeeId } : {}),
      ...(requestStatus ? { status: requestStatus } : {}),
      // Column-less model: scope cross-tenant reads via the employee relation, and
      // (for managers) confine the result set to managed reportees.
      ...(Object.keys(employeeRelationFilter).length ? { employee: employeeRelationFilter } : {}),
    };

    return this.prisma.wfhRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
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

  async findPendingForApproval(user: AuthenticatedUser) {
    // Bind the approval queue to the authenticated approver — never trust a
    // caller-supplied approverId.
    const actingEmployee = await this.resolveActingEmployee(user);
    const companyId = resolveTenantScopeCompanyId(user);

    const reportees = await this.prisma.employee.findMany({
      where: {
        reportingManagerId: actingEmployee.id,
        ...(companyId ? { companyId } : {}),
      },
      select: { id: true },
    });

    const reporteeIds = reportees.map(r => r.id);

    return this.prisma.wfhRequest.findMany({
      where: {
        employeeId: { in: reporteeIds },
        status: 'PENDING',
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

  async findOne(id: string, user: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const request = await this.prisma.wfhRequest.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            companyId: true,
            reportingManagerId: true,
          },
        },
        approver: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(`WFH request with ID ${id} not found`);
    }

    // Cross-tenant ids are reported as not-found (no existence leak).
    if (companyId !== null && request.employee.companyId !== companyId) {
      throw new NotFoundException(`WFH request with ID ${id} not found`);
    }

    // Plain employees may only read their own request; managers their reportees';
    // HR/super-admin any within their tenant.
    if (!this.isHrRole(user)) {
      const actingEmployee = await this.resolveActingEmployee(user);
      const isOwner = request.employee.id === actingEmployee.id;
      const isReportingManager = request.employee.reportingManagerId === actingEmployee.id;
      if (!isOwner && !isReportingManager) {
        throw new ForbiddenException('You are not authorized to view this WFH request');
      }
    }

    return request;
  }

  async approve(id: string, approvalDto: ApprovalDto, user: AuthenticatedUser) {
    const { request, approverEmployeeId } = await this.loadRequestForApproval(id, user);

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Request is not pending');
    }

    // Update WFH request status. The approver is derived from the JWT, never
    // from the body-supplied approverId.
    const updated = await this.prisma.wfhRequest.update({
      where: { id },
      data: {
        status: 'APPROVED',
        approverId: approverEmployeeId,
        approvedAt: new Date(),
        approverComments: approvalDto.comments,
      },
    });

    // Create attendance records for WFH days
    const applicableDates = this.getApplicableDates(
      new Date(request.fromDate),
      new Date(request.toDate),
      (request.recurringDays as string[] | null) || null
    );

    for (const workDay of applicableDates) {
      await this.prisma.attendance.upsert({
        where: {
          employeeId_date: {
            employeeId: request.employeeId,
            date: new Date(workDay),
          },
        },
        create: {
          employeeId: request.employeeId,
          date: new Date(workDay),
          status: 'WFH',
          checkInMethod: 'MANUAL',
        },
        update: {
          status: 'WFH',
        },
      });
    }

    return updated;
  }

  async reject(id: string, approvalDto: ApprovalDto, user: AuthenticatedUser) {
    const { request, approverEmployeeId } = await this.loadRequestForApproval(id, user);

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Request is not pending');
    }

    return this.prisma.wfhRequest.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approverId: approverEmployeeId,
        approvedAt: new Date(),
        approverComments: approvalDto.comments,
      },
    });
  }

  async cancel(id: string, user: AuthenticatedUser) {
    // Resolve the acting employee from the JWT (not from the body) and scope the
    // lookup to the caller's company so cross-tenant ids cannot be cancelled.
    const actingEmployee = await this.resolveActingEmployee(user);
    const companyId = resolveTenantScopeCompanyId(user);

    const request = await this.prisma.wfhRequest.findUnique({
      where: { id },
      include: { employee: { select: { companyId: true } } },
    });

    if (!request) {
      throw new NotFoundException(`WFH request with ID ${id} not found`);
    }
    if (companyId !== null && request.employee.companyId !== companyId) {
      throw new NotFoundException(`WFH request with ID ${id} not found`);
    }

    if (request.employeeId !== actingEmployee.id) {
      throw new ForbiddenException('You can only cancel your own requests');
    }

    if (request.status !== 'PENDING') {
      throw new BadRequestException('Only pending requests can be cancelled');
    }

    return this.prisma.wfhRequest.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
  }

  async getWfhDaysCount(employeeId: string, year: number, month: number, user: AuthenticatedUser) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new BadRequestException('Invalid year');
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('Invalid month');
    }

    const actingEmployee = await this.resolveActingEmployee(user);
    const companyId = resolveTenantScopeCompanyId(user);
    const targetEmployee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        reportingManagerId: true,
        secondaryManagerId: true,
      },
    });

    if (!targetEmployee || (companyId !== null && targetEmployee.companyId !== companyId)) {
      throw new NotFoundException('Employee not found');
    }

    const isSelf = targetEmployee.id === actingEmployee.id;
    const isManager =
      targetEmployee.reportingManagerId === actingEmployee.id ||
      targetEmployee.secondaryManagerId === actingEmployee.id;
    if (!isSelf && !isManager && !this.isHrRole(user)) {
      throw new ForbiddenException('You are not authorized to view this WFH count');
    }

    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    const count = await this.prisma.attendance.count({
      where: {
        employeeId,
        date: { gte: startDate, lte: endDate },
        status: 'WFH',
      },
    });

    return { employeeId, year, month, wfhDays: count };
  }

  async checkInFromHome(user: AuthenticatedUser, date?: string) {
    const { id: employeeId } = await this.resolveActingEmployee(user);
    const workDate = toCalendarDate(
      date ?? new Date(),
      await resolveEmployeeCalendarTimeZone(this.prisma, employeeId)
    );

    const request = await this.prisma.wfhRequest.findFirst({
      where: {
        employeeId,
        status: 'APPROVED',
        fromDate: { lte: workDate },
        toDate: { gte: workDate },
      },
    });

    if (!request) {
      throw new BadRequestException('No approved WFH request for selected date');
    }

    return this.prisma.attendance.upsert({
      where: {
        employeeId_date: {
          employeeId,
          date: workDate,
        },
      },
      create: {
        employeeId,
        date: workDate,
        status: 'WFH',
        checkInTime: new Date(),
        checkInMethod: 'WIFI',
      },
      update: {
        status: 'WFH',
        checkInTime: new Date(),
        checkInMethod: 'WIFI',
      },
    });
  }

  async checkOutFromHome(user: AuthenticatedUser, date?: string) {
    const { id: employeeId } = await this.resolveActingEmployee(user);
    const workDate = toCalendarDate(
      date ?? new Date(),
      await resolveEmployeeCalendarTimeZone(this.prisma, employeeId)
    );
    const existing = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId,
          date: workDate,
        },
      },
    });

    if (!existing?.checkInTime) {
      throw new BadRequestException('WFH check-in not found for selected date');
    }

    const now = new Date();
    const workingMinutes = Math.max(
      0,
      Math.floor((now.getTime() - existing.checkInTime.getTime()) / 60000)
    );

    return this.prisma.attendance.update({
      where: { id: existing.id },
      data: {
        checkOutTime: now,
        checkOutMethod: 'WIFI',
        totalWorkingMinutes: workingMinutes,
        status: 'WFH',
      },
    });
  }

  async verifyPeriodicLocation(
    user: AuthenticatedUser,
    date: string,
    payload: { latitude?: number; longitude?: number; ipAddress?: string }
  ) {
    const { id: employeeId } = await this.resolveActingEmployee(user);
    const { request, attendance } = await this.findActiveWfhSession(employeeId, date, {
      requireOpenCheckIn: true,
    });

    const existingLogs = Array.isArray(attendance.locationVerificationLogs)
      ? (attendance.locationVerificationLogs as Array<Record<string, unknown>>)
      : [];

    const pendingChallenge = await this.prisma.wfhLocationVerificationChallenge.findFirst({
      where: {
        employeeId,
        attendanceId: attendance.id,
        status: WfhLocationChallengeStatus.PENDING,
      },
      orderBy: { dueAt: 'asc' },
    });

    const nextLogs = [
      ...existingLogs,
      {
        ...payload,
        wfhRequestId: request.id,
        challengeId: pendingChallenge?.id ?? null,
        status: 'VERIFIED',
        recordedAt: new Date().toISOString(),
      },
    ];

    const updatedAttendance = await this.prisma.attendance.update({
      where: { id: attendance.id },
      data: {
        locationVerificationLogs: nextLogs as Prisma.InputJsonValue,
      },
    });

    let updatedChallenge = null;
    if (pendingChallenge) {
      updatedChallenge = await this.prisma.wfhLocationVerificationChallenge.update({
        where: { id: pendingChallenge.id },
        data: {
          status: WfhLocationChallengeStatus.VERIFIED,
          verifiedAt: new Date(),
          latitude:
            payload.latitude !== undefined ? new Prisma.Decimal(payload.latitude) : undefined,
          longitude:
            payload.longitude !== undefined ? new Prisma.Decimal(payload.longitude) : undefined,
          ipAddress: payload.ipAddress,
        },
      });

      await this.prisma.attendanceAlert.updateMany({
        where: {
          alertType: 'WFH_LOCATION_VERIFICATION_DUE',
          isResolved: false,
          metadata: {
            path: ['challengeId'],
            equals: pendingChallenge.id,
          },
        },
        data: {
          isResolved: true,
          resolvedAt: new Date(),
        },
      });
    }

    return {
      attendance: updatedAttendance,
      challenge: updatedChallenge,
    };
  }

  async recordActivitySample(dto: WfhActivitySampleDto, user: AuthenticatedUser) {
    const { id: employeeId } = await this.resolveActingEmployee(user);
    const { request, attendance } = await this.findActiveWfhSession(employeeId, dto.date, {
      requireOpenCheckIn: true,
      requireActivityTracking: true,
    });

    const sampledAt = dto.sampledAt ? new Date(dto.sampledAt) : new Date();
    if (Number.isNaN(sampledAt.getTime())) {
      throw new BadRequestException('Invalid activity sample timestamp');
    }

    const sample = await this.prisma.wfhActivitySample.create({
      data: {
        companyId: request.employee.companyId,
        employeeId,
        wfhRequestId: request.id,
        attendanceId: attendance.id,
        sampledAt,
        activityScore:
          dto.activityScore !== undefined ? new Prisma.Decimal(dto.activityScore) : undefined,
        activeWindowSeconds: dto.activeWindowSeconds,
        idleSeconds: dto.idleSeconds,
        keyboardEvents: dto.keyboardEvents,
        mouseEvents: dto.mouseEvents,
        appFocusEvents: dto.appFocusEvents,
        source: dto.source,
        metadata: this.toJsonValue(dto.metadata),
      },
    });

    await this.prisma.attendanceAlert.updateMany({
      where: {
        companyId: request.employee.companyId,
        employeeId,
        alertType: 'WFH_ACTIVITY_GAP',
        isResolved: false,
      },
      data: {
        isResolved: true,
        resolvedAt: new Date(),
      },
    });

    return sample;
  }

  async generatePeriodicLocationChallenges(now = new Date()) {
    const workDate = this.normalizeWorkDate(now);
    const activeRequests = await this.prisma.wfhRequest.findMany({
      where: {
        status: RequestStatus.APPROVED,
        fromDate: { lte: workDate },
        toDate: { gte: workDate },
        periodicVerificationIntervalMinutes: { not: null },
      },
      include: {
        employee: {
          select: { id: true, companyId: true, firstName: true, lastName: true },
        },
      },
      take: 500,
    });

    let createdChallenges = 0;
    let missedChallenges = 0;

    for (const request of activeRequests) {
      const intervalMinutes = request.periodicVerificationIntervalMinutes ?? 0;
      if (intervalMinutes <= 0) {
        continue;
      }

      const attendance = await this.prisma.attendance.findUnique({
        where: {
          employeeId_date: {
            employeeId: request.employeeId,
            date: workDate,
          },
        },
        select: {
          id: true,
          checkInTime: true,
          checkOutTime: true,
          locationVerificationLogs: true,
        },
      });

      if (!attendance?.checkInTime || attendance.checkOutTime) {
        continue;
      }

      const pendingChallenge = await this.prisma.wfhLocationVerificationChallenge.findFirst({
        where: {
          attendanceId: attendance.id,
          status: WfhLocationChallengeStatus.PENDING,
        },
        orderBy: { dueAt: 'asc' },
      });

      if (pendingChallenge) {
        const graceUntil = new Date(pendingChallenge.dueAt.getTime() + intervalMinutes * 60 * 1000);
        if (graceUntil <= now) {
          await this.prisma.wfhLocationVerificationChallenge.update({
            where: { id: pendingChallenge.id },
            data: { status: WfhLocationChallengeStatus.MISSED },
          });
          missedChallenges += 1;
        } else {
          continue;
        }
      }

      const latestChallenge = await this.prisma.wfhLocationVerificationChallenge.findFirst({
        where: { attendanceId: attendance.id },
        orderBy: { dueAt: 'desc' },
      });
      const latestLogAt = this.getLastVerificationLogAt(attendance.locationVerificationLogs);
      const lastSignalAt = [attendance.checkInTime, latestChallenge?.dueAt, latestLogAt]
        .filter((value): value is Date => Boolean(value))
        .sort((a, b) => b.getTime() - a.getTime())[0];
      const nextDueAt = new Date(lastSignalAt.getTime() + intervalMinutes * 60 * 1000);
      if (nextDueAt > now) {
        continue;
      }

      const challenge = await this.prisma.wfhLocationVerificationChallenge.create({
        data: {
          companyId: request.employee.companyId,
          employeeId: request.employeeId,
          wfhRequestId: request.id,
          attendanceId: attendance.id,
          dueAt: now,
          intervalMinutes,
        },
      });

      const alert = await this.prisma.attendanceAlert.create({
        data: {
          companyId: request.employee.companyId,
          employeeId: request.employeeId,
          alertType: 'WFH_LOCATION_VERIFICATION_DUE',
          severity: 'MEDIUM',
          alertDate: workDate,
          message: `WFH location verification is due for ${request.employee.firstName} ${request.employee.lastName}.`,
          metadata: {
            challengeId: challenge.id,
            wfhRequestId: request.id,
            attendanceId: attendance.id,
            dueAt: now.toISOString(),
            intervalMinutes,
          },
        },
      });

      await this.prisma.wfhLocationVerificationChallenge.update({
        where: { id: challenge.id },
        data: { alertId: alert.id },
      });
      createdChallenges += 1;
    }

    return {
      scannedRequests: activeRequests.length,
      createdChallenges,
      missedChallenges,
    };
  }

  async processActivityTrackingGaps(now = new Date()) {
    const workDate = this.normalizeWorkDate(now);
    const activeRequests = await this.prisma.wfhRequest.findMany({
      where: {
        status: RequestStatus.APPROVED,
        fromDate: { lte: workDate },
        toDate: { gte: workDate },
        activityTrackingEnabled: true,
      },
      include: {
        employee: {
          select: { id: true, companyId: true, firstName: true, lastName: true },
        },
      },
      take: 500,
    });

    let gapsDetected = 0;

    for (const request of activeRequests) {
      const attendance = await this.prisma.attendance.findUnique({
        where: {
          employeeId_date: {
            employeeId: request.employeeId,
            date: workDate,
          },
        },
        select: {
          id: true,
          checkInTime: true,
          checkOutTime: true,
        },
      });

      if (!attendance?.checkInTime || attendance.checkOutTime) {
        continue;
      }

      const latestSample = await this.prisma.wfhActivitySample.findFirst({
        where: {
          employeeId: request.employeeId,
          attendanceId: attendance.id,
        },
        orderBy: { sampledAt: 'desc' },
      });
      const intervalMinutes = Math.max(1, request.activityTrackingIntervalMinutes);
      const lastSampleAt = latestSample?.sampledAt ?? attendance.checkInTime;
      const staleAt = new Date(lastSampleAt.getTime() + intervalMinutes * 60 * 1000);
      if (staleAt > now) {
        continue;
      }

      const existingGap = await this.prisma.attendanceAlert.findFirst({
        where: {
          companyId: request.employee.companyId,
          employeeId: request.employeeId,
          alertType: 'WFH_ACTIVITY_GAP',
          alertDate: workDate,
          isResolved: false,
        },
      });
      if (existingGap) {
        continue;
      }

      await this.createAlert(
        request.employee.companyId,
        request.employeeId,
        'WFH_ACTIVITY_GAP',
        `WFH activity sample is overdue for ${request.employee.firstName} ${request.employee.lastName}.`,
        {
          wfhRequestId: request.id,
          attendanceId: attendance.id,
          lastSampleAt: lastSampleAt.toISOString(),
          expectedEveryMinutes: intervalMinutes,
        },
        'MEDIUM'
      );
      gapsDetected += 1;
    }

    return {
      scannedRequests: activeRequests.length,
      gapsDetected,
    };
  }
}
