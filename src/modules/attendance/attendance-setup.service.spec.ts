import { AttendanceSetupService } from './attendance-setup.service';

describe('AttendanceSetupService', () => {
  it('reports INVALID when an office pin is swapped or missing', async () => {
    const prisma = {
      location: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'loc-1',
            name: 'Swapped',
            code: 'SWP',
            latitude: 77.5,
            longitude: 12.9,
            radiusMeters: 100,
            timezone: 'Asia/Kolkata',
            geoFenceEnabled: true,
          },
        ]),
      },
      employee: {
        count: jest.fn().mockResolvedValue(2),
        findMany: jest.fn().mockResolvedValue([]),
      },
      attendancePolicy: { findUnique: jest.fn().mockResolvedValue({ id: 'pol-1' }) },
      holiday: { count: jest.fn().mockResolvedValue(1) },
    };

    const service = new AttendanceSetupService(prisma as any);
    const health = await service.getSetupHealth('company-1');
    const locationFinding = health.findings.find(row => row.id === 'locations.geo');

    expect(locationFinding?.status).toBe('INVALID');
    expect(health.locations[0].issues).toContain('swapped');
  });
});
