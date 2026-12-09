import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Logger,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../common/prisma';
import { isWeeklyOff } from '../attendance/attendance-status.util';
import {
  CreateLeaveTypeDto,
  UpdateLeaveTypeDto,
  ApplyLeaveDto,
  ApproveLeaveDto,
  BulkApproveLeaveDto,
  LeaveCalendarQueryDto,
  LeaveCalendarExportDto,
  LeaveReportQueryDto,
  RequestLeaveEncashmentDto,
  ApproveLeaveEncashmentDto,
  PayLeaveEncashmentDto,
  ProcessLeaveAccrualDto,
  ProcessCarryForwardDto,
  ProcessLeaveLapseDto,
} from './dto';
import {
  AttendanceStatus,
  GradeApprovalArea,
  LeaveStatus,
  MaritalStatus,
  Prisma,
  WebhookEventType,
} from '@prisma/client';
import { getRequiredBooleanEnv, getRequiredNumberEnv } from '../../config/env.util';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DomainEventsService } from '../notifications/domain-events.service';
import { AuthorizationService } from '../../common/authorization/authorization.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  resolveTenantScopeCompanyId,
  assertRecordInTenant,
} from '../../common/utils/tenant-scope.util';

interface RecurringLeaveWindow {
  fromDate: Date;
  toDate: Date;
}

interface LeaveDurationOptions {
  isHalfDay?: boolean;
  isQuarterDay?: boolean;
  isHourly?: boolean;
  hours?: number;
  applySandwichRule?: boolean;
  includeWeeklyOff?: boolean;
}

@Injectable()
export abstract class LeavesCoreService {
  protected readonly logger = new Logger('LeavesService');
  protected readonly defaultMinTeamAvailabilityPercent = getRequiredNumberEnv(
    'LEAVE_MIN_TEAM_AVAILABILITY_PERCENT'
  );

  protected readonly multiLevelApprovalThresholdDays = getRequiredNumberEnv(
    'LEAVE_MULTI_LEVEL_THRESHOLD_DAYS'
  );

  protected readonly shouldBlockHolidayAdjacency = getRequiredBooleanEnv(
    'LEAVE_BLOCK_HOLIDAY_ADJACENCY'
  );

  protected readonly applySandwichRule = getRequiredBooleanEnv('LEAVE_SANDWICH_RULE_ENABLED');

  constructor(
    protected prisma: PrismaService,
    protected readonly adminConfigService: AdminConfigService,
    protected readonly notificationsService: NotificationsService,
    protected readonly webhooksService: WebhooksService,
    @Optional() protected readonly domainEvents?: DomainEventsService,
    @Optional() protected readonly authorization?: AuthorizationService
  ) {}

  protected normalizeDate(date: Date): Date {
    const normalized = new Date(date);
    normalized.setHours(0, 0, 0, 0);
    return normalized;
  }

  protected isWeekend(date: Date): boolean {
    const day = date.getDay();
    return day === 0 || day === 6;
  }

  protected parseBlackoutWindows(): RecurringLeaveWindow[] {
    const raw = [process.env.LEAVE_BLACKOUT_PERIODS, process.env.LEAVE_BLACKOUT_DATES]
      .map(value => (typeof value === 'string' ? value.trim() : ''))
      .filter(Boolean)
      .join(',');
    if (!raw) return [];

    const windows: RecurringLeaveWindow[] = [];
    const chunks = raw
      .split(',')
      .map(chunk => chunk.trim())
      .filter(Boolean);

    for (const chunk of chunks) {
      if (chunk.includes(':')) {
        const [from, to] = chunk.split(':').map(part => part.trim());
        const fromDate = this.normalizeDate(new Date(from));
        const toDate = this.normalizeDate(new Date(to));
        if (!Number.isNaN(fromDate.getTime()) && !Number.isNaN(toDate.getTime())) {
          windows.push({
            fromDate: fromDate <= toDate ? fromDate : toDate,
            toDate: toDate >= fromDate ? toDate : fromDate,
          });
        }
        continue;
      }

      const single = this.normalizeDate(new Date(chunk));
      if (!Number.isNaN(single.getTime())) {
        windows.push({ fromDate: single, toDate: single });
      }
    }

    return windows;
  }

  protected hasDateOverlap(fromA: Date, toA: Date, fromB: Date, toB: Date): boolean {
    return fromA <= toB && toA >= fromB;
  }

  protected buildRecurringWindows(
    fromDate: Date,
    toDate: Date,
    recurrencePattern?: 'NONE' | 'WEEKLY' | 'MONTHLY',
    recurrenceCount?: number
  ): RecurringLeaveWindow[] {
    const count = recurrenceCount ?? 1;
    const pattern = recurrencePattern ?? 'NONE';
    if (count <= 1 || pattern === 'NONE') {
      return [{ fromDate, toDate }];
    }

    const windows: RecurringLeaveWindow[] = [];
    for (let index = 0; index < count; index++) {
      const from = new Date(fromDate);
      const to = new Date(toDate);

      if (pattern === 'WEEKLY') {
        from.setDate(from.getDate() + index * 7);
        to.setDate(to.getDate() + index * 7);
      } else if (pattern === 'MONTHLY') {
        from.setMonth(from.getMonth() + index);
        to.setMonth(to.getMonth() + index);
      }

      windows.push({ fromDate: this.normalizeDate(from), toDate: this.normalizeDate(to) });
    }

    return windows;
  }

  protected async assertNotBlackoutPeriod(fromDate: Date, toDate: Date): Promise<void> {
    const blackoutWindows = this.parseBlackoutWindows();
    const blocked = blackoutWindows.find(window =>
      this.hasDateOverlap(fromDate, toDate, window.fromDate, window.toDate)
    );

    if (blocked) {
      throw new BadRequestException(
        `Selected dates fall in blackout period (${blocked.fromDate.toISOString().slice(0, 10)} to ${blocked.toDate.toISOString().slice(0, 10)})`
      );
    }
  }

  protected async assertTeamAvailability(
    employee: { id: string; companyId: string; departmentId?: string | null },
    fromDate: Date,
    toDate: Date,
    leaveType?: {
      minTeamAvailabilityPercent?: number | null;
      restrictedDepartmentIds?: Prisma.JsonValue | null;
    }
  ): Promise<void> {
    if (!employee.departmentId || !this.prisma.employee.count || !this.prisma.leaveRequest.count) {
      return;
    }

    const restrictedDepartments = Array.isArray(leaveType?.restrictedDepartmentIds)
      ? leaveType?.restrictedDepartmentIds
      : [];
    if (
      restrictedDepartments.length > 0 &&
      !restrictedDepartments.includes(employee.departmentId)
    ) {
      throw new BadRequestException('This leave type is restricted for your department.');
    }

    const [teamSize, leavesAlreadyRequested] = await Promise.all([
      this.prisma.employee.count({
        where: {
          companyId: employee.companyId,
          departmentId: employee.departmentId,
          isActive: true,
        },
      }),
      this.prisma.leaveRequest.count({
        where: {
          status: { in: ['PENDING', 'APPROVED'] },
          employee: {
            companyId: employee.companyId,
            departmentId: employee.departmentId,
          },
          employeeId: { not: employee.id },
          fromDate: { lte: toDate },
          toDate: { gte: fromDate },
        },
      }),
    ]);

    if (teamSize <= 0) return;
    const threshold =
      leaveType?.minTeamAvailabilityPercent ?? this.defaultMinTeamAvailabilityPercent;
    const remaining = teamSize - (leavesAlreadyRequested + 1);
    const availabilityPercent = (remaining / teamSize) * 100;
    if (availabilityPercent < threshold) {
      throw new BadRequestException(`Team availability would drop below ${threshold}%.`);
    }
  }

  protected async assertManagerNotOnLeave(
    employee: { reportingManagerId?: string | null },
    fromDate: Date,
    toDate: Date
  ): Promise<void> {
    if (!employee.reportingManagerId) return;

    const managerLeave = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: employee.reportingManagerId,
        status: { in: ['PENDING', 'APPROVED'] },
        fromDate: { lte: toDate },
        toDate: { gte: fromDate },
      },
      select: { id: true },
    });

    if (managerLeave) {
      throw new BadRequestException('Manager absence conflict detected for selected leave dates.');
    }
  }

  protected async assertHolidayAdjacency(
    fromDate: Date,
    toDate: Date,
    companyId: string,
    locationId?: string | null,
    leaveType?: { blockHolidayAdjacency?: boolean | null }
  ): Promise<void> {
    const shouldBlock =
      this.shouldBlockHolidayAdjacency || Boolean(leaveType?.blockHolidayAdjacency);
    if (!shouldBlock) return;

    const prevDate = this.normalizeDate(new Date(fromDate));
    prevDate.setDate(prevDate.getDate() - 1);
    const nextDate = this.normalizeDate(new Date(toDate));
    nextDate.setDate(nextDate.getDate() + 1);

    const [adjacentHolidays] = await Promise.all([
      this.prisma.holiday.findMany({
        where: {
          companyId,
          date: { in: [prevDate, nextDate] },
          OR: [{ locationId: null }, { locationId: locationId ?? undefined }],
          isActive: true,
        },
      }),
    ]);

    const holidaySet = new Set(
      adjacentHolidays.map(holiday => holiday.date.toISOString().slice(0, 10))
    );
    const prevNonWorking =
      this.isWeekend(prevDate) || holidaySet.has(prevDate.toISOString().slice(0, 10));
    const nextNonWorking =
      this.isWeekend(nextDate) || holidaySet.has(nextDate.toISOString().slice(0, 10));

    if (prevNonWorking && nextNonWorking) {
      throw new BadRequestException(
        'Holiday adjacency rule violation: leave cannot be wrapped by non-working days on both sides.'
      );
    }
  }

  protected validateLeaveUnitConstraints(
    leaveType: {
      allowHalfDay?: boolean;
      allowQuarterDay?: boolean;
      allowHourlyLeave?: boolean;
      allowRecurring?: boolean;
      requiresCoveringEmployee?: boolean;
    },
    dto: ApplyLeaveDto,
    fromDate: Date,
    toDate: Date
  ): void {
    const unitFlags = [Boolean(dto.isHalfDay), Boolean(dto.isQuarterDay), Boolean(dto.isHourly)];
    const selectedUnits = unitFlags.filter(Boolean).length;
    if (selectedUnits > 1) {
      throw new BadRequestException('Only one leave unit can be selected at a time.');
    }

    if (dto.isHalfDay && !leaveType.allowHalfDay) {
      throw new BadRequestException('Half-day leave is not allowed for this leave type.');
    }

    if (dto.isQuarterDay && !leaveType.allowQuarterDay) {
      throw new BadRequestException('Quarter-day leave is not enabled for this leave type.');
    }

    if (dto.isHourly && !leaveType.allowHourlyLeave) {
      throw new BadRequestException('Hourly leave is not allowed for this leave type.');
    }

    if (dto.recurrencePattern && dto.recurrencePattern !== 'NONE' && !leaveType.allowRecurring) {
      throw new BadRequestException('Recurring leave is not enabled for this leave type.');
    }

    if (leaveType.requiresCoveringEmployee && !dto.coveringEmployeeId) {
      throw new BadRequestException('Covering employee is required for this leave type.');
    }

    if (dto.isHourly) {
      if (!dto.hours) {
        throw new BadRequestException('hours is required when requesting hourly leave.');
      }
      if (this.normalizeDate(fromDate).getTime() !== this.normalizeDate(toDate).getTime()) {
        throw new BadRequestException('Hourly leave can only be applied for a single day.');
      }
    }

    // Half-day and quarter-day represent a fraction of ONE working day, so the
    // requested window must be a single day. Without this guard a half/quarter-day
    // request spanning fromDate..toDate would be counted as only 0.5/0.25 days while
    // the leave (and attendance sync) is recorded across the whole multi-day range.
    if (
      (dto.isHalfDay || dto.isQuarterDay) &&
      this.normalizeDate(fromDate).getTime() !== this.normalizeDate(toDate).getTime()
    ) {
      throw new BadRequestException(
        'Half-day and quarter-day leave can only be applied for a single day.'
      );
    }
  }

  protected normalizePolicyWindows(rawValue: unknown): RecurringLeaveWindow[] {
    if (!rawValue) return [];
    const windows: RecurringLeaveWindow[] = [];
    const records = Array.isArray(rawValue) ? rawValue : [];
    for (const record of records) {
      if (!record || typeof record !== 'object') continue;
      const from = (record as { fromDate?: string }).fromDate;
      const to = (record as { toDate?: string }).toDate ?? from;
      if (!from || !to) continue;
      const fromDate = this.normalizeDate(new Date(from));
      const toDate = this.normalizeDate(new Date(to));
      if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) continue;
      windows.push({
        fromDate: fromDate <= toDate ? fromDate : toDate,
        toDate: toDate >= fromDate ? toDate : fromDate,
      });
    }
    return windows;
  }

  protected async assertLeaveTypeApplicability(
    employee: {
      id: string;
      gender?: string | null;
      maritalStatus?: MaritalStatus | null;
      gradeId?: string | null;
      dateOfJoining?: Date | null;
      dateOfResignation?: Date | null;
      dateOfExit?: Date | null;
    },
    leaveType: {
      genderApplicability?: 'ALL' | 'MALE' | 'FEMALE';
      maritalStatusApplicability?: Prisma.JsonValue | null;
      applicableGrades?: Prisma.JsonValue | null;
      tenureRequirementMonths?: number | null;
    }
  ): Promise<void> {
    if (
      leaveType.genderApplicability &&
      leaveType.genderApplicability !== 'ALL' &&
      employee.gender !== leaveType.genderApplicability
    ) {
      throw new BadRequestException('This leave type is not applicable for your gender.');
    }

    const maritalStatuses = Array.isArray(leaveType.maritalStatusApplicability)
      ? leaveType.maritalStatusApplicability
      : [];
    if (maritalStatuses.length > 0) {
      if (!employee.maritalStatus || !maritalStatuses.includes(employee.maritalStatus)) {
        throw new BadRequestException('This leave type is not applicable for your marital status.');
      }
    }

    const gradeIds = Array.isArray(leaveType.applicableGrades) ? leaveType.applicableGrades : [];
    if (gradeIds.length > 0) {
      if (!employee.gradeId || !gradeIds.includes(employee.gradeId)) {
        throw new BadRequestException('This leave type is not applicable for your grade.');
      }
    }

    if (leaveType.tenureRequirementMonths && leaveType.tenureRequirementMonths > 0) {
      if (!employee.dateOfJoining) {
        throw new BadRequestException(
          'Date of joining is required for tenure-based leave validation.'
        );
      }
      const today = this.normalizeDate(new Date());
      const joining = this.normalizeDate(new Date(employee.dateOfJoining));
      const tenureMonths =
        (today.getFullYear() - joining.getFullYear()) * 12 +
        (today.getMonth() - joining.getMonth());
      if (tenureMonths < leaveType.tenureRequirementMonths) {
        throw new BadRequestException(
          `This leave type requires at least ${leaveType.tenureRequirementMonths} months of tenure.`
        );
      }
    }
  }

  protected async assertPolicyWindows(
    fromDate: Date,
    toDate: Date,
    leaveType: {
      blackoutPeriods?: Prisma.JsonValue | null;
      peakSeasonPeriods?: Prisma.JsonValue | null;
    }
  ): Promise<void> {
    const leaveTypeBlackout = this.normalizePolicyWindows(leaveType.blackoutPeriods);
    const leaveTypePeak = this.normalizePolicyWindows(leaveType.peakSeasonPeriods);

    const violatingBlackout = leaveTypeBlackout.find(window =>
      this.hasDateOverlap(fromDate, toDate, window.fromDate, window.toDate)
    );
    if (violatingBlackout) {
      throw new BadRequestException(
        `Leave type blackout restriction (${violatingBlackout.fromDate.toISOString().slice(0, 10)} to ${violatingBlackout.toDate.toISOString().slice(0, 10)})`
      );
    }

    const violatingPeak = leaveTypePeak.find(window =>
      this.hasDateOverlap(fromDate, toDate, window.fromDate, window.toDate)
    );
    if (violatingPeak) {
      throw new BadRequestException(
        `Leave type peak-season restriction (${violatingPeak.fromDate.toISOString().slice(0, 10)} to ${violatingPeak.toDate.toISOString().slice(0, 10)})`
      );
    }
  }

  protected async assertClubbingRestriction(
    employeeId: string,
    leaveType: {
      id: string;
      clubbingRestrictedWith?: Prisma.JsonValue | null;
    },
    fromDate: Date,
    toDate: Date
  ): Promise<void> {
    const restrictedIds = Array.isArray(leaveType.clubbingRestrictedWith)
      ? leaveType.clubbingRestrictedWith.filter((id): id is string => typeof id === 'string')
      : [];

    if (restrictedIds.length === 0) {
      return;
    }

    const adjacentPrevious = this.normalizeDate(new Date(fromDate));
    adjacentPrevious.setDate(adjacentPrevious.getDate() - 1);
    const adjacentNext = this.normalizeDate(new Date(toDate));
    adjacentNext.setDate(adjacentNext.getDate() + 1);

    const adjacentLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId,
        status: { in: ['PENDING', 'APPROVED'] },
        leaveTypeId: { in: restrictedIds },
        OR: [{ toDate: adjacentPrevious }, { fromDate: adjacentNext }],
      },
      select: { id: true },
      take: 1,
    });

    if (adjacentLeaves.length > 0) {
      throw new BadRequestException('Club leave restriction violated for adjacent leave types.');
    }
  }

  protected getEffectiveApprovalMode(
    leaveType: {
      approvalMode?: 'SINGLE_LEVEL' | 'MULTI_LEVEL' | 'PARALLEL' | 'AUTO';
      autoApproveUpToDays?: Prisma.Decimal | number | null;
      parallelApprovalEnabled?: boolean;
      hrApprovalRequired?: boolean;
    },
    requestedMode: ApplyLeaveDto['approvalMode'],
    totalDays: number,
    workflowMode?: string,
    forceAutoApprove = false
  ): 'SINGLE_LEVEL' | 'MULTI_LEVEL' | 'PARALLEL' | 'AUTO' {
    const configuredMode =
      (workflowMode as ApplyLeaveDto['approvalMode']) ??
      requestedMode ??
      leaveType.approvalMode ??
      'SINGLE_LEVEL';
    const autoThreshold = Number(leaveType.autoApproveUpToDays ?? 0);
    if (forceAutoApprove || (autoThreshold > 0 && totalDays <= autoThreshold)) {
      return 'AUTO';
    }
    if (configuredMode === 'PARALLEL' && !leaveType.parallelApprovalEnabled) {
      return 'SINGLE_LEVEL';
    }
    if (configuredMode === 'MULTI_LEVEL' && !leaveType.hrApprovalRequired) {
      return 'SINGLE_LEVEL';
    }
    return configuredMode;
  }

  protected async getCompanyHrApproverIds(companyId: string): Promise<string[]> {
    const hrApprovers = await this.prisma.employee.findMany({
      where: {
        companyId,
        user: {
          role: {
            code: { in: ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] },
          },
        },
      },
      select: { id: true },
      take: 10,
    });
    return hrApprovers.map(row => row.id);
  }

  protected async filterApproversByGradeLeaveLimit(
    companyId: string,
    approverIds: Array<string | null | undefined>,
    totalRequestedDays: number
  ): Promise<string[]> {
    const uniqueApproverIds = Array.from(
      new Set(approverIds.filter((value): value is string => Boolean(value)))
    );
    if (uniqueApproverIds.length === 0 || !(this.prisma as any).gradeApprovalLimit?.findMany) {
      return uniqueApproverIds;
    }

    const employees = await this.prisma.employee.findMany({
      where: { id: { in: uniqueApproverIds }, companyId, isActive: true },
      select: { id: true, gradeId: true },
    });
    const gradeIds = Array.from(
      new Set(employees.map(employee => employee.gradeId).filter(Boolean) as string[])
    );
    if (gradeIds.length === 0) {
      return uniqueApproverIds;
    }

    const limits = await this.prisma.gradeApprovalLimit.findMany({
      where: {
        companyId,
        gradeId: { in: gradeIds },
        approvalArea: GradeApprovalArea.LEAVE_DAYS,
        isActive: true,
      },
      select: { gradeId: true, maxDays: true },
    });
    const limitByGradeId = new Map(limits.map(limit => [limit.gradeId, Number(limit.maxDays)]));

    return uniqueApproverIds.filter(approverId => {
      const employee = employees.find(row => row.id === approverId);
      if (!employee?.gradeId) return true;
      const maxDays = limitByGradeId.get(employee.gradeId);
      return maxDays === undefined || totalRequestedDays <= maxDays;
    });
  }

  protected async resolveGradeLeaveEntitlement(
    client: any,
    employee: { companyId: string; gradeId?: string | null },
    leaveTypeId: string
  ) {
    if (!employee.gradeId || !client.gradeLeaveEntitlement?.findFirst) {
      return null;
    }

    return client.gradeLeaveEntitlement.findFirst({
      where: {
        companyId: employee.companyId,
        gradeId: employee.gradeId,
        leaveTypeId,
        isActive: true,
      },
    });
  }

  protected calculateInitialAccrual(
    leaveType: {
      annualQuota: Prisma.Decimal | number;
      accrualMethod: string;
      accrualCap?: Prisma.Decimal | number | null;
    },
    effectiveAnnualQuota: number,
    monthlyAccrual?: Prisma.Decimal | number | null
  ) {
    let accrued = effectiveAnnualQuota;
    if (leaveType.accrualMethod === 'MONTHLY') {
      accrued =
        monthlyAccrual !== null && monthlyAccrual !== undefined
          ? Number(monthlyAccrual)
          : Number((effectiveAnnualQuota / 12).toFixed(2));
    } else if (leaveType.accrualMethod === 'QUARTERLY') {
      accrued =
        monthlyAccrual !== null && monthlyAccrual !== undefined
          ? Number((Number(monthlyAccrual) * 3).toFixed(2))
          : Number((effectiveAnnualQuota / 4).toFixed(2));
    }

    if (leaveType.accrualCap) {
      accrued = Math.min(accrued, Number(leaveType.accrualCap));
    }

    return accrued;
  }

  protected async resolveDelegatedApprover(
    approverId: string | null | undefined,
    requestWindow: { fromDate: Date; toDate: Date },
    fallbackApproverIds: string[],
    configuredDelegateIds: string[] = []
  ): Promise<{ approverId: string | null; delegatedFromId?: string }> {
    if (!approverId) {
      return { approverId: null };
    }

    const approverOnLeave = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: approverId,
        status: { in: ['PENDING', 'APPROVED'] },
        fromDate: { lte: requestWindow.toDate },
        toDate: { gte: requestWindow.fromDate },
      },
      select: { id: true },
    });

    if (!approverOnLeave) {
      return { approverId };
    }

    const delegate = [...configuredDelegateIds, ...fallbackApproverIds].find(
      candidate => candidate && candidate !== approverId
    );
    if (!delegate) {
      return { approverId };
    }

    return {
      approverId: delegate,
      delegatedFromId: approverId,
    };
  }

  protected async resolveModule25LeaveWorkflow(companyId: string, totalRequestedDays: number) {
    const workflowRules = await this.adminConfigService.resolveWorkflowRules(companyId, [
      'LEAVE_REQUESTS',
      'LEAVES',
    ]);
    const approvalWorkflow = workflowRules.approvalWorkflow;
    const autoApprovalRule = workflowRules.autoApprovalRule;
    const delegationRule = workflowRules.delegationRule;
    const escalationRule = workflowRules.escalationRule;
    const autoApprovalMaxDays = Number(
      autoApprovalRule.maxDays ?? autoApprovalRule.maxLeaveDays ?? NaN
    );

    return {
      approvalMode:
        typeof approvalWorkflow.approvalMode === 'string'
          ? approvalWorkflow.approvalMode
          : typeof approvalWorkflow.mode === 'string'
            ? approvalWorkflow.mode
            : undefined,
      managerApprovalRequired:
        typeof approvalWorkflow.managerApprovalRequired === 'boolean'
          ? approvalWorkflow.managerApprovalRequired
          : undefined,
      hrApprovalRequired:
        typeof approvalWorkflow.hrApprovalRequired === 'boolean'
          ? approvalWorkflow.hrApprovalRequired
          : undefined,
      additionalApproverIds: this.normalizeWorkflowEmployeeIds(
        approvalWorkflow.additionalApproverIds ?? approvalWorkflow.approverIds
      ),
      delegateEmployeeIds: this.normalizeWorkflowEmployeeIds(
        delegationRule.delegateEmployeeIds ?? delegationRule.fallbackApproverIds
      ),
      escalationRule,
      autoApprove:
        autoApprovalRule.enabled === true &&
        (!Number.isFinite(autoApprovalMaxDays) || totalRequestedDays <= autoApprovalMaxDays),
    };
  }

  protected normalizeWorkflowEmployeeIds(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as string[];
    }
    return Array.from(
      new Set(value.map(entry => String(entry || '').trim()).filter(entry => entry.length > 0))
    );
  }

  protected toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (value === null) {
      return Prisma.JsonNull;
    }

    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  // ============================================
  // LEAVE TYPE CRUD
  // ============================================

  async createLeaveType(dto: CreateLeaveTypeDto) {
    return this.prisma.leaveType.create({
      data: {
        name: dto.name,
        code: dto.code,
        description: dto.description,
        isPaid: dto.isPaid ?? true,
        annualQuota: dto.annualQuota,
        maxConsecutiveDays: dto.maxConsecutiveDays,
        minConsecutiveDays: dto.minConsecutiveDays ?? 1,
        minAdvanceNoticeDays: dto.minAdvanceNoticeDays ?? 0,
        requiresDocument: dto.requiresDocument ?? false,
        documentRequiredDays: dto.documentRequiredDays,
        accrualMethod: dto.accrualMethod ?? 'YEARLY',
        allowCarryForward: dto.allowCarryForward ?? false,
        maxCarryForwardDays: dto.maxCarryForwardDays,
        carryForwardExpiryMonths: dto.carryForwardExpiryMonths,
        allowEncashment: dto.allowEncashment ?? false,
        maxEncashmentDays: dto.maxEncashmentDays,
        minBalanceAfterEncash: dto.minBalanceAfterEncash,
        maxEncashmentPerYear: dto.maxEncashmentPerYear,
        encashmentRatePerDay: dto.encashmentRatePerDay,
        genderApplicability: dto.genderApplicability ?? 'ALL',
        maritalStatusApplicability: dto.maritalStatusApplicability,
        tenureRequirementMonths: dto.tenureRequirementMonths,
        applicableGrades: dto.applicableGradeIds,
        proRataForJoiners: dto.proRataForJoiners ?? false,
        proRataForExits: dto.proRataForExits ?? false,
        allowHalfDay: dto.allowHalfDay ?? true,
        allowQuarterDay: dto.allowQuarterDay ?? false,
        allowHourlyLeave: dto.allowHourlyLeave ?? false,
        allowRecurring: dto.allowRecurring ?? false,
        allowOnBehalf: dto.allowOnBehalf ?? true,
        requiresCoveringEmployee: dto.requiresCoveringEmployee ?? false,
        approvalMode: dto.approvalMode ?? 'SINGLE_LEVEL',
        managerApprovalRequired: dto.managerApprovalRequired ?? true,
        hrApprovalRequired: dto.hrApprovalRequired ?? false,
        parallelApprovalEnabled: dto.parallelApprovalEnabled ?? false,
        autoApproveUpToDays: dto.autoApproveUpToDays,
        clubbingRestrictedWith: dto.clubbingRestrictedWith,
        blackoutPeriods: dto.blackoutPeriods,
        peakSeasonPeriods: dto.peakSeasonPeriods,
        restrictedDepartmentIds: dto.restrictedDepartmentIds,
        minTeamAvailabilityPercent: dto.minTeamAvailabilityPercent,
        blockHolidayAdjacency: dto.blockHolidayAdjacency ?? false,
        sandwichRule: dto.sandwichRule ?? false,
        excludeWeeklyOff: dto.excludeWeeklyOff ?? true,
        allowNegativeBalance: dto.allowNegativeBalance ?? false,
        maxNegativeDays: dto.maxNegativeDays,
        accrualCap: dto.accrualCap,
        tenureAccrualRules: dto.tenureAccrualRules,
        companyId: dto.companyId,
      },
    });
  }

  async findAllLeaveTypes(companyId: string) {
    return this.prisma.leaveType.findMany({
      where: { companyId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async findLeaveTypeById(id: string) {
    const leaveType = await this.prisma.leaveType.findUnique({ where: { id } });
    if (!leaveType) {
      throw new NotFoundException('Leave type not found');
    }
    return leaveType;
  }

  async updateLeaveType(id: string, dto: UpdateLeaveTypeDto) {
    await this.findLeaveTypeById(id);
    const updateData: Prisma.LeaveTypeUpdateInput = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.code !== undefined ? { code: dto.code } : {}),
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.isPaid !== undefined ? { isPaid: dto.isPaid } : {}),
      ...(dto.annualQuota !== undefined ? { annualQuota: dto.annualQuota } : {}),
      ...(dto.maxConsecutiveDays !== undefined
        ? { maxConsecutiveDays: dto.maxConsecutiveDays }
        : {}),
      ...(dto.minConsecutiveDays !== undefined
        ? { minConsecutiveDays: dto.minConsecutiveDays }
        : {}),
      ...(dto.minAdvanceNoticeDays !== undefined
        ? { minAdvanceNoticeDays: dto.minAdvanceNoticeDays }
        : {}),
      ...(dto.requiresDocument !== undefined ? { requiresDocument: dto.requiresDocument } : {}),
      ...(dto.documentRequiredDays !== undefined
        ? { documentRequiredDays: dto.documentRequiredDays }
        : {}),
      ...(dto.accrualMethod !== undefined ? { accrualMethod: dto.accrualMethod } : {}),
      ...(dto.allowCarryForward !== undefined ? { allowCarryForward: dto.allowCarryForward } : {}),
      ...(dto.maxCarryForwardDays !== undefined
        ? { maxCarryForwardDays: dto.maxCarryForwardDays }
        : {}),
      ...(dto.carryForwardExpiryMonths !== undefined
        ? { carryForwardExpiryMonths: dto.carryForwardExpiryMonths }
        : {}),
      ...(dto.allowEncashment !== undefined ? { allowEncashment: dto.allowEncashment } : {}),
      ...(dto.maxEncashmentDays !== undefined ? { maxEncashmentDays: dto.maxEncashmentDays } : {}),
      ...(dto.minBalanceAfterEncash !== undefined
        ? { minBalanceAfterEncash: dto.minBalanceAfterEncash }
        : {}),
      ...(dto.maxEncashmentPerYear !== undefined
        ? { maxEncashmentPerYear: dto.maxEncashmentPerYear }
        : {}),
      ...(dto.encashmentRatePerDay !== undefined
        ? { encashmentRatePerDay: dto.encashmentRatePerDay }
        : {}),
      ...(dto.genderApplicability !== undefined
        ? { genderApplicability: dto.genderApplicability }
        : {}),
      ...(dto.maritalStatusApplicability !== undefined
        ? { maritalStatusApplicability: dto.maritalStatusApplicability }
        : {}),
      ...(dto.tenureRequirementMonths !== undefined
        ? { tenureRequirementMonths: dto.tenureRequirementMonths }
        : {}),
      ...(dto.applicableGradeIds !== undefined ? { applicableGrades: dto.applicableGradeIds } : {}),
      ...(dto.proRataForJoiners !== undefined ? { proRataForJoiners: dto.proRataForJoiners } : {}),
      ...(dto.proRataForExits !== undefined ? { proRataForExits: dto.proRataForExits } : {}),
      ...(dto.allowHalfDay !== undefined ? { allowHalfDay: dto.allowHalfDay } : {}),
      ...(dto.allowQuarterDay !== undefined ? { allowQuarterDay: dto.allowQuarterDay } : {}),
      ...(dto.allowHourlyLeave !== undefined ? { allowHourlyLeave: dto.allowHourlyLeave } : {}),
      ...(dto.allowRecurring !== undefined ? { allowRecurring: dto.allowRecurring } : {}),
      ...(dto.allowOnBehalf !== undefined ? { allowOnBehalf: dto.allowOnBehalf } : {}),
      ...(dto.requiresCoveringEmployee !== undefined
        ? { requiresCoveringEmployee: dto.requiresCoveringEmployee }
        : {}),
      ...(dto.approvalMode !== undefined ? { approvalMode: dto.approvalMode } : {}),
      ...(dto.managerApprovalRequired !== undefined
        ? { managerApprovalRequired: dto.managerApprovalRequired }
        : {}),
      ...(dto.hrApprovalRequired !== undefined
        ? { hrApprovalRequired: dto.hrApprovalRequired }
        : {}),
      ...(dto.parallelApprovalEnabled !== undefined
        ? { parallelApprovalEnabled: dto.parallelApprovalEnabled }
        : {}),
      ...(dto.autoApproveUpToDays !== undefined
        ? { autoApproveUpToDays: dto.autoApproveUpToDays }
        : {}),
      ...(dto.clubbingRestrictedWith !== undefined
        ? { clubbingRestrictedWith: dto.clubbingRestrictedWith }
        : {}),
      ...(dto.blackoutPeriods !== undefined ? { blackoutPeriods: dto.blackoutPeriods } : {}),
      ...(dto.peakSeasonPeriods !== undefined ? { peakSeasonPeriods: dto.peakSeasonPeriods } : {}),
      ...(dto.restrictedDepartmentIds !== undefined
        ? { restrictedDepartmentIds: dto.restrictedDepartmentIds }
        : {}),
      ...(dto.minTeamAvailabilityPercent !== undefined
        ? { minTeamAvailabilityPercent: dto.minTeamAvailabilityPercent }
        : {}),
      ...(dto.blockHolidayAdjacency !== undefined
        ? { blockHolidayAdjacency: dto.blockHolidayAdjacency }
        : {}),
      ...(dto.sandwichRule !== undefined ? { sandwichRule: dto.sandwichRule } : {}),
      ...(dto.excludeWeeklyOff !== undefined ? { excludeWeeklyOff: dto.excludeWeeklyOff } : {}),
      ...(dto.allowNegativeBalance !== undefined
        ? { allowNegativeBalance: dto.allowNegativeBalance }
        : {}),
      ...(dto.maxNegativeDays !== undefined ? { maxNegativeDays: dto.maxNegativeDays } : {}),
      ...(dto.accrualCap !== undefined ? { accrualCap: dto.accrualCap } : {}),
      ...(dto.tenureAccrualRules !== undefined
        ? { tenureAccrualRules: dto.tenureAccrualRules }
        : {}),
    };

    return this.prisma.leaveType.update({
      where: { id },
      data: updateData,
    });
  }

  async deleteLeaveType(id: string) {
    await this.findLeaveTypeById(id);
    return this.prisma.leaveType.update({
      where: { id },
      data: { isActive: false },
    });
  }

  // ============================================
  // LEAVE APPLICATION
  // ============================================

  async applyLeave(employeeId: string, dto: ApplyLeaveDto) {
    return this.applyLeaveInternal(employeeId, employeeId, dto);
  }

  async applyLeaveOnBehalf(actorEmployeeId: string, targetEmployeeId: string, dto: ApplyLeaveDto) {
    const [actor, target, leaveType] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: actorEmployeeId },
        include: { user: { include: { role: true } } },
      }),
      this.prisma.employee.findUnique({
        where: { id: targetEmployeeId },
      }),
      this.findLeaveTypeById(dto.leaveTypeId),
    ]);

    if (!actor || !target) {
      throw new NotFoundException('Actor or target employee not found');
    }

    const isHr =
      actor.user?.role?.code &&
      ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(actor.user.role.code);
    const isManagerOfTarget = target.reportingManagerId === actor.id;
    if (!isHr && !isManagerOfTarget && actor.id !== target.id) {
      throw new ForbiddenException(
        'You are not authorized to apply leave on behalf of this employee.'
      );
    }
    if (!leaveType.allowOnBehalf && actor.id !== target.id) {
      throw new BadRequestException('This leave type does not allow on-behalf applications.');
    }

    return this.applyLeaveInternal(targetEmployeeId, actorEmployeeId, dto);
  }

  protected async applyLeaveInternal(
    employeeId: string,
    requestedByEmployeeId: string,
    dto: ApplyLeaveDto
  ) {
    const leaveType = await this.findLeaveTypeById(dto.leaveTypeId);

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        user: { include: { role: true } },
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    await this.assertLeaveTypeApplicability(employee, leaveType);

    const requestedFromDate = this.normalizeDate(new Date(dto.fromDate));
    const requestedToDate = this.normalizeDate(new Date(dto.toDate));
    if (requestedFromDate > requestedToDate) {
      throw new BadRequestException('From date cannot be after to date');
    }

    this.validateLeaveUnitConstraints(leaveType, dto, requestedFromDate, requestedToDate);
    await this.assertClubbingRestriction(employeeId, leaveType, requestedFromDate, requestedToDate);

    const recurrenceWindows = this.buildRecurringWindows(
      requestedFromDate,
      requestedToDate,
      dto.recurrencePattern,
      dto.recurrenceCount
    );

    const today = this.normalizeDate(new Date());
    const calculatedRequests: Array<{ fromDate: Date; toDate: Date; totalDays: number }> = [];

    for (const window of recurrenceWindows) {
      const daysDiff = Math.ceil(
        (window.fromDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
      );
      if (daysDiff < leaveType.minAdvanceNoticeDays) {
        throw new BadRequestException(
          `This leave type requires ${leaveType.minAdvanceNoticeDays} days advance notice`
        );
      }

      await this.assertNotBlackoutPeriod(window.fromDate, window.toDate);
      await this.assertPolicyWindows(window.fromDate, window.toDate, leaveType);
      await this.assertManagerNotOnLeave(employee, window.fromDate, window.toDate);
      await this.assertTeamAvailability(employee, window.fromDate, window.toDate, leaveType);
      await this.assertHolidayAdjacency(
        window.fromDate,
        window.toDate,
        employee.companyId,
        employee.locationId,
        leaveType
      );

      const totalDays = await this.calculateLeaveDays(
        window.fromDate,
        window.toDate,
        employee.companyId,
        employee.locationId,
        {
          isHalfDay: dto.isHalfDay ?? false,
          isQuarterDay: dto.isQuarterDay ?? false,
          isHourly: dto.isHourly ?? false,
          hours: dto.hours,
          applySandwichRule: this.applySandwichRule || Boolean(leaveType.sandwichRule),
          includeWeeklyOff: leaveType.excludeWeeklyOff === false,
        },
        employeeId
      );

      if (totalDays <= 0) {
        throw new BadRequestException('No working days in selected date range');
      }

      if (!dto.isHalfDay && !dto.isQuarterDay && !dto.isHourly) {
        if (leaveType.minConsecutiveDays && totalDays < leaveType.minConsecutiveDays) {
          throw new BadRequestException(
            `Minimum ${leaveType.minConsecutiveDays} consecutive days required for this leave type`
          );
        }
      }

      if (leaveType.maxConsecutiveDays && totalDays > leaveType.maxConsecutiveDays) {
        throw new BadRequestException(
          `Maximum ${leaveType.maxConsecutiveDays} consecutive days allowed for this leave type`
        );
      }

      const overlappingLeave = await this.prisma.leaveRequest.findFirst({
        where: {
          employeeId,
          status: { in: ['PENDING', 'APPROVED'] },
          fromDate: { lte: window.toDate },
          toDate: { gte: window.fromDate },
        },
        select: { id: true },
      });
      if (overlappingLeave) {
        throw new BadRequestException(
          'You already have a leave request overlapping with these dates'
        );
      }

      const overlapWithGenerated = calculatedRequests.find(request =>
        this.hasDateOverlap(window.fromDate, window.toDate, request.fromDate, request.toDate)
      );
      if (overlapWithGenerated) {
        throw new BadRequestException('Recurring leave windows overlap with each other.');
      }

      if (leaveType.requiresDocument && !dto.documentUrl) {
        const docDays = leaveType.documentRequiredDays ?? 1;
        if (totalDays >= docDays) {
          throw new BadRequestException(
            `Document is required for leaves of ${docDays} days or more`
          );
        }
      }

      calculatedRequests.push({ fromDate: window.fromDate, toDate: window.toDate, totalDays });
    }

    const currentYear = new Date().getFullYear();
    const balance = await this.getOrCreateBalance(employeeId, dto.leaveTypeId, currentYear);
    const availableBalance = Number(balance.currentBalance);
    const totalRequestedDays = calculatedRequests.reduce(
      (sum, request) => sum + request.totalDays,
      0
    );

    if (totalRequestedDays > availableBalance) {
      if (!leaveType.allowNegativeBalance) {
        throw new BadRequestException(
          `Insufficient leave balance. Available: ${availableBalance}, Requested: ${totalRequestedDays}`
        );
      }
      const maxNegative = Number(leaveType.maxNegativeDays ?? 0);
      if (totalRequestedDays - availableBalance > maxNegative) {
        throw new BadRequestException(
          `Exceeds maximum negative balance allowed (${maxNegative} days)`
        );
      }
    }

    const module25Workflow = await this.resolveModule25LeaveWorkflow(
      employee.companyId,
      totalRequestedDays
    );
    const managerApprovalRequired =
      module25Workflow.managerApprovalRequired ?? leaveType.managerApprovalRequired;
    const hrApprovalRequired = module25Workflow.hrApprovalRequired ?? leaveType.hrApprovalRequired;
    const approvalMode = this.getEffectiveApprovalMode(
      leaveType,
      dto.approvalMode,
      totalRequestedDays,
      module25Workflow.approvalMode,
      module25Workflow.autoApprove
    );
    const shouldAutoApprove = approvalMode === 'AUTO';
    const recurrenceGroupId =
      calculatedRequests.length > 1
        ? `REC-${Date.now()}-${randomBytes(4).toString('hex').toUpperCase()}`
        : undefined;

    const hrApproverIds = hrApprovalRequired
      ? await this.getCompanyHrApproverIds(employee.companyId)
      : [];

    const additionalApprovers = Array.from(
      new Set([
        ...(dto.additionalApproverEmployeeIds ?? []),
        ...module25Workflow.additionalApproverIds,
      ])
    );
    const configuredApproverIds = Array.from(
      new Set(
        [
          managerApprovalRequired ? employee.reportingManagerId : null,
          ...hrApproverIds,
          ...additionalApprovers,
          ...module25Workflow.delegateEmployeeIds,
        ].filter((value): value is string => Boolean(value))
      )
    );
    const allowedApproverIds = await this.filterApproversByGradeLeaveLimit(
      employee.companyId,
      configuredApproverIds,
      totalRequestedDays
    );
    const allowedApproverIdSet = new Set(allowedApproverIds);
    const limitApprover = (approverId?: string | null) =>
      approverId && allowedApproverIdSet.has(approverId) ? approverId : null;
    const gradeLimitedHrApproverIds = hrApproverIds.filter(id => allowedApproverIdSet.has(id));
    const gradeLimitedAdditionalApprovers = additionalApprovers.filter(id =>
      allowedApproverIdSet.has(id)
    );
    const gradeLimitedDelegateIds = module25Workflow.delegateEmployeeIds.filter(id =>
      allowedApproverIdSet.has(id)
    );

    const createdLeaves = await this.prisma.$transaction(async tx => {
      const created: Array<any> = [];

      for (const request of calculatedRequests) {
        // TOCTOU re-check (CWE-362): the pre-transaction overlap guard can be raced
        // by a second concurrent applyLeave for the same employee/dates, so re-run
        // the overlap check INSIDE the transaction immediately before creating the
        // row. NOTE: this narrows but does not fully close the window without a
        // DB-level exclusion constraint (btree_gist on employeeId + daterange),
        // which requires a schema migration outside this module's scope.
        const txOverlap = await tx.leaveRequest.findFirst({
          where: {
            employeeId,
            status: { in: ['PENDING', 'APPROVED'] },
            fromDate: { lte: request.toDate },
            toDate: { gte: request.fromDate },
          },
          select: { id: true },
        });
        if (txOverlap) {
          throw new BadRequestException(
            'You already have a leave request overlapping with these dates'
          );
        }

        const createData: Prisma.LeaveRequestCreateInput = {
          employee: { connect: { id: employeeId } },
          leaveType: { connect: { id: dto.leaveTypeId } },
          fromDate: request.fromDate,
          toDate: request.toDate,
          isHalfDay: dto.isHalfDay ?? false,
          halfDayPeriod: dto.halfDayPeriod,
          isQuarterDay: dto.isQuarterDay ?? false,
          quarterDayPeriod: dto.quarterDayPeriod,
          isHourly: dto.isHourly ?? false,
          hours: dto.hours,
          totalDays: request.totalDays,
          reason: dto.reason,
          documentUrl: dto.documentUrl,
          emergencyContact: dto.emergencyContact,
          coveringEmployee: dto.coveringEmployeeId
            ? { connect: { id: dto.coveringEmployeeId } }
            : undefined,
          requestedByEmployee: { connect: { id: requestedByEmployeeId } },
          approvalMode,
          recurrenceGroupId,
          workflowMeta: this.toJsonValue({
            requestedByEmployeeId,
            additionalApprovers: gradeLimitedAdditionalApprovers,
            gradeApprovalLimitFilteredApprovers: configuredApproverIds.filter(
              approverId => !allowedApproverIdSet.has(approverId)
            ),
            escalationRule: module25Workflow.escalationRule,
          }) as Prisma.InputJsonValue,
          status: shouldAutoApprove ? 'APPROVED' : 'PENDING',
          approvedAt: shouldAutoApprove ? new Date() : undefined,
          autoApprovedAt: shouldAutoApprove ? new Date() : undefined,
          approverComments: shouldAutoApprove ? 'Auto-approved as per leave policy.' : undefined,
          // teamNotifiedAt is not set: approval emails no longer go to the team.
          coveringNotifiedAt: shouldAutoApprove && dto.coveringEmployeeId ? new Date() : undefined,
          payrollSyncedAt: shouldAutoApprove ? new Date() : undefined,
          attendanceSyncedAt: shouldAutoApprove ? new Date() : undefined,
        };

        const leaveRequest = await tx.leaveRequest.create({
          data: createData,
          include: {
            leaveType: true,
            employee: { select: { firstName: true, lastName: true, employeeCode: true } },
          },
        });

        if (!shouldAutoApprove) {
          const stepRows: Prisma.LeaveApprovalStepCreateManyInput[] = [];
          const managerApproverId = managerApprovalRequired
            ? limitApprover(employee.reportingManagerId)
            : null;
          const primaryHrApproverId = gradeLimitedHrApproverIds[0] ?? null;
          const delegationPool = Array.from(
            new Set(
              [
                managerApproverId,
                ...gradeLimitedHrApproverIds,
                ...gradeLimitedAdditionalApprovers,
                ...gradeLimitedDelegateIds,
              ].filter((value): value is string => Boolean(value))
            )
          );

          if (approvalMode === 'SINGLE_LEVEL') {
            const singleApprover =
              managerApproverId ??
              primaryHrApproverId ??
              gradeLimitedAdditionalApprovers[0] ??
              null;
            const resolved = await this.resolveDelegatedApprover(
              singleApprover,
              request,
              delegationPool,
              gradeLimitedDelegateIds
            );
            if (resolved.approverId && allowedApproverIdSet.has(resolved.approverId)) {
              stepRows.push({
                leaveRequestId: leaveRequest.id,
                approverId: resolved.approverId,
                delegatedFromId: resolved.delegatedFromId,
                level: 1,
                status: 'PENDING',
                isRequired: true,
              });
            }
          } else if (approvalMode === 'MULTI_LEVEL') {
            if (managerApproverId) {
              const resolvedManager = await this.resolveDelegatedApprover(
                managerApproverId,
                request,
                delegationPool,
                gradeLimitedDelegateIds
              );
              if (
                resolvedManager.approverId &&
                allowedApproverIdSet.has(resolvedManager.approverId)
              ) {
                stepRows.push({
                  leaveRequestId: leaveRequest.id,
                  approverId: resolvedManager.approverId,
                  delegatedFromId: resolvedManager.delegatedFromId,
                  level: 1,
                  status: 'PENDING',
                  isRequired: true,
                });
              }
            }
            if (primaryHrApproverId) {
              const resolvedHr = await this.resolveDelegatedApprover(
                primaryHrApproverId,
                request,
                delegationPool,
                gradeLimitedDelegateIds
              );
              if (resolvedHr.approverId && allowedApproverIdSet.has(resolvedHr.approverId)) {
                stepRows.push({
                  leaveRequestId: leaveRequest.id,
                  approverId: resolvedHr.approverId,
                  delegatedFromId: resolvedHr.delegatedFromId,
                  level: stepRows.some(row => row.level === 1) ? 2 : 1,
                  status: 'PENDING',
                  isRequired: true,
                });
              }
            }
          } else if (approvalMode === 'PARALLEL') {
            const approverSet = new Set<string>();
            if (managerApproverId) approverSet.add(managerApproverId);
            if (primaryHrApproverId) approverSet.add(primaryHrApproverId);
            for (const approver of gradeLimitedAdditionalApprovers) approverSet.add(approver);

            const addedApproverIds = new Set<string>();
            for (const approverId of approverSet) {
              const resolved = await this.resolveDelegatedApprover(
                approverId,
                request,
                delegationPool,
                gradeLimitedDelegateIds
              );
              if (
                !resolved.approverId ||
                !allowedApproverIdSet.has(resolved.approverId) ||
                addedApproverIds.has(resolved.approverId)
              ) {
                continue;
              }
              addedApproverIds.add(resolved.approverId);
              stepRows.push({
                leaveRequestId: leaveRequest.id,
                approverId: resolved.approverId,
                delegatedFromId: resolved.delegatedFromId,
                level: 1,
                parallelGroup: 'PARALLEL_GROUP_1',
                status: 'PENDING',
                isRequired: true,
              });
            }
          }

          if (stepRows.length > 0) {
            await tx.leaveApprovalStep.createMany({
              data: stepRows,
            });
            await tx.leaveRequest.update({
              where: { id: leaveRequest.id },
              data: { approverId: stepRows[0].approverId },
            });
          } else {
            if (configuredApproverIds.length > 0) {
              throw new BadRequestException(
                'No configured approver has a grade approval limit sufficient for this leave request'
              );
            }
            await this.applyBalanceDelta(
              tx,
              leaveRequest.employeeId,
              leaveRequest.leaveTypeId,
              currentYear,
              -Number(leaveRequest.totalDays),
              'UTILIZATION',
              'Auto-approved due to no approver configuration.'
            );
            await tx.leaveRequest.update({
              where: { id: leaveRequest.id },
              data: {
                status: 'APPROVED',
                approvedAt: new Date(),
                autoApprovedAt: new Date(),
                approverComments: 'Auto-approved due to no approver configuration.',
                coveringNotifiedAt: dto.coveringEmployeeId ? new Date() : undefined,
                payrollSyncedAt: new Date(),
                attendanceSyncedAt: new Date(),
              },
            });
          }
        } else {
          await this.applyBalanceDelta(
            tx,
            leaveRequest.employeeId,
            leaveRequest.leaveTypeId,
            currentYear,
            -Number(leaveRequest.totalDays),
            'UTILIZATION',
            'Auto-approved leave utilization.'
          );
        }

        created.push(leaveRequest);
      }

      return created;
    });

    const autoApprovedLeaves = createdLeaves.filter(leave => leave.status === 'APPROVED');
    if (autoApprovedLeaves.length > 0) {
      await Promise.all(
        autoApprovedLeaves.map(leave =>
          this.sendLeaveNotifications(
            leave.id,
            `Leave Approved (${leave.leaveType.name})`,
            `Leave for ${leave.employee.firstName} ${leave.employee.lastName} from ${leave.fromDate.toISOString().slice(0, 10)} to ${leave.toDate.toISOString().slice(0, 10)} has been approved.`
          )
        )
      );
      await Promise.all(
        autoApprovedLeaves.map(async leave => {
          try {
            await this.syncLeaveAttendance(leave.id);
          } catch (error) {
            this.logger.warn(
              `Leave attendance sync failed for ${leave.id}: ${error instanceof Error ? error.message : String(error)}`
            );
          }
        })
      );
    }

    await Promise.all(
      createdLeaves.map(async leave => {
        await this.emitLeaveWebhook(WebhookEventType.LEAVE_APPLIED, leave);
        if (leave.status === 'APPROVED') {
          await this.emitLeaveWebhook(WebhookEventType.LEAVE_APPROVED, leave);
        }
      })
    );

    if (createdLeaves.length === 1) {
      return createdLeaves[0];
    }

    return {
      data: createdLeaves,
      recurrence: {
        pattern: dto.recurrencePattern,
        count: createdLeaves.length,
        groupId: recurrenceGroupId,
      },
      totalRequestedDays,
      approvalMode,
    };
  }

  // ============================================
  // LEAVE APPROVAL
  // ============================================

  async approveLeave(leaveRequestId: string, approverId: string, dto: ApproveLeaveDto) {
    const leaveRequest = await this.prisma.leaveRequest.findUnique({
      where: { id: leaveRequestId },
      include: {
        employee: true,
        leaveType: true,
        approvalSteps: {
          orderBy: [{ level: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });
    if (!leaveRequest) {
      throw new NotFoundException('Leave request not found');
    }

    if (leaveRequest.status !== 'PENDING') {
      throw new BadRequestException('This leave request has already been processed');
    }

    const approverEmployee = await this.prisma.employee.findFirst({
      where: { userId: approverId },
      include: {
        user: { include: { role: true } },
      },
    });
    if (!approverEmployee) {
      throw new ForbiddenException('Approver employee record not found');
    }

    // Cross-tenant guard: the leave request (no companyId column) is fetched by
    // UUID, so explicitly ensure the approver belongs to the same tenant as the
    // requesting employee before authorizing any path.
    if (approverEmployee.companyId !== leaveRequest.employee.companyId) {
      throw new ForbiddenException('You are not authorized to approve this leave request');
    }

    // Separation-of-duties (SoD): no actor may approve/reject their OWN leave
    // request, regardless of role (a manager who is somehow their own reporting
    // manager, or an HR_ADMIN/HR_MANAGER applying for themselves). A second party
    // must always act on the request.
    if (approverEmployee.id === leaveRequest.employeeId) {
      throw new ForbiddenException('You cannot approve your own leave request');
    }

    const roleCode = approverEmployee.user?.role?.code ?? '';
    const isHrApprover = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(roleCode);
    const isReportingManager = leaveRequest.employee.reportingManagerId === approverEmployee.id;

    const hasWorkflowSteps = leaveRequest.approvalSteps.length > 0;
    if (hasWorkflowSteps) {
      const eligibleStep = leaveRequest.approvalSteps.find(
        step => step.approverId === approverEmployee.id && step.status === 'PENDING'
      );
      if (!eligibleStep) {
        throw new ForbiddenException(
          'You are not assigned as a pending approver for this leave request.'
        );
      }
    } else if (!isReportingManager && !isHrApprover) {
      throw new ForbiddenException('You are not authorized to approve this leave request');
    }

    const currentYear = new Date().getFullYear();

    const result = await this.prisma.$transaction(async tx => {
      if (hasWorkflowSteps) {
        const currentStep = leaveRequest.approvalSteps.find(
          step => step.approverId === approverEmployee.id && step.status === 'PENDING'
        );
        if (!currentStep) {
          throw new ForbiddenException('Pending approval step not found.');
        }

        await tx.leaveApprovalStep.update({
          where: { id: currentStep.id },
          data: {
            status: dto.status === 'APPROVED' ? 'APPROVED' : 'REJECTED',
            comments: dto.comments,
            actedAt: new Date(),
          },
        });

        if (dto.status === 'REJECTED') {
          await tx.leaveApprovalStep.updateMany({
            where: {
              leaveRequestId,
              status: 'PENDING',
            },
            data: { status: 'SKIPPED' },
          });

          return tx.leaveRequest.update({
            where: { id: leaveRequestId },
            data: {
              status: 'REJECTED',
              approverId: approverEmployee.id,
              approvedAt: new Date(),
              approverComments: dto.comments,
            },
            include: { leaveType: true, employee: true },
          });
        }

        const allRequiredApproved = await tx.leaveApprovalStep.count({
          where: {
            leaveRequestId,
            isRequired: true,
            status: { in: ['PENDING', 'REJECTED'] },
          },
        });

        if (allRequiredApproved === 0) {
          // Status-guarded transition INSIDE the txn: only the call that actually
          // flips PENDING -> APPROVED may deduct the balance, so two concurrent
          // final approvals cannot double-deduct (CWE-362).
          const claimed = await tx.leaveRequest.updateMany({
            where: { id: leaveRequestId, status: 'PENDING' },
            data: {
              status: 'APPROVED',
              approverId: approverEmployee.id,
              approvedAt: new Date(),
              approverComments: dto.comments,
              coveringNotifiedAt: leaveRequest.coveringEmployeeId ? new Date() : undefined,
              payrollSyncedAt: new Date(),
              attendanceSyncedAt: new Date(),
            },
          });
          if (claimed.count === 0) {
            throw new BadRequestException('This leave request has already been processed');
          }

          await this.applyBalanceDelta(
            tx,
            leaveRequest.employeeId,
            leaveRequest.leaveTypeId,
            currentYear,
            -Number(leaveRequest.totalDays),
            'UTILIZATION',
            'Leave approved through workflow.'
          );

          return tx.leaveRequest.findUnique({
            where: { id: leaveRequestId },
            include: { leaveType: true, employee: true },
          });
        }

        const nextStep = await tx.leaveApprovalStep.findFirst({
          where: { leaveRequestId, status: 'PENDING' },
          orderBy: [{ level: 'asc' }, { createdAt: 'asc' }],
        });

        return tx.leaveRequest.update({
          where: { id: leaveRequestId },
          data: {
            status: 'PENDING',
            approverId: nextStep?.approverId,
            approverComments: dto.comments
              ? `Workflow in progress. Latest comment: ${dto.comments}`
              : 'Workflow in progress.',
          },
          include: { leaveType: true, employee: true },
        });
      }

      const requiresMultiLevelApproval =
        Number(leaveRequest.totalDays) >= this.multiLevelApprovalThresholdDays;

      if (
        dto.status === 'APPROVED' &&
        requiresMultiLevelApproval &&
        isReportingManager &&
        !isHrApprover
      ) {
        return tx.leaveRequest.update({
          where: { id: leaveRequestId },
          data: {
            status: 'PENDING',
            approverId: approverEmployee.id,
            approverComments: dto.comments
              ? `Stage 1 approval recorded by manager. ${dto.comments}`
              : 'Stage 1 approval recorded by manager.',
          },
          include: { leaveType: true, employee: true },
        });
      }

      // Status-guarded transition INSIDE the txn: only the call that actually
      // flips PENDING -> APPROVED/REJECTED proceeds, so two concurrent approvals
      // cannot double-deduct the balance (CWE-362).
      const transitioned = await tx.leaveRequest.updateMany({
        where: { id: leaveRequestId, status: 'PENDING' },
        data: {
          status: dto.status,
          approverId: approverEmployee.id,
          approvedAt: new Date(),
          approverComments: dto.comments,
          coveringNotifiedAt:
            dto.status === 'APPROVED' && leaveRequest.coveringEmployeeId ? new Date() : undefined,
          payrollSyncedAt: dto.status === 'APPROVED' ? new Date() : undefined,
          attendanceSyncedAt: dto.status === 'APPROVED' ? new Date() : undefined,
        },
      });
      if (transitioned.count === 0) {
        throw new BadRequestException('This leave request has already been processed');
      }

      if (dto.status === 'APPROVED') {
        await this.applyBalanceDelta(
          tx,
          leaveRequest.employeeId,
          leaveRequest.leaveTypeId,
          currentYear,
          -Number(leaveRequest.totalDays),
          'UTILIZATION',
          'Leave approved.'
        );
      }

      return tx.leaveRequest.findUnique({
        where: { id: leaveRequestId },
        include: { leaveType: true, employee: true },
      });
    });

    if (!result) {
      // The row was claimed by a concurrent transition; defensive guard (the
      // guarded updates above already throw, so this should be unreachable).
      throw new BadRequestException('This leave request has already been processed');
    }

    if (this.domainEvents && result.employee?.companyId) {
      await this.domainEvents.enqueue(this.prisma, {
        companyId: result.employee.companyId,
        eventKey: 'leave.status_changed',
        idempotencyKey: `leave.status_changed:${result.id}:${result.status}`,
        payload: {
          recipientEmployeeIds: [result.employeeId],
          entityType: 'leave_request',
          entityId: result.id,
          link: '/leaves',
          channels: ['IN_APP'],
          variables: { status: String(result.status), title: result.leaveType?.name || 'Leave' },
        },
      });
      this.domainEvents.kick();
    }

    if (result.status === 'APPROVED') {
      await this.sendLeaveNotifications(
        result.id,
        `Leave Approved (${result.leaveType.name})`,
        `${result.employee.firstName} ${result.employee.lastName}'s leave from ${result.fromDate.toISOString().slice(0, 10)} to ${result.toDate.toISOString().slice(0, 10)} has been approved.`,
        approverEmployee
      );
      await this.emitLeaveWebhook(WebhookEventType.LEAVE_APPROVED, result);
      try {
        await this.syncLeaveAttendance(result.id);
      } catch (error) {
        this.logger.warn(
          `Leave attendance sync failed for ${result.id}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    } else if (result.status === 'REJECTED') {
      await this.emitLeaveWebhook(WebhookEventType.LEAVE_REJECTED, result);
    }

    await this.prisma.auditLog.create({
      data: {
        companyId: result.employee.companyId,
        userId: approverId,
        action: result.status === 'APPROVED' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
        module: 'LEAVES',
        entityId: result.id,
        entityType: 'LEAVE_REQUEST',
        newValue: {
          status: result.status,
          approverComments: dto.comments ?? null,
          approvedAt:
            result.approvedAt instanceof Date ? result.approvedAt.toISOString() : result.approvedAt,
        },
      },
    });

    return result;
  }

  protected async emitLeaveWebhook(eventType: WebhookEventType, leaveRequest: Record<string, any>) {
    const companyId = leaveRequest.employee?.companyId;
    if (typeof companyId !== 'string') {
      return;
    }

    try {
      await this.webhooksService.emitEvent(companyId, eventType, {
        id: leaveRequest.id,
        employeeId: leaveRequest.employeeId,
        leaveTypeId: leaveRequest.leaveTypeId,
        status: leaveRequest.status,
        fromDate:
          leaveRequest.fromDate instanceof Date
            ? leaveRequest.fromDate.toISOString()
            : leaveRequest.fromDate,
        toDate:
          leaveRequest.toDate instanceof Date
            ? leaveRequest.toDate.toISOString()
            : leaveRequest.toDate,
        totalDays: leaveRequest.totalDays,
        // The employee's free-text reason is not sent: it can hold medical or personal
        // detail, and webhook subscribers are external systems.
        approverId: leaveRequest.approverId,
      });
    } catch (error) {
      this.logger.warn(
        `Leave webhook emission failed for ${eventType}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  async bulkApproveLeaves(approverId: string, dto: BulkApproveLeaveDto) {
    const results: Array<{ leaveRequestId: string; success: boolean; message?: string }> = [];

    for (const item of dto.requests) {
      try {
        await this.approveLeave(item.leaveRequestId, approverId, {
          status: item.status,
          comments: item.comments,
        });
        results.push({ leaveRequestId: item.leaveRequestId, success: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push({
          leaveRequestId: item.leaveRequestId,
          success: false,
          message,
        });
      }
    }

    const successCount = results.filter(row => row.success).length;
    return {
      total: results.length,
      successCount,
      failedCount: results.length - successCount,
      results,
      batchReference: dto.batchReference,
    };
  }

  // ============================================
  // LEAVE BALANCE
  // ============================================

  async getLeaveBalances(employeeId: string, year?: number, user?: AuthenticatedUser) {
    const targetYear = year ?? new Date().getFullYear();

    // Get employee to get companyId
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    // Authorization mirrors getEmployeeLeaves (leave HISTORY): LeaveBalance is
    // scoped only via the Employee relation, so a by-id read could otherwise expose
    // another tenant's / colleague's balances. Resolve the actor's tenant and assert
    // the target shares it (super-admin scope === null bypasses), then restrict a
    // plain MANAGER to their own direct reports. `user` is optional so self-balance
    // reads and internal callers (null scope) keep working unchanged.
    if (user) {
      const scope = resolveTenantScopeCompanyId(user);
      assertRecordInTenant(scope, employee.companyId);

      const roleCode = String(user.role?.code ?? '')
        .trim()
        .toUpperCase();
      const isPrivileged = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(roleCode);
      if (!isPrivileged && roleCode === 'MANAGER') {
        const actorEmployee = user.id
          ? await this.prisma.employee.findFirst({
              where: { userId: user.id },
              select: { id: true },
            })
          : null;
        if (
          !actorEmployee ||
          (employee.id !== actorEmployee.id &&
            employee.reportingManagerId !== actorEmployee.id)
        ) {
          throw new ForbiddenException(
            'You can only view leave balances of your direct reports'
          );
        }
      }
    }

    // Get all leave types for the company
    const leaveTypes = await this.prisma.leaveType.findMany({
      where: { companyId: employee.companyId, isActive: true },
    });

    // Get or create balance for each leave type
    const balances = await Promise.all(
      leaveTypes.map(lt => this.getOrCreateBalance(employeeId, lt.id, targetYear))
    );

    return balances.map((b, i) => ({
      ...b,
      leaveType: leaveTypes[i],
    }));
  }

  /**
   * Read the year's balance and ledger. Does not create a balance row.
   */
  async getLeaveCard(employeeId: string, year?: number, user?: AuthenticatedUser) {
    const targetYear = year ?? new Date().getFullYear();
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        reportingManagerId: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (user) {
      const scope = resolveTenantScopeCompanyId(user);
      assertRecordInTenant(scope, employee.companyId);
      const roleCode = String(user.role?.code ?? '')
        .trim()
        .toUpperCase();
      const isPrivileged = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(roleCode);
      if (!isPrivileged && roleCode === 'MANAGER') {
        const actorEmployee = user.id
          ? await this.prisma.employee.findFirst({
              where: { userId: user.id },
              select: { id: true },
            })
          : null;
        if (
          !actorEmployee ||
          (employee.id !== actorEmployee.id && employee.reportingManagerId !== actorEmployee.id)
        ) {
          throw new ForbiddenException('You can only view leave cards of your direct reports');
        }
      }
    }

    const balances = await this.prisma.leaveBalance.findMany({
      where: { employeeId, year: targetYear },
      include: {
        leaveType: { select: { name: true, code: true } },
        ledgerEntries: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: { leaveType: { name: 'asc' } },
    });

    return {
      year: targetYear,
      employee: {
        id: employee.id,
        firstName: employee.firstName,
        lastName: employee.lastName,
        employeeCode: employee.employeeCode,
      },
      balances: balances.map(balance => ({
        leaveType: balance.leaveType,
        openingBalance: balance.openingBalance,
        accrued: balance.accrued,
        carryForwarded: balance.carryForwarded,
        used: balance.used,
        adjusted: balance.adjusted,
        encashed: balance.encashed,
        lapsed: balance.lapsed,
        currentBalance: balance.currentBalance,
        entries: balance.ledgerEntries.map(entry => ({
          id: entry.id,
          entryType: entry.entryType,
          days: entry.days,
          note: entry.note,
          createdAt: entry.createdAt,
        })),
      })),
    };
  }

  async getOrCreateBalance(employeeId: string, leaveTypeId: string, year: number) {
    let balance = await this.prisma.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year },
      },
    });

    if (!balance) {
      const [leaveType, employee, previousYearBalance] = await Promise.all([
        this.prisma.leaveType.findUnique({ where: { id: leaveTypeId } }),
        this.prisma.employee.findUnique({ where: { id: employeeId } }),
        this.prisma.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId,
              leaveTypeId,
              year: year - 1,
            },
          },
        }),
      ]);

      if (!leaveType) {
        throw new NotFoundException('Leave type not found');
      }
      if (!employee) {
        throw new NotFoundException('Employee not found');
      }

      const gradeEntitlement = await this.resolveGradeLeaveEntitlement(
        this.prisma,
        employee,
        leaveTypeId
      );
      const annualQuota = Number(gradeEntitlement?.annualQuota ?? leaveType.annualQuota);
      let effectiveAnnualQuota = annualQuota;
      let startMonth = 0;
      let endMonth = 11;

      if (leaveType.proRataForJoiners && employee.dateOfJoining) {
        const joiningYear = employee.dateOfJoining.getFullYear();
        if (joiningYear === year) {
          startMonth = Math.max(startMonth, employee.dateOfJoining.getMonth());
        }
      }

      if (leaveType.proRataForExits) {
        const exitDate = employee.lastWorkingDate;
        if (exitDate && exitDate.getFullYear() === year) {
          endMonth = Math.min(endMonth, exitDate.getMonth());
        }
      }

      const monthsWorked = Math.max(0, endMonth - startMonth + 1);
      if (monthsWorked > 0 && monthsWorked < 12) {
        effectiveAnnualQuota = Number(((annualQuota / 12) * monthsWorked).toFixed(2));
      }

      const accrued = this.calculateInitialAccrual(
        leaveType,
        effectiveAnnualQuota,
        gradeEntitlement?.monthlyAccrual
      );

      let carryForwarded = 0;
      let carryForwardExpiresAt: Date | undefined;
      if (leaveType.allowCarryForward && previousYearBalance) {
        const previousBalance = Number(previousYearBalance.currentBalance);
        const maxCarry = Number(
          gradeEntitlement?.carryForwardLimit ?? leaveType.maxCarryForwardDays ?? previousBalance
        );
        carryForwarded = Number(Math.max(0, Math.min(previousBalance, maxCarry)).toFixed(2));

        if (leaveType.carryForwardExpiryMonths && leaveType.carryForwardExpiryMonths > 0) {
          const expiry = new Date(year, 0, 1);
          expiry.setMonth(expiry.getMonth() + leaveType.carryForwardExpiryMonths);
          carryForwardExpiresAt = expiry;
        }
      }

      const currentBalance = Number((accrued + carryForwarded).toFixed(2));
      try {
        balance = await this.prisma.leaveBalance.create({
          data: {
            employeeId,
            leaveTypeId,
            year,
            openingBalance: 0,
            accrued,
            carryForwarded,
            currentBalance,
            carryForwardExpiresAt,
          },
        });
      } catch (error) {
        // Two concurrent first-touches for the same (employeeId, leaveTypeId, year)
        // race on the @@unique constraint; the loser hits P2002. Re-read the row the
        // winner created instead of surfacing a 500 (CWE-362). The winner already
        // wrote the opening ledger entries, so we skip the ledger insert below.
        if (this.isUniqueConstraintError(error)) {
          const existing = await this.prisma.leaveBalance.findUnique({
            where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
          });
          if (existing) {
            return existing;
          }
        }
        throw error;
      }

      await this.prisma.leaveBalanceLedger.createMany({
        data: [
          {
            leaveBalanceId: balance.id,
            employeeId,
            leaveTypeId,
            year,
            entryType: 'ACCRUAL',
            days: accrued,
            note: 'Initial accrual for leave year',
          },
          ...(carryForwarded > 0
            ? [
                {
                  leaveBalanceId: balance.id,
                  employeeId,
                  leaveTypeId,
                  year,
                  entryType: 'CARRY_FORWARD' as const,
                  days: carryForwarded,
                  note: `Carry-forward from ${year - 1}`,
                },
              ]
            : []),
        ],
      });
    }

    return balance;
  }

  /**
   * Detect a Prisma unique-constraint violation (P2002) without importing the
   * runtime error class, so callers can re-read on a lazy-create race instead of
   * surfacing a 500. Also matches generic objects exposing a `code` of 'P2002'
   * (e.g. test doubles).
   */
  protected isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  protected async deductLeaveBalance(employeeId: string, leaveTypeId: string, days: number) {
    const year = new Date().getFullYear();
    await this.applyBalanceDelta(
      this.prisma,
      employeeId,
      leaveTypeId,
      year,
      -days,
      'UTILIZATION',
      'Manual leave deduction'
    );
  }

  // ============================================
  // EMPLOYEE LEAVES
  // ============================================

  protected async applyBalanceDelta(
    tx: any,
    employeeId: string,
    leaveTypeId: string,
    year: number,
    delta: number,
    entryType:
      | 'ACCRUAL'
      | 'CARRY_FORWARD'
      | 'LAPSE'
      | 'ADJUSTMENT'
      | 'UTILIZATION'
      | 'CANCELLATION'
      | 'ENCASHMENT',
    note: string
  ) {
    let balance = await tx.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year },
      },
    });

    if (!balance) {
      const [leaveType, employee, previousYearBalance] = await Promise.all([
        tx.leaveType.findUnique({ where: { id: leaveTypeId } }),
        tx.employee.findUnique({ where: { id: employeeId } }),
        tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId,
              leaveTypeId,
              year: year - 1,
            },
          },
        }),
      ]);

      if (!leaveType || !employee) {
        throw new NotFoundException('Unable to initialize leave balance');
      }

      const gradeEntitlement = await this.resolveGradeLeaveEntitlement(tx, employee, leaveTypeId);
      const annualQuota = Number(gradeEntitlement?.annualQuota ?? leaveType.annualQuota);
      const accrued = this.calculateInitialAccrual(
        leaveType,
        annualQuota,
        gradeEntitlement?.monthlyAccrual
      );

      let carryForwarded = 0;
      if (leaveType.allowCarryForward && previousYearBalance) {
        const maxCarry = Number(
          gradeEntitlement?.carryForwardLimit ??
            leaveType.maxCarryForwardDays ??
            previousYearBalance.currentBalance
        );
        carryForwarded = Number(
          Math.max(0, Math.min(Number(previousYearBalance.currentBalance), maxCarry)).toFixed(2)
        );
      }

      try {
        balance = await tx.leaveBalance.create({
          data: {
            employeeId,
            leaveTypeId,
            year,
            openingBalance: 0,
            accrued,
            carryForwarded,
            currentBalance: Number((accrued + carryForwarded).toFixed(2)),
          },
        });
      } catch (error) {
        // Same first-touch race as getOrCreateBalance (CWE-362): on a P2002 unique
        // violation re-read the row the concurrent writer created and continue with
        // the delta against it rather than failing the transaction with a 500.
        if (this.isUniqueConstraintError(error)) {
          balance = await tx.leaveBalance.findUnique({
            where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
          });
        }
        if (!balance) {
          throw error;
        }
      }
    }

    const used = Number(balance.used);
    const adjusted = Number(balance.adjusted);
    const accrued = Number(balance.accrued);
    const lapsed = Number(balance.lapsed);
    const encashed = Number(balance.encashed);
    const carryForwarded = Number(balance.carryForwarded);
    const currentBalance = Number(balance.currentBalance);

    const absDelta = Math.abs(delta);
    let nextUsed = used;
    let nextAdjusted = adjusted;
    let nextAccrued = accrued;
    let nextLapsed = lapsed;
    let nextEncashed = encashed;
    let nextCarryForwarded = carryForwarded;

    switch (entryType) {
      case 'UTILIZATION':
        nextUsed = used + absDelta;
        break;
      case 'CANCELLATION':
        nextUsed = Math.max(0, used - absDelta);
        break;
      case 'ACCRUAL':
        nextAccrued = accrued + absDelta;
        break;
      case 'CARRY_FORWARD':
        nextCarryForwarded = carryForwarded + absDelta;
        break;
      case 'LAPSE':
        nextLapsed = lapsed + absDelta;
        break;
      case 'ENCASHMENT':
        nextEncashed = encashed + absDelta;
        break;
      case 'ADJUSTMENT':
        nextAdjusted = adjusted + delta;
        break;
      default:
        break;
    }

    const nextCurrentBalance = Number((currentBalance + delta).toFixed(2));

    // Non-negative invariant: a consuming entry (leave utilization or encashment)
    // must never drive the balance below zero unless the leave type explicitly
    // permits a negative balance (and only within its configured floor). This
    // makes the check-then-write races fail safe instead of silently producing a
    // negative balance.
    if ((entryType === 'UTILIZATION' || entryType === 'ENCASHMENT') && nextCurrentBalance < 0) {
      const leaveType = await tx.leaveType.findUnique({
        where: { id: leaveTypeId },
        select: { allowNegativeBalance: true, maxNegativeDays: true },
      });
      const allowNegative = entryType === 'UTILIZATION' && leaveType?.allowNegativeBalance === true;
      const maxNegative = allowNegative ? Number(leaveType?.maxNegativeDays ?? 0) : 0;
      if (!allowNegative || nextCurrentBalance < -maxNegative) {
        throw new BadRequestException(
          `Insufficient leave balance. Available: ${currentBalance}, Requested: ${absDelta}`
        );
      }
    }

    const updated = await tx.leaveBalance.update({
      where: { id: balance.id },
      data: {
        used: nextUsed,
        adjusted: nextAdjusted,
        accrued: nextAccrued,
        lapsed: nextLapsed,
        encashed: nextEncashed,
        carryForwarded: nextCarryForwarded,
        currentBalance: nextCurrentBalance,
      },
    });

    await tx.leaveBalanceLedger.create({
      data: {
        leaveBalanceId: balance.id,
        employeeId,
        leaveTypeId,
        year,
        entryType,
        days: absDelta,
        note,
        metadata: { delta },
      },
    });

    return updated;
  }

  /**
   * Approval notice to the employee, the covering employee (if any) and the approver who
   * acted (none for auto-approval). Nobody else: no department colleagues, and no extra
   * recipients from the company's notification rules (PAYLOAD_ONLY). Each person gets
   * their own email.
   */
  protected async sendLeaveNotifications(
    leaveRequestId: string,
    subject: string,
    message: string,
    approver?: { id: string; workEmail?: string | null; mobileWork?: string | null } | null
  ) {
    const leaveRequest = await this.prisma.leaveRequest.findUnique({
      where: { id: leaveRequestId },
      include: {
        employee: true,
        coveringEmployee: true,
        leaveType: { select: { name: true } },
      },
    });
    if (!leaveRequest) return;

    const approverContact = approver && approver.id !== leaveRequest.employeeId ? approver : null;

    const emailRecipients = [
      leaveRequest.employee.workEmail,
      leaveRequest.coveringEmployee?.workEmail,
      approverContact?.workEmail,
    ].filter((value): value is string => Boolean(value));

    const smsRecipients = [
      leaveRequest.employee.mobileWork,
      leaveRequest.coveringEmployee?.mobileWork,
      approverContact?.mobileWork,
    ].filter((value): value is string => Boolean(value));

    const employeeName = `${leaveRequest.employee.firstName || ''} ${leaveRequest.employee.lastName || ''}`.trim();
    let companyName = 'HRMS';
    if (leaveRequest.employee.companyId && this.prisma.company?.findUnique) {
      const company = await this.prisma.company.findUnique({
        where: { id: leaveRequest.employee.companyId },
        select: { name: true },
      });
      if (company?.name) companyName = company.name;
    }
    const approverName = approver
      ? `${(approver as { firstName?: string }).firstName || ''} ${(approver as { lastName?: string }).lastName || ''}`.trim() ||
        'HR'
      : 'HR';

    await this.notificationsService.sendSystemNotification({
      subject,
      message,
      emailRecipients,
      smsRecipients,
      companyId: leaveRequest.employee.companyId,
      recipientPolicy: 'PAYLOAD_ONLY',
      emailTemplate: 'leave-approval',
      templateVariables: {
        employeeName: employeeName || 'Employee',
        leaveType: leaveRequest.leaveType?.name || 'Leave',
        startDate: leaveRequest.fromDate,
        endDate: leaveRequest.toDate,
        numberOfDays: String(leaveRequest.totalDays ?? ''),
        approverName,
        approverComments: leaveRequest.approverComments || '',
        companyName,
        year: new Date().getFullYear(),
      },
      context: {
        module: 'leaves',
        leaveRequestId,
      },
    });
  }

  protected async weeklyOffDays(employeeId?: string): Promise<string[] | undefined> {
    if (!employeeId) return undefined;
    const assignment = await this.prisma.employeeShift.findFirst({
      where: {
        employeeId,
        isActive: true,
      },
      select: { shift: { select: { weekendRule: true } } },
    });
    const rule = assignment?.shift?.weekendRule;
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return undefined;
    const days = (rule as { days?: unknown }).days;
    return Array.isArray(days) ? days.filter((day): day is string => typeof day === 'string') : undefined;
  }

  protected async calculateLeaveDays(
    fromDate: Date,
    toDate: Date,
    companyId: string,
    locationId: string | null,
    isHalfDayOrOptions: boolean | LeaveDurationOptions,
    employeeId?: string
  ): Promise<number> {
    const options: LeaveDurationOptions =
      typeof isHalfDayOrOptions === 'boolean'
        ? { isHalfDay: isHalfDayOrOptions }
        : isHalfDayOrOptions;

    if (options.isHalfDay) {
      return 0.5;
    }

    if (options.isQuarterDay) {
      return 0.25;
    }

    if (options.isHourly) {
      const hours = options.hours ?? 0;
      if (hours <= 0) {
        throw new BadRequestException('hours must be provided for hourly leave.');
      }
      return Number((hours / 8).toFixed(2));
    }

    // Get holidays in the date range
    const holidays = await this.prisma.holiday.findMany({
      where: {
        companyId,
        date: { gte: fromDate, lte: toDate },
        OR: [
          { locationId: null }, // Company-wide holidays
          { locationId: locationId ?? undefined }, // Location-specific
        ],
        isActive: true,
      },
    });

    const holidayDates = new Set(holidays.map(h => h.date.toISOString().split('T')[0]));

    const weekendDays = await this.weeklyOffDays(employeeId);
    let count = 0;
    const currentDate = new Date(fromDate);

    while (currentDate <= toDate) {
      const dateStr = currentDate.toISOString().split('T')[0];
      const isWeekend = isWeeklyOff(currentDate, weekendDays);
      const isHoliday = holidayDates.has(dateStr);

      if (options.applySandwichRule || options.includeWeeklyOff) {
        if (!isHoliday) {
          count++;
        }
      } else if (!isWeekend && !isHoliday) {
        count++;
      }

      currentDate.setDate(currentDate.getDate() + 1);
    }

    return count;
  }

  // ============================================
  // POST-APPROVAL ATTENDANCE MARKING
  // ============================================

  /** Marker stored in Attendance.remarks to identify rows auto-created from approved leave. */
  protected readonly autoLeaveAttendanceMarker = '[auto-leave]';

  /**
   * Builds the attendance-marking plan for an approved leave: which working dates to mark
   * and with what status. Mirrors calculateLeaveDays() date enumeration (weekends + company/
   * location holidays excluded). Hourly/quarter-day leave keeps the employee present for the
   * majority of the day, so no leave-status attendance row is written.
   */
  protected async resolveLeaveAttendancePlan(leave: {
    fromDate: Date;
    toDate: Date;
    isHalfDay: boolean;
    isQuarterDay: boolean;
    isHourly: boolean;
    companyId: string;
    locationId: string | null;
    employeeId: string;
  }): Promise<{ status: AttendanceStatus; dates: Date[] } | null> {
    if (leave.isHourly || leave.isQuarterDay) {
      return null;
    }

    const status: AttendanceStatus = leave.isHalfDay
      ? AttendanceStatus.HALF_DAY
      : AttendanceStatus.ON_LEAVE;

    const holidays = await this.prisma.holiday.findMany({
      where: {
        companyId: leave.companyId,
        date: { gte: leave.fromDate, lte: leave.toDate },
        OR: [{ locationId: null }, { locationId: leave.locationId ?? undefined }],
        isActive: true,
      },
      select: { date: true },
    });
    const holidaySet = new Set(holidays.map(h => h.date.toISOString().split('T')[0]));

    const weekendDays = await this.weeklyOffDays(leave.employeeId);
    const dates: Date[] = [];
    const currentDate = new Date(leave.fromDate);
    while (currentDate <= leave.toDate) {
      const dateStr = currentDate.toISOString().split('T')[0];
      const isWeekend = isWeeklyOff(currentDate, weekendDays);
      if (!isWeekend && !holidaySet.has(dateStr)) {
        dates.push(new Date(currentDate));
      }
      currentDate.setDate(currentDate.getDate() + 1);
    }

    return { status, dates };
  }

  /**
   * Marks attendance (ON_LEAVE / HALF_DAY) for the working dates of an APPROVED leave so that
   * attendance summaries and absenteeism reports reflect leave. Idempotent: never overwrites a
   * real check-in (checkInTime present) and is safe to re-run. No-op for non-approved leaves.
   */
  async syncLeaveAttendance(leaveRequestId: string): Promise<void> {
    const leave = await this.prisma.leaveRequest.findUnique({
      where: { id: leaveRequestId },
      select: {
        id: true,
        employeeId: true,
        fromDate: true,
        toDate: true,
        isHalfDay: true,
        isQuarterDay: true,
        isHourly: true,
        status: true,
        employee: { select: { companyId: true, locationId: true } },
      },
    });

    if (!leave || leave.status !== LeaveStatus.APPROVED || !leave.employee) {
      return;
    }

    const plan = await this.resolveLeaveAttendancePlan({
      fromDate: leave.fromDate,
      toDate: leave.toDate,
      isHalfDay: leave.isHalfDay,
      isQuarterDay: leave.isQuarterDay,
      isHourly: leave.isHourly,
      companyId: leave.employee.companyId,
      locationId: leave.employee.locationId,
      employeeId: leave.employeeId,
    });

    if (!plan || plan.dates.length === 0) {
      return;
    }

    const remarks = `${this.autoLeaveAttendanceMarker}:${leave.id}`;
    const existing = await this.prisma.attendance.findMany({
      where: { employeeId: leave.employeeId, date: { in: plan.dates } },
      select: { id: true, date: true, checkInTime: true },
    });
    const existingByDate = new Map(
      existing.map(row => [row.date.toISOString().split('T')[0], row])
    );

    for (const date of plan.dates) {
      const key = date.toISOString().split('T')[0];
      const row = existingByDate.get(key);
      if (!row) {
        await this.prisma.attendance.create({
          data: { employeeId: leave.employeeId, date, status: plan.status, remarks },
        });
      } else if (!row.checkInTime) {
        // Reflect leave without clobbering a genuine check-in for that day.
        await this.prisma.attendance.update({
          where: { id: row.id },
          data: { status: plan.status, remarks },
        });
      }
    }
  }

  /**
   * Removes attendance rows that were auto-created for a leave (identified by the remarks marker)
   * when that leave is cancelled/withdrawn. Never deletes rows carrying a real check-in.
   */
  async clearLeaveAttendance(leaveRequestId: string): Promise<void> {
    await this.prisma.attendance.deleteMany({
      where: {
        remarks: { contains: `${this.autoLeaveAttendanceMarker}:${leaveRequestId}` },
        checkInTime: null,
      },
    });
  }

  /**
   * Reconciliation safety-net (scheduled): re-syncs every APPROVED leave overlapping the window
   * and removes orphaned auto-leave attendance rows whose source leave is no longer approved.
   */
  async reconcileLeaveAttendance(options?: {
    lookbackDays?: number;
    lookaheadDays?: number;
  }): Promise<{ syncedLeaves: number; clearedRows: number }> {
    const lookbackDays = options?.lookbackDays ?? 3;
    const lookaheadDays = options?.lookaheadDays ?? 60;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const windowStart = new Date(today);
    windowStart.setDate(windowStart.getDate() - lookbackDays);
    const windowEnd = new Date(today);
    windowEnd.setDate(windowEnd.getDate() + lookaheadDays);

    const approvedLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        status: LeaveStatus.APPROVED,
        fromDate: { lte: windowEnd },
        toDate: { gte: windowStart },
      },
      select: { id: true },
    });

    for (const leave of approvedLeaves) {
      await this.syncLeaveAttendance(leave.id);
    }

    const approvedIds = new Set(approvedLeaves.map(leave => leave.id));
    const autoRows = await this.prisma.attendance.findMany({
      where: {
        date: { gte: windowStart, lte: windowEnd },
        remarks: { startsWith: this.autoLeaveAttendanceMarker },
        checkInTime: null,
      },
      select: { id: true, remarks: true },
    });

    const markerPattern = /\[auto-leave\]:([\w-]+)/;
    const orphanIds = autoRows
      .filter(row => {
        const sourceId = markerPattern.exec(row.remarks ?? '')?.[1];
        return !sourceId || !approvedIds.has(sourceId);
      })
      .map(row => row.id);

    let clearedRows = 0;
    if (orphanIds.length > 0) {
      const deleted = await this.prisma.attendance.deleteMany({
        where: { id: { in: orphanIds } },
      });
      clearedRows = deleted.count;
    }

    return { syncedLeaves: approvedLeaves.length, clearedRows };
  }
}
