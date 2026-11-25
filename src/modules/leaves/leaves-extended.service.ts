import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../common/prisma';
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
  CompOffStatus,
  LeaveStatus,
  MaritalStatus,
  Prisma,
  WebhookEventType,
} from '@prisma/client';
import { getRequiredBooleanEnv, getRequiredNumberEnv } from '../../config/env.util';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  resolveScopedCompanyId,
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
}

import { LeavesCoreService } from './leaves-core.service';

@Injectable()
export abstract class LeavesExtendedService extends LeavesCoreService {
  async getMyLeaves(employeeId: string, status?: LeaveStatus) {
    return this.prisma.leaveRequest.findMany({
      where: {
        employeeId,
        ...(status ? { status } : {}),
      },
      include: {
        leaveType: true,
        approver: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getEmployeeLeaves(employeeId: string, status?: LeaveStatus, user?: AuthenticatedUser) {
    // LeaveRequest has no companyId column and is not auto-scoped by the tenant
    // middleware, so a by-id read of another employee's history would otherwise
    // cross tenants. Resolve the actor's scope and assert the target employee
    // shares it (super-admins — scope null — bypass).
    const scope = resolveTenantScopeCompanyId(user);
    const target = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true, reportingManagerId: true },
    });
    if (!target) {
      throw new NotFoundException('Employee record not found');
    }
    assertRecordInTenant(scope, target.companyId);

    if (this.authorization && user) {
      await this.authorization.assertPermission(user, 'leave.request.read', {
        employeeId,
        companyId: target.companyId,
      });
    }

    // A plain MANAGER (not HR/super-admin) may only read direct reports' history.
    const roleCode = String(user?.role?.code ?? '')
      .trim()
      .toUpperCase();
    const isPrivileged = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(roleCode);
    if (!isPrivileged && roleCode === 'MANAGER') {
      const actorEmployee = user?.id
        ? await this.prisma.employee.findFirst({
            where: { userId: user.id },
            select: { id: true },
          })
        : null;
      if (!actorEmployee || target.reportingManagerId !== actorEmployee.id) {
        throw new ForbiddenException('You can only view leave history of your direct reports');
      }
    }

    return this.getMyLeaves(employeeId, status);
  }

  async getPendingApprovals(managerId: string) {
    // Get the manager's employee record
    const managerEmployee = await this.prisma.employee.findFirst({
      where: { userId: managerId },
    });
    if (!managerEmployee) {
      throw new NotFoundException('Manager employee record not found');
    }

    const managerUser = this.prisma.user?.findUnique
      ? await this.prisma.user.findUnique({
          where: { id: managerId },
          include: { role: true },
        })
      : null;
    const roleCode = managerUser?.role?.code ?? '';
    const isHrRole = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(roleCode);

    const rows = isHrRole
      ? await this.prisma.leaveRequest.findMany({
          where: {
            status: 'PENDING',
            employee: { companyId: managerEmployee.companyId },
          },
          include: {
            employee: { select: { firstName: true, lastName: true, employeeCode: true } },
            leaveType: true,
          },
          orderBy: { createdAt: 'asc' },
          take: 100,
        })
      : await this.prisma.leaveRequest.findMany({
          where: {
            status: 'PENDING',
            OR: [
              { employee: { reportingManagerId: managerEmployee.id } },
              { approverId: managerEmployee.id },
            ],
          },
          include: {
            employee: { select: { firstName: true, lastName: true, employeeCode: true } },
            leaveType: true,
          },
          orderBy: { createdAt: 'asc' },
          take: 100,
        });
    return this.attachAvailableDays(rows);
  }

  async forwardLeave(userId: string, leaveId: string, dto: { employeeCode: string; reason: string }) {
    const actor = await this.prisma.employee.findFirst({ where: { userId } });
    if (!actor) throw new NotFoundException('Manager employee record not found');
    const request = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, status: 'PENDING', employee: { companyId: actor.companyId } },
      include: { employee: { select: { reportingManagerId: true } } },
    });
    if (!request) throw new NotFoundException('Leave request not found');
    const actorUser = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    const isHr = ['ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(actorUser?.role?.code || '');
    const canForward =
      isHr || request.employee.reportingManagerId === actor.id || request.approverId === actor.id;
    if (!canForward) throw new ForbiddenException('You cannot forward this leave');
    const target = await this.prisma.employee.findFirst({
      where: { companyId: actor.companyId, employeeCode: dto.employeeCode.trim(), isActive: true },
    });
    if (!target) throw new NotFoundException('Employee not found');
    if (target.id === request.employeeId) {
      throw new BadRequestException('A leave cannot be forwarded to the person who asked for it');
    }
    const prior =
      request.workflowMeta && typeof request.workflowMeta === 'object' && !Array.isArray(request.workflowMeta)
        ? request.workflowMeta
        : {};
    return this.prisma.leaveRequest.update({
      where: { id: leaveId },
      data: {
        approverId: target.id,
        workflowMeta: {
          ...prior,
          forwardedToEmployeeId: target.id,
          forwardedToCode: target.employeeCode,
          forwardReason: dto.reason.trim(),
        },
      },
    });
  }

  async getApprovalHistory(managerId: string, limit = 20) {
    const managerEmployee = await this.prisma.employee.findFirst({
      where: { userId: managerId },
    });
    if (!managerEmployee) {
      throw new NotFoundException('Manager employee record not found');
    }

    // Defence-in-depth: clamp `take` even if a caller bypasses the controller DTO
    // bound. A non-numeric/NaN or out-of-range value falls back to a safe default,
    // and the cap (100) prevents an unbounded result set.
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 100) : 20;

    return this.prisma.leaveRequest.findMany({
      where: {
        approverId: managerEmployee.id,
        status: { in: ['APPROVED', 'REJECTED'] },
      },
      include: {
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
        leaveType: true,
      },
      orderBy: { approvedAt: 'desc' },
      take: safeLimit,
    });
  }

  async cancelLeave(leaveRequestId: string, employeeId: string) {
    const leaveRequest = await this.prisma.leaveRequest.findUnique({
      where: { id: leaveRequestId },
    });
    if (!leaveRequest) {
      throw new NotFoundException('Leave request not found');
    }
    if (leaveRequest.employeeId !== employeeId) {
      throw new ForbiddenException('You can only cancel your own leave requests');
    }
    if (!['PENDING', 'APPROVED'].includes(leaveRequest.status)) {
      throw new BadRequestException('Cannot cancel a leave that is already processed');
    }

    const wasApproved = leaveRequest.status === 'APPROVED';

    // Use transaction to cancel leave and restore balance atomically
    const cancelled = await this.prisma.$transaction(async tx => {
      // Re-check status INSIDE the transaction via a status-guarded transition so
      // two concurrent cancellations cannot both restore the balance (double
      // restore). Only the call that actually flips the row proceeds.
      const transitioned = await tx.leaveRequest.updateMany({
        where: { id: leaveRequestId, status: { in: ['PENDING', 'APPROVED'] } },
        data: { status: 'CANCELLED' },
      });
      if (transitioned.count === 0) {
        throw new BadRequestException('Cannot cancel a leave that is already processed');
      }

      // If it was approved, restore the balance
      if (wasApproved) {
        const year = new Date().getFullYear();
        await this.applyBalanceDelta(
          tx,
          employeeId,
          leaveRequest.leaveTypeId,
          year,
          Number(leaveRequest.totalDays),
          'CANCELLATION',
          'Leave cancelled by employee.'
        );
      }

      // Release any comp-off linked to this leave back to AVAILABLE so it is not lost.
      if (leaveRequest.compOffId) {
        await tx.compOff.update({
          where: { id: leaveRequest.compOffId },
          data: {
            status: CompOffStatus.AVAILABLE,
            utilizedAt: null,
            usedOnLeaveRequests: { disconnect: { id: leaveRequestId } },
          },
        });
      }

      return tx.leaveRequest.findUnique({ where: { id: leaveRequestId } });
    });

    // Remove any attendance rows that were auto-marked from this (previously approved) leave.
    if (wasApproved) {
      try {
        await this.clearLeaveAttendance(leaveRequestId);
      } catch (error) {
        this.logger.warn(
          `Leave attendance clear failed for ${leaveRequestId}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    return cancelled;
  }

  private getLeaveTypeColor(leaveTypeCode?: string | null): string {
    const palette = ['#2563eb', '#16a34a', '#dc2626', '#d97706', '#7c3aed', '#0891b2', '#db2777'];
    const paletteIndex = (leaveTypeCode ?? 'LEAVE')
      .split('')
      .reduce((sum, char) => sum + char.charCodeAt(0), 0);
    return palette[paletteIndex % palette.length];
  }

  private getCalendarRange(query: LeaveCalendarQueryDto | LeaveReportQueryDto) {
    const hasCalendarRangeFields = (
      value: LeaveCalendarQueryDto | LeaveReportQueryDto
    ): value is LeaveCalendarQueryDto => 'startDate' in value || 'endDate' in value;

    const hasReportRangeFields = (
      value: LeaveCalendarQueryDto | LeaveReportQueryDto
    ): value is LeaveReportQueryDto => 'fromDate' in value || 'toDate' in value;

    const defaultYear =
      hasReportRangeFields(query) && query.year ? query.year : new Date().getFullYear();

    let startDate: Date;
    let endDate: Date;

    if (hasCalendarRangeFields(query)) {
      startDate = query.startDate
        ? this.normalizeDate(new Date(query.startDate))
        : this.normalizeDate(new Date(defaultYear, 0, 1));
      endDate = query.endDate
        ? this.normalizeDate(new Date(query.endDate))
        : this.normalizeDate(new Date(defaultYear, 11, 31));
    } else if (hasReportRangeFields(query)) {
      startDate = query.fromDate
        ? this.normalizeDate(new Date(query.fromDate))
        : this.normalizeDate(new Date(defaultYear, 0, 1));
      endDate = query.toDate
        ? this.normalizeDate(new Date(query.toDate))
        : this.normalizeDate(new Date(defaultYear, 11, 31));
    } else {
      startDate = this.normalizeDate(new Date(defaultYear, 0, 1));
      endDate = this.normalizeDate(new Date(defaultYear, 11, 31));
    }

    return { startDate, endDate };
  }

  async getPersonalCalendar(employeeId: string, query: LeaveCalendarQueryDto) {
    const { startDate, endDate } = this.getCalendarRange(query);
    const [leaves, holidays, balances] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId,
          status: { in: ['PENDING', 'APPROVED'] },
          fromDate: { lte: endDate },
          toDate: { gte: startDate },
        },
        include: {
          leaveType: true,
          approver: { select: { firstName: true, lastName: true } },
        },
        orderBy: { fromDate: 'asc' },
      }),
      this.prisma.holiday.findMany({
        where: {
          isActive: true,
          date: { gte: startDate, lte: endDate },
        },
        orderBy: { date: 'asc' },
      }),
      this.getLeaveBalances(employeeId, startDate.getFullYear()),
    ]);

    return {
      range: { startDate, endDate },
      myLeaves: leaves,
      leaveBalances: balances,
      upcomingHolidays: holidays,
      leaveHistory: await this.prisma.leaveRequest.findMany({
        where: { employeeId },
        include: { leaveType: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    };
  }

  async getTeamCalendar(managerEmployeeId: string, query: LeaveCalendarQueryDto) {
    const { startDate, endDate } = this.getCalendarRange(query);
    const directReports = await this.prisma.employee.findMany({
      where: { reportingManagerId: managerEmployeeId, isActive: true },
      select: { id: true, firstName: true, lastName: true, departmentId: true },
    });
    const reporteeIds = directReports.map(report => report.id);
    if (reporteeIds.length === 0) {
      return {
        teamMembers: [],
        leaves: [],
        conflicts: [],
        capacityPlanning: [],
      };
    }

    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId: { in: reporteeIds },
        status: { in: ['PENDING', 'APPROVED'] },
        fromDate: { lte: endDate },
        toDate: { gte: startDate },
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, departmentId: true } },
        leaveType: true,
      },
      orderBy: [{ fromDate: 'asc' }, { employeeId: 'asc' }],
    });

    const conflictsMap = new Map<string, number>();
    for (const leave of leaves) {
      const currentDate = new Date(leave.fromDate);
      while (currentDate <= leave.toDate) {
        const key = currentDate.toISOString().slice(0, 10);
        conflictsMap.set(key, (conflictsMap.get(key) ?? 0) + 1);
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }

    const conflicts = Array.from(conflictsMap.entries())
      .filter(([, count]) => count > 1)
      .map(([date, count]) => ({ date, count }));

    const capacityPlanning = Array.from(conflictsMap.entries()).map(([date, absentCount]) => ({
      date,
      totalTeamMembers: reporteeIds.length,
      absentCount,
      availableCount: Math.max(0, reporteeIds.length - absentCount),
      availabilityPercent:
        reporteeIds.length > 0
          ? Number((((reporteeIds.length - absentCount) / reporteeIds.length) * 100).toFixed(2))
          : 0,
    }));

    const coloredLeaves = leaves.map(leave => ({
      ...leave,
      displayColor: this.getLeaveTypeColor(leave.leaveType?.code),
    }));

    const shifts = await this.prisma.employeeShift.findMany({
      where: { employeeId: { in: reporteeIds }, isActive: true },
      select: { employeeId: true, shift: { select: { weekendRule: true } } },
    });
    const weeklyOffByEmployee = new Map(
      shifts.map(row => {
        const rule = row.shift?.weekendRule;
        const days =
          rule && typeof rule === 'object' && !Array.isArray(rule)
            ? (rule as { days?: unknown }).days
            : undefined;
        const names = Array.isArray(days)
          ? days.filter((day): day is string => typeof day === 'string')
          : ['SATURDAY', 'SUNDAY'];
        return [row.employeeId, names.join(', ')] as const;
      })
    );

    return {
      teamMembers: directReports.map(member => ({
        ...member,
        weeklyOff: weeklyOffByEmployee.get(member.id) || 'SATURDAY, SUNDAY',
      })),
      leaves: coloredLeaves,
      conflicts,
      capacityPlanning,
    };
  }

  async getOrganizationCalendar(query: LeaveCalendarQueryDto, user?: AuthenticatedUser) {
    // Reconcile the caller-supplied companyId against the actor's own tenant:
    // a tenant-bound user always gets their own company (a mismatching explicit
    // companyId is rejected 403); a super-admin may target a specific company.
    const scope = resolveScopedCompanyId(user, query.companyId);
    const companyId = scope ?? query.companyId;
    if (!companyId) {
      throw new BadRequestException('companyId is required for organization calendar');
    }

    const { startDate, endDate } = this.getCalendarRange(query);
    const where: Prisma.LeaveRequestWhereInput = {
      employee: {
        companyId,
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.locationId ? { locationId: query.locationId } : {}),
      },
      status: { in: ['PENDING', 'APPROVED'] },
      fromDate: { lte: endDate },
      toDate: { gte: startDate },
    };

    const [leaves, holidays] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              departmentId: true,
              locationId: true,
            },
          },
          leaveType: true,
        },
      }),
      this.prisma.holiday.findMany({
        where: {
          companyId,
          isActive: true,
          date: { gte: startDate, lte: endDate },
        },
        orderBy: { date: 'asc' },
      }),
    ]);

    const heatMap = new Map<string, number>();
    for (const leave of leaves) {
      const currentDate = new Date(leave.fromDate);
      while (currentDate <= leave.toDate) {
        const key = currentDate.toISOString().slice(0, 10);
        heatMap.set(key, (heatMap.get(key) ?? 0) + 1);
        currentDate.setDate(currentDate.getDate() + 1);
      }
    }

    const coloredLeaves = leaves.map(leave => ({
      ...leave,
      displayColor: this.getLeaveTypeColor(leave.leaveType?.code),
    }));

    return {
      range: { startDate, endDate },
      leaves: coloredLeaves,
      holidays,
      heatMap: Array.from(heatMap.entries()).map(([date, count]) => ({ date, count })),
    };
  }

  private escapeIcalText(value: string): string {
    return value
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  private toIcalDate(date: Date): string {
    const normalized = this.normalizeDate(date);
    const year = normalized.getUTCFullYear();
    const month = String(normalized.getUTCMonth() + 1).padStart(2, '0');
    const day = String(normalized.getUTCDate()).padStart(2, '0');
    return `${year}${month}${day}`;
  }

  async exportCalendar(employeeId: string, query: LeaveCalendarExportDto) {
    const personalCalendar = await this.getPersonalCalendar(employeeId, query);
    const format = query.format ?? 'ICAL';

    if (format === 'JSON') {
      return personalCalendar;
    }

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//HRMS//Leave Calendar//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
    ];

    const nowStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    for (const leave of personalCalendar.myLeaves) {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:leave-${leave.id}@hrms.local`);
      lines.push(`DTSTAMP:${nowStamp}`);
      lines.push(`DTSTART;VALUE=DATE:${this.toIcalDate(new Date(leave.fromDate))}`);
      const endExclusive = new Date(leave.toDate);
      endExclusive.setDate(endExclusive.getDate() + 1);
      lines.push(`DTEND;VALUE=DATE:${this.toIcalDate(endExclusive)}`);
      lines.push(`SUMMARY:${this.escapeIcalText(`${leave.leaveType.name} (${leave.status})`)}`);
      lines.push(`DESCRIPTION:${this.escapeIcalText(leave.reason || 'Leave request')}`);
      lines.push('END:VEVENT');
    }

    for (const holiday of personalCalendar.upcomingHolidays) {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:holiday-${holiday.id}@hrms.local`);
      lines.push(`DTSTAMP:${nowStamp}`);
      lines.push(`DTSTART;VALUE=DATE:${this.toIcalDate(new Date(holiday.date))}`);
      const endExclusive = new Date(holiday.date);
      endExclusive.setDate(endExclusive.getDate() + 1);
      lines.push(`DTEND;VALUE=DATE:${this.toIcalDate(endExclusive)}`);
      lines.push(`SUMMARY:${this.escapeIcalText(`Holiday: ${holiday.name}`)}`);
      lines.push('END:VEVENT');
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  async exportTeamCalendar(managerEmployeeId: string, query: LeaveCalendarExportDto) {
    const teamCalendar = await this.getTeamCalendar(managerEmployeeId, query);
    const format = query.format ?? 'ICAL';

    if (format === 'JSON') {
      return teamCalendar;
    }

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//HRMS//Team Leave Calendar//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
    ];

    const nowStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    for (const leave of teamCalendar.leaves) {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:team-leave-${leave.id}@hrms.local`);
      lines.push(`DTSTAMP:${nowStamp}`);
      lines.push(`DTSTART;VALUE=DATE:${this.toIcalDate(new Date(leave.fromDate))}`);
      const endExclusive = new Date(leave.toDate);
      endExclusive.setDate(endExclusive.getDate() + 1);
      lines.push(`DTEND;VALUE=DATE:${this.toIcalDate(endExclusive)}`);
      const employeeName =
        `${leave.employee?.firstName ?? ''} ${leave.employee?.lastName ?? ''}`.trim();
      lines.push(
        `SUMMARY:${this.escapeIcalText(`${employeeName || 'Employee'} - ${leave.leaveType?.name || 'Leave'} (${leave.status})`)}`
      );
      lines.push(`DESCRIPTION:${this.escapeIcalText(leave.reason || 'Team leave request')}`);
      lines.push('END:VEVENT');
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  async getLeaveBalanceReport(query: LeaveReportQueryDto, user?: AuthenticatedUser) {
    const scope = resolveScopedCompanyId(user, query.companyId);
    const year = query.year ?? new Date().getFullYear();
    const where: Prisma.LeaveBalanceWhereInput = {
      year,
      employee: {
        ...(scope ? { companyId: scope } : {}),
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.locationId ? { locationId: query.locationId } : {}),
      },
      ...(query.leaveTypeId ? { leaveTypeId: query.leaveTypeId } : {}),
    };

    const rows = await this.prisma.leaveBalance.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            departmentId: true,
          },
        },
        leaveType: { select: { id: true, name: true, code: true, isPaid: true } },
      },
      orderBy: [{ employeeId: 'asc' }, { leaveTypeId: 'asc' }],
    });

    return {
      year,
      totalRecords: rows.length,
      rows,
    };
  }

  async getLeaveUtilizationReport(query: LeaveReportQueryDto, user?: AuthenticatedUser) {
    const scope = resolveScopedCompanyId(user, query.companyId);
    const { startDate, endDate } = this.getCalendarRange(query);
    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        status: 'APPROVED',
        fromDate: { lte: endDate },
        toDate: { gte: startDate },
        employee: {
          ...(scope ? { companyId: scope } : {}),
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(query.locationId ? { locationId: query.locationId } : {}),
        },
        ...(query.leaveTypeId ? { leaveTypeId: query.leaveTypeId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        leaveType: { select: { id: true, name: true, code: true } },
      },
    });

    const byEmployee = new Map<
      string,
      { employee: any; totalDays: number; requestCount: number }
    >();
    for (const leave of leaves) {
      const key = leave.employeeId;
      const bucket = byEmployee.get(key) ?? {
        employee: leave.employee,
        totalDays: 0,
        requestCount: 0,
      };
      bucket.totalDays += Number(leave.totalDays);
      bucket.requestCount += 1;
      byEmployee.set(key, bucket);
    }

    return {
      range: { startDate, endDate },
      totalRequests: leaves.length,
      totalDays: leaves.reduce((sum, leave) => sum + Number(leave.totalDays), 0),
      perEmployee: Array.from(byEmployee.values()),
    };
  }

  async getLeaveTrendReport(query: LeaveReportQueryDto, user?: AuthenticatedUser) {
    const scope = resolveScopedCompanyId(user, query.companyId);
    const { startDate, endDate } = this.getCalendarRange(query);
    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        status: 'APPROVED',
        fromDate: { gte: startDate, lte: endDate },
        employee: {
          ...(scope ? { companyId: scope } : {}),
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(query.locationId ? { locationId: query.locationId } : {}),
        },
      },
      select: { fromDate: true, totalDays: true },
    });

    const monthly = new Map<string, { requestCount: number; totalDays: number }>();
    for (const leave of leaves) {
      const key = `${leave.fromDate.getFullYear()}-${String(leave.fromDate.getMonth() + 1).padStart(2, '0')}`;
      const row = monthly.get(key) ?? { requestCount: 0, totalDays: 0 };
      row.requestCount += 1;
      row.totalDays += Number(leave.totalDays);
      monthly.set(key, row);
    }

    return {
      range: { startDate, endDate },
      trend: Array.from(monthly.entries())
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([month, value]) => ({ month, ...value })),
    };
  }

  async getAbsenteeismReport(query: LeaveReportQueryDto, user?: AuthenticatedUser) {
    const scope = resolveScopedCompanyId(user, query.companyId);
    const { startDate, endDate } = this.getCalendarRange(query);
    const attendanceRows = await this.prisma.attendance.findMany({
      where: {
        date: { gte: startDate, lte: endDate },
        status: { in: ['ABSENT', 'ON_LEAVE'] },
        employee: {
          ...(scope ? { companyId: scope } : {}),
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(query.locationId ? { locationId: query.locationId } : {}),
        },
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            departmentId: true,
          },
        },
      },
    });

    const employeeSummary = new Map<
      string,
      { employee: any; absentDays: number; onLeaveDays: number }
    >();
    for (const row of attendanceRows) {
      const key = row.employeeId;
      const bucket = employeeSummary.get(key) ?? {
        employee: row.employee,
        absentDays: 0,
        onLeaveDays: 0,
      };
      if (row.status === 'ABSENT') {
        bucket.absentDays += 1;
      } else if (row.status === 'ON_LEAVE') {
        bucket.onLeaveDays += 1;
      }
      employeeSummary.set(key, bucket);
    }

    return {
      range: { startDate, endDate },
      totalRecords: attendanceRows.length,
      perEmployee: Array.from(employeeSummary.values()),
    };
  }

  async getLeaveLiabilityReport(query: LeaveReportQueryDto, user?: AuthenticatedUser) {
    const scope = resolveScopedCompanyId(user, query.companyId);
    const year = query.year ?? new Date().getFullYear();
    const balances = await this.prisma.leaveBalance.findMany({
      where: {
        year,
        employee: {
          ...(scope ? { companyId: scope } : {}),
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(query.locationId ? { locationId: query.locationId } : {}),
        },
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        leaveType: {
          select: {
            id: true,
            name: true,
            code: true,
            encashmentRatePerDay: true,
            allowEncashment: true,
          },
        },
      },
    });

    const rows = balances.map(balance => {
      const rate = Number(balance.leaveType.encashmentRatePerDay ?? 0);
      const liabilityAmount = Number((Number(balance.currentBalance) * rate).toFixed(2));
      return {
        employee: balance.employee,
        leaveType: balance.leaveType,
        currentBalance: Number(balance.currentBalance),
        encashmentRatePerDay: rate,
        liabilityAmount,
      };
    });

    return {
      year,
      totalLiabilityAmount: rows.reduce((sum, row) => sum + row.liabilityAmount, 0),
      rows,
    };
  }

  async getLeaveEncashmentReport(query: LeaveReportQueryDto, user?: AuthenticatedUser) {
    const scope = resolveScopedCompanyId(user, query.companyId);
    const year = query.year ?? new Date().getFullYear();
    const rows = await this.prisma.leaveEncashment.findMany({
      where: {
        year,
        employee: {
          ...(scope ? { companyId: scope } : {}),
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(query.locationId ? { locationId: query.locationId } : {}),
        },
        ...(query.leaveTypeId ? { leaveTypeId: query.leaveTypeId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        leaveType: { select: { id: true, name: true, code: true } },
        approvedBy: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { requestedAt: 'desc' },
    });

    return {
      year,
      totalPayout: rows.reduce((sum, row) => sum + Number(row.payoutAmount), 0),
      rows,
    };
  }

  async getDepartmentLeaveAnalysisReport(query: LeaveReportQueryDto, user?: AuthenticatedUser) {
    const scope = resolveScopedCompanyId(user, query.companyId);
    const { startDate, endDate } = this.getCalendarRange(query);
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        status: 'APPROVED',
        fromDate: { gte: startDate, lte: endDate },
        employee: {
          ...(scope ? { companyId: scope } : {}),
          ...(query.locationId ? { locationId: query.locationId } : {}),
        },
      },
      include: {
        employee: {
          include: {
            department: { select: { id: true, name: true } },
          },
        },
      },
    });

    const byDepartment = new Map<
      string,
      {
        departmentId: string | null;
        departmentName: string;
        totalDays: number;
        requestCount: number;
      }
    >();
    for (const row of rows) {
      const departmentId = row.employee.departmentId ?? 'UNASSIGNED';
      const departmentName = row.employee.department?.name ?? 'Unassigned';
      const bucket = byDepartment.get(departmentId) ?? {
        departmentId: row.employee.departmentId,
        departmentName,
        totalDays: 0,
        requestCount: 0,
      };
      bucket.totalDays += Number(row.totalDays);
      bucket.requestCount += 1;
      byDepartment.set(departmentId, bucket);
    }

    return {
      range: { startDate, endDate },
      rows: Array.from(byDepartment.values()),
    };
  }

  async getApprovalTatReport(query: LeaveReportQueryDto, user?: AuthenticatedUser) {
    const scope = resolveScopedCompanyId(user, query.companyId);
    const { startDate, endDate } = this.getCalendarRange(query);
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        status: { in: ['APPROVED', 'REJECTED'] },
        createdAt: { gte: startDate, lte: endDate },
        employee: {
          ...(scope ? { companyId: scope } : {}),
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(query.locationId ? { locationId: query.locationId } : {}),
        },
      },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        approver: { select: { id: true, firstName: true, lastName: true } },
        leaveType: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const withTat = rows.map(row => {
      const approvedAt = row.approvedAt ?? row.updatedAt;
      const tatHours = Number(
        ((approvedAt.getTime() - row.createdAt.getTime()) / (1000 * 60 * 60)).toFixed(2)
      );
      return {
        ...row,
        tatHours,
      };
    });

    const avgTatHours =
      withTat.length > 0
        ? Number((withTat.reduce((sum, row) => sum + row.tatHours, 0) / withTat.length).toFixed(2))
        : 0;

    return {
      range: { startDate, endDate },
      averageTatHours: avgTatHours,
      rows: withTat,
    };
  }

  async processLeaveAccruals(dto: ProcessLeaveAccrualDto) {
    const today = new Date();
    const targetMonth = dto.month ?? today.getMonth() + 1;
    const targetYear = dto.year ?? today.getFullYear();

    const leaveTypes = await this.prisma.leaveType.findMany({
      where: {
        isActive: true,
        ...(dto.companyId ? { companyId: dto.companyId } : {}),
      },
    });

    // Stream employees in bounded pages and process each page with bounded
    // concurrency instead of one fully-sequential O(employees x types) walk. This
    // caps peak memory (we never load every employee at once) and overlaps DB
    // round-trips. NOTE: this reduces wall-time and footprint but does not replace
    // the per-employee transaction with a single bulk insert / grouped ledger write
    // — a deeper queue/worker + createMany redesign is out of this module's scope.
    const pageSize = 200;
    const concurrency = 10;

    const accrualForEmployee = async (employee: {
      id: string;
      dateOfJoining: Date | null;
      leaveType: (typeof leaveTypes)[number];
    }): Promise<boolean> => {
      const { leaveType } = employee;
      let accrualDays = 0;
      const annualQuota = Number(leaveType.annualQuota);
      if (leaveType.accrualMethod === 'MONTHLY') {
        accrualDays = Number((annualQuota / 12).toFixed(2));
      } else if (leaveType.accrualMethod === 'QUARTERLY') {
        if ([3, 6, 9, 12].includes(targetMonth)) {
          accrualDays = Number((annualQuota / 4).toFixed(2));
        }
      } else if (leaveType.accrualMethod === 'YEARLY') {
        if (targetMonth === 1) {
          accrualDays = annualQuota;
        }
      } else if (leaveType.accrualMethod === 'FRONT_LOADED') {
        if (targetMonth === 1) {
          const existing = await this.getOrCreateBalance(employee.id, leaveType.id, targetYear);
          const requiredTopUp = annualQuota - Number(existing.accrued);
          accrualDays = requiredTopUp > 0 ? Number(requiredTopUp.toFixed(2)) : 0;
        }
      }

      if (
        leaveType.tenureAccrualRules &&
        Array.isArray(leaveType.tenureAccrualRules) &&
        employee.dateOfJoining
      ) {
        const tenureMonths =
          (targetYear - employee.dateOfJoining.getFullYear()) * 12 +
          (targetMonth - (employee.dateOfJoining.getMonth() + 1));
        const matchingRule = (
          leaveType.tenureAccrualRules as Array<{ minMonths?: number; accrualPerPeriod?: number }>
        )
          .filter(rule => Number(rule.minMonths ?? 0) <= tenureMonths)
          .sort((a, b) => Number(b.minMonths ?? 0) - Number(a.minMonths ?? 0))[0];
        if (matchingRule?.accrualPerPeriod !== undefined) {
          accrualDays = Number(matchingRule.accrualPerPeriod);
        }
      }

      if (accrualDays <= 0) return false;

      await this.prisma.$transaction(async tx => {
        const balance = await tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: employee.id,
              leaveTypeId: leaveType.id,
              year: targetYear,
            },
          },
        });
        const currentAccrued = Number(balance?.accrued ?? 0);
        const cap = Number(leaveType.accrualCap ?? 0);
        let effectiveAccrual = accrualDays;
        if (cap > 0) {
          effectiveAccrual = Math.max(0, Math.min(accrualDays, cap - currentAccrued));
        }
        if (effectiveAccrual <= 0) return;

        await this.applyBalanceDelta(
          tx,
          employee.id,
          leaveType.id,
          targetYear,
          effectiveAccrual,
          'ACCRUAL',
          `Accrual for ${targetYear}-${String(targetMonth).padStart(2, '0')}`
        );
      });
      return true;
    };

    let processed = 0;
    for (const leaveType of leaveTypes) {
      let skip = 0;
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const page = await this.prisma.employee.findMany({
          where: {
            companyId: leaveType.companyId,
            isActive: true,
            employmentStatus: 'ACTIVE',
          },
          select: { id: true, dateOfJoining: true },
          orderBy: { id: 'asc' },
          skip,
          take: pageSize,
        });
        if (!Array.isArray(page) || page.length === 0) {
          break;
        }

        for (let i = 0; i < page.length; i += concurrency) {
          const chunk = page.slice(i, i + concurrency);
          const results = await Promise.all(
            chunk.map(employee => accrualForEmployee({ ...employee, leaveType }))
          );
          processed += results.filter(Boolean).length;
        }

        if (page.length < pageSize) {
          break;
        }
        skip += pageSize;
      }
    }

    return {
      month: targetMonth,
      year: targetYear,
      processed,
    };
  }

  async processCarryForward(dto: ProcessCarryForwardDto) {
    const fromYear = dto.fromYear ?? new Date().getFullYear() - 1;
    const toYear = dto.toYear ?? fromYear + 1;

    if (dto.companyId) {
      const locked = await this.prisma.leaveYearLock.findUnique({
        where: { companyId_year: { companyId: dto.companyId, year: toYear } },
        select: { id: true },
      });
      if (locked) {
        throw new BadRequestException(`Year ${toYear} is locked. Carry-forward will not run.`);
      }
    }

    const leaveTypes = await this.prisma.leaveType.findMany({
      where: {
        isActive: true,
        allowCarryForward: true,
        ...(dto.companyId ? { companyId: dto.companyId } : {}),
      },
    });

    let processed = 0;
    for (const leaveType of leaveTypes) {
      const previousBalances = await this.prisma.leaveBalance.findMany({
        where: {
          leaveTypeId: leaveType.id,
          year: fromYear,
          employee: {
            companyId: leaveType.companyId,
          },
        },
      });

      for (const previous of previousBalances) {
        const previousBalanceValue = Number(previous.currentBalance);
        if (previousBalanceValue <= 0) continue;

        const maxCarry = Number(leaveType.maxCarryForwardDays ?? previousBalanceValue);
        const carryDays = Number(Math.max(0, Math.min(previousBalanceValue, maxCarry)).toFixed(2));
        if (carryDays <= 0) continue;

        // CARRY_FORWARD is a single source of truth. getOrCreateBalance ALSO bakes
        // carry-forward into a freshly created target-year balance (and writes a
        // CARRY_FORWARD ledger row). Adding carryDays on top of that would
        // double-count, and re-running this job would multiply the error.
        //
        // Materialize the target-year balance first. If it did not exist,
        // getOrCreateBalance has now created it WITH carry-forward already applied
        // and a CARRY_FORWARD ledger row written.
        const target = await this.getOrCreateBalance(
          previous.employeeId,
          previous.leaveTypeId,
          toYear
        );

        // The ledger entry is the idempotency key: AFTER materializing the balance,
        // if a CARRY_FORWARD ledger row exists for (employee, leaveType, toYear) —
        // whether baked in by getOrCreateBalance's lazy create OR written by a prior
        // run of this job — the carry-forward is already applied, so skip.
        const alreadyCarried = await this.prisma.leaveBalanceLedger.findFirst({
          where: {
            employeeId: previous.employeeId,
            leaveTypeId: previous.leaveTypeId,
            year: toYear,
            entryType: 'CARRY_FORWARD',
          },
          select: { id: true },
        });
        if (alreadyCarried) {
          // Carry-forward already applied (auto-carried on first touch or a prior
          // run). Idempotent no-op.
          continue;
        }

        const carryForwardExpiresAt =
          leaveType.carryForwardExpiryMonths && leaveType.carryForwardExpiryMonths > 0
            ? (() => {
                const expiry = new Date(toYear, 0, 1);
                expiry.setMonth(expiry.getMonth() + leaveType.carryForwardExpiryMonths);
                return expiry;
              })()
            : undefined;

        const nextCurrentBalance = Number((Number(target.currentBalance) + carryDays).toFixed(2));
        const nextCarryForwarded = Number((Number(target.carryForwarded) + carryDays).toFixed(2));

        await this.prisma.leaveBalance.update({
          where: { id: target.id },
          data: {
            currentBalance: nextCurrentBalance,
            carryForwarded: nextCarryForwarded,
            carryForwardExpiresAt,
          },
        });

        await this.prisma.leaveBalanceLedger.create({
          data: {
            leaveBalanceId: target.id,
            employeeId: target.employeeId,
            leaveTypeId: target.leaveTypeId,
            year: toYear,
            entryType: 'CARRY_FORWARD',
            days: carryDays,
            note: `Carry-forward from ${fromYear}`,
          },
        });

        processed += 1;
      }
    }

    return { fromYear, toYear, processed };
  }

  /**
   * Same carry-forward numbers as the year-end job, without creating balances.
   */
  async previewCarryForward(user: AuthenticatedUser, fromYear?: number, toYear?: number) {
    const companyId = user.employee?.companyId || user.companyId;
    if (!companyId) {
      throw new ForbiddenException('A company is required to preview year-end');
    }
    const sourceYear = fromYear ?? new Date().getFullYear() - 1;
    const targetYear = toYear ?? sourceYear + 1;
    const leaveTypes = await this.prisma.leaveType.findMany({
      where: { isActive: true, allowCarryForward: true, companyId },
      select: { id: true, name: true, code: true, maxCarryForwardDays: true },
    });
    const typeIds = leaveTypes.map(leaveType => leaveType.id);
    if (typeIds.length === 0) {
      return { fromYear: sourceYear, toYear: targetYear, rows: [] };
    }
    const [balances, carried] = await Promise.all([
      this.prisma.leaveBalance.findMany({
        where: { leaveTypeId: { in: typeIds }, year: sourceYear, employee: { companyId } },
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        },
      }),
      this.prisma.leaveBalanceLedger.findMany({
        where: { leaveTypeId: { in: typeIds }, year: targetYear, entryType: 'CARRY_FORWARD' },
        select: { employeeId: true, leaveTypeId: true },
      }),
    ]);
    const carriedKeys = new Set(carried.map(row => `${row.employeeId}:${row.leaveTypeId}`));
    const typeById = new Map(leaveTypes.map(leaveType => [leaveType.id, leaveType]));
    const rows = balances.flatMap(previous => {
      const leaveType = typeById.get(previous.leaveTypeId);
      if (!leaveType) return [];
      const closingDays = Number(previous.currentBalance);
      const maxCarry = Number(leaveType.maxCarryForwardDays ?? closingDays);
      const carryDays = Number(Math.max(0, Math.min(closingDays, maxCarry)).toFixed(2));
      const alreadyCarried = carriedKeys.has(`${previous.employeeId}:${previous.leaveTypeId}`);
      if (carryDays <= 0 && !alreadyCarried) return [];
      return [
        {
          employeeId: previous.employee.id,
          employeeName: `${previous.employee.firstName} ${previous.employee.lastName}`,
          employeeCode: previous.employee.employeeCode,
          leaveType: leaveType.name,
          leaveTypeCode: leaveType.code,
          closingDays,
          carryDays,
          alreadyCarried,
        },
      ];
    });
    return { fromYear: sourceYear, toYear: targetYear, rows };
  }

  async listLeaveSchemes(user: AuthenticatedUser) {
    const companyId = this.companyOf(user);
    return this.prisma.leaveScheme.findMany({
      where: { companyId, isActive: true },
      orderBy: { name: 'asc' },
      include: {
        types: { include: { leaveType: { select: { id: true, name: true, code: true } } } },
        assignments: {
          include: {
            department: { select: { id: true, name: true } },
            grade: { select: { id: true, name: true } },
            employee: { select: { id: true, firstName: true, lastName: true } },
          },
        },
      },
    });
  }

  async createLeaveScheme(
    user: AuthenticatedUser,
    dto: { name: string; code: string; description?: string }
  ) {
    const companyId = this.companyOf(user);
    return this.prisma.leaveScheme.create({
      data: {
        companyId,
        name: dto.name.trim(),
        code: dto.code.trim().toUpperCase(),
        description: dto.description?.trim() || null,
      },
    });
  }

  async addLeaveSchemeType(user: AuthenticatedUser, schemeId: string, leaveTypeId: string) {
    const companyId = this.companyOf(user);
    const scheme = await this.prisma.leaveScheme.findFirst({
      where: { id: schemeId, companyId },
      select: { id: true },
    });
    if (!scheme) throw new NotFoundException('Leave scheme not found');
    const leaveType = await this.prisma.leaveType.findFirst({
      where: { id: leaveTypeId, companyId },
      select: { id: true },
    });
    if (!leaveType) throw new NotFoundException('Leave type not found');
    return this.prisma.leaveSchemeType.upsert({
      where: { schemeId_leaveTypeId: { schemeId, leaveTypeId } },
      create: { companyId, schemeId, leaveTypeId },
      update: {},
    });
  }

  async assignLeaveScheme(
    user: AuthenticatedUser,
    schemeId: string,
    dto: { departmentId?: string; gradeId?: string; employeeId?: string }
  ) {
    const companyId = this.companyOf(user);
    const targets = [dto.departmentId, dto.gradeId, dto.employeeId].filter(Boolean);
    if (targets.length !== 1) {
      throw new BadRequestException('Choose one department, grade, or person');
    }
    const scheme = await this.prisma.leaveScheme.findFirst({
      where: { id: schemeId, companyId },
      select: { id: true },
    });
    if (!scheme) throw new NotFoundException('Leave scheme not found');
    if (dto.departmentId) {
      const department = await this.prisma.department.findFirst({
        where: { id: dto.departmentId, companyId },
        select: { id: true },
      });
      if (!department) throw new NotFoundException('Department not found');
    }
    if (dto.gradeId) {
      const grade = await this.prisma.grade.findFirst({
        where: { id: dto.gradeId, companyId },
        select: { id: true },
      });
      if (!grade) throw new NotFoundException('Grade not found');
    }
    if (dto.employeeId) {
      const employee = await this.prisma.employee.findFirst({
        where: { id: dto.employeeId, companyId },
        select: { id: true },
      });
      if (!employee) throw new NotFoundException('Employee not found');
    }
    return this.prisma.leaveSchemeAssignment.create({
      data: {
        companyId,
        schemeId,
        departmentId: dto.departmentId,
        gradeId: dto.gradeId,
        employeeId: dto.employeeId,
      },
    });
  }

  async grantLeaveDays(
    user: AuthenticatedUser,
    dto: { employeeId: string; leaveTypeId: string; year: number; days: number; reason: string }
  ) {
    const reason = dto.reason.trim();
    if (reason.length < 10) {
      throw new BadRequestException('A reason of at least 10 characters is required');
    }
    if (!Number.isFinite(dto.days) || dto.days === 0 || Math.abs(dto.days) > 30) {
      throw new BadRequestException('Grant days must be between -30 and 30, and not zero');
    }
    const companyId = this.companyOf(user);
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, companyId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const leaveType = await this.prisma.leaveType.findFirst({
      where: { id: dto.leaveTypeId, companyId },
      select: { id: true },
    });
    if (!leaveType) throw new NotFoundException('Leave type not found');
    return this.prisma.$transaction(tx =>
      this.applyBalanceDelta(tx, employee.id, leaveType.id, dto.year, dto.days, 'ADJUSTMENT', reason)
    );
  }

  async getLeaveYearLock(user: AuthenticatedUser, year: number) {
    const companyId = this.companyOf(user);
    const lock = await this.prisma.leaveYearLock.findUnique({
      where: { companyId_year: { companyId, year } },
      select: { year: true, lockedAt: true },
    });
    return { year, locked: Boolean(lock), lockedAt: lock?.lockedAt ?? null };
  }

  async lockLeaveYear(user: AuthenticatedUser, year: number) {
    const companyId = this.companyOf(user);
    const actor = user.id
      ? await this.prisma.employee.findFirst({
          where: { userId: user.id, companyId },
          select: { id: true },
        })
      : null;
    return this.prisma.leaveYearLock.upsert({
      where: { companyId_year: { companyId, year } },
      create: { companyId, year, lockedByEmployeeId: actor?.id },
      update: {},
      select: { year: true, lockedAt: true },
    });
  }

  private async attachAvailableDays<T extends { employeeId: string; leaveTypeId: string; fromDate: Date }>(
    rows: T[]
  ) {
    if (rows.length === 0) return rows;
    const balances = await this.prisma.leaveBalance.findMany({
      where: {
        OR: rows.map(row => ({
          employeeId: row.employeeId,
          leaveTypeId: row.leaveTypeId,
          year: row.fromDate.getUTCFullYear(),
        })),
      },
      select: { employeeId: true, leaveTypeId: true, year: true, currentBalance: true },
    });
    const available = new Map(
      balances.map(row => [
        `${row.employeeId}:${row.leaveTypeId}:${row.year}`,
        Number(row.currentBalance),
      ])
    );
    return rows.map(row => ({
      ...row,
      availableDays:
        available.get(
          `${row.employeeId}:${row.leaveTypeId}:${row.fromDate.getUTCFullYear()}`
        ) ?? null,
    }));
  }

  private companyOf(user: AuthenticatedUser) {
    const companyId = user.employee?.companyId || user.companyId;
    if (!companyId) throw new ForbiddenException('A company is required');
    return companyId;
  }


  async processLeaveLapse(dto: ProcessLeaveLapseDto) {
    const referenceDate = dto.referenceDate
      ? this.normalizeDate(new Date(dto.referenceDate))
      : this.normalizeDate(new Date());

    const balancesToLapse = await this.prisma.leaveBalance.findMany({
      where: {
        carryForwardExpiresAt: { lt: referenceDate },
        currentBalance: { gt: 0 },
        ...(dto.companyId
          ? {
              employee: {
                companyId: dto.companyId,
              },
            }
          : {}),
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, workEmail: true, mobileWork: true },
        },
        leaveType: {
          select: { id: true, name: true },
        },
      },
    });

    let lapsedCount = 0;
    for (const balance of balancesToLapse) {
      const lapsedDays = Number(
        Math.min(Number(balance.currentBalance), Number(balance.carryForwarded)).toFixed(2)
      );
      if (lapsedDays <= 0) continue;

      await this.prisma.$transaction(async tx => {
        await this.applyBalanceDelta(
          tx,
          balance.employeeId,
          balance.leaveTypeId,
          balance.year,
          -lapsedDays,
          'LAPSE',
          `Carry-forward lapsed on ${referenceDate.toISOString().slice(0, 10)}`
        );
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: {
            carryForwarded: Number(
              Math.max(0, Number(balance.carryForwarded) - lapsedDays).toFixed(2)
            ),
          },
        });
      });

      await this.notificationsService.sendSystemNotification({
        subject: `Leave Carry-Forward Lapsed (${balance.leaveType.name})`,
        message: `${lapsedDays} day(s) of carried-forward ${balance.leaveType.name} have lapsed.`,
        emailRecipients: [balance.employee.workEmail].filter((value): value is string =>
          Boolean(value)
        ),
        smsRecipients: [balance.employee.mobileWork].filter((value): value is string =>
          Boolean(value)
        ),
        context: {
          module: 'leaves',
          employeeId: balance.employeeId,
          leaveBalanceId: balance.id,
        },
      });

      lapsedCount += 1;
    }

    return {
      referenceDate,
      lapsedCount,
    };
  }

  async requestLeaveEncashment(employeeId: string, dto: RequestLeaveEncashmentDto) {
    const year = new Date().getFullYear();
    const [leaveType, balance] = await Promise.all([
      this.findLeaveTypeById(dto.leaveTypeId),
      this.getOrCreateBalance(employeeId, dto.leaveTypeId, year),
    ]);

    if (!leaveType.allowEncashment) {
      throw new BadRequestException('Leave encashment is not enabled for this leave type.');
    }

    const requestedDays = Number(dto.days.toFixed(2));
    if (leaveType.maxEncashmentDays && requestedDays > Number(leaveType.maxEncashmentDays)) {
      throw new BadRequestException(
        `Maximum encashment allowed is ${leaveType.maxEncashmentDays} days.`
      );
    }

    // currentBalance is only debited on APPROVAL, so a snapshot check ignores days
    // already committed by in-flight PENDING encashments and PENDING leave requests.
    // Without reserving those (a schema change — out of scope here), reduce the
    // available balance by the sum of in-flight pending consumption so a caller
    // cannot over-commit by stacking requests that each individually pass. Approval
    // remains the authoritative transactional re-check.
    const [pendingEncashments, pendingLeaves] = await Promise.all([
      this.prisma.leaveEncashment.aggregate({
        where: {
          employeeId,
          leaveTypeId: dto.leaveTypeId,
          year,
          status: 'PENDING',
        },
        _sum: { requestedDays: true },
      }),
      this.prisma.leaveRequest.aggregate({
        where: {
          employeeId,
          leaveTypeId: dto.leaveTypeId,
          status: 'PENDING',
        },
        _sum: { totalDays: true },
      }),
    ]);
    const pendingEncashmentDays = Number(pendingEncashments?._sum?.requestedDays ?? 0);
    const pendingLeaveDays = Number(pendingLeaves?._sum?.totalDays ?? 0);
    const availableForEncashment =
      Number(balance.currentBalance) - pendingEncashmentDays - pendingLeaveDays;

    const projectedBalance = availableForEncashment - requestedDays;
    if (projectedBalance < 0) {
      throw new BadRequestException(
        'Insufficient leave balance for encashment after accounting for pending leave and encashment requests.'
      );
    }
    if (
      leaveType.minBalanceAfterEncash !== null &&
      leaveType.minBalanceAfterEncash !== undefined &&
      projectedBalance < Number(leaveType.minBalanceAfterEncash)
    ) {
      throw new BadRequestException(
        `You must retain at least ${leaveType.minBalanceAfterEncash} days after encashment.`
      );
    }

    if (leaveType.maxEncashmentPerYear && leaveType.maxEncashmentPerYear > 0) {
      const existingCount = await this.prisma.leaveEncashment.count({
        where: {
          employeeId,
          leaveTypeId: dto.leaveTypeId,
          year,
          status: { in: ['PENDING', 'APPROVED', 'PAID'] },
        },
      });
      if (existingCount >= leaveType.maxEncashmentPerYear) {
        throw new BadRequestException(
          `Maximum ${leaveType.maxEncashmentPerYear} encashment request(s) allowed per year.`
        );
      }
    }

    const rate = Number(leaveType.encashmentRatePerDay ?? 0);
    if (rate <= 0) {
      throw new BadRequestException('Encashment rate is not configured for this leave type.');
    }
    const payoutAmount = Number((rate * requestedDays).toFixed(2));

    return this.prisma.leaveEncashment.create({
      data: {
        employeeId,
        leaveTypeId: dto.leaveTypeId,
        year,
        requestedDays,
        encashmentRate: rate,
        payoutAmount,
        comments: dto.comments,
      },
      include: {
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
        leaveType: true,
      },
    });
  }

  async getMyEncashments(employeeId: string, year?: number) {
    return this.prisma.leaveEncashment.findMany({
      where: {
        employeeId,
        ...(year ? { year } : {}),
      },
      include: {
        leaveType: true,
        approvedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { requestedAt: 'desc' },
    });
  }

  async getCompanyEncashments(companyId: string, year?: number, user?: AuthenticatedUser) {
    // LeaveEncashment has no companyId column; reconcile the path companyId to the
    // actor's tenant so a tenant user cannot read another company's encashments.
    const scope = resolveScopedCompanyId(user, companyId);
    const effectiveCompanyId = scope ?? companyId;
    return this.prisma.leaveEncashment.findMany({
      where: {
        employee: { companyId: effectiveCompanyId },
        ...(year ? { year } : {}),
      },
      include: {
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
        leaveType: true,
        approvedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { requestedAt: 'desc' },
    });
  }

  async approveLeaveEncashment(
    encashmentId: string,
    approverUserId: string,
    dto: ApproveLeaveEncashmentDto
  ) {
    const [encashment, approverEmployee] = await Promise.all([
      this.prisma.leaveEncashment.findUnique({
        where: { id: encashmentId },
        include: { employee: { select: { companyId: true } }, leaveType: true },
      }),
      this.prisma.employee.findFirst({
        where: { userId: approverUserId },
        include: { user: { include: { role: true } } },
      }),
    ]);

    if (!encashment) {
      throw new NotFoundException('Leave encashment request not found.');
    }
    if (!approverEmployee) {
      throw new ForbiddenException('Approver employee record not found.');
    }
    // Cross-tenant guard: the encashment is fetched by UUID and has no companyId
    // column, so confirm the approver shares the requesting employee's tenant.
    if (approverEmployee.companyId !== encashment.employee.companyId) {
      throw new ForbiddenException('You are not authorized to approve leave encashment.');
    }
    if (encashment.status !== 'PENDING') {
      throw new BadRequestException('This encashment request has already been processed.');
    }

    const approverRoleCode = approverEmployee.user?.role?.code ?? '';
    if (!['HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN'].includes(approverRoleCode)) {
      throw new ForbiddenException('You are not authorized to approve leave encashment.');
    }

    const leaveType = encashment.leaveType;

    if (dto.status === 'REJECTED') {
      return this.prisma.leaveEncashment.update({
        where: { id: encashmentId },
        data: {
          status: 'REJECTED',
          approvedById: approverEmployee.id,
          approvedAt: new Date(),
          comments: dto.comments,
        },
      });
    }

    return this.prisma.$transaction(async tx => {
      // Re-validate sufficiency at approval time inside the transaction: the
      // balance may have been consumed (e.g. by leave) between request and
      // approval, so the request-time check is not authoritative.
      const requestedDays = Number(encashment.requestedDays);
      const balance = await tx.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId: encashment.employeeId,
            leaveTypeId: encashment.leaveTypeId,
            year: encashment.year,
          },
        },
      });
      const currentBalance = balance ? Number(balance.currentBalance) : 0;
      const projectedBalance = Number((currentBalance - requestedDays).toFixed(2));
      if (projectedBalance < 0) {
        throw new BadRequestException('Insufficient leave balance for encashment.');
      }
      const minBalanceAfterEncash =
        leaveType.minBalanceAfterEncash !== null && leaveType.minBalanceAfterEncash !== undefined
          ? Number(leaveType.minBalanceAfterEncash)
          : 0;
      if (projectedBalance < minBalanceAfterEncash) {
        throw new BadRequestException(
          `You must retain at least ${minBalanceAfterEncash} days after encashment.`
        );
      }

      await this.applyBalanceDelta(
        tx,
        encashment.employeeId,
        encashment.leaveTypeId,
        encashment.year,
        -requestedDays,
        'ENCASHMENT',
        'Leave encashment approved.'
      );

      return tx.leaveEncashment.update({
        where: { id: encashmentId },
        data: {
          status: 'APPROVED',
          approvedById: approverEmployee.id,
          approvedAt: new Date(),
          comments: dto.comments,
        },
      });
    });
  }

  async payLeaveEncashment(
    encashmentId: string,
    approverUserId: string,
    dto: PayLeaveEncashmentDto
  ) {
    const [encashment, approverEmployee] = await Promise.all([
      this.prisma.leaveEncashment.findUnique({
        where: { id: encashmentId },
        include: { employee: { select: { companyId: true } } },
      }),
      this.prisma.employee.findFirst({
        where: { userId: approverUserId },
        include: { user: { include: { role: true } } },
      }),
    ]);
    if (!encashment) {
      throw new NotFoundException('Leave encashment request not found.');
    }
    if (!approverEmployee) {
      throw new ForbiddenException('Approver employee record not found.');
    }
    // Cross-tenant guard (encashment fetched by UUID, no companyId column).
    if (approverEmployee.companyId !== encashment.employee.companyId) {
      throw new ForbiddenException('You are not authorized to mark encashment payout.');
    }
    const roleCode = approverEmployee.user?.role?.code ?? '';
    if (!['FINANCE_ADMIN', 'HR_ADMIN', 'SUPER_ADMIN'].includes(roleCode)) {
      throw new ForbiddenException('You are not authorized to mark encashment payout.');
    }
    // Idempotency / single-transition: only an APPROVED request can be paid, and
    // the guarded conditional update makes a repeat call a no-op rather than
    // re-stamping paidAt / appending another payout reference.
    if (encashment.status !== 'APPROVED') {
      throw new BadRequestException('Only approved encashment requests can be marked as paid.');
    }

    const transitioned = await this.prisma.leaveEncashment.updateMany({
      where: { id: encashmentId, status: 'APPROVED' },
      data: {
        status: 'PAID',
        paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
        comments: dto.payoutReference
          ? `${encashment.comments ?? ''}\nPayout Reference: ${dto.payoutReference}`.trim()
          : encashment.comments,
      },
    });

    if (transitioned.count === 0) {
      // Lost the race to another concurrent disbursement.
      throw new BadRequestException('Only approved encashment requests can be marked as paid.');
    }

    return this.prisma.leaveEncashment.findUnique({ where: { id: encashmentId } });
  }

  // ============================================
  // HELPER METHODS
  // ============================================
}
