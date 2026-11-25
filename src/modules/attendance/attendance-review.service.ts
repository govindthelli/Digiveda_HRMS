import { createHash, randomBytes } from 'crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { compareSelfie } from './face-match.adapter';

@Injectable()
export class AttendanceReviewService {
  constructor(private readonly prisma: PrismaService) {}

  async selfieQueue(companyId: string) {
    const rows = await this.prisma.attendance.findMany({
      where: {
        employee: { companyId },
        OR: [{ checkInPhoto: { not: null } }, { checkOutPhoto: { not: null } }],
      },
      select: {
        id: true,
        date: true,
        status: true,
        checkInPhoto: true,
        checkOutPhoto: true,
        checkInMethod: true,
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
        selfieReview: { select: { status: true, note: true } },
      },
      orderBy: { date: 'desc' },
      take: 50,
    });
    return rows.map(row => ({
      ...row,
      match:
        row.selfieReview?.status === 'APPROVED'
          ? 'accepted'
          : row.selfieReview?.status === 'REJECTED'
            ? 'rejected'
            : 'not-compared',
    }));
  }

  async decideSelfie(
    companyId: string,
    attendanceId: string,
    status: 'APPROVED' | 'REJECTED',
    note: string | undefined,
    reviewedByEmployeeId?: string
  ) {
    const attendance = await this.prisma.attendance.findFirst({
      where: { id: attendanceId, employee: { companyId } },
      select: { id: true, checkInPhoto: true, checkOutPhoto: true },
    });
    if (!attendance) throw new NotFoundException('Punch not found');
    if (!attendance.checkInPhoto && !attendance.checkOutPhoto) {
      throw new BadRequestException('This punch has no selfie');
    }
    const match = compareSelfie();
    return this.prisma.attendanceSelfieReview.upsert({
      where: { attendanceId },
      create: {
        companyId,
        attendanceId,
        status,
        note: note?.trim() || match.note,
        reviewedByEmployeeId: reviewedByEmployeeId || null,
      },
      update: {
        status,
        note: note?.trim() || match.note,
        reviewedByEmployeeId: reviewedByEmployeeId || null,
      },
    });
  }

  async devices(companyId: string) {
    const rows = await this.prisma.attendance.findMany({
      where: {
        employee: { companyId },
        OR: [{ checkInDevice: { not: null } }, { checkOutDevice: { not: null } }],
      },
      select: {
        employeeId: true,
        checkInDevice: true,
        checkOutDevice: true,
        updatedAt: true,
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            attendanceDeviceUnlockedAt: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    const seen = new Set<string>();
    return rows.filter(row => {
      if (seen.has(row.employeeId)) return false;
      seen.add(row.employeeId);
      return true;
    });
  }

  async resetDevice(companyId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    await this.prisma.employeeDeviceBinding.updateMany({
      where: { employeeId, companyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return this.prisma.employee.update({
      where: { id: employeeId },
      data: { attendanceDeviceUnlockedAt: new Date() },
      select: { id: true, attendanceDeviceUnlockedAt: true },
    });
  }

  flags(companyId: string) {
    return this.prisma.attendanceAlert.findMany({
      where: { companyId, isResolved: false },
      include: {
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
      },
      orderBy: { alertDate: 'desc' },
      take: 50,
    });
  }

  async resolveFlag(companyId: string, id: string, resolvedById?: string) {
    const row = await this.prisma.attendanceAlert.findFirst({ where: { id, companyId } });
    if (!row) throw new NotFoundException('Flag not found');
    return this.prisma.attendanceAlert.update({
      where: { id },
      data: {
        isResolved: true,
        resolvedAt: new Date(),
        ...(resolvedById ? { resolvedById } : {}),
      },
    });
  }

  kiosks(companyId: string) {
    return this.prisma.attendanceKiosk.findMany({
      where: { companyId },
      select: { id: true, name: true, locationId: true, revokedAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async registerKiosk(companyId: string, name: string, locationId?: string) {
    const token = randomBytes(24).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const row = await this.prisma.attendanceKiosk.create({
      data: { companyId, name: name.trim(), locationId: locationId || null, tokenHash },
    });
    return { id: row.id, name: row.name, token };
  }

  async revokeKiosk(companyId: string, id: string) {
    const row = await this.prisma.attendanceKiosk.findFirst({ where: { id, companyId } });
    if (!row) throw new NotFoundException('Kiosk not found');
    return this.prisma.attendanceKiosk.update({
      where: { id },
      data: { revokedAt: new Date() },
      select: { id: true, name: true, revokedAt: true },
    });
  }
}
