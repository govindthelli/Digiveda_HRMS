import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../common/prisma';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { FeatureEntitlementsService } from './feature-entitlements.service';

const TRACKING_POLICY_VERSION = '2026-11-12';

function summarizeTrail(points: Array<{ recordedAt: Date }>) {
  const gaps: Array<{ from: string; to: string; minutes: number }> = [];
  for (let index = 1; index < points.length; index += 1) {
    const minutes = Math.round(
      (points[index].recordedAt.getTime() - points[index - 1].recordedAt.getTime()) / 60000
    );
    if (minutes > 15) {
      gaps.push({
        from: points[index - 1].recordedAt.toISOString(),
        to: points[index].recordedAt.toISOString(),
        minutes,
      });
    }
  }
  return {
    points: points.length,
    firstAt: points[0]?.recordedAt || null,
    lastAt: points[points.length - 1]?.recordedAt || null,
    gaps,
  };
}
const MAX_BATCH = 200;
const DEFAULT_RETENTION_DAYS = 90;

export type TrackingPointInput = {
  recordedAt: string;
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  batteryPercent?: number;
  source?: string;
};

@Injectable()
export class AttendanceTrackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly features: FeatureEntitlementsService
  ) {}

  async mine(actor: AuthenticatedUser) {
    const employeeId = actor.employee?.id;
    const companyId = actor.employee?.companyId;
    if (!employeeId || !companyId) throw new ForbiddenException('An employee profile is required');
    await this.features.assertEnabled(companyId, 'attendance.gps_tracking');
    const [consent, session] = await Promise.all([
      this.prisma.trackingConsent.findFirst({
        where: { employeeId, revokedAt: null },
        orderBy: { acceptedAt: 'desc' },
      }),
      this.prisma.trackingSession.findFirst({
        where: { employeeId, companyId, endedAt: null },
        orderBy: { startedAt: 'desc' },
      }),
    ]);
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const end = new Date();
    end.setUTCHours(23, 59, 59, 999);
    const points = await this.prisma.trackingPoint.findMany({
      where: { companyId, employeeId, recordedAt: { gte: start, lte: end } },
      orderBy: { recordedAt: 'asc' },
      take: 2000,
    });
    return {
      policyVersion: TRACKING_POLICY_VERSION,
      consent: consent ? { acceptedAt: consent.acceptedAt, policyVersion: consent.policyVersion } : null,
      session,
      points,
      summary: summarizeTrail(points),
    };
  }

  async simulate(actor: AuthenticatedUser) {
    const employeeId = actor.employee?.id;
    const companyId = actor.employee?.companyId;
    if (!employeeId || !companyId) throw new ForbiddenException('An employee profile is required');
    await this.features.assertEnabled(companyId, 'attendance.gps_tracking');
    const session = await this.prisma.trackingSession.findFirst({
      where: { employeeId, companyId, endedAt: null },
      orderBy: { startedAt: 'desc' },
    });
    if (!session) throw new BadRequestException('Start duty before running the simulator');
    const origin = Date.now() - 4 * 60 * 1000;
    const samples = [
      [12.9716, 77.5946],
      [12.972, 77.595],
      [12.9724, 77.5954],
      [12.9718, 77.5948],
    ];
    return this.ingest(
      actor,
      session.id,
      samples.map(([latitude, longitude], index) => ({
        recordedAt: new Date(origin + index * 60 * 1000).toISOString(),
        latitude,
        longitude,
        accuracyMeters: 15,
        source: 'SIMULATOR',
      }))
    );
  }

  async reportCsv(actor: AuthenticatedUser, day: string) {
    const companyId = actor.employee?.companyId || actor.companyId;
    if (!companyId) throw new ForbiddenException('Company is required');
    await this.features.assertEnabled(companyId, 'attendance.gps_tracking');
    const start = new Date(`${day}T00:00:00.000Z`);
    const end = new Date(`${day}T23:59:59.999Z`);
    const points = await this.prisma.trackingPoint.findMany({
      where: { companyId, recordedAt: { gte: start, lte: end } },
      orderBy: [{ employeeId: 'asc' }, { recordedAt: 'asc' }],
      take: 5000,
    });
    const employeeIds = [...new Set(points.map(point => point.employeeId))];
    const employees = employeeIds.length
      ? await this.prisma.employee.findMany({
      where: { id: { in: employeeIds } },
      select: { id: true, firstName: true, lastName: true, employeeCode: true },
    })
      : [];
    const people = new Map(employees.map(person => [person.id, person]));
    const lines = ['employeeCode,name,recordedAt,latitude,longitude,source'];
    for (const point of points) {
      const person = people.get(point.employeeId);
      const name = person ? `${person.firstName} ${person.lastName}`.trim() : '';
      lines.push(
        [person?.employeeCode || '', name, point.recordedAt.toISOString(), point.latitude, point.longitude, point.source || ''].join(',')
      );
    }
    return { filename: `gps-${day}.csv`, csv: lines.join('\n') };
  }

  async acceptConsent(actor: AuthenticatedUser) {
    const employeeId = actor.employee?.id;
    const companyId = actor.employee?.companyId;
    if (!employeeId || !companyId) {
      throw new ForbiddenException('An employee profile is required');
    }
    await this.features.assertEnabled(companyId, 'attendance.gps_tracking');
    return this.prisma.trackingConsent.create({
      data: {
        companyId,
        employeeId,
        policyVersion: TRACKING_POLICY_VERSION,
      },
    });
  }

  async startDuty(actor: AuthenticatedUser) {
    const employeeId = actor.employee?.id;
    const companyId = actor.employee?.companyId;
    if (!employeeId || !companyId) {
      throw new ForbiddenException('An employee profile is required');
    }
    await this.features.assertEnabled(companyId, 'attendance.gps_tracking');
    const consent = await this.prisma.trackingConsent.findFirst({
      where: { employeeId, revokedAt: null },
      orderBy: { acceptedAt: 'desc' },
    });
    if (!consent) {
      throw new ForbiddenException('Tracking consent is required before duty can start');
    }
    return this.prisma.trackingSession.create({
      data: { companyId, employeeId, startedAt: new Date(), source: 'DUTY' },
    });
  }

  async endDuty(actor: AuthenticatedUser, sessionId: string) {
    const employeeId = actor.employee?.id;
    if (!employeeId) throw new ForbiddenException('An employee profile is required');
    const session = await this.prisma.trackingSession.findFirst({
      where: { id: sessionId, employeeId },
    });
    if (!session) throw new ForbiddenException('Tracking session was not found');
    return this.prisma.trackingSession.update({
      where: { id: session.id },
      data: { endedAt: new Date() },
    });
  }

  async ingest(actor: AuthenticatedUser, sessionId: string, points: TrackingPointInput[]) {
    if (!Array.isArray(points) || points.length === 0) {
      throw new BadRequestException('At least one tracking point is required');
    }
    if (points.length > MAX_BATCH) {
      throw new BadRequestException(`A tracking batch can contain at most ${MAX_BATCH} points`);
    }
    const employeeId = actor.employee?.id;
    const companyId = actor.employee?.companyId;
    if (!employeeId || !companyId) throw new ForbiddenException('An employee profile is required');
    await this.features.assertEnabled(companyId, 'attendance.gps_tracking');

    const session = await this.prisma.trackingSession.findFirst({
      where: { id: sessionId, employeeId, companyId },
    });
    if (!session || session.endedAt) {
      throw new BadRequestException('Points were rejected because the tracking session is not active');
    }

    let accepted = 0;
    let duplicates = 0;
    for (const point of points) {
      const recordedAt = new Date(point.recordedAt);
      if (Number.isNaN(recordedAt.getTime()) || recordedAt < session.startedAt) {
        throw new BadRequestException('A point falls outside the active tracking session');
      }
      if (recordedAt.getTime() > Date.now() + 5 * 60 * 1000) {
        throw new BadRequestException('A point is too far ahead of server time');
      }
      const dedupeKey = createHash('sha256')
        .update(`${recordedAt.toISOString()}|${point.latitude}|${point.longitude}`)
        .digest('hex');
      try {
        await this.prisma.trackingPoint.create({
          data: {
            sessionId: session.id,
            companyId,
            employeeId,
            recordedAt,
            latitude: new Prisma.Decimal(point.latitude),
            longitude: new Prisma.Decimal(point.longitude),
            accuracyMeters:
              point.accuracyMeters === undefined ? undefined : new Prisma.Decimal(point.accuracyMeters),
            batteryPercent: point.batteryPercent,
            source: point.source,
            dedupeKey,
          },
        });
        accepted += 1;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          duplicates += 1;
          continue;
        }
        throw error;
      }
    }
    return { accepted, duplicates };
  }

  async live(actor: AuthenticatedUser) {
    const companyId = actor.employee?.companyId || actor.companyId;
    if (!companyId) throw new ForbiddenException('Company is required');
    await this.features.assertEnabled(companyId, 'attendance.gps_tracking');
    const sessions = await this.prisma.trackingSession.findMany({
      where: { companyId, endedAt: null },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true, reportingManagerId: true } },
        points: { orderBy: { recordedAt: 'desc' }, take: 1 },
      },
      take: 200,
    });
    const visible = actor.isSuper                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  
      ? sessions
      : sessions.filter(session => {
          const self = session.employeeId === actor.employee?.id;
          const team = session.employee.reportingManagerId === actor.employee?.id;
          const hr = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'].includes(actor.role?.code || '');
          return self || team || hr;
        });
    return visible.map(session => ({
      employeeId: session.employeeId,
      name: `${session.employee.firstName} ${session.employee.lastName}`.trim(),
      employeeCode: session.employee.employeeCode,
      lastPoint: session.points[0] || null,
      status: session.points[0] ? 'on_duty' : 'idle',
    }));
  }

  async viewTrail(actor: AuthenticatedUser, employeeId: string, day: string) {
    const companyId = actor.employee?.companyId || actor.companyId;
    if (!companyId || !actor.id) throw new ForbiddenException('Company is required');
    await this.features.assertEnabled(companyId, 'attendance.gps_tracking');
    const start = new Date(`${day}T00:00:00.000Z`);
    const end = new Date(`${day}T23:59:59.999Z`);
    await this.prisma.trackingAccessAudit.create({
      data: {
        companyId,
        actorUserId: actor.id,
        employeeId,
        purpose: `trail:${day}`,
      },
    });
    return this.prisma.trackingPoint.findMany({
      where: { companyId, employeeId, recordedAt: { gte: start, lte: end } },
      orderBy: { recordedAt: 'asc' },
      take: 2000,
    });
  }

  async purgeExpired(companyId: string, retentionDays = DEFAULT_RETENTION_DAYS) {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    return this.prisma.trackingPoint.deleteMany({
      where: { companyId, recordedAt: { lt: cutoff } },
    });
  }

  async registerKiosk(actor: AuthenticatedUser, name: string, locationId?: string) {
    const companyId = actor.employee?.companyId || actor.companyId;
    if (!companyId) throw new ForbiddenException('Company is required');
    await this.features.assertEnabled(companyId, 'attendance.visage_kiosk');
    const token = randomBytes(24).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const kiosk = await this.prisma.attendanceKiosk.create({
      data: { companyId, name, locationId, tokenHash },
    });
    return { id: kiosk.id, token };
  }
}
