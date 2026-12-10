import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { ShiftsService } from '../shifts/shifts.service';
import { deriveAttendanceStatus, isWeeklyOff, policyRulesForDate } from './attendance-status.util';

@Injectable()
export class AttendanceProcessingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shifts: ShiftsService
  ) {}

  async assertMonthOpen(companyId: string, date: Date) {
    const lock = await this.prisma.attendanceMonthLock.findUnique({
      where: {
        companyId_year_month: {
          companyId,
          year: date.getUTCFullYear(),
          month: date.getUTCMonth() + 1,
        },
      },
    });
    if (lock && !lock.unlockedAt) {
      throw new BadRequestException('This attendance month is locked. HR can unlock it with a reason.');
    }
  }

  async lockMonth(companyId: string, year: number, month: number, employeeId?: string) {
    return this.prisma.attendanceMonthLock.upsert({
      where: { companyId_year_month: { companyId, year, month } },
      create: { companyId, year, month, lockedByEmployeeId: employeeId },
      update: { lockedAt: new Date(), unlockedAt: null, unlockReason: null, lockedByEmployeeId: employeeId },
    });
  }

  async unlockMonth(companyId: string, year: number, month: number, reason: string) {
    return this.prisma.attendanceMonthLock.update({
      where: { companyId_year_month: { companyId, year, month } },
      data: { unlockedAt: new Date(), unlockReason: reason },
    });
  }

  /**
   * Recompute one employee's day. Safe to run twice: the status is derived from
   * the same punches, leave, holiday, and weekly-off inputs.
   */
  async reprocessDay(employeeId: string, date: Date) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true, locationId: true, departmentId: true },
    });
    if (!employee) {
      throw new BadRequestException('Employee not found');
    }
    await this.assertMonthOpen(employee.companyId, date);

    const [attendance, leave, holiday, onDuty, resolved, policy, company, approvedRegularization] = await Promise.all([
      this.prisma.attendance.findUnique({ where: { employeeId_date: { employeeId, date } } }),
      this.prisma.leaveRequest.findFirst({
        where: {
          employeeId,
          status: 'APPROVED',
          fromDate: { lte: date },
          toDate: { gte: date },
          deletedAt: null,
        },
        select: { id: true },
      }),
      this.prisma.holiday.findFirst({
        where: {
          companyId: employee.companyId,
          date,
          isActive: true,
          OR: [{ locationId: null }, { locationId: employee.locationId }],
        },
        select: { id: true },
      }),
      this.prisma.onDutyRequest.findFirst({
        where: {
          employeeId,
          status: 'APPROVED',
          fromDate: { lte: date },
          toDate: { gte: date },
        },
        select: { id: true },
      }),
      this.shifts.resolveForDate(employeeId, date),
      this.prisma.attendancePolicy.findUnique({ where: { companyId: employee.companyId } }),
      this.prisma.company.findUnique({
        where: { id: employee.companyId },
        select: { workingDays: true },
      }),
      this.prisma.attendanceRegularization.findFirst({
        where: { employeeId, date, status: 'APPROVED' },
        select: { requestedCheckIn: true, requestedCheckOut: true },
      }),
    ]);

    const rules = policyRulesForDate(
      policy?.latePenaltyRules as Parameters<typeof policyRulesForDate>[0],
      date
    );
    const departmentGrace =
      policy?.departmentGraceMinutes &&
      typeof policy.departmentGraceMinutes === 'object' &&
      !Array.isArray(policy.departmentGraceMinutes) &&
      employee.departmentId
        ? Number((policy.departmentGraceMinutes as Record<string, unknown>)[employee.departmentId])
        : NaN;
    const weekendRule = resolved.shift?.weekendRule;
    const shiftWeekend =
      weekendRule && typeof weekendRule === 'object' && !Array.isArray(weekendRule)
        ? ((weekendRule as { days?: string[] }).days ?? undefined)
        : undefined;
    const companyWeekend =
      company?.workingDays && typeof company.workingDays === 'object' && !Array.isArray(company.workingDays)
        ? ((company.workingDays as { weekends?: string[] }).weekends ?? undefined)
        : undefined;
    const weekendDays = shiftWeekend?.length ? shiftWeekend : companyWeekend;
    const weeklyOff =
      resolved.weeklyOff || (resolved.source !== 'override' && isWeeklyOff(date, weekendDays));
    const minimumHours = rules?.minimumHours ?? Number(resolved.shift?.minimumWorkingHours ?? 8);
    const halfDayHours = rules?.halfDayHours ?? resolved.shift?.halfDayMinimumHours;
    const fullDayMinutes = Math.round(Number(minimumHours) * 60);
    if (
      rules?.autoAbsent === false &&
      !attendance?.checkInTime &&
      !leave &&
      !holiday &&
      !weeklyOff &&
      !onDuty
    ) {
      return { employeeId, date, status: attendance?.status ?? 'UNMARKED' };
    }
    const monthStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
    const monthCount = await this.prisma.attendanceRegularization.count({
      where: {
        employeeId,
        date: { gte: monthStart, lte: monthEnd },
        status: 'APPROVED',
      },
    });
    const limit = policy?.regularizationMonthlyLimit ?? null;
    const overLimit =
      limit !== null && monthCount > limit && Boolean(policy?.regularizationAutoRejectBeyondLimit);
    const checkIn = attendance?.checkInTime || (overLimit ? null : approvedRegularization?.requestedCheckIn);
    const checkOut = attendance?.checkOutTime || (overLimit ? null : approvedRegularization?.requestedCheckOut);
    const worked =
      checkIn && checkOut
        ? Math.max(
            0,
            Math.round((checkOut.getTime() - checkIn.getTime()) / 60000) - (attendance?.breakMinutes || 0)
          )
        : null;

    const status = deriveAttendanceStatus({
      hasCheckIn: Boolean(checkIn),
      hasCheckOut: Boolean(checkOut),
      workedMinutes: worked,
      fullDayMinutes,
      halfDayMinutes: halfDayHours ? Math.round(Number(halfDayHours) * 60) : undefined,
      onLeave: Boolean(leave),
      holiday: Boolean(holiday),
      weeklyOff,
      wfh: attendance?.status === 'WFH',
      onDuty: Boolean(onDuty),
      clientVisit: attendance?.status === 'CLIENT_VISIT',
    });

    const graceMinutes = Number.isFinite(departmentGrace)
      ? departmentGrace
      : (rules?.graceMinutes ?? resolved.shift?.gracePeriodMinutes ?? 0);
    const isLateArrival = isLateAgainstShift(checkIn, resolved.shift?.startTime, graceMinutes);
    const saved = attendance
      ? await this.prisma.attendance.update({
          where: { id: attendance.id },
          data: {
            status,
            shiftId: resolved.shift?.id,
            isLateArrival,
            ...(!attendance.checkInTime && checkIn && !overLimit
              ? { checkInTime: checkIn, isRegularized: true }
              : {}),
            ...(!attendance.checkOutTime && checkOut && !overLimit
              ? { checkOutTime: checkOut, isRegularized: true }
              : {}),
          },
        })
      : await this.prisma.attendance.create({
          data: {
            employeeId,
            date,
            status,
            shiftId: resolved.shift?.id,
            isLateArrival,
            remarks: 'attendance-processor',
            ...(checkIn && !overLimit ? { checkInTime: checkIn, isRegularized: true } : {}),
            ...(checkOut && !overLimit ? { checkOutTime: checkOut, isRegularized: true } : {}),
          },
        });

    return { employeeId, date, status: saved.status };
  }

  async storeLopDays(companyId: string, employeeId: string, year: number, month: number) {
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0));
    const rows = await this.prisma.attendance.findMany({
      where: { employeeId, date: { gte: start, lte: end }, status: 'ABSENT' },
      select: { id: true },
    });
    return this.prisma.payrollLopInput.upsert({
      where: {
        employeeId_year_month_source: { employeeId, year, month, source: 'ATTENDANCE' },
      },
      create: {
        companyId,
        employeeId,
        year,
        month,
        lopDays: new Prisma.Decimal(rows.length),
        source: 'ATTENDANCE',
      },
      update: { lopDays: new Prisma.Decimal(rows.length), computedAt: new Date() },
    });
  }
}

function isLateAgainstShift(
  checkIn: Date | null | undefined,
  startTime: string | null | undefined,
  graceMinutes: number
) {
  if (!checkIn || !startTime || !/^\d{2}:\d{2}$/.test(startTime)) return false;
  const [hour, minute] = startTime.split(':').map(Number);
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(checkIn);
  const seenHour = Number(clock.find(part => part.type === 'hour')?.value);
  const seenMinute = Number(clock.find(part => part.type === 'minute')?.value);
  return seenHour * 60 + seenMinute > hour * 60 + minute + graceMinutes;
}
