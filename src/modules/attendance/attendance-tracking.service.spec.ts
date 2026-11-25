import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AttendanceTrackingService } from './attendance-tracking.service';

describe('AttendanceTrackingService', () => {
  const prisma = {
    trackingConsent: { create: jest.fn(), findFirst: jest.fn() },
    trackingSession: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    trackingPoint: { create: jest.fn(), findMany: jest.fn(), deleteMany: jest.fn() },
    employee: { findMany: jest.fn() },
    trackingAccessAudit: { create: jest.fn() },
    attendanceKiosk: { create: jest.fn() },
  };
  const features = { assertEnabled: jest.fn() };
  const service = new AttendanceTrackingService(prisma as never, features as never);
  const actor = {
    id: 'user-1',
    employee: { id: 'emp-1', companyId: 'co-1' },
    role: { code: 'EMPLOYEE' },
  } as never;

  beforeEach(() => {
    jest.clearAllMocks();
    features.assertEnabled.mockResolvedValue(undefined);
  });

  it('refuses to start duty without consent', async () => {
    prisma.trackingConsent.findFirst.mockResolvedValue(null);
    await expect(service.startDuty(actor)).rejects.toThrow(ForbiddenException);
  });

  it('rejects points when the session is closed', async () => {
    prisma.trackingSession.findFirst.mockResolvedValue(null);
    await expect(
      service.ingest(actor, 'session-1', [
        { recordedAt: new Date().toISOString(), latitude: 12.97, longitude: 77.59 },
      ])
    ).rejects.toThrow(/not active/);
  });

  it('counts a duplicate point instead of failing the batch', async () => {
    prisma.trackingSession.findFirst.mockResolvedValue({
      id: 'session-1',
      startedAt: new Date(Date.now() - 60_000),
      endedAt: null,
    });
    prisma.trackingPoint.create
      .mockResolvedValueOnce({ id: 'p1' })
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: '5' })
      );
    const now = new Date().toISOString();
    const result = await service.ingest(actor, 'session-1', [
      { recordedAt: now, latitude: 12.97, longitude: 77.59 },
      { recordedAt: now, latitude: 12.97, longitude: 77.59 },
    ]);
    expect(result).toEqual({ accepted: 1, duplicates: 1 });
  });

  it('rejects a batch that is too large', async () => {
    const points = Array.from({ length: 201 }, () => ({
      recordedAt: new Date().toISOString(),
      latitude: 1,
      longitude: 1,
    }));
    await expect(service.ingest(actor, 'session-1', points)).rejects.toThrow(BadRequestException);
  });

  it('writes an audit row before returning a trail', async () => {
    prisma.trackingPoint.findMany.mockResolvedValue([]);
    await service.viewTrail(
      { ...actor, isSuperAdmin: false, companyId: 'co-1' } as never,
      'emp-2',
      '2026-11-12'
    );
    expect(prisma.trackingAccessAudit.create).toHaveBeenCalled();
  });

  it('counts a gap when points are more than 15 minutes apart', async () => {
    prisma.trackingConsent.findFirst.mockResolvedValue({ acceptedAt: new Date(), policyVersion: '2026-11-12' });
    prisma.trackingSession.findFirst.mockResolvedValue(null);
    const first = new Date('2026-11-17T04:00:00.000Z');
    const second = new Date('2026-11-17T04:20:00.000Z');
    prisma.trackingPoint.findMany.mockResolvedValue([{ recordedAt: first }, { recordedAt: second }]);
    const result = await service.mine(actor);
    expect(result.summary.gaps).toEqual([
      { from: first.toISOString(), to: second.toISOString(), minutes: 20 },
    ]);
  });

  it('blocks tracking when the plan flag is off', async () => {
    features.assertEnabled.mockRejectedValue(
      new ForbiddenException('GPS live tracking is not included in your plan')
    );
    await expect(service.acceptConsent(actor)).rejects.toThrow(/not included in your plan/i);
  });
});
