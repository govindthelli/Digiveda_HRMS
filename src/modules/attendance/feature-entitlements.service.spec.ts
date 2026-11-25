import { ForbiddenException } from '@nestjs/common';
import { FeatureEntitlementsService } from './feature-entitlements.service';

describe('FeatureEntitlementsService', () => {
  const prisma = {
    companyFeatureEntitlement: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
  };
  const service = new FeatureEntitlementsService(prisma as never);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports every plan feature as off when nothing is stored', async () => {
    prisma.companyFeatureEntitlement.findMany.mockResolvedValue([]);
    const rows = await service.list('company-1');
    expect(rows.map(row => row.enabled)).toEqual([false, false, false, false]);
  });

  it('rejects a disabled feature with the plan message', async () => {
    prisma.companyFeatureEntitlement.findUnique.mockResolvedValue(null);
    await expect(service.assertEnabled('company-1', 'attendance.geomark')).rejects.toThrow(
      ForbiddenException
    );
    await expect(service.assertEnabled('company-1', 'attendance.geomark')).rejects.toThrow(
      /not included in your plan/i
    );
  });

  it('rejects GPS tracking when GeoMark is off', async () => {
    prisma.companyFeatureEntitlement.findUnique.mockImplementation(
      async ({ where }: { where: { companyId_featureKey: { featureKey: string } } }) => {
        if (where.companyId_featureKey.featureKey === 'attendance.geomark') return null;
        return { enabled: true };
      }
    );
    await expect(service.assertEnabled('company-1', 'attendance.gps_tracking')).rejects.toThrow(
      /GeoMark is not included in your plan/
    );
  });

  it('lets a company super admin change a flag for their own company', async () => {
    await expect(
      service.setEnabled(
        { id: 'user-1', isSuperAdmin: false, role: { code: 'HR_ADMIN' }, companyId: 'company-1' } as never,
        'company-1',
        'attendance.geomark',
        true
      )
    ).rejects.toThrow(/super admin/i);
    await expect(
      service.setEnabled(
        {
          id: 'user-1',
          isSuperAdmin: false,
          role: { code: 'SUPER_ADMIN' },
          companyId: 'company-1',
        } as never,
        'other-company',
        'attendance.geomark',
        true
      )
    ).rejects.toThrow(/super admin/i);
    prisma.companyFeatureEntitlement.upsert.mockResolvedValue({ enabled: true });
    await service.setEnabled(
      {
        id: 'user-1',
        isSuperAdmin: false,
        role: { code: 'SUPER_ADMIN' },
        employee: { id: 'emp-1', companyId: 'company-1' },
      } as never,
      'company-1',
      'attendance.geomark',
      true
    );
    expect(prisma.companyFeatureEntitlement.upsert).toHaveBeenCalled();
  });
});
