import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { CalendarFeedType } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { CreateCalendarFeedDto } from './dto';

@Injectable()
export class CalendarFeedsService {
  constructor(private readonly prisma: PrismaService) {}

  // ============================================
  // TOKEN MANAGEMENT (authenticated endpoints)
  // ============================================

  async createFeedToken(employeeId: string, companyId: string, dto: CreateCalendarFeedDto) {
    // Generate a cryptographically random token
    const rawToken = `hrmscal_${randomBytes(32).toString('hex')}`;
    const tokenHash = this.hashToken(rawToken);

    const feedToken = await this.prisma.calendarFeedToken.create({
      data: {
        employeeId,
        companyId,
        tokenHash,
        feedType: dto.feedType,
        label: dto.label,
      },
    });

    // Return the raw token ONLY on creation — it's never stored
    return {
      id: feedToken.id,
      feedType: feedToken.feedType,
      label: feedToken.label,
      token: rawToken,
      feedUrl: `/calendar-feeds/feed.ics?token=${rawToken}`,
      createdAt: feedToken.createdAt,
    };
  }

  async listFeedTokens(employeeId: string) {
    const tokens = await this.prisma.calendarFeedToken.findMany({
      where: { employeeId },
      select: {
        id: true,
        feedType: true,
        label: true,
        isActive: true,
        lastAccessedAt: true,
        accessCount: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return tokens;
  }

  async revokeFeedToken(tokenId: string, employeeId: string) {
    const token = await this.prisma.calendarFeedToken.findUnique({
      where: { id: tokenId },
    });
    if (!token) throw new NotFoundException('Feed token not found');
    if (token.employeeId !== employeeId) {
      throw new ForbiddenException('Not authorized to revoke this token');
    }

    await this.prisma.calendarFeedToken.update({
      where: { id: tokenId },
      data: { isActive: false },
    });
    return { success: true, message: 'Feed token revoked' };
  }

  async deleteFeedToken(tokenId: string, employeeId: string) {
    const token = await this.prisma.calendarFeedToken.findUnique({
      where: { id: tokenId },
    });
    if (!token) throw new NotFoundException('Feed token not found');
    if (token.employeeId !== employeeId) {
      throw new ForbiddenException('Not authorized to delete this token');
    }

    await this.prisma.calendarFeedToken.delete({ where: { id: tokenId } });
    return { success: true, message: 'Feed token deleted' };
  }

  // ============================================
  // PUBLIC FEED ENDPOINT (token-authenticated)
  // ============================================

  async getFeed(rawToken: string): Promise<string> {
    if (!rawToken || !rawToken.startsWith('hrmscal_')) {
      throw new BadRequestException('Invalid feed token');
    }

    const tokenHash = this.hashToken(rawToken);
    const feedToken = await this.prisma.calendarFeedToken.findUnique({
      where: { tokenHash },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            companyId: true,
            reportingManagerId: true,
            locationId: true,
            isActive: true,
          },
        },
      },
    });

    if (!feedToken || !feedToken.isActive) {
      throw new NotFoundException('Feed token not found or revoked');
    }

    if (!feedToken.employee.isActive) {
      throw new ForbiddenException('Employee account is inactive');
    }

    // Update access tracking (fire-and-forget)
    this.prisma.calendarFeedToken
      .update({
        where: { id: feedToken.id },
        data: {
          lastAccessedAt: new Date(),
          accessCount: { increment: 1 },
        },
      })
      .catch(() => {});

    // Generate iCal content based on feed type
    switch (feedToken.feedType) {
      case CalendarFeedType.MY_LEAVES:
        return this.generateMyLeavesIcal(feedToken.employeeId, feedToken.companyId);
      case CalendarFeedType.TEAM_LEAVES:
        return this.generateTeamLeavesIcal(feedToken.employeeId);
      case CalendarFeedType.HOLIDAYS:
        return this.generateHolidaysIcal(feedToken.companyId, feedToken.employee.locationId);
      case CalendarFeedType.SHIFTS:
        return this.generateShiftsIcal(feedToken.employeeId);
      case CalendarFeedType.ALL:
        return this.generateAllIcal(
          feedToken.employeeId,
          feedToken.companyId,
          feedToken.employee.locationId
        );
      default:
        throw new BadRequestException('Unknown feed type');
    }
  }

  // ============================================
  // ICAL GENERATION
  // ============================================

  private async generateMyLeavesIcal(employeeId: string, companyId: string): Promise<string> {
    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);
    const yearEnd = new Date(now.getFullYear(), 11, 31);

    const [leaves, holidays] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId,
          status: { in: ['PENDING', 'APPROVED'] },
          fromDate: { lte: yearEnd },
          toDate: { gte: yearStart },
        },
        include: { leaveType: { select: { name: true } } },
        orderBy: { fromDate: 'asc' },
      }),
      this.prisma.holiday.findMany({
        where: {
          companyId,
          isActive: true,
          date: { gte: yearStart, lte: yearEnd },
        },
        orderBy: { date: 'asc' },
      }),
    ]);

    const lines = this.icalHeader('HRMS - My Leaves & Holidays');
    const stamp = this.nowStamp();

    for (const leave of leaves) {
      lines.push(
        ...this.icalEvent({
          uid: `leave-${leave.id}@hrms`,
          stamp,
          start: new Date(leave.fromDate),
          end: new Date(leave.toDate),
          summary: `${leave.leaveType.name} (${leave.status})`,
          description: leave.reason || 'Leave request',
        })
      );
    }

    for (const holiday of holidays) {
      lines.push(
        ...this.icalEvent({
          uid: `holiday-${holiday.id}@hrms`,
          stamp,
          start: new Date(holiday.date),
          end: new Date(holiday.date),
          summary: `Holiday: ${holiday.name}`,
          description: holiday.description || '',
        })
      );
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  private async generateTeamLeavesIcal(managerEmployeeId: string): Promise<string> {
    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);
    const yearEnd = new Date(now.getFullYear(), 11, 31);

    const directReports = await this.prisma.employee.findMany({
      where: { reportingManagerId: managerEmployeeId, isActive: true },
      select: { id: true },
    });
    const reporteeIds = directReports.map(r => r.id);

    const leaves =
      reporteeIds.length > 0
        ? await this.prisma.leaveRequest.findMany({
            where: {
              employeeId: { in: reporteeIds },
              status: { in: ['PENDING', 'APPROVED'] },
              fromDate: { lte: yearEnd },
              toDate: { gte: yearStart },
            },
            include: {
              employee: { select: { firstName: true, lastName: true } },
              leaveType: { select: { name: true } },
            },
            orderBy: { fromDate: 'asc' },
          })
        : [];

    const lines = this.icalHeader('HRMS - Team Leave Calendar');
    const stamp = this.nowStamp();

    for (const leave of leaves) {
      const name = `${leave.employee.firstName ?? ''} ${leave.employee.lastName ?? ''}`.trim();
      lines.push(
        ...this.icalEvent({
          uid: `team-leave-${leave.id}@hrms`,
          stamp,
          start: new Date(leave.fromDate),
          end: new Date(leave.toDate),
          summary: `${name || 'Employee'} - ${leave.leaveType.name} (${leave.status})`,
          description: leave.reason || 'Team leave',
        })
      );
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  private async generateHolidaysIcal(
    companyId: string,
    locationId: string | null
  ): Promise<string> {
    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);
    const yearEnd = new Date(now.getFullYear(), 11, 31);

    const holidays = await this.prisma.holiday.findMany({
      where: {
        companyId,
        isActive: true,
        date: { gte: yearStart, lte: yearEnd },
        ...(locationId ? { OR: [{ locationId: null }, { locationId }] } : {}),
      },
      orderBy: { date: 'asc' },
    });

    const lines = this.icalHeader('HRMS - Company Holidays');
    const stamp = this.nowStamp();

    for (const holiday of holidays) {
      lines.push(
        ...this.icalEvent({
          uid: `holiday-${holiday.id}@hrms`,
          stamp,
          start: new Date(holiday.date),
          end: new Date(holiday.date),
          summary: `${holiday.isOptional ? '[Optional] ' : ''}${holiday.name}`,
          description: holiday.description || '',
        })
      );
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  private async generateShiftsIcal(employeeId: string): Promise<string> {
    const now = new Date();
    const rangeStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const rangeEnd = new Date(now.getFullYear(), now.getMonth() + 3, 0); // 3 months ahead

    const assignments = await this.prisma.employeeShift.findMany({
      where: {
        employeeId,
        isActive: true,
        effectiveFrom: { lte: rangeEnd },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: rangeStart } }],
      },
      include: {
        shift: {
          select: {
            id: true,
            name: true,
            startTime: true,
            endTime: true,
            isNightShift: true,
          },
        },
      },
    });

    const lines = this.icalHeader('HRMS - My Shift Schedule');
    const stamp = this.nowStamp();

    for (const assignment of assignments) {
      const shift = assignment.shift;
      if (!shift) continue;

      // Generate daily shift events for the effective date range
      const effectiveStart = new Date(
        Math.max(rangeStart.getTime(), new Date(assignment.effectiveFrom).getTime())
      );
      const effectiveEnd = assignment.effectiveTo
        ? new Date(Math.min(rangeEnd.getTime(), new Date(assignment.effectiveTo).getTime()))
        : rangeEnd;

      const workingDays = this.parseWorkingDays(null); // Defaults to Mon-Fri
      const current = new Date(effectiveStart);

      while (current <= effectiveEnd) {
        const dayOfWeek = current.getDay(); // 0=Sun, 6=Sat
        if (workingDays.includes(dayOfWeek)) {
          const dateStr = this.toIcalDate(current);
          lines.push(
            'BEGIN:VEVENT',
            `UID:shift-${shift.id}-${dateStr}@hrms`,
            `DTSTAMP:${stamp}`,
            `DTSTART:${dateStr}T${this.toIcalTime(shift.startTime)}`,
            `DTEND:${dateStr}T${this.toIcalTime(shift.endTime)}`,
            `SUMMARY:${this.escapeIcalText(`Shift: ${shift.name}`)}`,
            `DESCRIPTION:${this.escapeIcalText(`${shift.startTime} - ${shift.endTime}${shift.isNightShift ? ' (Night Shift)' : ''}`)}`,
            'END:VEVENT'
          );
        }
        current.setDate(current.getDate() + 1);
      }
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  private async generateAllIcal(
    employeeId: string,
    companyId: string,
    locationId: string | null
  ): Promise<string> {
    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);
    const yearEnd = new Date(now.getFullYear(), 11, 31);
    const shiftRangeEnd = new Date(now.getFullYear(), now.getMonth() + 3, 0);

    const [leaves, holidays, shiftAssignments] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId,
          status: { in: ['PENDING', 'APPROVED'] },
          fromDate: { lte: yearEnd },
          toDate: { gte: yearStart },
        },
        include: { leaveType: { select: { name: true } } },
        orderBy: { fromDate: 'asc' },
      }),
      this.prisma.holiday.findMany({
        where: {
          companyId,
          isActive: true,
          date: { gte: yearStart, lte: yearEnd },
          ...(locationId ? { OR: [{ locationId: null }, { locationId }] } : {}),
        },
        orderBy: { date: 'asc' },
      }),
      this.prisma.employeeShift.findMany({
        where: {
          employeeId,
          isActive: true,
          effectiveFrom: { lte: shiftRangeEnd },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: yearStart } }],
        },
        include: {
          shift: {
            select: {
              id: true,
              name: true,
              startTime: true,
              endTime: true,
              isNightShift: true,
              rotationPattern: true,
            },
          },
        },
      }),
    ]);

    const lines = this.icalHeader('HRMS - Complete Calendar');
    const stamp = this.nowStamp();

    // Leaves
    for (const leave of leaves) {
      lines.push(
        ...this.icalEvent({
          uid: `leave-${leave.id}@hrms`,
          stamp,
          start: new Date(leave.fromDate),
          end: new Date(leave.toDate),
          summary: `Leave: ${leave.leaveType.name} (${leave.status})`,
          description: leave.reason || 'Leave request',
        })
      );
    }

    // Holidays
    for (const holiday of holidays) {
      lines.push(
        ...this.icalEvent({
          uid: `holiday-${holiday.id}@hrms`,
          stamp,
          start: new Date(holiday.date),
          end: new Date(holiday.date),
          summary: `Holiday: ${holiday.name}`,
          description: holiday.description || '',
        })
      );
    }

    // Shifts (next 3 months of daily events)
    const shiftRangeStart = new Date(now.getFullYear(), now.getMonth(), 1);
    for (const assignment of shiftAssignments) {
      const shift = assignment.shift;
      if (!shift) continue;

      const effectiveStart = new Date(
        Math.max(shiftRangeStart.getTime(), new Date(assignment.effectiveFrom).getTime())
      );
      const effectiveEnd = assignment.effectiveTo
        ? new Date(Math.min(shiftRangeEnd.getTime(), new Date(assignment.effectiveTo).getTime()))
        : shiftRangeEnd;

      const workingDays = this.parseWorkingDays(
        assignment.rotationPattern ?? assignment.shift?.rotationPattern ?? null
      );
      const current = new Date(effectiveStart);

      while (current <= effectiveEnd) {
        if (workingDays.includes(current.getDay())) {
          const dateStr = this.toIcalDate(current);
          lines.push(
            'BEGIN:VEVENT',
            `UID:shift-${shift.id}-${dateStr}@hrms`,
            `DTSTAMP:${stamp}`,
            `DTSTART:${dateStr}T${this.toIcalTime(shift.startTime)}`,
            `DTEND:${dateStr}T${this.toIcalTime(shift.endTime)}`,
            `SUMMARY:${this.escapeIcalText(`Shift: ${shift.name}`)}`,
            `DESCRIPTION:${this.escapeIcalText(`${shift.startTime} - ${shift.endTime}${shift.isNightShift ? ' (Night Shift)' : ''}`)}`,
            'END:VEVENT'
          );
        }
        current.setDate(current.getDate() + 1);
      }
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  // ============================================
  // ICAL HELPERS
  // ============================================

  private icalHeader(calName: string): string[] {
    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      `PRODID:-//HRMS//${calName}//EN`,
      `X-WR-CALNAME:${this.escapeIcalText(calName)}`,
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      // Suggest 1-hour refresh to subscribed clients
      'X-PUBLISHED-TTL:PT1H',
      'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    ];
  }

  private icalEvent(params: {
    uid: string;
    stamp: string;
    start: Date;
    end: Date;
    summary: string;
    description: string;
  }): string[] {
    const endExclusive = new Date(params.end);
    endExclusive.setDate(endExclusive.getDate() + 1);

    return [
      'BEGIN:VEVENT',
      `UID:${params.uid}`,
      `DTSTAMP:${params.stamp}`,
      `DTSTART;VALUE=DATE:${this.toIcalDate(params.start)}`,
      `DTEND;VALUE=DATE:${this.toIcalDate(endExclusive)}`,
      `SUMMARY:${this.escapeIcalText(params.summary)}`,
      `DESCRIPTION:${this.escapeIcalText(params.description)}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    ];
  }

  private escapeIcalText(value: string): string {
    return value
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  private toIcalDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}${month}${day}`;
  }

  private toIcalTime(timeStr: string): string {
    // Convert "09:00" or "09:00:00" to "090000"
    const parts = timeStr.split(':');
    const hh = (parts[0] || '00').padStart(2, '0');
    const mm = (parts[1] || '00').padStart(2, '0');
    const ss = (parts[2] || '00').padStart(2, '0');
    return `${hh}${mm}${ss}`;
  }

  private nowStamp(): string {
    return new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private parseWorkingDays(workingDays: unknown): number[] {
    // workingDays can be JSON like [1,2,3,4,5] (Mon-Fri) or null
    if (Array.isArray(workingDays)) {
      return workingDays.filter(d => typeof d === 'number' && d >= 0 && d <= 6);
    }
    if (
      workingDays &&
      typeof workingDays === 'object' &&
      !Array.isArray(workingDays) &&
      'workingDays' in workingDays
    ) {
      return this.parseWorkingDays((workingDays as { workingDays?: unknown }).workingDays);
    }
    // Default to Mon-Fri if not specified
    return [1, 2, 3, 4, 5];
  }
}
