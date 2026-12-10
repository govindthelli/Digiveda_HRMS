import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { AttendanceService } from './attendance.service';
import { PunchCorrectionDto } from './dto/punch-correction.dto';

const HR_ROLES = new Set(['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN']);

@Injectable()
export class AttendanceWorkspaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attendanceService: AttendanceService
  ) {}

  async getTeamDay(user: AuthenticatedUser, date: Date) {
    const companyId = String(user.employee?.companyId || user.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required');
    }
    const report = await this.attendanceService.getReport(companyId, date);
    const role = String(user.role?.code || user.roleCode || '')
      .trim()
      .toUpperCase();
    if (HR_ROLES.has(role)) {
      return { ...report, team: [] };
    }
    const managerId = String(user.employee?.id || '').trim();
    if (!managerId) {
      throw new ForbiddenException('A manager profile is required');
    }
    const team = await this.prisma.employee.findMany({
      where: { companyId, isActive: true, reportingManagerId: managerId },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        department: { select: { name: true } },
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    const ids = new Set(team.map(person => person.id));
    const attendances = report.attendances.filter(row => ids.has(row.employee.id));
    const present = attendances.filter(row => row.status === 'PRESENT').length;
    return {
      date: report.date,
      summary: {
        totalEmployees: team.length,
        present,
        absent: Math.max(team.length - attendances.length, 0),
        late: attendances.filter(row => row.isLateArrival).length,
        wfh: attendances.filter(row => row.status === 'WFH').length,
        onLeave: attendances.filter(row => row.status === 'ON_LEAVE').length,
        presentPercentage: team.length > 0 ? Math.round((present / team.length) * 100) : 0,
      },
      attendances,
      team,
    };
  }

  async correctPunch(user: AuthenticatedUser, dto: PunchCorrectionDto) {
    const row = await this.prisma.attendance.findFirst({
      where: { id: dto.attendanceId, deletedAt: null },
      include: { employee: { select: { companyId: true } } },
    });
    if (!row) {
      throw new NotFoundException('Attendance record not found');
    }
    const companyId = String(user.employee?.companyId || user.companyId || '').trim();
    if (companyId && row.employee.companyId !== companyId) {
      throw new ForbiddenException('You cannot edit attendance for another company');
    }
    if (!dto.checkInTime && !dto.checkOutTime) {
      throw new BadRequestException('Enter a check-in time or a check-out time');
    }
    const updated = await this.prisma.attendance.update({
      where: { id: row.id },
      data: {
        ...(dto.checkInTime ? { checkInTime: new Date(dto.checkInTime) } : {}),
        ...(dto.checkOutTime ? { checkOutTime: new Date(dto.checkOutTime) } : {}),
        remarks: [row.remarks, `HR correction: ${dto.reason}`].filter(Boolean).join('\n'),
        updatedBy: user.id,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        companyId: row.employee.companyId,
        userId: user.id,
        action: 'UPDATE',
        module: 'attendance',
        entityId: row.id,
        entityType: 'Attendance',
        oldValue: {
          checkInTime: row.checkInTime?.toISOString() ?? null,
          checkOutTime: row.checkOutTime?.toISOString() ?? null,
        },
        newValue: {
          checkInTime: updated.checkInTime?.toISOString() ?? null,
          checkOutTime: updated.checkOutTime?.toISOString() ?? null,
          reason: dto.reason,
        },
      },
    });
    return {
      id: updated.id,
      status: updated.status,
      checkInTime: updated.checkInTime,
      checkOutTime: updated.checkOutTime,
    };
  }
}
